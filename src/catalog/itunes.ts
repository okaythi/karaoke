import { stripDiacritics } from '../domain/text';
import type { SongMetadata } from '../types/karaoke';

/** What to look a song's cover up by. `coverUrl` skips the lookup. */
export interface AlbumArtQuery {
  artist: string;
  track: string;
  country?: string;
  coverUrl?: string;
}

export interface AlbumArtOptions {
  /** Edge length in pixels to request; iTunes serves any square size. */
  size?: number;
  /** Shows the lookup's progress, for the studio. */
  badgeEl?: HTMLElement;
}

interface ItunesResult {
  artworkUrl100?: string;
  artistName?: string;
  trackName?: string;
  collectionName?: string;
}

const DEFAULT_SIZE = 600;
/** Storefronts tried in turn when a song names no country and the default one has no match. */
const FALLBACK_STOREFRONTS = ['gb', 'no', 'be', 'fr', 'jp', 'us'];
const STORE_PREFIX = 'karaoke.art.';
const NOT_FOUND = 'none';
const MAX_STORED_COVERS = 200;

/** Lookups by query, shared so the same cover is never requested twice at once. */
const lookups = new Map<string, Promise<string | null>>();
/** Active request token per image element so stale async responses never overwrite newer selections. */
const activeImageRequests = new WeakMap<HTMLImageElement, symbol>();

const MAX_CONCURRENT_LOOKUPS = 3;
let activeLookups = 0;
const lookupQueue: Array<() => void> = [];

function scheduleLookup<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeLookups++;
      task().then(resolve, reject).finally(() => {
        activeLookups--;
        lookupQueue.shift()?.();
      });
    };
    if (activeLookups < MAX_CONCURRENT_LOOKUPS) run();
    else lookupQueue.push(run);
  });
}

export function albumArtQuery(song: SongMetadata): AlbumArtQuery {
  return {
    artist: song.itunesArtist || song.artist,
    track: song.itunesTrack || song.title,
    country: song.itunesCountry,
    coverUrl: song.coverUrl
  };
}

function normalize(text: string): string {
  return stripDiacritics(text || '').toLowerCase().trim();
}

/** Punctuation such as the `!` in "Chop Suey!" derails the iTunes search tokenizer. */
function cleanQueryTerm(term: string): string {
  return (term || '').replace(/[!?,;:]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** How well a search result matches the song; higher is better, and remixes, covers and karaoke versions lose. */
export function scoreItunesResult(artist: string, track: string, result: ItunesResult): number {
  if (!result.artworkUrl100) return -1;

  const wantedArtist = normalize(artist);
  const wantedTrack = normalize(track);
  const foundArtist = normalize(result.artistName || '');
  const foundTrack = normalize(result.trackName || '');

  let score = 0;
  if (foundTrack === wantedTrack) score += 100;
  else if (wantedTrack && foundTrack && (foundTrack.includes(wantedTrack) || wantedTrack.includes(foundTrack))) score += 60;

  if (foundArtist === wantedArtist) score += 50;
  else if (wantedArtist && foundArtist && (foundArtist.includes(wantedArtist) || wantedArtist.includes(foundArtist))) score += 30;

  const wantsRemix = wantedTrack.includes('remix') || wantedArtist.includes('remix');
  if (foundTrack.includes('remix') && !wantsRemix) score -= 40;
  if (/karaoke|lullaby|tribute|cover|instrumental/i.test(`${foundTrack} ${result.collectionName || ''}`)) score -= 80;

  return score;
}

/** The 100px artwork URL of the best match in one storefront. */
async function searchStorefront(artist: string, track: string, country?: string): Promise<string | null> {
  const term = encodeURIComponent(`${cleanQueryTerm(artist)} ${cleanQueryTerm(track)}`);
  const countryParam = country ? `&country=${encodeURIComponent(country)}` : '';
  try {
    const res = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=10${countryParam}`);
    if (!res.ok) return null;
    const results = ((await res.json()) as { results?: ItunesResult[] }).results ?? [];

    let best: ItunesResult | undefined;
    let bestScore = 0;
    let neutralFallback: ItunesResult | undefined;
    for (const result of results) {
      const score = scoreItunesResult(artist, track, result);
      if (score > bestScore) {
        bestScore = score;
        best = result;
      } else if (!neutralFallback && score >= 0) {
        neutralFallback = result;
      }
    }
    return (best ?? neutralFallback)?.artworkUrl100 ?? null;
  } catch {
    return null;
  }
}

async function searchItunes({ artist, track, country }: AlbumArtQuery): Promise<string | null> {
  const found = await searchStorefront(artist, track, country);
  if (found || country) return found;
  for (const storefront of FALLBACK_STOREFRONTS) {
    const fallback = await searchStorefront(artist, track, storefront);
    if (fallback) return fallback;
  }
  return null;
}

function readStored(key: string): string | null | undefined {
  try {
    const found = localStorage.getItem(STORE_PREFIX + key);
    if (found) return found;
    return sessionStorage.getItem(STORE_PREFIX + key) === NOT_FOUND ? null : undefined;
  } catch {
    return undefined;
  }
}

function evictExcessStoredCovers(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORE_PREFIX)) keys.push(key);
    }
    while (keys.length >= MAX_STORED_COVERS) {
      const victim = keys.shift();
      if (victim) localStorage.removeItem(victim);
    }
  } catch {
    // Storage unavailable or restricted.
  }
}

function store(key: string, url: string | null): void {
  try {
    if (url) {
      if (localStorage.getItem(STORE_PREFIX + key) === null) evictExcessStoredCovers();
      localStorage.setItem(STORE_PREFIX + key, url);
    } else {
      sessionStorage.setItem(STORE_PREFIX + key, NOT_FOUND);
    }
  } catch {
    // Lookup succeeded; persistence is best-effort.
  }
}

function cacheKey(query: AlbumArtQuery): string {
  return `${query.artist}::${query.track}::${query.country || 'default'}`;
}

/** The song's 100px iTunes artwork URL, or null when iTunes has no match. */
function lookUp(query: AlbumArtQuery): Promise<string | null> {
  const key = cacheKey(query);
  let lookup = lookups.get(key);
  if (!lookup) {
    const stored = readStored(key);
    lookup =
      stored !== undefined
        ? Promise.resolve(stored)
        : scheduleLookup(() => searchItunes(query)).then(url => {
            store(key, url);
            return url;
          });
    lookups.set(key, lookup);
  }
  return lookup;
}

/** Resolves the song's cover URL at the requested square size, or null when none is found. */
export async function lookUpAlbumArt(query: AlbumArtQuery, size = DEFAULT_SIZE): Promise<string | null> {
  if (query.coverUrl) return query.coverUrl;
  const url = await lookUp(query);
  return url ? url.replace('100x100bb', `${size}x${size}bb`) : null;
}

/** Puts the song's cover on `imgEl`: its own `coverUrl` if it has one, else the best iTunes match. */
export function fetchAlbumArt(query: AlbumArtQuery, imgEl: HTMLImageElement, { size = DEFAULT_SIZE, badgeEl }: AlbumArtOptions = {}): void {
  const setBadge = (text: string) => {
    if (badgeEl) badgeEl.textContent = text;
  };
  const token = Symbol('art-request');
  activeImageRequests.set(imgEl, token);

  if (query.coverUrl) {
    imgEl.src = query.coverUrl;
    setBadge('Custom Art');
    return;
  }

  setBadge('Searching iTunes...');
  void lookUp(query).then(url => {
    if (activeImageRequests.get(imgEl) !== token) return;
    if (url) imgEl.src = url.replace('100x100bb', `${size}x${size}bb`);
    setBadge(url ? 'iTunes Match' : 'No Art Found');
  });
}

const pendingArt = new WeakMap<HTMLImageElement, { query: AlbumArtQuery; options: AlbumArtOptions }>();
let artObserver: IntersectionObserver | null | undefined;

function getArtObserver(): IntersectionObserver | null {
  if (artObserver !== undefined) return artObserver;
  if (typeof IntersectionObserver !== 'function') {
    artObserver = null;
    return null;
  }
  artObserver = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target as HTMLImageElement;
        artObserver?.unobserve(img);
        const pending = pendingArt.get(img);
        if (pending) {
          pendingArt.delete(img);
          fetchAlbumArt(pending.query, img, pending.options);
        }
      }
    },
    { rootMargin: '160px 0px' }
  );
  return artObserver;
}

/** Defers album-art network lookups for offscreen song cards until they scroll near the viewport. */
export function observeAlbumArt(query: AlbumArtQuery, imgEl: HTMLImageElement, options: AlbumArtOptions = {}): void {
  const observer = getArtObserver();
  if (!observer) {
    fetchAlbumArt(query, imgEl, options);
    return;
  }
  pendingArt.set(imgEl, { query, options });
  observer.observe(imgEl);
}
