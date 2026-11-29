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
}

export function shouldRenderRomaji(verse: Verse, romajiMode: boolean): boolean {
  return romajiMode && Boolean(verse.romaji?.length);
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

function buildRomajiVerseHtml(verse: Verse): string {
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

      return `<span class="romaji-word"${groupStartAttr}${glossAttr}>${furiRow}${baseRow}</span>`;
    })
    .join('');

  return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
}

export function buildVerseHtml(verse: Verse, { singleLine, romajiMode }: VerseRenderConfig): string {
  if (shouldRenderRomaji(verse, romajiMode)) return buildRomajiVerseHtml(verse);

  const glossByWord = buildWordGlossMap(verse);
  const words = verse.words
    .map((word, wordIndex) => {
      const hasBreak = !singleLine && /\r?\n/.test(word.word);
      const text = lyricHtml(word.word.replace(/\r?\n/g, singleLine ? ' ' : ''));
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
      return hasBreak ? `${span}<span class="k-verse-break" aria-hidden="true"></span>` : span;
    })
    .join('');

  return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
}

/** Mounts a verse's markup onto `element`, updates density/ruby/romaji classes, and collects its wipe targets. */
export function populateVerseElement(
  element: HTMLElement,
  verse: Verse,
  config: VerseRenderConfig,
  { applyDensity = true }: { applyDensity?: boolean } = {}
): WipeTarget[] {
  const useRomaji = shouldRenderRomaji(verse, config.romajiMode);
  element.innerHTML = buildVerseHtml(verse, config);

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
    const chars = verse.words.reduce((sum, word) => sum + word.word.length, 0);
    element.classList.toggle('k-line-dense', chars > DENSE_VERSE_CHARS);
  }
  element.classList.remove('k-line-romaji');
  element.classList.toggle('k-line-has-ruby', verse.words.some(word => Boolean(word.furigana)));
  return wrappers.map((el, idx) => ({ wordIndex: idx, elements: [el] }));
}
