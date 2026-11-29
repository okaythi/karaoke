import assert from 'node:assert/strict';
import test from 'node:test';
import { healTimings } from '../../core/contracts';
import type { SongLyricFile, Verse } from '../../domain/types';
import { buildVerseHtml, buildWordGlossMap } from '../verseMarkup';
import { pieceTiming } from '../wipe';

const sampleJapaneseVerse: Verse = {
  verseStart: 1.0,
  verseEnd: 5.0,
  translation: 'Still chasing after the night',
  words: [
    { word: '夜', furigana: 'よる', start: 1.0, end: 1.8 },
    { word: 'を', start: 1.8, end: 2.0 },
    { word: '追いかけて', furigana: 'おいかけて', start: 2.0, end: 3.6 },
  ],
  romaji: [
    {
      gloss: 'night',
      pieces: [{ wordIndex: 0, romaji: 'yoru', japanese: '夜' }],
    },
    {
      gloss: '(object)',
      pieces: [{ wordIndex: 1, romaji: 'wo', japanese: 'を' }],
    },
    {
      gloss: 'chasing after',
      pieces: [
        { wordIndex: 2, romaji: 'oi', japanese: '追い', slice: [0, 0.4] },
        { wordIndex: 2, romaji: 'kakete', japanese: 'かけて', slice: [0.4, 1] },
      ],
    },
  ],
};

test('buildVerseHtml emits identical word-gloss and romaji markup for solo and ensemble lines', () => {
  const glossMap = buildWordGlossMap(sampleJapaneseVerse);
  assert.deepEqual(glossMap.get(0), { gloss: 'night', group: '0' });
  assert.deepEqual(glossMap.get(2), { gloss: 'chasing after', group: '2' });

  const cjkMarkup = buildVerseHtml(sampleJapaneseVerse, { singleLine: false, romajiMode: false });
  assert.match(cjkMarkup, /data-furi="よる"/);
  assert.match(cjkMarkup, /data-gloss="chasing after"/);
  assert.match(cjkMarkup, /class="k-line-translation">Still chasing after the night<\/span>/);

  const romajiMarkup = buildVerseHtml(sampleJapaneseVerse, { singleLine: false, romajiMode: true });
  assert.match(romajiMarkup, /class="romaji-word" data-start="1" data-gloss="night"/);
  assert.match(romajiMarkup, /class="romaji-furi-piece" data-piece-id="2" data-start="2"/);
  // Slice [0.4, 1] of [2.0, 3.6] begins at 2.0 + 1.6 * 0.4 = 2.64s
  const [sliceStart, sliceEnd] = pieceTiming(2.0, 3.6, [0.4, 1]);
  assert.ok(Math.abs(sliceStart - 2.64) < 1e-6);
  assert.equal(sliceEnd, 3.6);
  assert.match(romajiMarkup, /data-piece-id="3" data-start="2\.64"/);
});

test('healTimings returns a new verse array without mutating caller SongLyricFile', () => {
  const payload: SongLyricFile = {
    id: 'test-song',
    title: 'Test',
    artist: 'Artist',
    videoFile: 'Artist - Test.mp4',
    globalOffset: 0,
    hasTranslation: false,
    isDialect: false,
    lyricsData: [
      {
        verseStart: 1.0,
        verseEnd: 0,
        words: [
          { word: 'Hello ', start: 1.0, end: 1.0 },
          { word: 'world', start: 2.0, end: 2.0 },
        ],
      },
    ],
  };

  const healed = healTimings(payload.lyricsData);
  assert.equal(payload.lyricsData[0].words[0].end, 1.0, 'original payload must remain untouched');
  assert.equal(payload.lyricsData[0].verseEnd, 0, 'original verseEnd must remain untouched');
  assert.ok(healed[0].words[0].end > 1.0, 'healed copy repairs collapsed word end');
  assert.ok(healed[0].verseEnd > 2.0, 'healed copy computes positive verseEnd');
});
