import { canonicalSongId, parseSongInfoFromFilename } from '../core/tokenizer';
import manifestData from '../data/songs-manifest.json';
import { applyLegacyOverlaySpeakers, resolveLyricSource } from '../domain/legacyOverlays';
import { mediaUrl, resolveVoiceTracks } from '../domain/media';
import type { R2VideoItem, SongCatalogItem, SongLyricFile, SongMetadata } from '../domain/types';
import { PROTECTED_MEDIA_PATH, PROTECTED_SONG_ID, isProtectedSong } from '../security/protectedMedia';
import { sortSongs } from './sorter';

const manifest = manifestData as SongMetadata[];

// One lazily loaded chunk per lyric file committed to git.
const lyricModules = import.meta.glob<SongLyricFile>('../data/lyrics/*.json', { import: 'default' });

function hasBundledLyrics(songId: string): boolean {
  return Boolean(lyricModules[`../data/lyrics/${songId}.json`]);
}

/** What R2 holds: video files, audio stems, and live lyric overlays. */
export interface MediaListing {
  videoKeys: string[];
  stemKeys: Set<string>;
  liveLyrics: Set<string>;
}

async function fetchMediaListing(): Promise<MediaListing | null> {
  try {
    const res = await fetch('/api/karaoke/videos');
    if (!res.ok) return null;
    const data = (await res.json()) as {
      videos?: (R2VideoItem | string)[];
      stems?: string[];
      liveLyrics?: string[];
    };
    const videoKeys = (data.videos ?? []).map(video => (typeof video === 'string' ? video : video.key));
    return {
      videoKeys,
      stemKeys: new Set([...(data.stems ?? []), ...videoKeys]),
      liveLyrics: new Set(data.liveLyrics ?? [])
    };
  } catch (error) {
    console.warn('[catalog] media listing unavailable, using the bundled manifest:', error);
    return null;
  }
}

/** The stem that replaces a video's audio when the vocals are removed, if R2 or the manifest holds one. */
function resolveInstrumentalKey(videoFile: string, explicitFile: string | undefined, stemKeys: Set<string> | null): string | null {
  if (explicitFile) return explicitFile;
  if (!stemKeys) return null;
  const base = videoFile.replace(/\.[^/.]+$/, '');
  for (const ext of ['m4a', 'opus', 'mp3', 'ogg'] as const) {
    const conventional = `${base} (Instrumental).${ext}`;
    if (stemKeys.has(conventional)) return conventional;
  }
  return null;
}

export { resolveVoiceTracks };

function applyDevPreview(catalog: SongCatalogItem[]): SongCatalogItem[] {
  if (
    !import.meta.env.DEV ||
    typeof location === 'undefined' ||
    new URLSearchParams(location.search).get('preview') !== 'fantaisie'
  ) {
    return catalog;
  }
  return catalog.map(song =>
    song.id === PROTECTED_SONG_ID
      ? {
          ...song,
          isOnR2: true,
          videoUrl: `/${encodeURIComponent('Fantaisie-impromptu op 66')}/${encodeURIComponent('fantaisie-tokyo-ghoul-final-720p.mp4')}`
        }
      : song
  );
}

/** Without a listing, every manifest song is assumed to be in R2. */
export function buildCatalog(listing: MediaListing | null): SongCatalogItem[] {
  const videoKeys = listing ? new Set(listing.videoKeys) : null;
  const stemKeys = listing?.stemKeys ?? null;

  const catalog: SongCatalogItem[] = manifest.map(song => {
    const isProtected = song.access === 'protected' || isProtectedSong(song.id);
    const stem = isProtected ? null : resolveInstrumentalKey(song.videoFile, song.instrumentalFile, stemKeys);
    const voiceTracks = isProtected ? [] : resolveVoiceTracks(song.videoFile, song.voiceTracks, stemKeys);
    const hasLive = listing?.liveLyrics.has(song.id);
    return {
      ...song,
      isOnR2: videoKeys ? videoKeys.has(song.videoFile) : true,
      hasLyrics: Boolean(hasLive || (!song.scoreOnly && hasBundledLyrics(song.id))),
      hasLiveLyrics: hasLive,
      videoUrl: isProtected ? PROTECTED_MEDIA_PATH : mediaUrl(song.videoFile),
      instrumentalUrl: stem ? mediaUrl(stem) : null,
      voiceTracks
    };
  });

  // Videos in R2 that the manifest does not know yet: uploaded, perhaps synced live, not yet committed.
  const known = new Set(manifest.map(song => song.videoFile));
  for (const videoKey of listing?.videoKeys ?? []) {
    if (known.has(videoKey)) continue;
    const { artist, title } = parseSongInfoFromFilename(videoKey);
    const id = canonicalSongId(artist, title);
    const hasLyrics = Boolean(listing?.liveLyrics.has(id) || hasBundledLyrics(id));
    const stem = resolveInstrumentalKey(videoKey, undefined, stemKeys);
    const voiceTracks = resolveVoiceTracks(videoKey, undefined, stemKeys);
    catalog.push({
      id,
      videoFile: videoKey,
      title,
      artist,
      globalOffset: 0,
      hasTranslation: false,
      isDialect: false,
      isOnR2: true,
      hasLyrics,
      hasLiveLyrics: listing?.liveLyrics.has(id),
      videoUrl: mediaUrl(videoKey),
      instrumentalUrl: stem ? mediaUrl(stem) : null,
      voiceTracks
    });
  }

  return sortSongs(applyDevPreview(catalog));
}

/** The catalog as the bundled manifest describes it, available without a request. */
export function localCatalog(): SongCatalogItem[] {
  return buildCatalog(null);
}

/** The catalog checked against R2: missing videos marked, uploaded ones added, live lyrics and stems known. */
export async function loadCatalog(): Promise<SongCatalogItem[]> {
  return buildCatalog(await fetchMediaListing());
}

async function fetchLiveLyrics(songId: string, signal?: AbortSignal): Promise<SongLyricFile | null> {
  try {
    const res = await fetch(`/api/karaoke/lyrics?id=${encodeURIComponent(songId)}`, {
      headers: { Accept: 'application/json' },
      signal
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SongLyricFile | null;
    return data?.lyricsData ? data : null;
  } catch {
    return null;
  }
}

async function loadBundledLyrics(songId: string): Promise<SongLyricFile | null> {
  const loader = lyricModules[`../data/lyrics/${songId}.json`];
  if (!loader) return null;
  try {
    return await loader();
  } catch (error) {
    console.error(`[catalog] bundled lyrics for "${songId}" failed to load:`, error);
    return null;
  }
}

/**
 * A song's word and verse timings. A live overlay in R2 wins over the file
 * bundled from git unless the bundled file carries a newer `timingRevision`,
 * so a save in the studio shows without a deploy while newer git re-syncs
 * are never shadowed by stale overlays. `live: false` skips the overlay fetch.
 */
export async function loadLyrics(
  songId: string,
  options: { live?: boolean; signal?: AbortSignal } = {}
): Promise<SongLyricFile | null> {
  const [live, bundled] = await Promise.all([
    options.live === false ? null : fetchLiveLyrics(songId, options.signal),
    loadBundledLyrics(songId)
  ]);
  const file = resolveLyricSource(live, bundled);
  return file && applyLegacyOverlaySpeakers(file, songId);
}
