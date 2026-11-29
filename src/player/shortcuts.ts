export interface ShortcutHandlers {
  ownsKey(event: KeyboardEvent): boolean;
  onTogglePlay(): void;
  onSeekBy(seconds: number): void;
  onToggleMute(): void;
  onToggleVocals(): void;
  onToggleFullscreen(): void;
  onStepTrack(direction: -1 | 1): void;
  onFocusSearch(): void;
}

const SEEK_STEP_SECONDS = 2;

export function bindTheaterShortcuts(handlers: ShortcutHandlers): () => void {
  const codeActions: Readonly<Record<string, () => void>> = {
    Space: handlers.onTogglePlay,
    KeyK: handlers.onTogglePlay,
    KeyJ: () => handlers.onSeekBy(-SEEK_STEP_SECONDS),
    KeyL: () => handlers.onSeekBy(SEEK_STEP_SECONDS),
    KeyM: handlers.onToggleMute,
    KeyV: handlers.onToggleVocals,
    KeyF: handlers.onToggleFullscreen
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (handlers.ownsKey(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.shiftKey) {
      if (event.code === 'KeyN') {
        event.preventDefault();
        handlers.onStepTrack(1);
      } else if (event.code === 'KeyP') {
        event.preventDefault();
        handlers.onStepTrack(-1);
      }
      return;
    }
    const action = event.key === '/' ? handlers.onFocusSearch : codeActions[event.code];
    if (!action) return;
    event.preventDefault();
    action();
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export { SEEK_STEP_SECONDS };
