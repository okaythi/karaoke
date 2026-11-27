import { escapeHtml, lyricHtml } from '../core/html';
import { hasCjk } from '../core/script';
import { followPlayback } from '../playback/frames';
import { isTimed } from '../core/parts';
import { autoHealTimings } from '../core/contracts';
import { createEnsembleEngine } from './ensemble';
import type { LyricPart, Verse } from '../types/karaoke';

export type LineMode = 'dual' | 'single';

export interface RenderEngineOptions {
  videoElement: HTMLVideoElement;
  containerElement: HTMLElement;
  topLineElement: HTMLElement;
  bottomLineElement: HTMLElement;
  lyricsData?: Verse[];
  parts?: LyricPart[];
  globalOffset?: number;
  /** A compact lyric lane alongside an instrumental score. */
  lineMode?: LineMode;
  /** Places the rightmost singer in the top video bar and leftmost singer in the bottom video bar. */
  letterboxBars?: boolean;
  /** Displays romanized words on the main baseline with the Japanese words aligned above each word. */
  romajiMode?: boolean;
}

export interface RenderEngineController {
  destroy: () => void;
  setLineMode: (mode: LineMode) => void;
  setRomajiMode?: (enabled: boolean) => void;
  /** Redraw changed timestamps without remounting the lyric renderer. */
  refreshTimings: () => void;
}

/** A verse appears this long before its first word is sung. */
const LEAD_IN_SECONDS = 4.0;
/** A finished verse stays this long before it clears. */
const FADE_OUT_GRACE = 0.6;
/** A word without an end time wipes over this long. */
const UNTIMED_WORD_SECONDS = 1.2;
/** Verses longer than this are set smaller. */
const DENSE_VERSE_CHARS = 28;
/** Romanized verses longer than this are set smaller. */
const DENSE_ROMAJI_CHARS = 46;
/** No verse is on this line, and none has been since the last reset. */
const UNMOUNTED = -2;

/** Wipe percentage of one word at `time` on an active line. */
export const wordProgress = (start: number, end: number, time: number): number => {
  const wordEnd = end > start ? end : start + UNTIMED_WORD_SECONDS;
  if (time <= start) return 0;
  if (time >= wordEnd) return 100;
  return ((time - start) / (wordEnd - start)) * 100;
};

/** One timed wipe unit mapped to a `Verse.words` entry (and optional sub-slice) plus its DOM spans. */
interface WipeTarget {
  wordIndex: number;
  slice?: [number, number];
  elements: HTMLElement[];
}

/** One physical lyric line and the verse it currently shows. */
interface LyricLine {
  readonly element: HTMLElement;
  verseIndex: number;
  targets: WipeTarget[];
  /** Last wipe written per target; unchanged targets are not touched again. */
  written: number[];
  emphasized: boolean;
}

const speakerKey = (speaker?: string): string =>
  speaker?.replace(/<[^>]*>/g, '').replace(/:$/, '').trim().toLowerCase() || '';

/** Effective `[start, end]` window for a piece referencing `word` with an optional `[s0, s1]` slice. */
export const pieceTiming = (start: number, end: number, slice?: [number, number]): [number, number] => {
  if (!slice || end <= start) return [start, end];
  const span = end - start;
  return [start + span * slice[0], start + span * slice[1]];
};

/**
 * Draws the sung verse and the one after it, wiping each word as it is sung.
 *
 * Verses alternate between the two lines: even verses on the top line, odd
 * ones on the bottom, each mounted ahead of time so the eye can read on. A
 * verse appears no earlier than four seconds before it starts; through
 * instrumental breaks the stage is empty. In single-line mode only the
 * current verse is shown, fitted to one line.
 */
export function createRenderEngine(options: RenderEngineOptions): RenderEngineController {
  if (options.parts?.length || options.lyricsData?.some(verse => verse.speaker || verse.speakers?.length)) return createEnsembleEngine(options);
  const { videoElement, containerElement } = options;
  const lyrics = (options.lyricsData || []).filter(verse => verse && Array.isArray(verse.words) && verse.words.length > 0);
  autoHealTimings(lyrics);
  const globalOffset = options.globalOffset || 0;
  const top: LyricLine = { element: options.topLineElement, verseIndex: UNMOUNTED, targets: [], written: [], emphasized: false };
  const bottom: LyricLine = { element: options.bottomLineElement, verseIndex: UNMOUNTED, targets: [], written: [], emphasized: false };
  let singleLine = false;
  let romajiMode = Boolean(options.romajiMode);
  let lastTime = NaN;

  const isRomajiVerse = (verse: Verse): boolean => romajiMode && Boolean(verse.romaji?.length);

  const wordGlossMap = (verse: Verse): Map<number, { gloss: string; group: string }> => {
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
  };

  const romajiVerseHtml = (verse: Verse): string => {
    const groups = verse.romaji!;
    const verseHasJapanese = groups.some(group => group.pieces.some(piece => !!piece.japanese));
    let pieceId = 0;
    const words = groups.map(group => {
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
      const groupHasJapanese = groupPieces.some(entry => !!entry.piece.japanese);

      const furiRow = !verseHasJapanese
        ? ''
        : groupHasJapanese
          ? `<span class="romaji-furi" aria-hidden="true">${groupPieces
              .filter(entry => !!entry.piece.japanese)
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
    }).join('');
    return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
  };

  const verseHtml = (verse: Verse): string => {
    if (isRomajiVerse(verse)) return romajiVerseHtml(verse);
    const glossByWord = wordGlossMap(verse);
    const words = verse.words.map((word, wordIndex) => {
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
    }).join('');
    return verse.translation ? `${words}<span class="k-line-translation">${lyricHtml(verse.translation)}</span>` : words;
  };

  /** Puts verse `target` on the line. Returns whether the line's content changed. */
  const mount = (line: LyricLine, target: number, stageEmpty: boolean): boolean => {
    if (target === line.verseIndex) return false;
    line.verseIndex = target;
    const verse = lyrics[target];
    if (verse) {
      const useRomaji = isRomajiVerse(verse);
      line.element.innerHTML = verseHtml(verse);
      if (useRomaji) {
        const flatPieces = verse.romaji!.flatMap(group => group.pieces);
        const byPiece: HTMLElement[][] = flatPieces.map(() => []);
        for (const el of line.element.querySelectorAll<HTMLElement>('[data-piece-id]')) {
          const idx = Number(el.dataset.pieceId);
          if (byPiece[idx]) byPiece[idx].push(el);
        }
        line.targets = flatPieces.map((piece, idx) => ({
          wordIndex: piece.wordIndex,
          slice: piece.slice,
          elements: byPiece[idx]
        }));
        const romajiChars = verse.romaji!.reduce(
          (sum, group) => sum + group.pieces.reduce((s, piece) => s + piece.romaji.length, 0),
          Math.max(0, verse.romaji!.length - 1)
        );
        line.element.classList.toggle('k-line-dense', romajiChars > DENSE_ROMAJI_CHARS);
        line.element.classList.add('k-line-romaji');
        line.element.classList.remove('k-line-has-ruby');
      } else {
        const wrappers = Array.from(line.element.querySelectorAll<HTMLElement>('.word-wrapper'));
        line.targets = wrappers.map((el, idx) => ({ wordIndex: idx, elements: [el] }));
        line.element.classList.toggle('k-line-dense', verse.words.reduce((sum, word) => sum + word.word.length, 0) > DENSE_VERSE_CHARS);
        line.element.classList.remove('k-line-romaji');
        line.element.classList.toggle('k-line-has-ruby', verse.words.some(word => !!word.furigana));
      }
      line.written = [];
      line.element.dataset.speaker = speakerKey(verse.speaker);
      line.element.style.visibility = 'visible';
    } else if (!stageEmpty) {
      line.element.innerHTML = '';
      line.targets = [];
      line.element.classList.remove('k-line-has-ruby', 'k-line-romaji');
      line.element.style.visibility = 'hidden';
    }
    // Otherwise the stage is fading out, and the old words stay in place under the fade.
    return true;
  };

  const wipe = (line: LyricLine, time: number, active: number, recent: number): boolean => {
    const verse = lyrics[line.verseIndex];
    if (!verse) return false;
    const isActive = line.verseIndex === active;
    const isRecent = line.verseIndex === recent;
    const nowEmphasized = isActive || isRecent;
    const emphasisChanged = line.emphasized !== nowEmphasized;
    line.emphasized = nowEmphasized;
    const isPast = (active !== -1 && line.verseIndex < active) || isRecent || (verse.verseEnd > verse.verseStart && time >= verse.verseEnd);
    line.element.classList.toggle('k-line-active', nowEmphasized);
    line.element.classList.toggle('k-line-idle', !nowEmphasized);
    line.targets.forEach((target, index) => {
      const word = verse.words[target.wordIndex];
      if (!word || !target.elements.length) return;
      const [start, end] = pieceTiming(word.start, word.end, target.slice);
      const progress = !isTimed(word)
        ? 0
        : isPast || (time >= end && end > start)
        ? 100
        : isActive
        ? wordProgress(start, end, time)
        : 0;
      if (line.written[index] === progress) return;
      line.written[index] = progress;
      const value = `${progress}%`;
      for (const el of target.elements) {
        el.style.setProperty('--wipe-progress', value);
      }
    });
    return emphasisChanged;
  };

  // Fits the lyrics when a verse changes, active sizing flips, or the stage is resized,
  // so measurement stays out of the per-frame wipe.
  const fitLines = () => {
    top.element.style.fontSize = '';
    bottom.element.style.fontSize = '';
    if (singleLine) {
      if (!top.element.clientWidth) return;
      for (let pass = 0; pass < 2 && top.element.scrollWidth > top.element.clientWidth; pass++) {
        const size = parseFloat(getComputedStyle(top.element).fontSize);
        top.element.style.fontSize = `${size * top.element.clientWidth / top.element.scrollWidth}px`;
      }
      return;
    }
    if (!containerElement.clientHeight) return;
    for (let pass = 0; pass < 3 && containerElement.scrollHeight > containerElement.clientHeight; pass++) {
      const ratio = Math.max(0.72, (containerElement.clientHeight - 2) / containerElement.scrollHeight);
      for (const line of [top, bottom]) {
        if (!line.targets.length) continue;
        const size = parseFloat(getComputedStyle(line.element).fontSize);
        line.element.style.fontSize = `${(size * ratio).toFixed(2)}px`;
      }
    }
  };

  const onLineClick = (line: LyricLine, event: MouseEvent) => {
    const verse = lyrics[line.verseIndex];
    if (!verse) return;
    const wordEl = (event.target as Element | null)?.closest<HTMLElement>('[data-start]');
    const start = wordEl && line.element.contains(wordEl) ? Number(wordEl.dataset.start) : verse.verseStart;
    if (Number.isFinite(start) && start >= 0) {
      videoElement.currentTime = Math.max(0, start + globalOffset);
    }
  };
  const onTopClick = (event: MouseEvent) => onLineClick(top, event);
  const onBottomClick = (event: MouseEvent) => onLineClick(bottom, event);
  top.element.addEventListener('click', onTopClick);
  bottom.element.addEventListener('click', onBottomClick);

  const draw = () => {
    const time = videoElement.currentTime - globalOffset;
    if (time === lastTime) return;
    lastTime = time;

    let active = -1;
    let recent = -1;
    let upcoming = -1;
    lyrics.forEach((verse, index) => {
      // Verses can overlap: the newly started line takes focus immediately.
      if (time >= verse.verseStart && time < verse.verseEnd) active = index;
      if (time >= verse.verseEnd && time <= verse.verseEnd + FADE_OUT_GRACE) recent = index;
      if (time < verse.verseStart && upcoming === -1) upcoming = index;
    });

    // The verse in focus: being sung, else just finished, else about to start.
    let focus = -1;
    if (active !== -1) focus = active;
    else if (recent !== -1) focus = recent;
    else if (upcoming !== -1 && time >= lyrics[upcoming].verseStart - LEAD_IN_SECONDS) focus = upcoming;

    // The focused verse takes the line matching its parity; the other line holds the verse after it.
    let topTarget = -1;
    let bottomTarget = -1;
    if (focus !== -1) {
      const next = focus + 1 < lyrics.length ? focus + 1 : -1;
      if (singleLine) topTarget = focus;
      else if (focus % 2 === 0) [topTarget, bottomTarget] = [focus, next];
      else [topTarget, bottomTarget] = [next, focus];
    }

    const topChanged = mount(top, topTarget, focus === -1);
    const bottomChanged = mount(bottom, bottomTarget, focus === -1);

    containerElement.style.opacity = focus === -1 ? '0' : '1';
    let emphasisChanged = false;
    if (focus !== -1) {
      emphasisChanged = wipe(top, time, active, recent) || emphasisChanged;
      emphasisChanged = wipe(bottom, time, active, recent) || emphasisChanged;
    }
    if (topChanged || bottomChanged || emphasisChanged) fitLines();
  };

  const frames = followPlayback(videoElement, draw);
  const redraw = () => {
    lastTime = NaN;
    frames.draw();
  };

  const syncRomajiClass = () => {
    containerElement.classList.toggle('lyrics-romaji-mode', romajiMode && lyrics.some(v => !!v.romaji?.length));
  };

  const setLineMode = (mode: LineMode) => {
    singleLine = mode === 'single';
    containerElement.classList.toggle('lyrics-single-line', singleLine);
    // The score's lyric lane never reserves a second verse.
    bottom.element.hidden = singleLine;
    top.verseIndex = bottom.verseIndex = UNMOUNTED;
    syncRomajiClass();
    redraw();
  };

  const setRomajiMode = (enabled: boolean) => {
    if (romajiMode === enabled) return;
    romajiMode = enabled;
    top.verseIndex = bottom.verseIndex = UNMOUNTED;
    syncRomajiClass();
    redraw();
  };

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(fitLines) : undefined;
  resizeObserver?.observe(containerElement);
  setLineMode(options.lineMode ?? 'dual');

  return {
    destroy: () => {
      frames.stop();
      resizeObserver?.disconnect();
      top.element.removeEventListener('click', onTopClick);
      bottom.element.removeEventListener('click', onBottomClick);
      top.element.style.fontSize = '';
      bottom.element.style.fontSize = '';
      top.element.classList.remove('k-line-romaji', 'k-line-has-ruby');
      bottom.element.classList.remove('k-line-romaji', 'k-line-has-ruby');
      containerElement.classList.remove('lyrics-single-line', 'lyrics-romaji-mode');
      bottom.element.hidden = false;
    },
    setLineMode,
    setRomajiMode,
    refreshTimings: redraw
  };
}
