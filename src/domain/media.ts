import { MEDIA_ORIGIN } from '../config/site';
import type { VoiceTrack, VoiceTrackSpec } from './types';

export { MEDIA_ORIGIN };

export const VIDEO_EXTENSION = /\.(mp4|webm|mkv)$/i;
export const STEM_EXTENSION = /\.(m4a|mp3|opus|ogg|aac|wav)$/i;

export const SHARE_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const SHARE_CODE_LENGTH = 6;

export function mediaUrl(key: string): string {
  return `${MEDIA_ORIGIN}/${encodeURIComponent(key)}`;
}

export function resolveStemUrl(file: string): string {
  return file.startsWith('/') || /^https?:\/\//i.test(file) ? file : mediaUrl(file);
}

/**
 * Resolves isolated per-voice audio tracks for a song.
 * Manifest entries are filtered against R2 `stemKeys` when a live listing is available
 * so missing uploads never surface broken controls. Unmanifested songs discover conventional
 * `<videoBase> (<Voice>).<ext>` stems automatically (excluding Instrumental and Vocals).
 */
export function resolveVoiceTracks(
  videoFile: string,
  explicitTracks: VoiceTrackSpec[] | undefined,
  stemKeys: Set<string> | null
): VoiceTrack[] {
  if (explicitTracks?.length) {
    return explicitTracks
      .filter(track => !stemKeys || track.file.startsWith('/') || /^https?:\/\//i.test(track.file) || stemKeys.has(track.file))
      .map(track => ({
        ...track,
        shortLabel: track.shortLabel ?? track.label.toUpperCase(),
        url: resolveStemUrl(track.file)
      }));
  }
  if (!stemKeys) return [];
  const base = videoFile.replace(/\.[^/.]+$/, '');
  const prefix = `${base} (`;
  const tracks: VoiceTrack[] = [];
  for (const key of [...stemKeys].sort()) {
    if (!key.startsWith(prefix)) continue;
    const match = key.slice(prefix.length).match(/^([^)]+)\)\.(m4a|mp3|opus|ogg|aac|wav)$/i);
    if (!match) continue;
    const label = match[1].trim();
    if (!label || /^(instrumental|vocals?)$/i.test(label)) continue;
    const id = label.toLowerCase().replace(/[（(][^）)]*[）)]/g, '').trim().replace(/\s+/g, '-') || label.toLowerCase();
    tracks.push({
      id,
      label,
      shortLabel: label.toUpperCase(),
      file: key,
      url: mediaUrl(key)
    });
  }
  return tracks;
}

export function videoMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mkv') return 'video/x-matroska';
  return 'video/mp4';
}

export function generateShareCode(used?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(SHARE_CODE_LENGTH));
    const code = Array.from(bytes, byte => SHARE_CODE_CHARS[byte % SHARE_CODE_CHARS.length]).join('');
    if (!used || !used.has(code)) return code;
  }
  throw new Error('Could not allocate a unique share code');
}
