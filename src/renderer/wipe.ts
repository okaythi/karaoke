import { isTimed } from '../core/parts';
import type { Verse } from '../domain/types';
import type { WipeTarget } from './types';

/** A word without an end time wipes over this long. */
export const UNTIMED_WORD_SECONDS = 1.2;

/** Wipe percentage of one word at `time` on an active line. */
export const wordProgress = (start: number, end: number, time: number): number => {
  const wordEnd = end > start ? end : start + UNTIMED_WORD_SECONDS;
  if (time <= start) return 0;
  if (time >= wordEnd) return 100;
  return ((time - start) / (wordEnd - start)) * 100;
};

/** Effective `[start, end]` window for a piece referencing `word` with an optional `[s0, s1]` slice. */
export const pieceTiming = (start: number, end: number, slice?: [number, number]): [number, number] => {
  if (!slice || end <= start) return [start, end];
  const span = end - start;
  return [start + span * slice[0], start + span * slice[1]];
};

export interface WipeStateOptions {
  isActive: boolean;
  isPast: boolean;
}

/** Updates `--wipe-progress` only on DOM elements whose wipe percentage actually changed. */
export function applyWipeTargets(
  verse: Verse,
  targets: readonly WipeTarget[],
  written: number[],
  time: number,
  { isActive, isPast }: WipeStateOptions
): void {
  targets.forEach((target, index) => {
    const word = verse.words[target.wordIndex];
    if (!word || !target.elements.length) return;
    const [start, end] = pieceTiming(word.start, word.end, target.slice);
    const progress = !isTimed(word)
      ? 0
      : isPast || (time >= end && end > start)
        ? 100
        : isActive
          ? wordProgress(start, end, time)
          : 0;
    if (written[index] === progress) return;
    written[index] = progress;
    const value = `${progress}%`;
    for (const el of target.elements) {
      el.style.setProperty('--wipe-progress', value);
    }
  });
}
