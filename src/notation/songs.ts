import type { LayoutSettings } from './layout/settings';
import { decodeScore } from './model/codec';
import type { Score } from './model/types';
import { clockFrom } from './playback/clock';
import type { NoteTiming, TimingMap } from './playback/timing';
import type { StyleSheet } from './style/style';

export interface SongScore {
  readonly id: string;
  readonly score: Score;
  readonly timing: TimingMap;
  readonly style?: StyleSheet;
  readonly layout?: Partial<LayoutSettings>;
}

export interface RawTimingFile {
  readonly notes: Readonly<Record<string, { start: number; glideEnd: number; soundingEnd: number }>>;
  readonly beats: readonly { position: number; time: number }[];
}

/** Pure decoder converting raw score, timing, style, and layout JSON into an engraved-ready `SongScore`. */
export function decodeSongScoreBundle(
  id: string,
  scoreJson: unknown,
  timingJson: unknown,
  style?: unknown,
  song?: unknown
): SongScore {
  const timing = timingJson as RawTimingFile;
  const clock = clockFrom(timing.beats);
  const notes = new Map<string, NoteTiming>(Object.entries(timing.notes));
  const layout = (song as { layout?: Partial<LayoutSettings> } | undefined)?.layout;
  return {
    id,
    score: decodeScore(scoreJson),
    timing: { notes, timeAt: position => clock.timeAt(position) },
    ...(style ? { style: style as StyleSheet } : {}),
    ...(layout ? { layout } : {})
  };
}
