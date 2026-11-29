import { resolveProtectedSongFromRequest } from '../../../../src/security/protectedMedia';
import type { Context } from '../../../../src/server/http';
import { PRIVATE_HEADERS, playbackError, verifyPlaybackGrant } from '../../../../src/server/playbackGate';

export async function onRequest({ request, env }: Context): Promise<Response> {
  if (request.method !== 'GET') return playbackError(405, 'Method not allowed');
  const song = resolveProtectedSongFromRequest(request);
  if (!song) return playbackError(404, 'Protected arrangement unavailable');
  if (!(await verifyPlaybackGrant(request, env, Date.now(), song.id))) {
    return playbackError(403, 'Playback session required');
  }
  if (!env.PROTECTED_MEDIA_BUCKET) return playbackError(503, 'Protected arrangement unavailable');
  try {
    const object = await env.PROTECTED_MEDIA_BUCKET.get(song.scoreKey);
    if (!object) return playbackError(404, 'Protected arrangement unavailable');
    return new Response(object.body as BodyInit, {
      headers: { ...PRIVATE_HEADERS, 'Content-Type': 'application/json' }
    });
  } catch {
    return playbackError(503, 'Protected arrangement unavailable');
  }
}
