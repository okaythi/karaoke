import { normalizeText } from './text';
import type { SaveLyricsPayload, SongLyricFile, SongMetadata, SupportItem } from './types';

export function supportLinks(song: Pick<SongMetadata, 'support' | 'supportItems'>): SupportItem[] {
  if (!song.support) return [];
  return song.supportItems ?? (Array.isArray(song.support) ? song.support : []);
}

export function hasPlayableVerses(file: Pick<SongLyricFile, 'lyricsData'> | null | undefined): boolean {
  return Array.isArray(file?.lyricsData) && file.lyricsData.length > 0;
}

/**
 * Merges updated song metadata over an optional existing record so saving from
 * the Studio or local sync server never silently drops optional catalog fields.
 */
export function mergeSongMetadata(
  incoming: Partial<SongMetadata> & Pick<SongMetadata, 'id' | 'videoFile' | 'title' | 'artist'>,
  existing?: Partial<SongMetadata>
): SongMetadata {
  const merged: SongMetadata = {
    id: normalizeText(incoming.id),
    videoFile: incoming.videoFile,
    title: normalizeText(incoming.title),
    artist: normalizeText(incoming.artist),
    globalOffset: Number.isFinite(incoming.globalOffset) ? Number(incoming.globalOffset) : (existing?.globalOffset ?? 0),
    isDialect: incoming.isDialect ?? existing?.isDialect ?? false,
    hasTranslation: incoming.hasTranslation ?? existing?.hasTranslation ?? false
  };

  const optionalKeys = [
    'scoreOnly',
    'layoutMode',
    'access',
    'language',
    'itunesArtist',
    'itunesTrack',
    'itunesCountry',
    'sortTitle',
    'coverUrl',
    'hasRomaji',
    'hasGloss',
    'timingRevision',
    'instrumentalFile',
    'voiceTracks',
    'support',
    'supportItems',
    'shareCode'
  ] as const;

  for (const key of optionalKeys) {
    const value = incoming[key] !== undefined ? incoming[key] : existing?.[key];
    if (value !== undefined && value !== '') {
      (merged as unknown as Record<string, unknown>)[key] = value;
    }
  }

  return merged;
}

export function toLyricDocument(payload: SaveLyricsPayload, existing?: Partial<SongMetadata>): SongLyricFile {
  const hasRomaji = payload.hasRomaji || payload.lyricsData.some(v => Boolean(v.romaji?.length)) || undefined;
  const hasGloss = payload.hasGloss || payload.lyricsData.some(v => Boolean(v.romaji?.some(g => Boolean(g.gloss)))) || undefined;
  const meta = mergeSongMetadata(
    {
      ...payload,
      ...(hasRomaji ? { hasRomaji: true } : {}),
      ...(hasGloss ? { hasGloss: true } : {})
    },
    existing
  );
  return {
    ...meta,
    ...(payload.parts?.length ? { parts: payload.parts } : {}),
    lyricsData: payload.lyricsData
  };
}
