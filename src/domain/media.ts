import { MEDIA_ORIGIN } from '../config/site';

export { MEDIA_ORIGIN };

export const VIDEO_EXTENSION = /\.(mp4|webm|mkv)$/i;
export const STEM_EXTENSION = /\.(m4a|mp3|opus|ogg|aac|wav)$/i;

export const SHARE_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const SHARE_CODE_LENGTH = 6;

export function mediaUrl(key: string): string {
  return `${MEDIA_ORIGIN}/${encodeURIComponent(key)}`;
}

export function videoMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mkv') return 'video/x-matroska';
  return 'video/mp4';
}

export function generateShareCode(used?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(SHARE_CODE_LENGTH));
    const code = Array.from(bytes, byte => SHARE_CODE_CHARS[byte % SHARE_CODE_CHARS.length]).join('');
    if (!used || !used.has(code)) return code;
  }
  throw new Error('Could not allocate a unique share code');
}
