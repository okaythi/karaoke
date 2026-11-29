import { EXCLUDED_R2_PREFIXES, LIVE_LYRICS_PREFIX } from '../../../src/config/site';
import { STEM_EXTENSION, VIDEO_EXTENSION } from '../../../src/domain/media';
import { PROTECTED_VIDEO_KEY, isProtectedVideo } from '../../../src/security/protectedMedia';
import { json, type Context } from '../../../src/server/http';
import { LISTING_TTL_SECONDS, readListing, storeListing } from '../../../src/server/listingCache';

async function listAllObjects(bucket: R2Bucket): Promise<R2Object[]> {
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

function isPublicMediaKey(key: string): boolean {
  return !isProtectedVideo(key) && !EXCLUDED_R2_PREFIXES.some(prefix => key.startsWith(prefix));
}

export async function onRequestGet({ request, env, waitUntil }: Context): Promise<Response> {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'MEDIA_BUCKET not bound', videos: [], stems: [], liveLyrics: [] }, 503);
  }

  const cached = await readListing(request);
  if (cached) return cached;

  try {
    const [objects, protectedVideo] = await Promise.all([
      listAllObjects(env.MEDIA_BUCKET),
      env.PROTECTED_MEDIA_BUCKET?.head(PROTECTED_VIDEO_KEY)
    ]);

    const liveLyrics = objects
      .filter(o => o.key.startsWith(LIVE_LYRICS_PREFIX) && o.key.endsWith('.json'))
      .map(o => o.key.slice(LIVE_LYRICS_PREFIX.length, -'.json'.length));

    const videos: { key: string; size?: number; uploaded?: Date }[] = objects
      .filter(o => isPublicMediaKey(o.key) && VIDEO_EXTENSION.test(o.key))
      .map(o => ({ key: o.key, size: o.size, uploaded: o.uploaded }));

    const stems = objects
      .filter(o => isPublicMediaKey(o.key) && STEM_EXTENSION.test(o.key))
      .map(o => o.key);

    if (protectedVideo) videos.push({ key: PROTECTED_VIDEO_KEY });

    const response = json({ videos, stems, liveLyrics }, 200, {
      'Cache-Control': `public, max-age=${LISTING_TTL_SECONDS}`
    });
    waitUntil(storeListing(request, response.clone()));
    return response;
  } catch (error) {
    console.error('[videos] listing failed:', error);
    return json({ error: 'Listing failed', videos: [], stems: [], liveLyrics: [] }, 500);
  }
}
