import type { SongLyricFile } from '../types/karaoke';

/** Kana, kanji and CJK punctuation, including full-width forms. */
const CJK = /[　-〿぀-ヿ㐀-䶿一-龯＀-ﾟ]/;
/** Kana and kanji only: the characters that mark a title or name as Japanese. */
const JAPANESE_LETTERS = /[぀-ヿ㐀-鿿]/u;

export const hasCjk = (text: string): boolean => CJK.test(text);
export const hasJapaneseLetters = (text: string): boolean => JAPANESE_LETTERS.test(text);

/**
 * Attaches bundled `romaji` word groupings onto a live R2 overlay when the live
 * overlay predates romaji annotations, without altering any live word timestamps.
 */
export function mergeBundledRomaji(live: SongLyricFile, bundled: SongLyricFile | null): SongLyricFile {
  if (!bundled?.lyricsData?.some(verse => verse.romaji?.length)) return live;
  let anyRomaji = Boolean(live.hasRomaji);
  const lyricsData = live.lyricsData.map((verse, index) => {
    if (verse.romaji?.length) {
      anyRomaji = true;
      return verse;
    }
    const match = bundled.lyricsData[index];
    if (
      match?.romaji?.length &&
      match.words.length === verse.words.length &&
      match.words.every((w, wIdx) => w.word === verse.words[wIdx].word)
    ) {
      anyRomaji = true;
      return { ...verse, romaji: match.romaji };
    }
    return verse;
  });
  return anyRomaji ? { ...live, hasRomaji: true, lyricsData } : live;
}
