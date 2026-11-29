// Stores an uploaded video in R2 and registers its share link.
import { canonicalSongId, parseSongInfoFromFilename } from '../../../../src/core/tokenizer';
import { VIDEO_EXTENSION, generateShareCode, mediaUrl, videoMimeType } from '../../../../src/domain/media';
import { findProtectedSongByVideoKey } from '../../../../src/security/protectedMedia';
import { json, type Context } from '../../../../src/server/http';
import { dropListing } from '../../../../src/server/listingCache';

const SHARE_CODE_ATTEMPTS = 5;

/** The video's share code: the one already registered for this file, or a new unused one. */
async function registerShareCode(db: D1Database, fileName: string): Promise<string> {
  const existing = await db
    .prepare('SELECT code FROM song_links WHERE file_name = ?')
    .bind(fileName)
    .first<{ code: string }>();
  if (existing?.code) return existing.code;

  let code = generateShareCode();
  for (let attempt = 0; attempt < SHARE_CODE_ATTEMPTS; attempt++) {
    if (!(await db.prepare('SELECT 1 FROM song_links WHERE code = ?').bind(code).first())) break;
    code = generateShareCode();
  }
  const { artist, title } = parseSongInfoFromFilename(fileName);
  await db
    .prepare('INSERT INTO song_links (code, song_id, file_name) VALUES (?, ?, ?) ON CONFLICT(code) DO NOTHING')
    .bind(code, canonicalSongId(artist, title), fileName)
    .run();
  return code;
}

async function readUpload(request: Request): Promise<{ filename: string; body: ReadableStream | null }> {
  if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
    const file = (await request.formData()).get('video');
    return typeof file === 'string' || !file ? { filename: '', body: null } : { filename: file.name, body: file.stream() };
  }
  return { filename: new URL(request.url).searchParams.get('filename') || '', body: request.body };
}

function cleanKey(filename: string): string {
  let key = filename;
  try {
    key = decodeURIComponent(key);
  } catch {
    // Not percent-encoded; use the name as sent.
  }
  return key.replace(/[\/\\:*?"<>|]/g, '').trim();
}

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  try {
    const { filename, body } = await readUpload(request);
    if (!filename || !VIDEO_EXTENSION.test(filename)) {
      return json({ error: filename ? 'File must be .mp4, .webm, or .mkv' : 'No video file provided' }, 400);
    }
    if (!body || request.headers.get('content-length') === '0') {
      return json({ error: 'Video upload payload is empty' }, 400);
    }

    const key = cleanKey(filename);
    if (!key) {
      return json({ error: 'Invalid filename' }, 400);
    }

    const protectedSong = findProtectedSongByVideoKey(key);
    const bucket = protectedSong ? env.PROTECTED_MEDIA_BUCKET : env.MEDIA_BUCKET;
    if (!bucket) {
      return json(
        { error: protectedSong ? 'Private media storage is not configured' : 'MEDIA_BUCKET not bound' },
        503
      );
    }

    await bucket.put(key, body, {
      httpMetadata: { contentType: videoMimeType(key) }
    });
    await dropListing(request);

    let shareCode: string | null = null;
    if (env.DB) {
      try {
        shareCode = await registerShareCode(env.DB, key);
      } catch (error) {
        console.warn('[upload] share link was not registered:', error);
      }
    }

    return json({
      success: true,
      key,
      shareCode,
      videoUrl: protectedSong ? protectedSong.mediaPath : mediaUrl(key)
    });
  } catch (error) {
    console.error('[upload] failed:', error);
    return json({ error: 'Upload failed' }, 500);
  }
}
