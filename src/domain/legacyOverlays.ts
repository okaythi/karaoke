import type { LyricPart, SongLayoutMode, SongLyricFile } from './types';

/**
 * Historical R2 live overlays saved before explicit speaker metadata existed.
 */
const LEGACY_OVERLAY_SPEAKERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'the-fairly-odd-parents-theme-song': {
    'wands and wings': 'Wanda',
    'floaty crowny things': 'Cosmo'
  }
};

export function applyLegacyOverlaySpeakers(file: SongLyricFile, songId: string): SongLyricFile {
  const speakers = LEGACY_OVERLAY_SPEAKERS[songId];
  if (!speakers) return file;
  return {
    ...file,
    lyricsData: file.lyricsData.map(verse => {
      if (verse.speaker) return verse;
      const line = verse.words.map(word => word.word).join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
      return speakers[line] ? { ...verse, speaker: speakers[line] } : verse;
    })
  };
}

/**
 * Attaches bundled `romaji` word groupings and word `gloss`es onto a live R2
 * overlay when the live overlay predates those annotations, without altering
 * any live word timestamps.
 */
export function mergeBundledRomaji(live: SongLyricFile, bundled: SongLyricFile | null): SongLyricFile {
  const hasBundledAnnotations = Boolean(
    bundled?.lyricsData?.some(verse => verse.romaji?.length || verse.words.some(w => Boolean(w.spaceAfter)))
  );
  if (!bundled || !hasBundledAnnotations) return live;
  let anyRomaji = Boolean(live.hasRomaji);
  let anyGloss = Boolean(live.hasGloss);
  let anySpaceMerged = false;
  const lyricsData = live.lyricsData.map((verse, index) => {
    const match = bundled.lyricsData[index];
    const sameWords = Boolean(
      match &&
      match.words.length === verse.words.length &&
      match.words.every((w, wIdx) => w.word === verse.words[wIdx].word)
    );
    const mergedWords =
      sameWords && match.words.some((w, wIdx) => w.spaceAfter && verse.words[wIdx].spaceAfter === undefined)
        ? verse.words.map((w, wIdx) => {
            if (match.words[wIdx].spaceAfter && w.spaceAfter === undefined) {
              anySpaceMerged = true;
              return { ...w, spaceAfter: true };
            }
            return w;
          })
        : verse.words;
    const wordsMatch = Boolean(sameWords && match?.romaji?.length);
    if (verse.romaji?.length) {
      anyRomaji = true;
      if (verse.romaji.some(g => Boolean(g.gloss))) {
        anyGloss = true;
        return mergedWords === verse.words ? verse : { ...verse, words: mergedWords };
      }
      if (wordsMatch && match.romaji!.length === verse.romaji.length && match.romaji!.some(g => Boolean(g.gloss))) {
        anyGloss = true;
        return {
          ...verse,
          words: mergedWords,
          romaji: verse.romaji.map((group, gIdx) =>
            match.romaji![gIdx]?.gloss ? { ...group, gloss: match.romaji![gIdx].gloss } : group
          )
        };
      }
      return mergedWords === verse.words ? verse : { ...verse, words: mergedWords };
    }
    if (wordsMatch) {
      anyRomaji = true;
      if (match.romaji!.some(g => Boolean(g.gloss))) anyGloss = true;
      return { ...verse, words: mergedWords, romaji: match.romaji };
    }
    return mergedWords === verse.words ? verse : { ...verse, words: mergedWords };
  });
  if (!anyRomaji && !anyGloss && !anySpaceMerged) return live;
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

/**
 * Resolves whether a song places its duet lanes inside top/bottom video letterbox bars.
 * Explicit `layoutMode: 'letterbox'` wins; part markers `(上)`/`(下)` and legacy R2 slugs remain supported.
 */
export function isLetterboxSong(
  songId?: string,
  title?: string,
  parts?: LyricPart[],
  layoutMode?: SongLayoutMode
): boolean {
  if (layoutMode) return layoutMode === 'letterbox';
  if (parts?.some(part => /[（(][上下][）)]/.test(part.name))) return true;
  const normalized = `${songId ?? ''} ${title ?? ''}`.normalize('NFKC').replace(/[\s\-_]+/g, '');
  return normalized.includes('小説夏と罰');
}
