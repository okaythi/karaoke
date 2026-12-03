import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import atarashiiData from '../../data/lyrics/atarashii-gakko.json';
import otonokeData from '../../data/lyrics/creepy-nuts-otonoke.json';
import inoriData from '../../data/lyrics/inori.json';
import jessiData from '../../data/lyrics/jessi-nunu-nana.json';
import luckhaosData from '../../data/lyrics/luckhaos-e-a-uniao-flasco.json';
import nandemonaiyaData from '../../data/lyrics/radwimps-nandemonaiya.json';
import roiData from '../../data/lyrics/videoclub-roi.json';
import { isJapaneseLyrics, mergeBundledRomaji, resolveLyricSource } from '../../core/script';
import { validateSongContract } from '../../core/contracts';
import { createRenderEngine, pieceTiming, wordProgress } from '../renderEngine';
import { buildVerseHtml } from '../verseMarkup';
import type { SongLyricFile, Verse } from '../../types/karaoke';

const otonoke = otonokeData as SongLyricFile;

test('Otonoke lyric contract is valid and every verse has complete romaji word groups', () => {
  const result = validateSongContract(otonoke);
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.equal(otonoke.hasRomaji, true);
  assert.equal(otonoke.lyricsData.length, 69);

  otonoke.lyricsData.forEach((verse, vIdx) => {
    assert.ok(verse.romaji && verse.romaji.length > 0, `Verse ${vIdx} missing romaji groups`);

    let expectedIndex = 0;
    let sliceProgress = 0;

    for (const group of verse.romaji) {
      assert.ok(group.pieces.length > 0, `Verse ${vIdx} has empty romaji group`);
      for (const piece of group.pieces) {
        assert.equal(piece.wordIndex, expectedIndex, `Verse ${vIdx} out-of-order wordIndex`);
        assert.ok(piece.romaji.length > 0, `Verse ${vIdx} empty romaji text`);
        if (piece.slice) {
          assert.ok(Math.abs(piece.slice[0] - sliceProgress) < 1e-9, `Verse ${vIdx} slice gap`);
          assert.ok(piece.slice[1] > piece.slice[0] && piece.slice[1] <= 1, `Verse ${vIdx} invalid slice bounds`);
          sliceProgress = piece.slice[1];
          if (Math.abs(sliceProgress - 1) < 1e-9) {
            expectedIndex++;
            sliceProgress = 0;
          }
        } else {
          assert.equal(sliceProgress, 0, `Verse ${vIdx} unfinished slice before word ${expectedIndex}`);
          expectedIndex++;
        }
      }
    }

    assert.equal(expectedIndex, verse.words.length, `Verse ${vIdx} did not cover all timed words`);
    assert.equal(sliceProgress, 0, `Verse ${vIdx} left trailing slice`);

    const originalJp = verse.words
      .map(w => w.word)
      .filter(w => /[^\x00-\x7f]/.test(w))
      .join('');
    const groupedJp = verse.romaji
      .flatMap(g => g.pieces.map(p => p.japanese ?? ''))
      .join('');
    assert.equal(groupedJp, originalJp, `Verse ${vIdx} Japanese characters above romaji must match original`);
  });
});

test('non-sliced romaji pieces preserve bit-exact word start/end timings and wipe progress', () => {
  const verse = otonoke.lyricsData[4]; // 諦めの悪い輩
  const flatPieces = verse.romaji!.flatMap(g => g.pieces);
  assert.equal(flatPieces.length, verse.words.length);

  flatPieces.forEach((piece, idx) => {
    const word = verse.words[idx];
    const [start, end] = pieceTiming(word.start, word.end, piece.slice);
    assert.equal(start, word.start);
    assert.equal(end, word.end);

    const mid = (word.start + word.end) / 2;
    assert.equal(wordProgress(start, end, mid), wordProgress(word.start, word.end, mid));
  });
});

test('mergeBundledRomaji attaches romaji groups onto a live R2 overlay while keeping live timings', () => {
  const liveOverlay: SongLyricFile = {
    ...otonoke,
    hasRomaji: undefined,
    lyricsData: otonoke.lyricsData.map((verse, idx) => ({
      verseStart: verse.verseStart + (idx === 4 ? 0.005 : 0),
      verseEnd: verse.verseEnd + (idx === 4 ? 0.005 : 0),
      words: verse.words.map(w => ({
        ...w,
        start: idx === 4 ? w.start + 0.005 : w.start,
        end: idx === 4 ? w.end + 0.005 : w.end
      }))
    }))
  };

  const merged = mergeBundledRomaji(liveOverlay, otonoke);
  assert.equal(merged.hasRomaji, true);
  assert.equal(merged.lyricsData[4].words[0].start, otonoke.lyricsData[4].words[0].start + 0.005);
  assert.deepEqual(merged.lyricsData[4].romaji, otonoke.lyricsData[4].romaji);
});

test('renderEngine switches between Japanese and Romaji mid-syllable with identical wipe progress', () => {
  globalThis.cancelAnimationFrame ??= () => {};
  class FakeClassList {
    set = new Set<string>();
    add(...names: string[]) { names.forEach(n => this.set.add(n)); }
    remove(...names: string[]) { names.forEach(n => this.set.delete(n)); }
    toggle(name: string, force?: boolean) {
      const on = force === undefined ? !this.set.has(name) : force;
      if (on) this.set.add(name); else this.set.delete(name);
      return on;
    }
    contains(name: string) { return this.set.has(name); }
  }

  class FakeStyle {
    fontSize = '';
    opacity = '';
    visibility = '';
    props = new Map<string, string>();
    setProperty(k: string, v: string) {
      this.props.set(k, v);
    }
  }

  class FakeElement {
    innerHTML = '';
    hidden = false;
    clientWidth = 800;
    scrollWidth = 400;
    clientHeight = 144;
    scrollHeight = 100;
    dataset: Record<string, string> = {};
    classList = new FakeClassList();
    style = new FakeStyle();
    childrenParsed: FakeElement[] = [];

    addEventListener() {}
    removeEventListener() {}
    contains() { return true; }

    querySelectorAll(selector: string): FakeElement[] {
      // Parse the minimal span attributes needed to verify wipe targets in both modes.
      const results: FakeElement[] = [];
      if (selector === '.word-wrapper') {
        const matches = this.innerHTML.matchAll(/<span class="word-wrapper[^"]*"[^>]*>/g);
        for (const _ of matches) results.push(new FakeElement());
      } else if (selector === '[data-piece-id]') {
        const matches = this.innerHTML.matchAll(/data-piece-id="(\d+)"/g);
        for (const m of matches) {
          const el = new FakeElement();
          el.dataset.pieceId = m[1];
          results.push(el);
        }
      }
      this.childrenParsed = results;
      return results;
    }
  }

  const verse = structuredClone(otonoke.lyricsData[4]); // 諦[あきら] | め | の | 悪[わる] | い | 輩[やから]
  const firstWord = verse.words[0];
  const midFirstWord = (firstWord.start + firstWord.end) / 2;

  const video = {
    currentTime: midFirstWord,
    paused: true,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLVideoElement;

  const container = new FakeElement() as unknown as HTMLElement;
  const top = new FakeElement();
  const bottom = new FakeElement();

  const engine = createRenderEngine({
    videoElement: video,
    containerElement: container,
    topLineElement: top as unknown as HTMLElement,
    bottomLineElement: bottom as unknown as HTMLElement,
    lyricsData: [verse]
  });

  // Default Japanese mode: 6 word-wrappers, first word ("諦") at 50%, second ("め") at 0%.
  assert.ok(top.innerHTML.includes('data-furi="あきら"'));
  assert.ok(top.innerHTML.includes('data-gloss="giving up" data-gloss-group="0"'));
  assert.equal(top.childrenParsed.length, 6);
  const jpFirstWipe = top.childrenParsed[0].style.props.get('--wipe-progress');
  assert.equal(jpFirstWipe, `${wordProgress(firstWord.start, firstWord.end, midFirstWord)}%`);
  assert.equal(top.childrenParsed[1].style.props.get('--wipe-progress'), '0%');

  // Enable interlinear gloss in Japanese mode: clustered under each semantic word with identical wipe progress.
  engine.setGlossMode(true);
  assert.ok(top.classList.contains('k-line-gloss'));
  assert.ok(!top.classList.contains('k-line-romaji'));
  assert.ok(top.innerHTML.includes('class="gloss-word has-gloss"'));
  assert.ok(top.innerHTML.includes('<span class="word-gloss">giving up</span>'));
  assert.ok(top.innerHTML.includes('class="word-gloss word-gloss-empty"'));
  assert.ok(top.innerHTML.includes('data-furi="あきら"'));
  assert.equal(top.childrenParsed.length, 6);
  assert.equal(top.childrenParsed[0].style.props.get('--wipe-progress'), jpFirstWipe);
  assert.equal(top.childrenParsed[1].style.props.get('--wipe-progress'), '0%');

  // Switch to Romaji mode at the exact same timestamp while Gloss stays enabled (concurrent Romaji + Gloss):
  // "Akirame" has "諦め" above it and "giving up" underneath it, with piece 0 at the exact same 50%!
  engine.setRomajiMode(true);
  assert.ok(top.classList.contains('k-line-romaji'));
  assert.ok(top.classList.contains('k-line-gloss'));
  assert.ok(top.innerHTML.includes('class="romaji-word has-gloss"'));
  assert.ok(top.innerHTML.includes('data-gloss="giving up"'));
  assert.ok(top.innerHTML.includes('<span class="word-gloss">giving up</span>'));
  assert.ok(top.innerHTML.includes('class="word-gloss word-gloss-empty"'));
  assert.ok(top.innerHTML.includes('>Akira<'));
  assert.ok(top.innerHTML.includes('>me<'));
  assert.ok(top.innerHTML.includes('>諦<'));
  assert.ok(top.innerHTML.includes('>め<'));

  const piece0Els = top.childrenParsed.filter(el => el.dataset.pieceId === '0');
  const piece1Els = top.childrenParsed.filter(el => el.dataset.pieceId === '1');
  assert.equal(piece0Els.length, 2); // Both Japanese furi ("諦") and romaji base ("Akira")
  assert.equal(piece1Els.length, 2); // Both Japanese furi ("め") and romaji base ("me")
  for (const el of piece0Els) assert.equal(el.style.props.get('--wipe-progress'), jpFirstWipe);
  for (const el of piece1Els) assert.equal(el.style.props.get('--wipe-progress'), '0%');

  // Turn Gloss off while staying in Romaji mode: interlinear glosses disappear cleanly.
  engine.setGlossMode(false);
  assert.ok(top.classList.contains('k-line-romaji'));
  assert.ok(!top.classList.contains('k-line-gloss'));
  assert.ok(!top.innerHTML.includes('class="word-gloss'));

  engine.destroy();
});

test('Otonoke has single contextual glosses without comments or slash alternatives and skips particles, chants and loanwords', () => {
  assert.equal(otonoke.hasGloss, true);
  // Every interlinear gloss is a single contextual meaning (no parentheticals or slash alternatives)
  for (const verse of otonoke.lyricsData) {
    for (const group of verse.romaji ?? []) {
      if (group.gloss) {
        assert.ok(!/[()/]/.test(group.gloss), `Gloss should be a single concise meaning: "${group.gloss}"`);
      }
    }
  }
  // Verse 0: ダンダダン chant has no glosses
  assert.equal(otonoke.lyricsData[0].romaji!.some(g => Boolean(g.gloss)), false);
  // Verse 4: 諦め | の | 悪い | 輩 -> particle の skipped
  assert.equal(otonoke.lyricsData[4].romaji![0].gloss, 'giving up');
  assert.equal(otonoke.lyricsData[4].romaji![1].gloss, undefined);
  assert.equal(otonoke.lyricsData[4].romaji![3].gloss, 'fools');
  // Verse 30: メロディー / リズム skipped, 居着いてる glossed
  assert.ok(otonoke.lyricsData[30].romaji![4].gloss);
  assert.equal(otonoke.lyricsData[30].romaji![5].gloss, undefined);
  assert.equal(otonoke.lyricsData[30].romaji![6].gloss, undefined);
  // Cultural references kept (concise, contextual)
  assert.equal(otonoke.lyricsData[12].romaji![7].gloss, 'possessed');
  assert.equal(otonoke.lyricsData[13].romaji![0].gloss, 'got inside');
  assert.equal(otonoke.lyricsData[45].romaji![4].gloss, 'Shyamalan');
});

test('mergeBundledRomaji attaches bundled glosses onto a live overlay that already has romaji', () => {
  const liveWithRomajiOnly: SongLyricFile = {
    ...otonoke,
    hasGloss: undefined,
    lyricsData: otonoke.lyricsData.map(verse => ({
      ...verse,
      romaji: verse.romaji?.map(({ pieces }) => ({ pieces }))
    }))
  };

  const merged = mergeBundledRomaji(liveWithRomajiOnly, otonoke);
  assert.equal(merged.hasRomaji, true);
  assert.equal(merged.hasGloss, true);
  assert.equal(merged.lyricsData[4].romaji![0].gloss, otonoke.lyricsData[4].romaji![0].gloss);
  assert.equal(merged.lyricsData[4].romaji![1].gloss, undefined);
});

test('resolveLyricSource prefers newer bundled timingRevision over stale live overlay, and newer live Studio saves over bundled', () => {
  const staleLive: SongLyricFile = {
    ...otonoke,
    timingRevision: undefined,
    lyricsData: otonoke.lyricsData.map(v => ({
      ...v,
      words: v.words.map(w => ({ ...w, start: w.start + 0.25, end: w.end + 0.25 }))
    }))
  };
  const newerBundled: SongLyricFile = { ...otonoke, timingRevision: 2 };

  const pickedBundled = resolveLyricSource(staleLive, newerBundled)!;
  assert.equal(pickedBundled.lyricsData[0].words[0].start, newerBundled.lyricsData[0].words[0].start);

  const newerLiveSave: SongLyricFile = { ...staleLive, timingRevision: 3 };
  const pickedLive = resolveLyricSource(newerLiveSave, newerBundled)!;
  assert.equal(pickedLive.lyricsData[0].words[0].start, newerLiveSave.lyricsData[0].words[0].start);
});

function renderedBaseText(verse: Verse, glossMode = false): string {
  const html = buildVerseHtml(verse, { singleLine: false, romajiMode: false, glossMode });
  const withoutHighlights = html
    .replace(/<span class="word-highlight"[^>]*>[\s\S]*?<\/span>/g, '')
    .replace(/<span class="word-gloss[^"]*"[^>]*>[\s\S]*?<\/span>/g, '');
  return withoutHighlights.replace(/<[^>]+>/g, '');
}

test('Otonoke Kanji+Kana mode joins grammatical chunks, spaces only natural pauses/ad-libs, and preserves exact wipe timings', () => {
  // Grammatical chunks stay joined (no wakachigaki)
  assert.equal(renderedBaseText(otonoke.lyricsData[4]), '諦めの悪い輩');
  assert.equal(renderedBaseText(otonoke.lyricsData[16]), '痛みが重なったら');
  assert.equal(renderedBaseText(otonoke.lyricsData[23]), '懐かしい暖かさ');
  assert.equal(renderedBaseText(otonoke.lyricsData[27]), '何度だって生きる');

  // Natural rhythmic pauses, chants, breath breaks, and English ad-libs have single spaces
  assert.equal(renderedBaseText(otonoke.lyricsData[0]), 'ダンダダン ダンダダン ダンダダン ダンダダン ダンダダン');
  assert.equal(renderedBaseText(otonoke.lyricsData[7]), 'Hey くたばらん 黙らん 下がらん 押し通す我儘');
  assert.equal(renderedBaseText(otonoke.lyricsData[17]), 'ココロ カラダ アタマ');
  assert.equal(renderedBaseText(otonoke.lyricsData[20]), '暗闇から 御然らば ayy');
  assert.equal(renderedBaseText(otonoke.lyricsData[21]), '飛び立って行く 彼方 ayy');
  assert.equal(renderedBaseText(otonoke.lyricsData[26]), '飛び立って行く 彼方 hoo');
  assert.equal(renderedBaseText(otonoke.lyricsData[30]), '胸の奥に居着いてる メロディー リズムに');
  assert.equal(renderedBaseText(otonoke.lyricsData[53], true), '暗闇から 御然らば ayy');
  assert.equal(renderedBaseText(otonoke.lyricsData[54], true), '飛び立って行く 彼方 ayy');

  // Verify spaces sit outside .word-wrapper so ruby centering and syllable wipe timings are bit-identical
  const v20 = otonoke.lyricsData[20];
  const v20WithoutSpaces: Verse = {
    ...v20,
    words: v20.words.map(({ spaceAfter: _s, ...rest }) => rest)
  };
  const htmlSpaced = buildVerseHtml(v20, { singleLine: false, romajiMode: false });
  const htmlPlain = buildVerseHtml(v20WithoutSpaces, { singleLine: false, romajiMode: false });
  const wrappersSpaced = [...htmlSpaced.matchAll(/<span class="word-wrapper[^"]*"[^>]*>[\s\S]*?<\/span><\/span>/g)].map(m => m[0]);
  const wrappersPlain = [...htmlPlain.matchAll(/<span class="word-wrapper[^"]*"[^>]*>[\s\S]*?<\/span><\/span>/g)].map(m => m[0]);
  assert.equal(wrappersSpaced.length, v20.words.length);
  assert.deepEqual(wrappersSpaced, wrappersPlain);
});

test('all Japanese songs enable high-contrast look-ahead mode and pre-beat line promotion without affecting non-Japanese songs', () => {
  assert.equal(isJapaneseLyrics((otonokeData as SongLyricFile).lyricsData, 'ja'), true);
  assert.equal(isJapaneseLyrics((nandemonaiyaData as SongLyricFile).lyricsData), true);
  assert.equal(isJapaneseLyrics((atarashiiData as SongLyricFile).lyricsData), true);
  assert.equal(isJapaneseLyrics((inoriData as SongLyricFile).lyricsData), true);

  assert.equal(isJapaneseLyrics((roiData as SongLyricFile).lyricsData), false);
  assert.equal(isJapaneseLyrics((jessiData as SongLyricFile).lyricsData), false);
  assert.equal(isJapaneseLyrics((luckhaosData as SongLyricFile).lyricsData), false);

  const lyricsCss = fs.readFileSync(new URL('../../styles/theater/lyrics.css', import.meta.url), 'utf8');
  assert.match(lyricsCss, /\.lyrics-japanese\s+\.k-line-idle\s*\{[\s\S]*?opacity:\s*0\.92;/);
  assert.match(lyricsCss, /\.lyrics-japanese\s+\.k-line-idle\s+\.yomitan-ruby::before\s*\{[\s\S]*?opacity:\s*1;/);

  globalThis.cancelAnimationFrame ??= () => {};
  const makeLine = () => {
    const classes = new Set<string>();
    return {
      innerHTML: '',
      hidden: false,
      clientWidth: 800,
      scrollWidth: 400,
      clientHeight: 156,
      scrollHeight: 90,
      style: { fontSize: '', opacity: '', visibility: '', setProperty() {} },
      classList: {
        add: (...n: string[]) => n.forEach(c => classes.add(c)),
        remove: (...n: string[]) => n.forEach(c => classes.delete(c)),
        toggle: (n: string, f?: boolean) => {
          const on = f === undefined ? !classes.has(n) : f;
          if (on) classes.add(n);
          else classes.delete(n);
          return on;
        },
        contains: (n: string) => classes.has(n)
      },
      addEventListener() {},
      removeEventListener() {},
      contains: () => true,
      querySelectorAll: () => []
    };
  };

  const container = makeLine();
  const top = makeLine();
  const bottom = makeLine();
  // Verse 3 ends at 10.78s, Verse 4 starts at 11.19s (0.41s gap = ~1 beat).
  // At 10.95s (0.24s before Verse 4 starts), look-ahead hands off early so Verse 0/1 slot cues next line & mounts preview.
  const v0 = otonoke.lyricsData[3];
  const v1 = otonoke.lyricsData[4];
  const v2 = otonoke.lyricsData[5];
  const video = {
    currentTime: 10.95,
    paused: true,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLVideoElement;

  const engine = createRenderEngine({
    videoElement: video,
    containerElement: container as unknown as HTMLElement,
    topLineElement: top as unknown as HTMLElement,
    bottomLineElement: bottom as unknown as HTMLElement,
    lyricsData: [v0, v1, v2]
  });

  assert.equal(container.classList.contains('lyrics-japanese'), true);
  // v1 (index 1 -> bottom slot) is already promoted to active cue before 11.19s, while v2 (index 2 -> top slot) is mounted for look-ahead!
  assert.equal(bottom.classList.contains('k-line-active'), true);
  assert.ok(bottom.innerHTML.includes('諦'));
  assert.equal(top.classList.contains('k-line-idle'), true);
  assert.ok(top.innerHTML.includes('束'));

  engine.destroy();
  assert.equal(container.classList.contains('lyrics-japanese'), false);
});
