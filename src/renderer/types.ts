import type { LyricPart, Verse } from '../domain/types';
import type { PlaybackClock } from '../playback/clock';

export type LineMode = 'dual' | 'single';

export interface RenderEngineOptions {
  videoElement: HTMLVideoElement;
  containerElement: HTMLElement;
  topLineElement: HTMLElement;
  bottomLineElement: HTMLElement;
  lyricsData?: Verse[];
  parts?: LyricPart[];
  language?: string;
  globalOffset?: number;
  /** Optional shared playback clock; when omitted, the renderer manages its own frame loop. */
  clock?: PlaybackClock;
  /** A compact lyric lane alongside an instrumental score. */
  lineMode?: LineMode;
  /** Places the rightmost singer in the top video bar and leftmost singer in the bottom video bar. */
  letterboxBars?: boolean;
  /** Displays romanized words on the main baseline with the Japanese words aligned above each word. */
  romajiMode?: boolean;
  /** Displays concise interlinear word glosses directly underneath each word or word group. */
  glossMode?: boolean;
  /** Isolates visual emphasis to one singer part id when an individual voice track is active. */
  activeVoice?: string | null;
}

export interface RenderEngineController {
  destroy: () => void;
  setLineMode: (mode: LineMode) => void;
  setRomajiMode: (enabled: boolean) => void;
  setGlossMode: (enabled: boolean) => void;
  setActiveVoice: (partId: string | null) => void;
  /** Redraw changed timestamps without remounting the lyric renderer. */
  refreshTimings: () => void;
}

/** One timed wipe unit mapped to a `Verse.words` entry (and optional sub-slice) plus its DOM spans. */
export interface WipeTarget {
  wordIndex: number;
  slice?: [number, number];
  elements: HTMLElement[];
}
