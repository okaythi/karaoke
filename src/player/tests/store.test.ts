import assert from 'node:assert/strict';
import test from 'node:test';
import { createTheaterStore } from '../store';

test('TheaterStore deduplicates identical state patches and notifies subscribers with previous state', () => {
  const store = createTheaterStore({
    romajiEnabled: false,
    romajiAvailable: true,
    glossEnabled: false,
    glossAvailable: true,
    subtitlesVisible: true,
    isMusicVisitor: false,
  });

  const transitions: Array<{ nextRomaji: boolean; prevRomaji: boolean }> = [];
  const unsubscribe = store.subscribe((next, prev) => {
    transitions.push({ nextRomaji: next.romajiEnabled, prevRomaji: prev.romajiEnabled });
  });

  // Identical patch must not notify
  store.update({ romajiEnabled: false, subtitlesVisible: true });
  assert.equal(transitions.length, 0);

  // Real transition notifies with both snapshots
  store.update({ romajiEnabled: true });
  assert.deepEqual(transitions, [{ nextRomaji: true, prevRomaji: false }]);
  assert.equal(store.getState().romajiEnabled, true);

  // Unsubscribe stops further notifications
  unsubscribe();
  store.update({ romajiEnabled: false });
  assert.equal(transitions.length, 1);
  assert.equal(store.getState().romajiEnabled, false);
});
