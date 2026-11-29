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
