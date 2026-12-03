import { escapeHtml, lyricHtml } from '../core/html';
import { isTimed } from '../core/parts';
import { hasCjk } from '../domain/text';
import type { Verse } from '../domain/types';
import type { WipeTarget } from './types';
import { pieceTiming } from './wipe';

export const DENSE_VERSE_CHARS = 28;
export const DENSE_ROMAJI_CHARS = 46;

export interface VerseRenderConfig {
  singleLine: boolean;
  romajiMode: boolean;
  glossMode?: boolean;
}

export function shouldRenderRomaji(verse: Verse, romajiMode: boolean): boolean {
  return romajiMode && Boolean(verse.romaji?.length);
}

export function shouldRenderGloss(verse: Verse, glossMode?: boolean): boolean {
  return Boolean(glossMode && verse.romaji?.some(group => Boolean(group.gloss)));
}

export function buildWordGlossMap(verse: Verse): Map<number, { gloss: string; group: string }> {
  const result = new Map<number, { gloss: string; group: string }>();
  if (!verse.romaji?.length) return result;
  const grouped = new Map<number, { glosses: string[]; groupIds: number[] }>();
  verse.romaji.forEach((group, gIdx) => {
    if (!group.gloss) return;
    for (const piece of group.pieces) {
      let entry = grouped.get(piece.wordIndex);
      if (!entry) {
        entry = { glosses: [], groupIds: [] };
        grouped.set(piece.wordIndex, entry);
      }
      if (!entry.glosses.includes(group.gloss)) entry.glosses.push(group.gloss);
      if (!entry.groupIds.includes(gIdx)) entry.groupIds.push(gIdx);
    }
  });
  grouped.forEach((entry, wordIndex) => {
    result.set(wordIndex, {
      gloss: entry.glosses.join(' · '),
      group: entry.groupIds.length === 1 ? String(entry.groupIds[0]) : `w-${wordIndex}`
    });
  });
  return result;
}

/**
 * Merges overlapping gloss groups (e.g. a single timed token sliced across two romaji groups)
 * so every timed word belongs to at most one interlinear gloss cluster.
 */
function buildGlossClusters(verse: Verse): Map<number, { id: number; gloss: string }> {
  const result = new Map<number, { id: number; gloss: string }>();
  const groups = verse.romaji;
  if (!groups?.length) return result;

  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = id;
    while (cur !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
  };

  const wordOwner = new Map<number, number>();
  groups.forEach((group, gIdx) => {
    if (!group.gloss) return;
    parent.set(gIdx, gIdx);
    for (const piece of group.pieces) {
      const existing = wordOwner.get(piece.wordIndex);
      if (existing === undefined) wordOwner.set(piece.wordIndex, gIdx);
      else unite(existing, gIdx);
    }
  });

  const clusterGlosses = new Map<number, string[]>();
  groups.forEach((group, gIdx) => {
    if (!group.gloss || !parent.has(gIdx)) return;
    const root = find(gIdx);
    let list = clusterGlosses.get(root);
    if (!list) {
      list = [];
      clusterGlosses.set(root, list);
    }
    if (!list.includes(group.gloss)) list.push(group.gloss);
  });

  wordOwner.forEach((gIdx, wordIndex) => {
    const root = find(gIdx);
    const glosses = clusterGlosses.get(root);
    if (glosses?.length) {
      result.set(wordIndex, { id: root, gloss: glosses.join(' · ') });
    }
  });

  return result;
}

function buildRomajiVerseHtml(verse: Verse, showGloss: boolean): string {
  const groups = verse.romaji!;
  const verseHasJapanese = groups.some(group => group.pieces.some(piece => Boolean(piece.japanese)));
  let pieceId = 0;

  const words = groups
    .map(group => {
      const groupPieces = group.pieces.map(piece => {
        const id = pieceId++;
        const word = verse.words[piece.wordIndex];
        const timed = word && isTimed(word);
        const [pStart] = timed ? pieceTiming(word.start, word.end, piece.slice) : [0, 0];
        const startAttr = timed ? ` data-start="${pStart}"` : '';
        return { id, piece, startAttr, firstStart: timed ? pStart : undefined };
      });
      const firstTimed = groupPieces.find(entry => entry.firstStart !== undefined)?.firstStart;
      const groupStartAttr = firstTimed !== undefined ? ` data-start="${firstTimed}"` : '';
      const glossAttr = group.gloss ? ` data-gloss="${escapeHtml(group.gloss)}"` : '';
      const groupHasJapanese = groupPieces.some(entry => Boolean(entry.piece.japanese));

      const furiRow = !verseHasJapanese
        ? ''
        : groupHasJapanese
          ? `<span class="romaji-furi" aria-hidden="true">${groupPieces
              .filter(entry => Boolean(entry.piece.japanese))
              .map(entry => {
                const jp = lyricHtml(entry.piece.japanese!);
                return `<span class="romaji-furi-piece" data-piece-id="${entry.id}"${entry.startAttr}><span class="word-base">${jp}</span><span class="word-highlight" aria-hidden="true">${jp}</span></span>`;
              })
              .join('')}</span>`
          : '<span class="romaji-furi romaji-furi-empty" aria-hidden="true"></span>';

      const baseRow = `<span class="romaji-base-row">${groupPieces
        .map(entry => {
          const romaji = lyricHtml(entry.piece.romaji.replace(/\r?\n/g, ' '));
          return `<span class="word-wrapper word-romaji" data-piece-id="${entry.id}"${entry.startAttr}><span class="word-base">${romaji}</span><span class="word-highlight" aria-hidden="true">${romaji}</span></span>`;
        })
        .join('')}</span>`;

      const glossRow = !showGloss
        ? ''
        : group.gloss
          ? `<span class="word-gloss">${escapeHtml(group.gloss)}</span>`
          : '<span class="word-gloss word-gloss-empty" aria-hidden="true"></span>';

      const glossClass = showGloss && group.gloss ? ' has-gloss' : '';
      return `<span class="romaji-word${glossClass}"${groupStartAttr}${glossAttr}>${furiRow}${baseRow}${glossRow}</span>`;
    })
    .join('');

  return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
}

export function buildVerseHtml(verse: Verse, { singleLine, romajiMode, glossMode }: VerseRenderConfig): string {
  const showGloss = shouldRenderGloss(verse, glossMode);
  if (shouldRenderRomaji(verse, romajiMode)) return buildRomajiVerseHtml(verse, showGloss);

  const glossByWord = buildWordGlossMap(verse);
  const renderWordSpan = (wordIndex: number) => {
    const word = verse.words[wordIndex];
    const hasBreak = !singleLine && /\r?\n/.test(word.word);
    const hasSpace = !hasBreak && Boolean(word.spaceAfter) && wordIndex < verse.words.length - 1;
    const rawText = hasSpace ? word.word.replace(/ +$/, '') : word.word;
    const text = lyricHtml(rawText.replace(/\r?\n/g, singleLine ? ' ' : ''));
    const display = word.furigana
      ? `<span class="yomitan-ruby" data-furi="${escapeHtml(word.furigana)}"><span class="ruby-base">${text}</span></span>`
      : text;
    const classes = `word-wrapper${word.furigana ? ' word-has-ruby' : ''}${hasCjk(word.word) ? ' word-cjk' : ''}`;
    const startAttr = isTimed(word) ? ` data-start="${word.start}"` : '';
    const glossInfo = glossByWord.get(wordIndex);
    const glossAttrs = glossInfo
      ? ` data-gloss="${escapeHtml(glossInfo.gloss)}" data-gloss-group="${glossInfo.group}"`
      : '';
    const span = `<span class="${classes}"${startAttr}${glossAttrs}><span class="word-base">${display}</span><span class="word-highlight" aria-hidden="true">${display}</span></span>`;
    return { span, hasBreak, hasSpace };
  };

  if (!showGloss) {
    const words = verse.words
      .map((_, wordIndex) => {
        const { span, hasBreak, hasSpace } = renderWordSpan(wordIndex);
        if (hasBreak) return `${span}<span class="k-verse-break" aria-hidden="true"></span>`;
        if (hasSpace) return `${span}<span class="k-word-space"> </span>`;
        return span;
      })
      .join('');
    return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
  }

  const clusters = buildGlossClusters(verse);
  const parts: string[] = [];
  let i = 0;
  while (i < verse.words.length) {
    const cluster = clusters.get(i);
    const spans: string[] = [];
    let endedWithBreak = false;
    let endedWithSpace = false;
    if (cluster) {
      while (i < verse.words.length && clusters.get(i)?.id === cluster.id) {
        const { span, hasBreak, hasSpace } = renderWordSpan(i);
        spans.push(span);
        i++;
        if (hasBreak) {
          endedWithBreak = true;
          break;
        }
        if (hasSpace) {
          if (i < verse.words.length && clusters.get(i)?.id === cluster.id) {
            spans.push('<span class="k-word-space"> </span>');
          } else {
            endedWithSpace = true;
          }
        }
      }
      parts.push(
        `<span class="gloss-word has-gloss"><span class="gloss-base-row">${spans.join('')}</span><span class="word-gloss">${escapeHtml(cluster.gloss)}</span></span>`
      );
    } else {
      const { span, hasBreak, hasSpace } = renderWordSpan(i);
      spans.push(span);
      i++;
      endedWithBreak = hasBreak;
      endedWithSpace = hasSpace;
      parts.push(
        `<span class="gloss-word"><span class="gloss-base-row">${spans.join('')}</span><span class="word-gloss word-gloss-empty" aria-hidden="true"></span></span>`
      );
    }
    if (endedWithBreak) parts.push('<span class="k-verse-break" aria-hidden="true"></span>');
    else if (endedWithSpace) parts.push('<span class="k-word-space"> </span>');
  }

  const words = parts.join('');
  return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
}

/** Mounts a verse's markup onto `element`, updates density/ruby/romaji/gloss classes, and collects its wipe targets. */
export function populateVerseElement(
  element: HTMLElement,
  verse: Verse,
  config: VerseRenderConfig,
  { applyDensity = true }: { applyDensity?: boolean } = {}
): WipeTarget[] {
  const useRomaji = shouldRenderRomaji(verse, config.romajiMode);
  const showGloss = shouldRenderGloss(verse, config.glossMode);
  element.innerHTML = buildVerseHtml(verse, config);
  element.classList.toggle('k-line-gloss', showGloss);

  if (useRomaji) {
    const flatPieces = verse.romaji!.flatMap(group => group.pieces);
    const byPiece: HTMLElement[][] = flatPieces.map(() => []);
    for (const el of element.querySelectorAll<HTMLElement>('[data-piece-id]')) {
      const idx = Number(el.dataset.pieceId);
      if (byPiece[idx]) byPiece[idx].push(el);
    }
    if (applyDensity) {
      const romajiChars = verse.romaji!.reduce(
        (sum, group) => sum + group.pieces.reduce((s, piece) => s + piece.romaji.length, 0),
        Math.max(0, verse.romaji!.length - 1)
      );
      element.classList.toggle('k-line-dense', romajiChars > DENSE_ROMAJI_CHARS);
    }
    element.classList.add('k-line-romaji');
    element.classList.remove('k-line-has-ruby');
    return flatPieces.map((piece, idx) => ({
      wordIndex: piece.wordIndex,
      slice: piece.slice,
      elements: byPiece[idx]
    }));
  }

  const wrappers = Array.from(element.querySelectorAll<HTMLElement>('.word-wrapper'));
  if (applyDensity) {
    const chars = verse.words.reduce(
      (sum, word, idx) => sum + word.word.length + (word.spaceAfter && idx < verse.words.length - 1 ? 1 : 0),
      0
    );
    element.classList.toggle('k-line-dense', chars > DENSE_VERSE_CHARS);
  }
  element.classList.remove('k-line-romaji');
  element.classList.toggle('k-line-has-ruby', verse.words.some(word => Boolean(word.furigana)));
  return wrappers.map((el, idx) => ({ wordIndex: idx, elements: [el] }));
}
