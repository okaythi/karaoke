import { getProtectedSong, resolveProtectedSongFromRequest } from '../../../../src/security/protectedMedia';
import { json, type Context } from '../../../../src/server/http';
import { PRIVATE_HEADERS, issuePlaybackGrant, playbackError, sameOriginRequest } from '../../../../src/server/playbackGate';
import { verifyTurnstile } from '../../../../src/server/turnstile';

const MAX_BODY_BYTES = 4096;

async function readBounded(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function onRequest({ request, env }: Context): Promise<Response> {
  const defaultSong = resolveProtectedSongFromRequest(request);
  if (!defaultSong) return playbackError(404, 'Protected song not found');

  if (request.method === 'GET') {
    if (!sameOriginRequest(request)) return playbackError(403, 'Forbidden');
    if (
      !env.TURNSTILE_SITE_KEY ||
      !env.TURNSTILE_SECRET_KEY ||
      !env.PROTECTED_MEDIA_BUCKET ||
      !env.PLAYBACK_SIGNING_SECRET
    ) {
      return playbackError(503, 'Protected playback unavailable');
    }
    return json({ siteKey: env.TURNSTILE_SITE_KEY }, 200, PRIVATE_HEADERS);
  }

  if (request.method !== 'POST') return playbackError(405, 'Method not allowed');
  if (!sameOriginRequest(request, true)) return playbackError(403, 'Forbidden');
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) {
    return playbackError(415, 'JSON required');
  }
  if (!request.body) return playbackError(400, 'Invalid playback request');

  try {
    const bytes = await readBounded(request.body as ReadableStream<Uint8Array>);
    if (!bytes) return playbackError(413, 'Request too large');
    const body = JSON.parse(new TextDecoder().decode(bytes)) as { token?: unknown; song?: string };
    const song = (body.song ? getProtectedSong(body.song) : defaultSong) ?? defaultSong;
    if (!(await verifyTurnstile(request, env, body.token, song.turnstileAction))) {
      return playbackError(403, 'Playback verification failed');
    }
    return issuePlaybackGrant(request, env, Date.now(), song.id);
  } catch {
    return playbackError(400, 'Invalid playback request');
  }
}
