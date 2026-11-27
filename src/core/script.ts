import type { SongLyricFile } from '../types/karaoke';

/** Kana, kanji and CJK punctuation, including full-width forms. */
const CJK = /[　-〿぀-ヿ㐀-䶿一-龯＀-ﾟ]/;
/** Kana and kanji only: the characters that mark a title or name as Japanese. */
const JAPANESE_LETTERS = /[぀-ヿ㐀-鿿]/u;

export const hasCjk = (text: string): boolean => CJK.test(text);
export const hasJapaneseLetters = (text: string): boolean => JAPANESE_LETTERS.test(text);

/**
 * Attaches bundled `romaji` word groupings and word `gloss`es onto a live R2
 * overlay when the live overlay predates those annotations, without altering
 * any live word timestamps.
 */
export function mergeBundledRomaji(live: SongLyricFile, bundled: SongLyricFile | null): SongLyricFile {
  if (!bundled?.lyricsData?.some(verse => verse.romaji?.length)) return live;
  let anyRomaji = Boolean(live.hasRomaji);
  let anyGloss = Boolean(live.hasGloss);
  const lyricsData = live.lyricsData.map((verse, index) => {
    const match = bundled.lyricsData[index];
    const wordsMatch = Boolean(
      match?.romaji?.length &&
      match.words.length === verse.words.length &&
      match.words.every((w, wIdx) => w.word === verse.words[wIdx].word)
    );
    if (verse.romaji?.length) {
      anyRomaji = true;
      if (verse.romaji.some(g => Boolean(g.gloss))) {
        anyGloss = true;
        return verse;
      }
      if (wordsMatch && match.romaji!.length === verse.romaji.length && match.romaji!.some(g => Boolean(g.gloss))) {
        anyGloss = true;
        return {
          ...verse,
          romaji: verse.romaji.map((group, gIdx) =>
            match.romaji![gIdx]?.gloss ? { ...group, gloss: match.romaji![gIdx].gloss } : group
          )
        };
      }
      return verse;
    }
    if (wordsMatch) {
      anyRomaji = true;
      if (match.romaji!.some(g => Boolean(g.gloss))) anyGloss = true;
      return { ...verse, romaji: match.romaji };
    }
    return verse;
  });
  if (!anyRomaji && !anyGloss) return live;
  return {
    ...live,
    ...(anyRomaji ? { hasRomaji: true } : {}),
    ...(anyGloss ? { hasGloss: true } : {}),
    lyricsData
  };
}

/**
 * Resolves live R2 overlay vs git-bundled lyric file: bundled wins when its
 * `timingRevision` is newer than the overlay's, while newer Studio saves win.
 */
export function resolveLyricSource(live: SongLyricFile | null, bundled: SongLyricFile | null): SongLyricFile | null {
  if (!live) return bundled;
  if (bundled && (bundled.timingRevision ?? 0) > (live.timingRevision ?? 0)) return bundled;
  return mergeBundledRomaji(live, bundled);
}
