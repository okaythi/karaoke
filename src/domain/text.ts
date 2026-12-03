import type { Verse } from './types';

/** Kana, kanji and CJK punctuation, including full-width forms. */
const CJK_PATTERN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;
/** Kana and kanji only: the characters that mark a title or name as Japanese. */
const JAPANESE_LETTERS_PATTERN = /[\u3040-\u30ff\u3400-\u9fff]/u;
/** Hiragana and katakana: scripts unique to Japanese lyric text. */
const KANA_PATTERN = /[\u3040-\u30ff]/u;
/** Unicode combining diacritical marks stripped during Latin slugification and search folding. */
const COMBINING_MARKS_PATTERN = /[\u0300-\u036f]/g;
/** Valid song ID: single path-safe segment of letters, numbers, combining marks, underscores, or hyphens. */
const SONG_ID_PATTERN = /^[\p{L}\p{N}\p{M}_-]+$/u;

export function normalizeText(value: string): string {
  return value ? value.normalize('NFC').trim() : '';
}

export function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(COMBINING_MARKS_PATTERN, '');
}

export function hasCjk(text: string): boolean {
  return CJK_PATTERN.test(text);
}

export function hasJapaneseLetters(text: string): boolean {
  return JAPANESE_LETTERS_PATTERN.test(text);
}

/**
 * Identifies Japanese lyric sets via explicit `ja` metadata or kana/furigana/romaji
 * presence across verses (ignoring isolated non-Japanese intro samples).
 */
export function isJapaneseLyrics(verses: readonly Pick<Verse, 'words' | 'romaji'>[], language?: string): boolean {
  if (language?.toLowerCase() === 'ja') return true;
  if (!verses.length) return false;
  let japaneseVerses = 0;
  for (const verse of verses) {
    const hasJp =
      Boolean(verse.romaji?.length) ||
      verse.words.some(word => Boolean(word.furigana) || KANA_PATTERN.test(word.word));
    if (hasJp) japaneseVerses++;
  }
  return japaneseVerses / verses.length >= 0.2;
}

export function isValidSongId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 200 &&
    !id.includes('..') &&
    SONG_ID_PATTERN.test(id)
  );
}

export function formatDurationClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatMillisecondTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.000';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}
