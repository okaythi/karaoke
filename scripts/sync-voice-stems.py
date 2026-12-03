#!/usr/bin/env python3
"""
Download, acoustically align, encode, and optionally upload individual voice
stems for multi-voice karaoke tracks (default preset: 小説 夏と罰).

Usage:
  # Build aligned .m4a stems locally in /tmp/karaoke-voice-stems
  python3 scripts/sync-voice-stems.py

  # Build and upload directly to Cloudflare R2 (gewoonthy-media)
  python3 scripts/sync-voice-stems.py --upload

  # Use already-downloaded local audio files instead of yt-dlp
  python3 scripts/sync-voice-stems.py --lucia /path/to/lucia.m4a --lukia /path/to/lukia.m4a --upload
"""

from __future__ import annotations

import argparse
import array
import math
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import wave
from dataclasses import dataclass
from pathlib import Path

MEDIA_ORIGIN = os.environ.get("MEDIA_ORIGIN", "https://cdn.sudothy.me").rstrip("/")
R2_BUCKET = os.environ.get("KARAOKE_R2_BUCKET", "gewoonthy-media")

DEFAULT_VIDEO_KEY = "傘村トータ - 小説 夏と罰.mp4"


@dataclass(frozen=True)
class VoiceStemTarget:
    id: str
    r2_key: str
    youtube_url: str


DEFAULT_TARGETS = (
    VoiceStemTarget(
        id="lucia",
        r2_key="傘村トータ - 小説 夏と罰 (Lucia).m4a",
        youtube_url="https://www.youtube.com/watch?v=Fc5pHWnLsz8",
    ),
    VoiceStemTarget(
        id="lukia",
        r2_key="傘村トータ - 小説 夏と罰 (Lukia).m4a",
        youtube_url="https://www.youtube.com/watch?v=QVBkQPSemtU",
    ),
)


def run(cmd: list[str], *, check: bool = True, capture: bool = False) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        check=check,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
    )


def require_tool(name: str) -> None:
    if shutil.which(name) is None:
        raise SystemExit(f"[!] Required tool '{name}' was not found on PATH.")


def probe_duration(media_path: str) -> float:
    res = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            media_path,
        ],
        capture=True,
    )
    return float(res.stdout.strip())


def extract_mono_wav(source: str, out_wav: Path, *, sample_rate: int = 8000, seconds: int = 90) -> None:
    run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-i",
            source,
            "-vn",
            "-t",
            str(seconds),
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-c:a",
            "pcm_s16le",
            str(out_wav),
        ]
    )


def read_wav_samples(wav_path: Path) -> tuple[int, list[float]]:
    with wave.open(str(wav_path), "rb") as handle:
        rate = handle.getframerate()
        raw = handle.readframes(handle.getnframes())
    pcm = array.array("h")
    pcm.frombytes(raw)
    if sys.byteorder != "little":
        pcm.byteswap()
    scale = 1.0 / 32768.0
    return rate, [sample * scale for sample in pcm]


def rms_envelope(samples: list[float], frame_size: int) -> list[float]:
    count = len(samples) // frame_size
    env: list[float] = []
    for idx in range(count):
        base = idx * frame_size
        total = 0.0
        for offset in range(frame_size):
            val = samples[base + offset]
            total += val * val
        env.append(math.sqrt(total / frame_size))
    return env


def _dot(a: list[float], b: list[float]) -> float:
    if hasattr(math, "sumprod"):
        return math.sumprod(a, b)
    return sum(x * y for x, y in zip(a, b))


def normalized_xcorr_peak(
    ref: list[float],
    target: list[float],
    min_lag: int,
    max_lag: int,
    start_idx: int = 0,
    window_len: int | None = None,
) -> tuple[float, float]:
    """
    Returns (best_lag, correlation) where best_lag = target_index - ref_index.
    Uses NumPy when installed and falls back to C-speed pure Python otherwise.
    """
    try:
        import numpy as np  # type: ignore

        r_arr = np.asarray(ref, dtype=np.float64)
        t_arr = np.asarray(target, dtype=np.float64)
        n_r = len(r_arr)
        n_t = len(t_arr)
        w_start = max(0, start_idx)
        w_end = n_r if window_len is None else min(n_r, w_start + window_len)
        scores: list[tuple[int, float]] = []
        for lag in range(min_lag, max_lag + 1):
            a0 = max(w_start, -lag)
            a1 = min(w_end, n_t - lag)
            if a1 - a0 < 16:
                continue
            x = r_arr[a0:a1]
            y = t_arr[a0 + lag : a1 + lag]
            xm = x - x.mean()
            ym = y - y.mean()
            denom = math.sqrt(float(np.dot(xm, xm) * np.dot(ym, ym)))
            corr = float(np.dot(xm, ym) / denom) if denom > 1e-12 else 0.0
            scores.append((lag, corr))
    except ImportError:
        n_r = len(ref)
        n_t = len(target)
        w_start = max(0, start_idx)
        w_end = n_r if window_len is None else min(n_r, w_start + window_len)
        scores = []
        for lag in range(min_lag, max_lag + 1):
            a0 = max(w_start, -lag)
            a1 = min(w_end, n_t - lag)
            length = a1 - a0
            if length < 16:
                continue
            xs = ref[a0:a1]
            ys = target[a0 + lag : a1 + lag]
            mean_x = sum(xs) / length
            mean_y = sum(ys) / length
            num = _dot(xs, ys) - length * mean_x * mean_y
            den_x = _dot(xs, xs) - length * mean_x * mean_x
            den_y = _dot(ys, ys) - length * mean_y * mean_y
            denom = math.sqrt(max(0.0, den_x) * max(0.0, den_y))
            corr = num / denom if denom > 1e-12 else 0.0
            scores.append((lag, corr))

    if not scores:
        return 0.0, 0.0

    best_idx = max(range(len(scores)), key=lambda i: scores[i][1])
    best_lag, best_corr = scores[best_idx]
    refined = float(best_lag)
    if 0 < best_idx < len(scores) - 1:
        c_prev = scores[best_idx - 1][1]
        c_curr = scores[best_idx][1]
        c_next = scores[best_idx + 1][1]
        denom = c_prev - 2.0 * c_curr + c_next
        if abs(denom) > 1e-12:
            delta = 0.5 * (c_prev - c_next) / denom
            if -1.0 <= delta <= 1.0:
                refined += delta
    return refined, best_corr


def estimate_offset_seconds(ref_wav: Path, stem_wav: Path, *, max_search_seconds: float = 15.0) -> tuple[float, float]:
    """
    Estimates `offset = stem_time - ref_time` in seconds via 3-stage hierarchical
    cross-correlation (20ms RMS -> 2ms RMS -> 8kHz waveform).
    Positive offset means the stem has extra leading audio and must be trimmed;
    negative offset means the stem starts late and must be padded with silence.
    """
    rate_ref, ref_samples = read_wav_samples(ref_wav)
    rate_stem, stem_samples = read_wav_samples(stem_wav)
    if rate_ref != rate_stem:
        raise ValueError(f"Sample rate mismatch: {rate_ref} vs {rate_stem}")

    # Stage 1: 20ms RMS envelope (50 Hz) across +/- max_search_seconds.
    coarse_frame = max(1, int(round(rate_ref * 0.02)))
    ref_coarse = rms_envelope(ref_samples, coarse_frame)
    stem_coarse = rms_envelope(stem_samples, coarse_frame)
    max_coarse_lag = int(round(max_search_seconds * (rate_ref / coarse_frame)))
    coarse_lag, coarse_corr = normalized_xcorr_peak(ref_coarse, stem_coarse, -max_coarse_lag, max_coarse_lag)

    # Stage 2: 2ms RMS envelope (500 Hz) within +/- 60ms of the coarse peak.
    med_frame = max(1, int(round(rate_ref * 0.002)))
    ref_med = rms_envelope(ref_samples, med_frame)
    stem_med = rms_envelope(stem_samples, med_frame)
    med_center = int(round(coarse_lag * coarse_frame / med_frame))
    med_radius = int(round(0.06 * (rate_ref / med_frame)))
    med_lag, med_corr = normalized_xcorr_peak(ref_med, stem_med, med_center - med_radius, med_center + med_radius)

    # Stage 3: 8kHz waveform cross-correlation within +/- 6ms of the medium peak.
    fine_center = int(round(med_lag * med_frame))
    fine_radius = int(round(rate_ref * 0.006))
    window_start = min(int(rate_ref * 10), max(0, len(ref_samples) // 4))
    window_len = min(int(rate_ref * 12), max(rate_ref * 4, len(ref_samples) - window_start))
    fine_lag, fine_corr = normalized_xcorr_peak(
        ref_samples,
        stem_samples,
        fine_center - fine_radius,
        fine_center + fine_radius,
        start_idx=window_start,
        window_len=window_len,
    )

    if fine_corr >= 0.15:
        return fine_lag / rate_ref, fine_corr
    if med_corr >= coarse_corr:
        return (med_lag * med_frame) / rate_ref, med_corr
    return (coarse_lag * coarse_frame) / rate_ref, coarse_corr


def download_youtube_audio(url: str, out_dir: Path, name: str) -> Path:
    require_tool("yt-dlp")
    template = str(out_dir / f"{name}.%(ext)s")
    cmd = [
        "yt-dlp",
        "--no-playlist",
        "-f",
        "bestaudio[ext=m4a]/bestaudio",
        "-o",
        template,
        url,
    ]
    print(f"[*] Downloading {name}: {url}")
    run(cmd)
    matches = sorted(out_dir.glob(f"{name}.*"))
    if not matches:
        raise RuntimeError(f"yt-dlp produced no audio file for {url}")
    return matches[0]


def render_aligned_stem(
    input_audio: Path,
    output_m4a: Path,
    offset_seconds: float,
    reference_duration: float,
) -> None:
    filters: list[str] = []
    if offset_seconds > 0.0005:
        filters.append(f"atrim=start={offset_seconds:.6f},asetpts=PTS-STARTPTS")
    elif offset_seconds < -0.0005:
        delay_ms = abs(offset_seconds) * 1000.0
        filters.append(f"adelay={delay_ms:.3f}:all=1")
    filters.append(f"apad=whole_dur={reference_duration:.6f}")
    filters.append(f"atrim=0:{reference_duration:.6f}")

    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-i",
        str(input_audio),
        "-vn",
        "-af",
        ",".join(filters),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        str(output_m4a),
    ]
    run(cmd)


def upload_to_r2(local_file: Path, r2_key: str) -> None:
    require_tool("npx")
    target = f"{R2_BUCKET}/{r2_key}"
    print(f"[*] Uploading {local_file.name} -> r2://{target}")
    run(
        [
            "npx",
            "wrangler",
            "r2",
            "object",
            "put",
            target,
            "--file",
            str(local_file),
            "--remote",
            "--content-type",
            "audio/mp4",
        ]
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Build and upload aligned voice stems for 小説 夏と罰.")
    parser.add_argument(
        "--reference",
        help=f"Local path to reference duet video (default: streamed from {MEDIA_ORIGIN}/{DEFAULT_VIDEO_KEY})",
    )
    parser.add_argument("--lucia", help="Optional local audio file for Lucia (上) instead of downloading from YouTube")
    parser.add_argument("--lukia", help="Optional local audio file for Lukia (下) instead of downloading from YouTube")
    parser.add_argument(
        "--out-dir",
        default="/tmp/karaoke-voice-stems",
        help="Directory to write aligned .m4a stems (default: /tmp/karaoke-voice-stems)",
    )
    parser.add_argument(
        "--upload",
        action="store_true",
        help=f"Upload finished .m4a stems directly to Cloudflare R2 bucket '{R2_BUCKET}' via wrangler",
    )
    args = parser.parse_args()

    require_tool("ffmpeg")
    require_tool("ffprobe")

    out_dir = Path(args.out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    reference_source = args.reference or f"{MEDIA_ORIGIN}/{urllib.parse.quote(DEFAULT_VIDEO_KEY)}"
    local_overrides = {"lucia": args.lucia, "lukia": args.lukia}

    with tempfile.TemporaryDirectory(prefix="karaoke-voices-") as tmp:
        tmp_dir = Path(tmp)
        print(f"[*] Probing reference video: {reference_source}")
        ref_duration = probe_duration(reference_source)
        ref_wav = tmp_dir / "reference.wav"
        extract_mono_wav(reference_source, ref_wav)
        print(f"[✓] Reference duration: {ref_duration:.3f}s")

        outputs: list[tuple[VoiceStemTarget, Path]] = []
        for target in DEFAULT_TARGETS:
            override = local_overrides.get(target.id)
            if override:
                raw_audio = Path(override).expanduser().resolve()
            else:
                raw_audio = download_youtube_audio(target.youtube_url, tmp_dir, target.id)

            stem_wav = tmp_dir / f"{target.id}.wav"
            extract_mono_wav(str(raw_audio), stem_wav)
            offset_sec, corr = estimate_offset_seconds(ref_wav, stem_wav)
            action = "trim" if offset_sec > 0 else "pad"
            print(
                f"[✓] {target.id}: offset = {offset_sec * 1000:+.2f} ms ({action} {abs(offset_sec) * 1000:.2f} ms, corr={corr:.3f})"
            )

            out_file = out_dir / target.r2_key
            render_aligned_stem(raw_audio, out_file, offset_sec, ref_duration)
            print(f"[✓] Wrote aligned stem: {out_file}")
            outputs.append((target, out_file))

        if args.upload:
            for target, out_file in outputs:
                upload_to_r2(out_file, target.r2_key)
            print("[✓] All voice stems uploaded to R2.")
        else:
            print("\nNext step: upload the generated stems to R2 with --upload, or run:")
            for target, out_file in outputs:
                print(
                    f'  npx wrangler r2 object put "{R2_BUCKET}/{target.r2_key}" '
                    f'--file "{out_file}" --remote --content-type "audio/mp4"'
                )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
