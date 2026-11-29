/** Ecosystem origins, hostnames, storage prefixes, and repository defaults. */
export const PRIMARY_HOSTNAME = 'karaoke.nixlabs.tech';
export const PAGES_PREVIEW_HOSTNAME = 'karaoke-7n0.pages.dev';
export const MUSIC_VISITOR_HOSTNAME = 'music.sudothy.me';
export const MUSIC_VISITOR_STORAGE_KEY = 'karaoke-music-visitor';

export const ACCOUNTS_ORIGIN = 'https://accounts.nixlabs.tech';
export const NIXLABS_SESSION_COOKIE = '_nixlabs_session';
export const LEGACY_SESSION_COOKIE = 'sudothy_session';

export const MEDIA_ORIGIN = 'https://cdn.sudothy.me';

export const DEFAULT_GITHUB_REPO = 'okaythi/karaoke';
export const DEFAULT_GITHUB_BRANCH = 'main';

export const LOCAL_SYNC_PORT = 4322;
export const LOCAL_SYNC_ORIGIN = `http://localhost:${LOCAL_SYNC_PORT}`;

export const LIVE_LYRICS_PREFIX = '_lyrics_live/';
export const EXCLUDED_R2_PREFIXES = ['_lyrics_live/', 'karaoke-source/'] as const;

export const RESERVED_SHORTLINK_PATHS = new Set(['admin', 'api', 'privacy']);

export function isLocalDevHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}
