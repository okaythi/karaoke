import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveVoiceTracks } from '../../domain/media';

test('resolveVoiceTracks filters manifest voiceTracks against live R2 stemKeys', () => {
  const specs = [
    {
      id: 'lucia',
      label: 'Lucia（上）',
      shortLabel: 'LUCIA 上',
      file: '傘村トータ - 小説 夏と罰 (Lucia).m4a',
      color: '#edd18e'
    },
    {
      id: 'lukia',
      label: 'Lukia（下）',
      shortLabel: 'LUKIA 下',
      file: '傘村トータ - 小説 夏と罰 (Lukia).m4a',
      color: '#8fd5f4'
    }
  ];

  // Missing from R2 -> never surfaces broken audio controls
  assert.deepEqual(resolveVoiceTracks('傘村トータ - 小説 夏と罰.mp4', specs, new Set()), []);

  // Present in R2 -> resolves CDN URLs and preserves labels/colors
  const stemKeys = new Set([
    '傘村トータ - 小説 夏と罰 (Lucia).m4a',
    '傘村トータ - 小説 夏と罰 (Lukia).m4a'
  ]);
  const resolved = resolveVoiceTracks('傘村トータ - 小説 夏と罰.mp4', specs, stemKeys);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].id, 'lucia');
  assert.equal(resolved[0].shortLabel, 'LUCIA 上');
  assert.equal(resolved[0].color, '#edd18e');
  assert.match(resolved[0].url, /cdn\.sudothy\.me\/.*Lucia.*\.m4a$/);
  assert.equal(resolved[1].id, 'lukia');
  assert.equal(resolved[1].shortLabel, 'LUKIA 下');
  assert.equal(resolved[1].color, '#8fd5f4');
});

test('resolveVoiceTracks discovers conventional R2 voice stems while excluding Instrumental and Vocals', () => {
  const stemKeys = new Set([
    'RADWIMPS - Nandemonaiya (Instrumental).m4a',
    'RADWIMPS - Nandemonaiya (Vocals).m4a',
    'Artist - Duet (Alto).m4a',
    'Artist - Duet (Soprano).m4a'
  ]);

  assert.deepEqual(resolveVoiceTracks('RADWIMPS - Nandemonaiya.mp4', undefined, stemKeys), []);

  const duet = resolveVoiceTracks('Artist - Duet.mp4', undefined, stemKeys);
  assert.deepEqual(
    duet.map(track => ({ id: track.id, label: track.label, shortLabel: track.shortLabel })),
    [
      { id: 'alto', label: 'Alto', shortLabel: 'ALTO' },
      { id: 'soprano', label: 'Soprano', shortLabel: 'SOPRANO' }
    ]
  );
});
