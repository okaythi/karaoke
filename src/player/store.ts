import { MUSIC_VISITOR_HOSTNAME, MUSIC_VISITOR_STORAGE_KEY } from '../config/site';
import type { SongCatalogItem } from '../domain/types';

export interface TheaterState {
  readonly activeSong: SongCatalogItem | null;
  readonly romajiEnabled: boolean;
  readonly romajiAvailable: boolean;
  readonly glossEnabled: boolean;
  readonly glossAvailable: boolean;
  readonly subtitlesVisible: boolean;
  readonly isMusicVisitor: boolean;
}

export type TheaterListener = (state: TheaterState, prev: TheaterState) => void;

export interface TheaterStore {
  getState(): TheaterState;
  update(patch: Partial<TheaterState>): void;
  subscribe(listener: TheaterListener): () => void;
}

export function detectMusicVisitor(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('music-visitor')) {
    return true;
  }
  if (typeof location !== 'undefined' && location.hostname === MUSIC_VISITOR_HOSTNAME) {
    return true;
  }
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(MUSIC_VISITOR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function createTheaterStore(initial?: Partial<TheaterState>): TheaterStore {
  let state: TheaterState = {
    activeSong: null,
    romajiEnabled: false,
    romajiAvailable: false,
    glossEnabled: false,
    glossAvailable: false,
    subtitlesVisible: true,
    isMusicVisitor: detectMusicVisitor(),
    ...initial
  };

  const listeners = new Set<TheaterListener>();

  return {
    getState: () => state,
    update(patch) {
      const next: TheaterState = { ...state, ...patch };
      const changed = (Object.keys(patch) as (keyof TheaterState)[]).some(key => state[key] !== next[key]);
      if (!changed) return;
      const prev = state;
      state = next;
      for (const listener of listeners) {
        listener(state, prev);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}
