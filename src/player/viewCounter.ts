import { reportView } from './api';
import type { Identity } from './identity';

/** A song counts as viewed once it has actually played for this long; paused or buffering time does not count. */
const VIEW_THRESHOLD_MS = 5470;

export interface ViewCounter {
  watch(videoKey: string): void;
  destroy(): void;
}

/** Reports one view per selection of a song, after the listener has genuinely played it. */
export function createViewCounter(video: HTMLVideoElement, identity: Identity): ViewCounter {
  let videoKey: string | null = null;
  let counted = false;
  let playedMs = 0;
  let playingSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopClock = () => {
    clearTimeout(timer);
    timer = undefined;
    playingSince = null;
  };

  const onPlaying = () => {
    if (counted || !videoKey || playingSince !== null) return;
    const key = videoKey;
    clearTimeout(timer);
    playingSince = performance.now();
    timer = setTimeout(
      async () => {
        if (counted || videoKey !== key) return;
        counted = true;
        stopClock();
        await reportView(key, await identity.now());
      },
      Math.max(0, VIEW_THRESHOLD_MS - playedMs)
    );
  };

  const onStop = () => {
    if (counted) return;
    if (playingSince !== null) playedMs += performance.now() - playingSince;
    stopClock();
  };

  video.addEventListener('playing', onPlaying);
  for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
    video.addEventListener(type, onStop);
  }

  return {
    watch(key) {
      stopClock();
      videoKey = key;
      counted = false;
      playedMs = 0;
    },
    destroy() {
      stopClock();
      video.removeEventListener('playing', onPlaying);
      for (const type of ['pause', 'waiting', 'stalled', 'ended', 'error'] as const) {
        video.removeEventListener(type, onStop);
      }
    }
  };
}
