import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlaybackClock } from '../clock';

class FakeMedia extends EventTarget {
  currentTime = 0;
  paused = true;
  ended = false;
}

test('PlaybackClock broadcasts offset-adjusted timestamps and cleans up subscribers', () => {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  let queuedFrame: FrameRequestCallback | null = null;
  let nextId = 1;

  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    queuedFrame = cb;
    return nextId++;
  };
  globalThis.cancelAnimationFrame = () => {
    queuedFrame = null;
  };

  try {
    const media = new FakeMedia();
    media.currentTime = 12.5;
    const clock = createPlaybackClock(media as unknown as HTMLMediaElement, 0.25);

    assert.equal(clock.getOffset(), 0.25);
    assert.equal(clock.now(), 12.25);

    const seenA: number[] = [];
    const seenB: number[] = [];
    const unsubA = clock.subscribe(t => seenA.push(t));
    clock.subscribe(t => seenB.push(t));

    assert.deepEqual(seenA, [12.25]);
    assert.deepEqual(seenB, [12.25]);

    clock.setOffset(-0.5);
    assert.equal(clock.now(), 13.0);
    assert.equal(seenA.at(-1), 13.0);
    assert.equal(seenB.at(-1), 13.0);

    // No-op offset updates do not rebroadcast
    const countBefore = seenA.length;
    clock.setOffset(-0.5);
    assert.equal(seenA.length, countBefore);

    // Paused seek triggers still-frame update
    media.currentTime = 20.0;
    media.dispatchEvent(new Event('seeked'));
    assert.equal(seenA.at(-1), 20.5);
    assert.equal(seenB.at(-1), 20.5);

    // Unsubscribing stops delivery to A while B keeps receiving frames
    unsubA();
    media.paused = false;
    media.dispatchEvent(new Event('play'));
    assert.ok(queuedFrame, 'expected rAF loop while playing');

    media.currentTime = 21.0;
    const runFrame = queuedFrame as FrameRequestCallback;
    runFrame(16);
    assert.equal(seenA.at(-1), 20.5);
    assert.equal(seenB.at(-1), 21.5);

    // Destroying stops rAF and clears remaining subscribers
    clock.destroy();
    assert.equal(queuedFrame, null);
    media.paused = true;
    media.currentTime = 30.0;
    media.dispatchEvent(new Event('seeked'));
    assert.equal(seenB.at(-1), 21.5);
  } finally {
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
  }
});
