import type { VoiceTrack } from '../domain/types';
import { followPlayback } from '../playback/frames';
import { byId, type TheaterDeckDom } from './dom';

export interface AudioMix {
  /** The instrumental stem for the new song, or none. Vocals come back on. */
  setStem(url: string | null): void;
  /** Isolated per-singer voice tracks for the new song. Resets to default (both/all voices). */
  setVoiceTracks(tracks: readonly VoiceTrack[]): void;
  /** Active isolated voice track id, or null when playing the default full mix. */
  getActiveVoice(): string | null;
  /** Selects a specific voice track id, or null for the default full mix. */
  selectVoice(id: string | null): void;
  /** Cycles through default (both) -> voice 1 -> voice 2 -> ... -> default. */
  cycleVoice(): void;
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

/** Pure cycle helper: default (null = both) -> track[0] -> track[1] -> ... -> default (null). */
export function nextVoiceId(tracks: readonly Pick<VoiceTrack, 'id'>[], currentId: string | null): string | null {
  if (tracks.length === 0) return null;
  if (currentId === null) return tracks[0].id;
  const index = tracks.findIndex(track => track.id === currentId);
  if (index < 0 || index >= tracks.length - 1) return null;
  return tracks[index + 1].id;
}

/** CSS background for the voice indicator dot: split colors for Both, solid accent when soloed. */
export function buildVoiceDotBackground(
  tracks: readonly Pick<VoiceTrack, 'color'>[],
  activeTrack: Pick<VoiceTrack, 'color'> | null
): string {
  if (activeTrack) return activeTrack.color ?? 'var(--accent-brass)';
  const colors = tracks.map(track => track.color ?? '#deb668');
  if (colors.length === 0) return 'var(--accent-brass)';
  if (colors.length === 1) return colors[0];
  const stops = colors.map((color, index) => {
    const start = Math.round((index / colors.length) * 100);
    const end = Math.round(((index + 1) / colors.length) * 100);
    return `${color} ${start}% ${end}%`;
  });
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

export interface AudioMixDom {
  deck?: Pick<
    TheaterDeckDom,
    'volumeSlider' | 'muteButton' | 'voiceButton' | 'voiceSelectButton' | 'voiceSelectDot' | 'voiceSelectLabel'
  >;
  voicePill?: HTMLElement;
  onVoiceChange?: (voiceId: string | null) => void;
  createAudio?: (url: string) => HTMLAudioElement;
}

interface ActiveStemRef {
  audio: HTMLAudioElement;
  offset: number;
}

/**
 * Volume, mute, vocal removal, and per-voice track switching. Whenever an
 * alternate stem (instrumental or isolated voice) is active, the video stays
 * muted as the master clock while the stem plays in step with it.
 */
export function createAudioMix(video: HTMLVideoElement, dom?: AudioMixDom): AudioMix {
  const slider = dom?.deck?.volumeSlider ?? byId<HTMLInputElement>('deck-volume-slider');
  const muteButton = dom?.deck?.muteButton ?? byId<HTMLButtonElement>('deck-vol-btn');
  const voiceButton = dom?.deck?.voiceButton ?? byId<HTMLButtonElement>('deck-voice-btn');
  const voiceSelectButton = dom?.deck?.voiceSelectButton ?? byId<HTMLButtonElement>('deck-voice-select-btn');
  const voiceSelectDot = dom?.deck?.voiceSelectDot ?? byId('deck-voice-select-dot');
  const voiceSelectLabel = dom?.deck?.voiceSelectLabel ?? byId('deck-voice-select-label');
  const pill = dom?.voicePill ?? byId('voice-pointer-pill');
  const makeAudio = dom?.createAudio ?? ((url: string) => new Audio(url));

  let volume = parseFloat(slider.value);
  let silent = false;
  let instrumentalStem: HTMLAudioElement | null = null;
  let vocalsRemoved = false;
  let voiceTracks: VoiceTrack[] = [];
  const voiceAudios = new Map<string, HTMLAudioElement>();
  let activeVoiceId: string | null = null;
  let pendingStartAudio: HTMLAudioElement | null = null;
  let hoveredPill: 'vocals' | 'voice' | null = null;
  let pillHideTimer: ReturnType<typeof setTimeout> | undefined;
  let pillShowFrame = 0;
  let lastSyncCheck = 0;

  const disposeAudio = (audio: HTMLAudioElement) => {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };

  const disposeInstrumentalStem = () => {
    if (!instrumentalStem) return;
    if (pendingStartAudio === instrumentalStem) pendingStartAudio = null;
    disposeAudio(instrumentalStem);
    instrumentalStem = null;
  };

  const disposeVoiceAudios = () => {
    for (const audio of voiceAudios.values()) {
      if (pendingStartAudio === audio) pendingStartAudio = null;
      disposeAudio(audio);
    }
    voiceAudios.clear();
  };

  const findActiveVoiceTrack = (): VoiceTrack | null =>
    activeVoiceId ? (voiceTracks.find(track => track.id === activeVoiceId) ?? null) : null;

  const ensureVoiceAudio = (track: VoiceTrack): HTMLAudioElement => {
    let audio = voiceAudios.get(track.id);
    if (!audio) {
      audio = makeAudio(track.url);
      audio.preload = 'auto';
      audio.volume = volume;
      audio.muted = true;
      voiceAudios.set(track.id, audio);
    }
    return audio;
  };

  const activeStem = (): ActiveStemRef | null => {
    if (vocalsRemoved && instrumentalStem) {
      return { audio: instrumentalStem, offset: 0 };
    }
    const track = findActiveVoiceTrack();
    if (!track) return null;
    const audio = voiceAudios.get(track.id);
    if (!audio) return null;
    return { audio, offset: track.offset ?? 0 };
  };

  const hidePillImmediate = () => {
    clearTimeout(pillHideTimer);
    cancelAnimationFrame(pillShowFrame);
    pill.classList.remove('visible');
    pill.hidden = true;
    hoveredPill = null;
  };

  const vocalsPillText = () => (vocalsRemoved ? 'Restore Vocals' : 'Remove Vocals');

  const voiceSelectPillText = (): string => {
    const active = findActiveVoiceTrack();
    const nextId = nextVoiceId(voiceTracks, activeVoiceId);
    const nextTrack = nextId ? (voiceTracks.find(track => track.id === nextId) ?? null) : null;
    if (!active) {
      return nextTrack ? `Both Voices · Next: ${nextTrack.label}` : 'Both Voices';
    }
    return nextTrack ? `${active.label} · Next: ${nextTrack.label}` : `${active.label} · Next: Both Voices`;
  };

  const apply = () => {
    const active = activeStem();
    if (!silent) {
      video.volume = volume;
      if (instrumentalStem) instrumentalStem.volume = volume;
      for (const audio of voiceAudios.values()) audio.volume = volume;
    }
    video.muted = Boolean(active) || silent;
    if (instrumentalStem) {
      instrumentalStem.muted = active?.audio !== instrumentalStem || silent;
    }
    for (const audio of voiceAudios.values()) {
      audio.muted = active?.audio !== audio || silent;
    }
    slider.value = String(silent ? 0 : volume);
    muteButton.dataset.level = silent ? 'muted' : volume < 0.5 ? 'low' : 'high';
  };

  const pauseInactiveStems = () => {
    const current = activeStem()?.audio ?? null;
    const rate = video.playbackRate || 1;
    if (instrumentalStem && instrumentalStem !== current) {
      instrumentalStem.pause();
      instrumentalStem.playbackRate = rate;
    }
    for (const audio of voiceAudios.values()) {
      if (audio !== current) {
        audio.pause();
        audio.playbackRate = rate;
      }
    }
    if (pendingStartAudio && pendingStartAudio !== current) {
      pendingStartAudio = null;
    }
  };

  const showVoiceButton = () => {
    voiceButton.hidden = !instrumentalStem;
    voiceButton.classList.toggle('karaoke-active', vocalsRemoved);
    voiceButton.setAttribute('aria-pressed', String(vocalsRemoved));
    if (hoveredPill === 'vocals') {
      if (!instrumentalStem) hidePillImmediate();
      else pill.textContent = vocalsPillText();
    }
  };

  const showVoiceSelectButton = () => {
    const hasVoices = voiceTracks.length > 0;
    voiceSelectButton.hidden = !hasVoices;
    if (!hasVoices) {
      voiceSelectButton.classList.remove('active');
      voiceSelectButton.setAttribute('aria-pressed', 'false');
      voiceSelectButton.style.removeProperty('--voice-accent');
      voiceSelectDot.style.removeProperty('--voice-dot-bg');
      if (hoveredPill === 'voice') hidePillImmediate();
      return;
    }

    const active = findActiveVoiceTrack();
    const isIsolated = Boolean(active);
    voiceSelectLabel.textContent = active ? active.shortLabel : 'BOTH';
    voiceSelectButton.classList.toggle('active', isIsolated);
    voiceSelectButton.setAttribute('aria-pressed', String(isIsolated));
    voiceSelectButton.dataset.voice = active ? active.id : 'both';
    voiceSelectButton.setAttribute('aria-label', `Voice: ${voiceSelectPillText()}`);
    voiceSelectDot.style.setProperty('--voice-dot-bg', buildVoiceDotBackground(voiceTracks, active));
    if (active?.color) {
      voiceSelectButton.style.setProperty('--voice-accent', active.color);
    } else {
      voiceSelectButton.style.removeProperty('--voice-accent');
    }
    if (hoveredPill === 'voice') {
      pill.textContent = voiceSelectPillText();
    }
  };

  const syncAndPlayActiveStem = () => {
    const active = activeStem();
    if (!active || video.paused) return;
    const { audio } = active;
    if (audio.preload !== 'auto') audio.preload = 'auto';

    const startAligned = () => {
      const current = activeStem();
      if (!current || current.audio !== audio || video.paused) return;
      if (pendingStartAudio === audio) pendingStartAudio = null;
      audio.playbackRate = video.playbackRate || 1;
      audio.currentTime = Math.max(0, video.currentTime + current.offset);
      if (audio.paused) {
        audio.play().catch(error => console.warn('Stem playback was prevented:', error));
      }
    };

    if (audio.readyState >= 2) {
      startAligned();
      return;
    }
    if (pendingStartAudio === audio) return;
    pendingStartAudio = audio;
    audio.addEventListener(
      'loadeddata',
      () => {
        if (activeStem()?.audio === audio) startAligned();
      },
      { once: true }
    );
    audio.addEventListener(
      'error',
      () => {
        if (pendingStartAudio === audio) pendingStartAudio = null;
      },
      { once: true }
    );
    audio.load();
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

  const selectVoice = (id: string | null) => {
    if (id !== null && !voiceTracks.some(track => track.id === id)) return;
    const prevVoiceId = activeVoiceId;
    activeVoiceId = id;
    if (id !== null) {
      vocalsRemoved = false;
      const track = findActiveVoiceTrack();
      if (track) ensureVoiceAudio(track);
    }
    apply();
    pauseInactiveStems();
    const active = activeStem();
    if (active && !video.paused) {
      syncAndPlayActiveStem();
    }
    showVoiceButton();
    showVoiceSelectButton();
    if (prevVoiceId !== activeVoiceId) {
      dom?.onVoiceChange?.(activeVoiceId);
    }
  };

  const cycleVoice = () => {
    if (voiceTracks.length === 0) return;
    selectVoice(nextVoiceId(voiceTracks, activeVoiceId));
  };

  const toggleVocals = () => {
    if (!instrumentalStem) {
      if (voiceTracks.length > 0) cycleVoice();
      return;
    }
    const prevVoiceId = activeVoiceId;
    vocalsRemoved = !vocalsRemoved;
    if (vocalsRemoved) activeVoiceId = null;
    apply();
    pauseInactiveStems();
    if (vocalsRemoved) {
      if (!video.paused) syncAndPlayActiveStem();
      else if (instrumentalStem.preload !== 'auto') instrumentalStem.preload = 'auto';
    }
    showVoiceButton();
    showVoiceSelectButton();
    if (prevVoiceId !== activeVoiceId) {
      dom?.onVoiceChange?.(activeVoiceId);
    }
  };
  voiceButton.addEventListener('click', toggleVocals);
  voiceSelectButton.addEventListener('click', cycleVoice);

  const movePill = (event: MouseEvent) => {
    pill.style.left = `${event.clientX}px`;
    pill.style.top = `${event.clientY}px`;
  };
  const showPill = (source: 'vocals' | 'voice', event: MouseEvent) => {
    hoveredPill = source;
    clearTimeout(pillHideTimer);
    cancelAnimationFrame(pillShowFrame);
    pill.textContent = source === 'vocals' ? vocalsPillText() : voiceSelectPillText();
    pill.hidden = false;
    movePill(event);
    pillShowFrame = requestAnimationFrame(() => pill.classList.add('visible'));
  };
  const onVocalsEnter = (event: MouseEvent) => showPill('vocals', event);
  const onVoiceSelectEnter = (event: MouseEvent) => showPill('voice', event);
  const onPillLeave = () => {
    hoveredPill = null;
    cancelAnimationFrame(pillShowFrame);
    pill.classList.remove('visible');
    clearTimeout(pillHideTimer);
    pillHideTimer = setTimeout(() => {
      if (!pill.classList.contains('visible')) pill.hidden = true;
    }, PILL_FADE_MS);
  };

  voiceButton.addEventListener('mouseenter', onVocalsEnter);
  voiceButton.addEventListener('mousemove', movePill);
  voiceButton.addEventListener('mouseleave', onPillLeave);
  voiceSelectButton.addEventListener('mouseenter', onVoiceSelectEnter);
  voiceSelectButton.addEventListener('mousemove', movePill);
  voiceSelectButton.addEventListener('mouseleave', onPillLeave);

  const onVideoPlaying = () => {
    if (activeStem()) syncAndPlayActiveStem();
  };
  const onVideoStop = () => {
    pendingStartAudio = null;
    instrumentalStem?.pause();
    for (const audio of voiceAudios.values()) audio.pause();
  };
  const onRateChange = () => {
    const rate = video.playbackRate || 1;
    if (instrumentalStem) instrumentalStem.playbackRate = rate;
    for (const audio of voiceAudios.values()) audio.playbackRate = rate;
  };
  const onSeeking = () => {
    const active = activeStem();
    if (active && active.audio.readyState >= 1) {
      active.audio.playbackRate = video.playbackRate || 1;
      active.audio.currentTime = Math.max(0, video.currentTime + active.offset);
    }
  };

  video.addEventListener('playing', onVideoPlaying);
  for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
    video.addEventListener(type, onVideoStop);
  }
  video.addEventListener('ratechange', onRateChange);
  video.addEventListener('seeking', onSeeking);

  const syncFrames = followPlayback(video, () => {
    const active = activeStem();
    if (!active || pendingStartAudio === active.audio || video.paused || !video.duration || active.audio.readyState < 2) {
      return;
    }
    const now = performance.now();
    if (now - lastSyncCheck < SYNC_INTERVAL_MS) return;
    lastSyncCheck = now;
    const targetTime = Math.max(0, video.currentTime + active.offset);
    const action = resolveStemSync(targetTime, active.audio.currentTime, video.playbackRate || 1);
    if (action.kind === 'seek') active.audio.currentTime = action.time;
    if (active.audio.playbackRate !== action.rate) active.audio.playbackRate = action.rate;
    if (active.audio.paused) active.audio.play().catch(console.warn);
  });

  apply();
  showVoiceButton();
  showVoiceSelectButton();

  return {
    setStem(url) {
      disposeInstrumentalStem();
      instrumentalStem = url ? makeAudio(url) : null;
      if (instrumentalStem) instrumentalStem.preload = 'metadata';
      vocalsRemoved = false;
      apply();
      showVoiceButton();
    },
    setVoiceTracks(tracks) {
      disposeVoiceAudios();
      voiceTracks = [...tracks];
      const prevVoiceId = activeVoiceId;
      activeVoiceId = null;
      apply();
      showVoiceSelectButton();
      if (prevVoiceId !== null) {
        dom?.onVoiceChange?.(null);
      }
    },
    getActiveVoice() {
      return activeVoiceId;
    },
    selectVoice,
    cycleVoice,
    toggleMute,
    toggleVocals,
    destroy() {
      syncFrames.stop();
      clearTimeout(pillHideTimer);
      cancelAnimationFrame(pillShowFrame);
      disposeInstrumentalStem();
      disposeVoiceAudios();
      slider.removeEventListener('input', onSliderInput);
      muteButton.removeEventListener('click', toggleMute);
      voiceButton.removeEventListener('click', toggleVocals);
      voiceSelectButton.removeEventListener('click', cycleVoice);
      voiceButton.removeEventListener('mouseenter', onVocalsEnter);
      voiceButton.removeEventListener('mousemove', movePill);
      voiceButton.removeEventListener('mouseleave', onPillLeave);
      voiceSelectButton.removeEventListener('mouseenter', onVoiceSelectEnter);
      voiceSelectButton.removeEventListener('mousemove', movePill);
      voiceSelectButton.removeEventListener('mouseleave', onPillLeave);
      video.removeEventListener('playing', onVideoPlaying);
      for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
        video.removeEventListener(type, onVideoStop);
      }
      video.removeEventListener('ratechange', onRateChange);
      video.removeEventListener('seeking', onSeeking);
    }
  };
}
