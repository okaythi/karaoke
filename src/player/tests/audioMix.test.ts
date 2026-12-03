import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VoiceTrack } from '../../domain/types';
import { buildVoiceDotBackground, createAudioMix, nextVoiceId, resolveStemSync } from '../audioMix';

test('resolveStemSync keeps exact base rate within 15ms tolerance', () => {
  assert.deepEqual(resolveStemSync(10.0, 10.008, 1), { kind: 'in-sync', rate: 1 });
  assert.deepEqual(resolveStemSync(10.0, 9.99, 1.25), { kind: 'in-sync', rate: 1.25 });
});

test('resolveStemSync gently nudges playbackRate for moderate drift without hard seeking', () => {
  const behind = resolveStemSync(10.06, 10.0, 1);
  assert.equal(behind.kind, 'nudge');
  assert.ok(behind.rate > 1 && behind.rate <= 1.025);

  const ahead = resolveStemSync(10.0, 10.06, 1);
  assert.equal(ahead.kind, 'nudge');
  assert.ok(ahead.rate < 1 && ahead.rate >= 0.975);
});

test('resolveStemSync falls back to a hard seek when drift is 160ms or more', () => {
  assert.deepEqual(resolveStemSync(24.5, 24.1, 1), {
    kind: 'seek',
    time: 24.5,
    rate: 1
  });
});

test('nextVoiceId cycles default (null) -> each voice in order -> default (null)', () => {
  const tracks = [{ id: 'lucia' }, { id: 'lukia' }];
  assert.equal(nextVoiceId(tracks, null), 'lucia');
  assert.equal(nextVoiceId(tracks, 'lucia'), 'lukia');
  assert.equal(nextVoiceId(tracks, 'lukia'), null);
  assert.equal(nextVoiceId(tracks, 'unknown'), null);
  assert.equal(nextVoiceId([], null), null);
});

test('buildVoiceDotBackground splits colors for Both and uses solid accent when soloed', () => {
  const tracks = [{ color: '#edd18e' }, { color: '#8fd5f4' }];
  assert.equal(
    buildVoiceDotBackground(tracks, null),
    'linear-gradient(to bottom, #edd18e 0% 50%, #8fd5f4 50% 100%)'
  );
  assert.equal(buildVoiceDotBackground(tracks, tracks[0]), '#edd18e');
  assert.equal(buildVoiceDotBackground(tracks, tracks[1]), '#8fd5f4');
});

type Listener = (event?: unknown) => void;

class MockElement {
  hidden = false;
  value = '0.7';
  textContent = '';
  dataset: Record<string, string> = {};
  private attrs = new Map<string, string>();
  private classes = new Set<string>();
  private listeners = new Map<string, Set<Listener>>();
  private styleProps = new Map<string, string>();
  style = {
    left: '',
    top: '',
    setProperty: (name: string, value: string) => {
      this.styleProps.set(name, value);
    },
    removeProperty: (name: string) => {
      this.styleProps.delete(name);
    },
    getPropertyValue: (name: string) => this.styleProps.get(name) ?? ''
  };
  classList = {
    add: (...names: string[]) => names.forEach(name => this.classes.add(name)),
    remove: (...names: string[]) => names.forEach(name => this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, force?: boolean) => {
      const next = force === undefined ? !this.classes.has(name) : force;
      if (next) this.classes.add(name);
      else this.classes.delete(name);
      return next;
    }
  };
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  addEventListener(type: string, listener: Listener, options?: { once?: boolean }) {
    const wrapped: Listener = options?.once
      ? event => {
          this.removeEventListener(type, wrapped);
          listener(event);
        }
      : listener;
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(wrapped);
  }
  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string, event?: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

class MockMedia extends MockElement {
  src: string;
  volume = 1;
  muted = false;
  paused = true;
  currentTime = 0;
  duration = 225;
  playbackRate = 1;
  readyState = 4;
  preload = 'metadata';
  playCount = 0;
  pauseCount = 0;
  constructor(src = '') {
    super();
    this.src = src;
  }
  async play() {
    this.paused = false;
    this.playCount++;
  }
  pause() {
    this.paused = true;
    this.pauseCount++;
  }
  load() {
    // no-op
  }
  override removeAttribute(name: string) {
    super.removeAttribute(name);
    if (name === 'src') this.src = '';
  }
}

test('createAudioMix defaults to Both and cycles Lucia -> Lukia -> Both with synced audio and UI state', () => {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    const video = new MockMedia('https://cdn.sudothy.me/both.mp4');
    video.paused = false;
    video.currentTime = 42.5;

    const slider = new MockElement();
    const muteButton = new MockElement();
    const voiceButton = new MockElement();
    const voiceSelectButton = new MockElement();
    const voiceSelectDot = new MockElement();
    const voiceSelectLabel = new MockElement();
    const voicePill = new MockElement();

    const createdAudios: MockMedia[] = [];
    const voiceEvents: Array<string | null> = [];

    const mix = createAudioMix(video as unknown as HTMLVideoElement, {
      deck: {
        volumeSlider: slider as unknown as HTMLInputElement,
        muteButton: muteButton as unknown as HTMLButtonElement,
        voiceButton: voiceButton as unknown as HTMLButtonElement,
        voiceSelectButton: voiceSelectButton as unknown as HTMLButtonElement,
        voiceSelectDot: voiceSelectDot as unknown as HTMLElement,
        voiceSelectLabel: voiceSelectLabel as unknown as HTMLElement
      },
      voicePill: voicePill as unknown as HTMLElement,
      onVoiceChange: id => voiceEvents.push(id),
      createAudio: url => {
        const audio = new MockMedia(url);
        createdAudios.push(audio);
        return audio as unknown as HTMLAudioElement;
      }
    });

    const tracks: VoiceTrack[] = [
      {
        id: 'lucia',
        label: 'Lucia（上）',
        shortLabel: 'LUCIA 上',
        file: '傘村トータ - 小説 夏と罰 (Lucia).m4a',
        url: 'https://cdn.sudothy.me/lucia.m4a',
        color: '#edd18e'
      },
      {
        id: 'lukia',
        label: 'Lukia（下）',
        shortLabel: 'LUKIA 下',
        file: '傘村トータ - 小説 夏と罰 (Lukia).m4a',
        url: 'https://cdn.sudothy.me/lukia.m4a',
        color: '#8fd5f4'
      }
    ];

    // Before voice tracks are attached, the selector button stays hidden.
    assert.equal(voiceSelectButton.hidden, true);

    // Attach voice tracks: default is Both (video audio plays, no stems downloaded yet).
    mix.setVoiceTracks(tracks);
    assert.equal(voiceSelectButton.hidden, false);
    assert.equal(mix.getActiveVoice(), null);
    assert.equal(video.muted, false);
    assert.equal(voiceSelectLabel.textContent, 'BOTH');
    assert.equal(voiceSelectButton.getAttribute('aria-pressed'), 'false');
    assert.equal(createdAudios.length, 0);

    // Click 1 -> Lucia (上)
    voiceSelectButton.dispatch('click');
    assert.equal(mix.getActiveVoice(), 'lucia');
    assert.equal(video.muted, true);
    assert.equal(createdAudios.length, 1);
    const luciaAudio = createdAudios[0];
    assert.equal(luciaAudio.src, 'https://cdn.sudothy.me/lucia.m4a');
    assert.equal(luciaAudio.muted, false);
    assert.equal(luciaAudio.paused, false);
    assert.equal(luciaAudio.currentTime, 42.5);
    assert.equal(voiceSelectLabel.textContent, 'LUCIA 上');
    assert.equal(voiceSelectButton.classList.contains('active'), true);
    assert.equal(voiceSelectButton.style.getPropertyValue('--voice-accent'), '#edd18e');

    // Mute propagates to the active isolated voice stem
    mix.toggleMute();
    assert.equal(luciaAudio.muted, true);
    assert.equal(video.muted, true);
    mix.toggleMute();
    assert.equal(luciaAudio.muted, false);
    assert.equal(video.muted, true);

    // Click 2 -> Lukia (下)
    video.currentTime = 55.25;
    voiceSelectButton.dispatch('click');
    assert.equal(mix.getActiveVoice(), 'lukia');
    assert.equal(luciaAudio.paused, true);
    assert.equal(luciaAudio.muted, true);
    assert.equal(createdAudios.length, 2);
    const lukiaAudio = createdAudios[1];
    assert.equal(lukiaAudio.src, 'https://cdn.sudothy.me/lukia.m4a');
    assert.equal(lukiaAudio.muted, false);
    assert.equal(lukiaAudio.paused, false);
    assert.equal(lukiaAudio.currentTime, 55.25);
    assert.equal(voiceSelectLabel.textContent, 'LUKIA 下');
    assert.equal(voiceSelectButton.style.getPropertyValue('--voice-accent'), '#8fd5f4');

    // Click 3 -> Back to Both (default)
    voiceSelectButton.dispatch('click');
    assert.equal(mix.getActiveVoice(), null);
    assert.equal(lukiaAudio.paused, true);
    assert.equal(lukiaAudio.muted, true);
    assert.equal(video.muted, false);
    assert.equal(voiceSelectLabel.textContent, 'BOTH');
    assert.equal(voiceSelectButton.classList.contains('active'), false);

    // Pressing V (toggleVocals) cycles voice tracks when there is no instrumental stem
    mix.toggleVocals();
    assert.equal(mix.getActiveVoice(), 'lucia');

    // Switching to another song clears voice tracks, hides button, and resets to Both
    mix.setVoiceTracks([]);
    assert.equal(mix.getActiveVoice(), null);
    assert.equal(voiceSelectButton.hidden, true);
    assert.equal(luciaAudio.src, '');
    assert.equal(lukiaAudio.src, '');
    assert.deepEqual(voiceEvents, ['lucia', 'lukia', null, 'lucia', null]);

    mix.destroy();
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});
