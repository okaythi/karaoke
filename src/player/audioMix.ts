import { followPlayback } from '../playback/frames';
import { byId, type TheaterDeckDom } from './dom';

export interface AudioMix {
  /** The instrumental stem for the new song, or none. Vocals come back on. */
  setStem(url: string | null): void;
  toggleMute(): void;
  toggleVocals(): void;
  destroy(): void;
}

export type StemSyncAction =
  | { readonly kind: 'in-sync'; readonly rate: number }
  | { readonly kind: 'nudge'; readonly rate: number }
  | { readonly kind: 'seek'; readonly time: number; readonly rate: number };

const SOFT_DRIFT_MIN = 0.015;
const HARD_DRIFT_MAX = 0.16;
const MAX_RATE_NUDGE = 0.025;
const PILL_FADE_MS = 150;
const SYNC_INTERVAL_MS = 120;

/**
 * Pure drift resolver: small phase errors nudge playbackRate smoothly so the
 * listener hears no click; larger gaps snap currentTime directly.
 */
export function resolveStemSync(videoTime: number, stemTime: number, baseRate = 1): StemSyncAction {
  const safeRate = Number.isFinite(baseRate) && baseRate > 0 ? baseRate : 1;
  const drift = videoTime - stemTime;
  const absDrift = Math.abs(drift);
  if (!Number.isFinite(drift) || absDrift <= SOFT_DRIFT_MIN) {
    return { kind: 'in-sync', rate: safeRate };
  }
  if (absDrift >= HARD_DRIFT_MAX) {
    return { kind: 'seek', time: Math.max(0, videoTime), rate: safeRate };
  }
  const factor = Math.max(-MAX_RATE_NUDGE, Math.min(MAX_RATE_NUDGE, drift * 0.25));
  return { kind: 'nudge', rate: Number((safeRate * (1 + factor)).toFixed(4)) };
}

export interface AudioMixDom {
  deck?: Pick<TheaterDeckDom, 'volumeSlider' | 'muteButton' | 'voiceButton'>;
  voicePill?: HTMLElement;
}

/**
 * Volume, mute and the vocal toggle. With vocals removed the video is muted
 * and an instrumental stem plays in step with it.
 */
export function createAudioMix(video: HTMLVideoElement, dom?: AudioMixDom): AudioMix {
  const slider = dom?.deck?.volumeSlider ?? byId<HTMLInputElement>('deck-volume-slider');
  const muteButton = dom?.deck?.muteButton ?? byId<HTMLButtonElement>('deck-vol-btn');
  const voiceButton = dom?.deck?.voiceButton ?? byId<HTMLButtonElement>('deck-voice-btn');
  const pill = dom?.voicePill ?? byId('voice-pointer-pill');

  let volume = parseFloat(slider.value);
  let silent = false;
  let stem: HTMLAudioElement | null = null;
  let stemStartPending = false;
  let vocalsRemoved = false;
  let pillHideTimer: ReturnType<typeof setTimeout> | undefined;
  let pillShowFrame = 0;
  let lastSyncCheck = 0;

  const disposeStem = () => {
    if (!stem) return;
    stem.pause();
    stem.removeAttribute('src');
    stem.load();
    stem = null;
    stemStartPending = false;
  };

  const apply = () => {
    if (!silent) {
      video.volume = volume;
      if (stem) stem.volume = volume;
    }
    video.muted = vocalsRemoved || silent;
    if (stem) stem.muted = !vocalsRemoved || silent;
    slider.value = String(silent ? 0 : volume);
    muteButton.dataset.level = silent ? 'muted' : volume < 0.5 ? 'low' : 'high';
  };

  const pillText = () => (vocalsRemoved ? 'Restore Vocals' : 'Remove Vocals');

  const showVoiceButton = () => {
    voiceButton.hidden = !stem;
    voiceButton.classList.toggle('karaoke-active', vocalsRemoved);
    voiceButton.setAttribute('aria-pressed', String(vocalsRemoved));
    pill.textContent = pillText();
    if (!stem) {
      clearTimeout(pillHideTimer);
      cancelAnimationFrame(pillShowFrame);
      pill.classList.remove('visible');
      pill.hidden = true;
    }
  };

  const syncAndPlayStem = () => {
    if (!stem || !vocalsRemoved || video.paused) return;
    if (stem.preload !== 'auto') stem.preload = 'auto';

    const startAligned = () => {
      if (!stem || !vocalsRemoved || video.paused) return;
      stemStartPending = false;
      stem.playbackRate = video.playbackRate || 1;
      stem.currentTime = video.currentTime;
      if (stem.paused) {
        stem.play().catch(error => console.warn('Stem playback was prevented:', error));
      }
    };

    if (stem.readyState >= 2) {
      startAligned();
      return;
    }
    if (stemStartPending) return;
    stemStartPending = true;
    const activeStem = stem;
    activeStem.addEventListener(
      'loadeddata',
      () => {
        if (stem === activeStem) startAligned();
      },
      { once: true }
    );
    activeStem.load();
  };

  const onSliderInput = () => {
    const level = parseFloat(slider.value);
    silent = level === 0;
    if (!silent) volume = level;
    apply();
  };
  slider.addEventListener('input', onSliderInput);

  const toggleMute = () => {
    silent = !silent;
    apply();
  };
  muteButton.addEventListener('click', toggleMute);

  const toggleVocals = () => {
    if (!stem) return;
    vocalsRemoved = !vocalsRemoved;
    apply();
    if (!vocalsRemoved) {
      stemStartPending = false;
      stem.pause();
      stem.playbackRate = video.playbackRate || 1;
    } else if (!video.paused) {
      syncAndPlayStem();
    } else if (stem.preload !== 'auto') {
      stem.preload = 'auto';
    }
    showVoiceButton();
  };
  voiceButton.addEventListener('click', toggleVocals);

  const movePill = (event: MouseEvent) => {
    pill.style.left = `${event.clientX}px`;
    pill.style.top = `${event.clientY}px`;
  };
  const onVoiceEnter = (event: MouseEvent) => {
    clearTimeout(pillHideTimer);
    cancelAnimationFrame(pillShowFrame);
    pill.textContent = pillText();
    pill.hidden = false;
    movePill(event);
    pillShowFrame = requestAnimationFrame(() => pill.classList.add('visible'));
  };
  const onVoiceLeave = () => {
    cancelAnimationFrame(pillShowFrame);
    pill.classList.remove('visible');
    clearTimeout(pillHideTimer);
    pillHideTimer = setTimeout(() => {
      if (!pill.classList.contains('visible')) pill.hidden = true;
    }, PILL_FADE_MS);
  };

  voiceButton.addEventListener('mouseenter', onVoiceEnter);
  voiceButton.addEventListener('mousemove', movePill);
  voiceButton.addEventListener('mouseleave', onVoiceLeave);

  const onVideoPlaying = () => {
    if (vocalsRemoved) syncAndPlayStem();
  };
  const onVideoStop = () => {
    stemStartPending = false;
    stem?.pause();
  };
  const onRateChange = () => {
    if (stem) stem.playbackRate = video.playbackRate || 1;
  };
  const onSeeking = () => {
    if (vocalsRemoved && stem && stem.readyState >= 1) {
      stem.playbackRate = video.playbackRate || 1;
      stem.currentTime = video.currentTime;
    }
  };

  video.addEventListener('playing', onVideoPlaying);
  for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
    video.addEventListener(type, onVideoStop);
  }
  video.addEventListener('ratechange', onRateChange);
  video.addEventListener('seeking', onSeeking);

  const syncFrames = followPlayback(video, () => {
    if (!vocalsRemoved || !stem || stemStartPending || video.paused || !video.duration || stem.readyState < 2) return;
    const now = performance.now();
    if (now - lastSyncCheck < SYNC_INTERVAL_MS) return;
    lastSyncCheck = now;
    const action = resolveStemSync(video.currentTime, stem.currentTime, video.playbackRate || 1);
    if (action.kind === 'seek') stem.currentTime = action.time;
    if (stem.playbackRate !== action.rate) stem.playbackRate = action.rate;
    if (stem.paused) stem.play().catch(console.warn);
  });

  apply();
  showVoiceButton();

  return {
    setStem(url) {
      disposeStem();
      stem = url ? new Audio(url) : null;
      if (stem) stem.preload = 'metadata';
      vocalsRemoved = false;
      apply();
      showVoiceButton();
    },
    toggleMute,
    toggleVocals,
    destroy() {
      syncFrames.stop();
      clearTimeout(pillHideTimer);
      cancelAnimationFrame(pillShowFrame);
      disposeStem();
      slider.removeEventListener('input', onSliderInput);
      muteButton.removeEventListener('click', toggleMute);
      voiceButton.removeEventListener('click', toggleVocals);
      voiceButton.removeEventListener('mouseenter', onVoiceEnter);
      voiceButton.removeEventListener('mousemove', movePill);
      voiceButton.removeEventListener('mouseleave', onVoiceLeave);
      video.removeEventListener('playing', onVideoPlaying);
      for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
        video.removeEventListener(type, onVideoStop);
      }
      video.removeEventListener('ratechange', onRateChange);
      video.removeEventListener('seeking', onSeeking);
    }
  };
}
