// Reads a song's live lyric overlay from R2.
import { LIVE_LYRICS_PREFIX } from '../../../src/config/site';
import { isSongId, json, type Context } from '../../../src/server/http';

export async function onRequestGet({ request, env }: Context): Promise<Response> {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'MEDIA_BUCKET not bound' }, 404);
  }

  const id = new URL(request.url).searchParams.get('id');
  if (!id) {
    return json({ error: 'Missing id param' }, 400);
  }
  if (!isSongId(id)) {
    return json({ error: 'Invalid id param' }, 400);
  }

  try {
    const object = await env.MEDIA_BUCKET.get(`${LIVE_LYRICS_PREFIX}${id}.json`, { onlyIf: request.headers });
    if (!object) {
      return json({ error: 'Not found in live overlay' }, 404);
    }

    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      ETag: object.httpEtag
    });
    if (!('body' in object)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(object.body as BodyInit, { headers });
  } catch (error) {
    console.error('[lyrics] overlay read failed:', error);
    return json({ error: 'Overlay read failed' }, 500);
  }
}
