import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest as shortlink } from '../../../functions/[code].ts';
import { onRequestPost as saveLyrics } from '../../../functions/api/admin/karaoke/save.ts';
import { onRequestGet as listVideos } from '../../../functions/api/karaoke/videos.ts';
import { onRequestPost as postVote } from '../../../functions/api/vote.ts';
import type { Context } from '../http.ts';

function mockContext(request: Request, env: Context['env'] = {}, params: Context['params'] = {}): Context {
  return {
    request,
    env,
    params,
    next: async () => new Response('ok'),
    waitUntil: () => {}
  };
}

test('shortlink handler passes reserved /privacy, /admin, and /api routes through to static assets', async () => {
  let fetchedAsset = 0;
  const assets = {
    fetch: async () => {
      fetchedAsset++;
      return new Response('asset-page', { status: 200 });
    }
  };
  for (const code of ['privacy', 'admin', 'api', 'favicon.svg']) {
    const res = await shortlink(mockContext(new Request(`https://karaoke.nixlabs.tech/${code}`), { ASSETS: assets }, { code }));
    assert.equal(res.status, 200);
  }
  assert.equal(fetchedAsset, 4);
});

test('vote endpoint authenticates Nixlabs SSO users and blocks cross-origin CSRF writes', async () => {
  const crossOrigin = await postVote(
    mockContext(
      new Request('https://karaoke.nixlabs.tech/api/vote', {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: 'Song.mp4', action: 'like' })
      })
    )
  );
  assert.equal(crossOrigin.status, 403);

  const originalFetch = globalThis.fetch;
  const boundArgs: unknown[][] = [];
  const fakeDb = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => {
        boundArgs.push([sql, ...args]);
        return {
          first: async () => null,
          sql,
          args
        };
      }
    }),
    batch: async () => [{ results: [] }, { results: [] }, { results: [{ likes: 1, dislikes: 0, views: 5 }] }]
  } as unknown as D1Database;

  try {
    globalThis.fetch = async () =>
      Response.json({
        authenticated: true,
        account: { banned: false },
        user: { username: 'thy_nix', role_flags: 1 }
      });

    const res = await postVote(
      mockContext(
        new Request('https://karaoke.nixlabs.tech/api/vote', {
          method: 'POST',
          headers: {
            Origin: 'https://karaoke.nixlabs.tech',
            Cookie: '_nixlabs_session=valid-token',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ file_name: 'Song.mp4', action: 'like' })
        }),
        { DB: fakeDb }
      )
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as { liked: boolean; totalLikes: number };
    assert.equal(data.liked, true);
    assert.equal(data.totalLikes, 1);
    assert.ok(boundArgs.some(entry => entry.includes('thy_nix')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('videos endpoint returns instrumental audio stems alongside videos and liveLyrics', async () => {
  const bucket = {
    list: async () => ({
      truncated: false,
      objects: [
        { key: 'RADWIMPS - Nandemonaiya.mp4', size: 1000 },
        { key: 'RADWIMPS - Nandemonaiya (Instrumental).m4a', size: 500 },
        { key: '_lyrics_live/radwimps-nandemonaiya.json', size: 200 },
        { key: 'karaoke-source/raw.mp4', size: 999 }
      ]
    })
  } as unknown as R2Bucket;

  const res = await listVideos(mockContext(new Request('https://karaoke.nixlabs.tech/api/karaoke/videos'), { MEDIA_BUCKET: bucket }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { videos: { key: string }[]; stems: string[]; liveLyrics: string[] };
  assert.deepEqual(body.videos.map(v => v.key), ['RADWIMPS - Nandemonaiya.mp4']);
  assert.deepEqual(body.stems, ['RADWIMPS - Nandemonaiya (Instrumental).m4a']);
  assert.deepEqual(body.liveLyrics, ['radwimps-nandemonaiya']);
});

test('admin save endpoint returns 503 when no persistence bindings exist and 502 when all writes fail', async () => {
  const validBody = JSON.stringify({
    id: 'test-song',
    videoFile: 'Test.mp4',
    title: 'Test',
    artist: 'Artist',
    globalOffset: 0,
    lyricsData: []
  });

  const unbound = await saveLyrics(
    mockContext(
      new Request('https://karaoke.nixlabs.tech/api/admin/karaoke/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: validBody
      }),
      {}
    )
  );
  assert.equal(unbound.status, 503);

  const failingBucket = {
    put: async () => {
      throw new Error('R2 write error');
    }
  } as unknown as R2Bucket;

  const failed = await saveLyrics(
    mockContext(
      new Request('https://karaoke.nixlabs.tech/api/admin/karaoke/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: validBody
      }),
      { MEDIA_BUCKET: failingBucket }
    )
  );
  assert.equal(failed.status, 502);
});
