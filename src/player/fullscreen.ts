const FULLSCREEN_IDLE_MS = 2800;

export interface FullscreenController {
  toggle(): void;
  destroy(): void;
}

export function createFullscreenController(
  stageElement: HTMLElement,
  fullscreenButton: HTMLButtonElement,
  video: HTMLVideoElement
): FullscreenController {
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const toggle = () => {
    const action = document.fullscreenElement ? document.exitFullscreen() : stageElement.requestFullscreen();
    action.catch(console.warn);
  };

  const wakeControls = () => {
    clearTimeout(idleTimer);
    stageElement.classList.remove('fullscreen-idle');
    if (!document.fullscreenElement || video.paused) return;
    idleTimer = setTimeout(() => {
      if (document.fullscreenElement && !video.paused) {
        stageElement.classList.add('fullscreen-idle');
      }
    }, FULLSCREEN_IDLE_MS);
  };

  fullscreenButton.addEventListener('click', toggle);
  for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) {
    stageElement.addEventListener(type, wakeControls, { passive: true });
  }
  document.addEventListener('fullscreenchange', wakeControls);
  video.addEventListener('play', wakeControls);
  video.addEventListener('pause', wakeControls);

  return {
    toggle,
    destroy() {
      clearTimeout(idleTimer);
      stageElement.classList.remove('fullscreen-idle');
      fullscreenButton.removeEventListener('click', toggle);
      for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) {
        stageElement.removeEventListener(type, wakeControls);
      }
      document.removeEventListener('fullscreenchange', wakeControls);
      video.removeEventListener('play', wakeControls);
      video.removeEventListener('pause', wakeControls);
    }
  };
}
