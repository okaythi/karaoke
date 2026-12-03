import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scoreItunesResult } from '../../catalog/itunes';
import { healTimings, validateSongContract } from '../../core/contracts';
import { lyricHtml, safeHref } from '../../core/html';
import { parseLyricImport } from '../../core/lyricImport';
import { generateShareCode } from '../media';
import { mergeSongMetadata, toLyricDocument } from '../metadata';
import { isValidSongId, stripDiacritics } from '../text';
import type { SongLyricFile, SongMetadata, Verse } from '../types';

const root = path.resolve(import.meta.dirname, '../../..');
const manifestPath = path.join(root, 'src/data/songs-manifest.json');
const lyricsDir = path.join(root, 'src/data/lyrics');

test('every bundled lyric file passes contract validation and matches manifest metadata with zero drift', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SongMetadata[];
  assert.ok(manifest.length >= 20);

  const ids = new Set<string>();
  const shareCodes = new Set<string>();

  for (const entry of manifest) {
    assert.equal(isValidSongId(entry.id), true, `Invalid manifest song ID: ${entry.id}`);
    assert.equal(ids.has(entry.id), false, `Duplicate manifest ID: ${entry.id}`);
    ids.add(entry.id);

    if (entry.shareCode) {
      assert.equal(shareCodes.has(entry.shareCode), false, `Duplicate shareCode: ${entry.shareCode}`);
      shareCodes.add(entry.shareCode);
    }
  }

  const lyricFiles = fs.readdirSync(lyricsDir).filter(file => file.endsWith('.json'));
  assert.ok(lyricFiles.length >= 20);

  for (const file of lyricFiles) {
    const id = file.slice(0, -'.json'.length);
    const doc = JSON.parse(fs.readFileSync(path.join(lyricsDir, file), 'utf8')) as SongLyricFile;
    assert.equal(doc.id, id, `Filename ${file} disagrees with document id ${doc.id}`);

    const validation = validateSongContract(doc);
    assert.equal(validation.valid, true, `${file} failed contract validation: ${validation.errors.join('; ')}`);
    assert.ok(doc.lyricsData.length > 0, `${file} must not be an empty lyric stub`);

    for (const verse of doc.lyricsData) {
      if (verse.speaker) {
        assert.equal(/<[^>]*>/.test(verse.speaker), false, `${file} has raw HTML in speaker "${verse.speaker}"`);
      }
    }

    const manifestEntry = manifest.find(item => item.id === id);
    assert.ok(manifestEntry, `${file} is missing from songs-manifest.json`);

    const syncedFields: (keyof SongMetadata)[] = [
      'videoFile',
      'title',
      'artist',
      'language',
      'itunesArtist',
      'itunesTrack',
      'itunesCountry',
      'sortTitle',
      'coverUrl',
      'globalOffset',
      'hasTranslation',
      'isDialect',
      'hasRomaji',
      'hasGloss',
      'instrumentalFile',
      'voiceTracks',
      'shareCode'
    ];
    for (const key of syncedFields) {
      assert.deepEqual(
        doc[key],
        manifestEntry[key],
        `Metadata drift on "${id}" field "${key}": lyric=${JSON.stringify(doc[key])} vs manifest=${JSON.stringify(manifestEntry[key])}`
      );
    }
  }
});

test('mergeSongMetadata and toLyricDocument preserve all optional fields across saves', () => {
  const existing: SongMetadata = {
    id: 'radwimps-nandemonaiya',
    videoFile: 'RADWIMPS - Nandemonaiya.mp4',
    instrumentalFile: 'RADWIMPS - Nandemonaiya (Instrumental).m4a',
    voiceTracks: [
      { id: 'lucia', label: 'Lucia（上）', shortLabel: 'LUCIA 上', file: 'Track (Lucia).m4a', color: '#edd18e' }
    ],
    title: 'Nandemonaiya',
    artist: 'RADWIMPS',
    language: 'ja',
    itunesCountry: 'jp',
    globalOffset: 0,
    hasTranslation: false,
    isDialect: false,
    shareCode: '7mKx8Q',
    support: true,
    supportItems: [{ itemName: 'Bandcamp', itemLink: 'https://example.com' }]
  };

  const saved = toLyricDocument(
    {
      id: existing.id,
      videoFile: existing.videoFile,
      title: 'なんでもないや',
      artist: existing.artist,
      globalOffset: 0.15,
      lyricsData: [
        {
          verseStart: 1,
          verseEnd: 2,
          romaji: [{ pieces: [{ wordIndex: 0, romaji: 'ima', japanese: '今' }], gloss: 'now' }],
          words: [{ word: '今', start: 1, end: 2, timed: true }]
        }
      ]
    },
    existing
  );

  assert.equal(saved.title, 'なんでもないや');
  assert.equal(saved.globalOffset, 0.15);
  assert.equal(saved.instrumentalFile, existing.instrumentalFile);
  assert.deepEqual(saved.voiceTracks, existing.voiceTracks);
  assert.equal(saved.language, 'ja');
  assert.equal(saved.itunesCountry, 'jp');
  assert.equal(saved.shareCode, '7mKx8Q');
  assert.equal(saved.hasRomaji, true);
  assert.equal(saved.hasGloss, true);
  assert.deepEqual(saved.supportItems, existing.supportItems);

  const nextManifestEntry = mergeSongMetadata(saved, existing);
  assert.equal(nextManifestEntry.instrumentalFile, existing.instrumentalFile);
  assert.deepEqual(nextManifestEntry.voiceTracks, existing.voiceTracks);
  assert.equal(nextManifestEntry.hasRomaji, true);
  assert.equal(nextManifestEntry.hasGloss, true);
});

test('healTimings computes endpoints without mutating caller verses', () => {
  const original: Verse[] = [
    {
      verseStart: 0,
      verseEnd: 0,
      words: [
        { word: 'One ', start: 1, end: 0, timed: true },
        { word: 'two', start: 1.5, end: 0, timed: true }
      ]
    }
  ];
  const snapshot = structuredClone(original);
  const healed = healTimings(original);

  assert.deepEqual(original, snapshot, 'Input verses must not be mutated');
  assert.equal(healed[0].words[0].end, 1.5);
  assert.ok(healed[0].words[1].end > 1.5);
  assert.equal(healed[0].verseStart, 1);
});

test('lyricHtml unescapes balanced inline emphasis only and escapes unclosed or script tags', () => {
  assert.equal(lyricHtml('<i>Hello</i> <b>world</b>'), '<i>Hello</i> <b>world</b>');
  assert.equal(lyricHtml('<i>Unclosed <script>alert(1)</script>'), '&lt;i&gt;Unclosed &lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(safeHref('javascript:alert(1)'), '#');
  assert.equal(safeHref('https://nixlabs.tech/a&b'), 'https://nixlabs.tech/a&amp;b');
});

test('parseLyricImport preserves LRC line timestamps while marking plain text untimed', () => {
  const lrc = parseLyricImport('[00:10.00]Hello world\n[00:14.00]Second line');
  assert.equal(lrc.verses[0].words[0].timed, true);
  assert.equal(lrc.verses[0].words[0].start, 10);
  assert.ok(lrc.verses[0].words[1].end <= 12);

  const plain = parseLyricImport('Hello world');
  assert.equal(plain.verses[0].words[0].timed, false);
});

test('stripDiacritics, song IDs, share codes, and iTunes scoring behave deterministically', () => {
  assert.equal(stripDiacritics('Frédéric Yamê Bécane'), 'Frederic Yame Becane');
  assert.equal(isValidSongId('きゃりーぱみゅぱみゅ-もんだいガール'), true);
  assert.equal(isValidSongId('../etc/passwd'), false);
  assert.equal(isValidSongId('a/b'), false);

  const code = generateShareCode(new Set(['AAAAAA']));
  assert.equal(code.length, 6);
  assert.notEqual(code, 'AAAAAA');

  assert.ok(
    scoreItunesResult('System Of A Down', 'Chop Suey', {
      artistName: 'Karaoke Tribute Band',
      trackName: 'Chop Suey (Karaoke Version)',
      artworkUrl100: 'https://example.com/100x100bb.jpg'
    }) < 0
  );
});
