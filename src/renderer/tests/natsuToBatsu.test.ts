import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import natsuToBatsuData from '../../data/lyrics/傘村トータ-小説-夏と罰.json';
import { validateSongContract } from '../../core/contracts';
import { resolveLyricSource } from '../../domain/legacyOverlays';
import type { SongLyricFile } from '../../domain/types';

const song = natsuToBatsuData as SongLyricFile;
const KANJI_CHAR = /[\u4e00-\u9faf\u3400-\u4dbf々ヶヵ]/;
const ONLY_KANJI = /^[\u4e00-\u9faf\u3400-\u4dbf々ヶヵ]+$/;
const ONLY_HIRAGANA = /^[\u3041-\u3096ー]+$/;

test('小説 夏と罰 passes song contract validation and every single kanji has hiragana furigana', () => {
  const result = validateSongContract(song);
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.equal(song.id, '傘村トータ-小説-夏と罰');
  assert.equal(song.layoutMode, 'letterbox');
  assert.ok((song.timingRevision ?? 0) >= 1);
  assert.equal(song.lyricsData.length, 66);

  let kanjiTokens = 0;
  song.lyricsData.forEach((verse, vIdx) => {
    verse.words.forEach((word, wIdx) => {
      const hasKanji = KANJI_CHAR.test(word.word);
      if (hasKanji) {
        kanjiTokens++;
        assert.match(
          word.word,
          ONLY_KANJI,
          `Verse ${vIdx} word ${wIdx} (${JSON.stringify(word.word)}) mixes kanji with non-kanji characters`
        );
        assert.ok(
          word.furigana && ONLY_HIRAGANA.test(word.furigana),
          `Verse ${vIdx} word ${wIdx} (${word.word}) missing valid hiragana furigana: ${JSON.stringify(word.furigana)}`
        );
      } else {
        assert.equal(
          word.furigana,
          undefined,
          `Verse ${vIdx} non-kanji word ${wIdx} (${JSON.stringify(word.word)}) should not carry furigana`
        );
      }
    });
  });

  assert.equal(kanjiTokens, 264);
});

test('小説 夏と罰 uses exact contextual readings for jukujikun, rendaku, and multi-reading kanji', () => {
  const readings = (vIdx: number) =>
    song.lyricsData[vIdx].words
      .filter(w => w.furigana)
      .map(w => `${w.word}[${w.furigana}]`)
      .join(' ');

  assert.equal(readings(0), '日[ひ] 夏[なつ] 嫌[けん] 悪[お]');
  assert.equal(readings(2), '身体[からだ] 侵[しん] 食[しょく]');
  assert.equal(readings(8), '置[お] 去[ざ] 僕[ぼく]');
  assert.equal(readings(9), '世[せ] 界[かい] 風[かぜ] 揺[ゆ] 在[あ]');
  assert.equal(readings(11), '君[きみ] 飲[の] 残[のこ] 人[じん] 生[せい]');
  assert.equal(readings(12), '背[せ] 負[お] 生[い] 続[つづ] 僕[ぼく] 身[み]');
  assert.equal(readings(13), '生[せい] 受[う] 神[かみ] 気[き]');
  assert.equal(readings(16), '一[いち] 文[もん] 懺[ざん] 悔[げ] 続[つづ]');
  assert.equal(readings(17), '煌[きら] 煌[きら]');
  assert.equal(readings(19), '君[きみ] 屈[くっ] 託[たく] 笑[え] 顔[がお] 私[わたし] 喉[のど] 一[ひと] 掴[つか]');
  assert.equal(readings(20), '僕[ぼく] 手[て] 離[はな] 一[いっ] 瞬[しゅん] 君[きみ]');
  assert.equal(readings(21), '絞[し] 罪[ざい] 悪[あく] 感[かん]');
  assert.equal(readings(22), '僕[ぼく] 一[いっ] 生[しょう] 後[こう] 悔[かい] 気[き]');
  assert.equal(readings(23), '思[おも] 出[で] 何[なん] 意[い] 味[み]');
  assert.equal(readings(26), '君[きみ] 呪[のろ] 寝[ね] 顔[がお] 前[まえ]');
  assert.equal(readings(34), '何[なに] 感[かん] 心[こころ]');
  assert.equal(readings(36), '焼[や] 付[つ] 痛[いた] 残[のこ] 何[な] 故[ぜ]');
  assert.equal(readings(43), '裏[うら] 切[ぎ] 随[ずい] 分[ぶん] 前[まえ] 計[けい] 画[かく]');
  assert.equal(readings(45), '全[すべ] 知[し] 君[きみ] 顔[かお]');
  assert.equal(readings(59), '本[ほん] 望[もう] 受[う] 入[い]');
  assert.equal(readings(62), '許[ゆる] 許[ゆる] 嗚[あ] 呼[あ]');
});

test('bundled 小説 夏と罰 supersedes stale live R2 overlay without timingRevision', () => {
  const staleLive: SongLyricFile = { ...song, timingRevision: undefined };
  assert.equal(resolveLyricSource(staleLive, song), song);
  const newerStudioSave: SongLyricFile = { ...song, timingRevision: (song.timingRevision ?? 1) + 1 };
  assert.equal(resolveLyricSource(newerStudioSave, song), newerStudioSave);
});

test('fullscreen letterbox mode expands the video frame and enlarges text for both singing parties', () => {
  const css = fs.readFileSync(new URL('../../styles/ensemble.css', import.meta.url), 'utf8');
  assert.match(css, /\.ensemble-stage\.ensemble-letterbox\s*\{[\s\S]*?container-type:\s*size;/);
  assert.match(
    css,
    /\.theater-stage\.stage-letterbox:fullscreen\s+\.video-frame-container\s*\{[\s\S]*?width:\s*min\(100%,\s*calc\(100cqh\s*\*\s*var\(--video-ratio/
  );
  assert.match(
    css,
    /\.theater-stage\.stage-letterbox:fullscreen\s+\.ensemble-stage\.ensemble-letterbox\s+\.ensemble-voice\s*\{[\s\S]*?font-size:\s*clamp\(16px,\s*min\(3\.4cqw,\s*5\.2cqh\),\s*64px\);/
  );
});

test('ruby furigana participates in inline flow with horizontal padding so adjacent kanji readings never overlap', () => {
  const lyricsCss = fs.readFileSync(new URL('../../styles/theater/lyrics.css', import.meta.url), 'utf8');
  const rubyBefore = lyricsCss.match(/\.yomitan-ruby::before\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rubyBefore, /display:\s*block;/);
  assert.match(rubyBefore, /padding:\s*0\s+0\.14em;/);
  assert.doesNotMatch(rubyBefore, /position:\s*absolute;/);
});
