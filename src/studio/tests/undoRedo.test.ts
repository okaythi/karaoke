import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialStudioState,
  pushStudioUndo,
  redoStudioEdit,
  resetStudioHistory,
  state,
  undoStudioEdit,
} from '../state';

test('Studio undo/redo restores deep-cloned verses, parts, and cursor without reference aliasing', () => {
  Object.assign(state, createInitialStudioState());
  resetStudioHistory();

  state.localLyrics = [
    {
      verseStart: 1.0,
      verseEnd: 3.0,
      speaker: 'marceline',
      words: [{ word: 'I ', start: 1.0, end: 1.4 }, { word: 'remember', start: 1.4, end: 2.5 }],
    },
  ];
  state.parts = [{ id: 'marceline', name: 'Marceline', color: '#deb668' }];
  state.globalOffset = 0.05;
  state.currentV = 0;
  state.currentW = 1;

  // Record snapshot #1 before deleting a word
  pushStudioUndo();
  state.localLyrics[0].words.pop();
  state.globalOffset = -0.1;
  state.currentW = 0;

  // Record snapshot #2 before wiping verses
  pushStudioUndo();
  state.localLyrics = [];

  assert.equal(state.localLyrics.length, 0);

  // Undo #2 -> back to 1-word verse
  assert.equal(undoStudioEdit(), true);
  assert.equal(state.localLyrics.length, 1);
  assert.equal(state.localLyrics[0].words.length, 1);
  assert.equal(state.globalOffset, -0.1);

  // Undo #1 -> back to 2-word verse
  assert.equal(undoStudioEdit(), true);
  assert.equal(state.localLyrics[0].words.length, 2);
  assert.equal(state.localLyrics[0].words[1].word, 'remember');
  assert.equal(state.globalOffset, 0.05);
  assert.equal(state.currentW, 1);

  // Stack exhausted
  assert.equal(undoStudioEdit(), false);

  // Redo #1 -> forward to 1-word verse
  assert.equal(redoStudioEdit(), true);
  assert.equal(state.localLyrics[0].words.length, 1);
  assert.equal(state.globalOffset, -0.1);

  // Mutating restored state must not corrupt redo/undo snapshots
  state.localLyrics[0].words[0].word = 'MUTATED';
  assert.equal(undoStudioEdit(), true);
  assert.equal(state.localLyrics[0].words[0].word, 'I ');

  // New push clears redo branch
  pushStudioUndo();
  assert.equal(redoStudioEdit(), false);

  resetStudioHistory();
});
