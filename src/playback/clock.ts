import { followPlayback } from './frames';

export type ClockSubscriber = (mediaTime: number) => void;

export interface PlaybackClock {
  /** Current offset-adjusted playback timestamp in seconds. */
  now(): number;
  setOffset(offset: number): void;
  getOffset(): number;
  subscribe(listener: ClockSubscriber): () => void;
  /** Forces an immediate broadcast to all subscribers even when media time has not advanced. */
  redraw(): void;
  destroy(): void;
}

/**
 * Shared frame-accurate playback clock over an `HTMLMediaElement`.
 * Owns `globalOffset` in one place and drives any number of synchronized views
 * (lyrics, score, studio playhead, stem drift check) from a single rAF loop.
 */
export function createPlaybackClock(media: HTMLMediaElement, initialOffset = 0): PlaybackClock {
  let offset = initialOffset;
  const subscribers = new Set<ClockSubscriber>();

  const now = () => media.currentTime - offset;

  const notify = () => {
    const time = now();
    for (const listener of subscribers) {
      listener(time);
    }
  };

  const frames = followPlayback(media, notify);

  return {
    now,
    setOffset(nextOffset: number) {
      if (offset === nextOffset) return;
      offset = nextOffset;
      notify();
    },
    getOffset: () => offset,
    subscribe(listener: ClockSubscriber) {
      subscribers.add(listener);
      listener(now());
      return () => {
        subscribers.delete(listener);
      };
    },
    redraw: () => frames.draw(),
    destroy() {
      subscribers.clear();
      frames.stop();
    }
  };
}
