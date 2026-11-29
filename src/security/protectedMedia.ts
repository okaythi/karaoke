import {
  PLAYBACK_ACTION,
  PROTECTED_MEDIA_PATH,
  PROTECTED_SCORE_KEY,
  PROTECTED_SONG_ID,
  PROTECTED_VIDEO_KEY
} from './protectedSong.js';

export interface ProtectedSongConfig {
  readonly id: string;
  readonly videoKey: string;
  readonly scoreKey: string;
  readonly turnstileAction: string;
  readonly mediaPath: string;
  readonly scorePath: string;
  readonly sessionPath: string;
}

const PROTECTED_REGISTRY = new Map<string, ProtectedSongConfig>([
  [
    PROTECTED_SONG_ID,
    {
      id: PROTECTED_SONG_ID,
      videoKey: PROTECTED_VIDEO_KEY,
      scoreKey: PROTECTED_SCORE_KEY,
      turnstileAction: PLAYBACK_ACTION,
      mediaPath: PROTECTED_MEDIA_PATH,
      scorePath: '/api/karaoke/protected/score',
      sessionPath: '/api/karaoke/protected/session'
    }
  ]
]);

export {
  PLAYBACK_ACTION,
  PROTECTED_MEDIA_PATH,
  PROTECTED_SCORE_KEY,
  PROTECTED_SONG_ID,
  PROTECTED_VIDEO_KEY
};

export function getProtectedSong(id: string | null | undefined): ProtectedSongConfig | undefined {
  return id ? PROTECTED_REGISTRY.get(id) : undefined;
}

export function resolveProtectedSongFromRequest(request: Request): ProtectedSongConfig | undefined {
  const requested = new URL(request.url).searchParams.get('song');
  return PROTECTED_REGISTRY.get(requested || PROTECTED_SONG_ID);
}

export function isProtectedSong(id: string): boolean {
  return PROTECTED_REGISTRY.has(id);
}

export function isProtectedVideo(key: string): boolean {
  const normalized = key.normalize('NFC');
  for (const config of PROTECTED_REGISTRY.values()) {
    if (config.videoKey === normalized) return true;
  }
  return false;
}

export function findProtectedSongByVideoKey(key: string): ProtectedSongConfig | undefined {
  const normalized = key.normalize('NFC');
  for (const config of PROTECTED_REGISTRY.values()) {
    if (config.videoKey === normalized) return config;
  }
  return undefined;
}
