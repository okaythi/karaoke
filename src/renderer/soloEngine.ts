import { healTimings } from '../core/contracts';
import { isJapaneseLyrics } from '../domain/text';
import type { Verse } from '../domain/types';
import { followPlayback } from '../playback/frames';
import type { LineMode, RenderEngineController, RenderEngineOptions, WipeTarget } from './types';
import { populateVerseElement } from './verseMarkup';
import { applyWipeTargets } from './wipe';

const LEAD_IN_SECONDS = 4.0;
const JAPANESE_LEAD_IN_SECONDS = 5.0;
const FADE_OUT_GRACE = 0.6;
/** Pre-beat look-ahead window (~2 beats) where Japanese lines hand off early to cue the singer and mount line N+2. */
const JAPANESE_NEXT_CUE_SECONDS = 0.85;
const JAPANESE_POST_RELEASE_HOLD = 0.12;
const UNMOUNTED = -2;

interface LyricLine {
  readonly element: HTMLElement;
  verseIndex: number;
  targets: WipeTarget[];
  written: number[];
  emphasized: boolean;
}

function normalizeLyrics(source?: Verse[]): Verse[] {
  const valid = (source || []).filter(verse => verse && Array.isArray(verse.words) && verse.words.length > 0);
  return healTimings(valid);
}

/**
 * Draws the sung verse and the one after it, wiping each word as it is sung.
 */
export function createSoloEngine(options: RenderEngineOptions): RenderEngineController {
  const { videoElement, containerElement } = options;
  let lyrics = normalizeLyrics(options.lyricsData);
  let japanese = isJapaneseLyrics(lyrics, options.language);
  const globalOffset = options.globalOffset || 0;
  const top: LyricLine = { element: options.topLineElement, verseIndex: UNMOUNTED, targets: [], written: [], emphasized: false };
  const bottom: LyricLine = { element: options.bottomLineElement, verseIndex: UNMOUNTED, targets: [], written: [], emphasized: false };
  let singleLine = false;
  let romajiMode = Boolean(options.romajiMode);
  let glossMode = Boolean(options.glossMode);
  let lastTime = NaN;

  const mount = (line: LyricLine, target: number, stageEmpty: boolean): boolean => {
    if (target === line.verseIndex) return false;
    line.verseIndex = target;
    const verse = lyrics[target];
    if (verse) {
      line.targets = populateVerseElement(line.element, verse, { singleLine, romajiMode, glossMode });
      line.written = [];
      line.element.style.visibility = 'visible';
    } else if (!stageEmpty) {
      line.element.innerHTML = '';
      line.targets = [];
      line.element.classList.remove('k-line-has-ruby', 'k-line-romaji', 'k-line-gloss', 'k-line-dense');
      line.element.style.visibility = 'hidden';
    }
    return true;
  };

  const wipe = (line: LyricLine, time: number, active: number, recent: number, focus: number, upcoming: number): boolean => {
    const verse = lyrics[line.verseIndex];
    if (!verse) return false;
    const isActive = line.verseIndex === active;
    const isRecent = line.verseIndex === recent && focus === recent;
    const isLookaheadCue = japanese && active === -1 && focus === upcoming && line.verseIndex === focus;
    const nowEmphasized = isActive || isRecent || isLookaheadCue;
    const emphasisChanged = line.emphasized !== nowEmphasized;
    line.emphasized = nowEmphasized;
    const isPast =
      (active !== -1 && line.verseIndex < active) ||
      isRecent ||
      (verse.verseEnd > verse.verseStart && time >= verse.verseEnd);
    line.element.classList.toggle('k-line-active', nowEmphasized);
    line.element.classList.toggle('k-line-idle', !nowEmphasized);
    applyWipeTargets(verse, line.targets, line.written, time, { isActive, isPast });
    return emphasisChanged;
  };

  const fitLines = () => {
    top.element.style.fontSize = '';
    bottom.element.style.fontSize = '';
    if (singleLine) {
      if (!top.element.clientWidth) return;
      for (let pass = 0; pass < 2 && top.element.scrollWidth > top.element.clientWidth; pass++) {
        const size = parseFloat(getComputedStyle(top.element).fontSize);
        top.element.style.fontSize = `${(size * top.element.clientWidth) / top.element.scrollWidth}px`;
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

  const currentOffset = () => options.clock?.getOffset() ?? globalOffset;

  const onLineClick = (line: LyricLine, event: MouseEvent) => {
    const verse = lyrics[line.verseIndex];
    if (!verse) return;
    const wordEl = (event.target as Element | null)?.closest<HTMLElement>('[data-start]');
    const start = wordEl && line.element.contains(wordEl) ? Number(wordEl.dataset.start) : verse.verseStart;
    if (Number.isFinite(start) && start >= 0) {
      videoElement.currentTime = Math.max(0, start + currentOffset());
    }
  };
  const onTopClick = (event: MouseEvent) => onLineClick(top, event);
  const onBottomClick = (event: MouseEvent) => onLineClick(bottom, event);
  top.element.addEventListener('click', onTopClick);
  bottom.element.addEventListener('click', onBottomClick);

  const drawAt = (time: number) => {
    if (time === lastTime) return;
    lastTime = time;

    let active = -1;
    let recent = -1;
    let upcoming = -1;
    lyrics.forEach((verse, index) => {
      if (time >= verse.verseStart && time < verse.verseEnd) active = index;
      if (time >= verse.verseEnd && time <= verse.verseEnd + FADE_OUT_GRACE) recent = index;
      if (time < verse.verseStart && upcoming === -1) upcoming = index;
    });

    const leadIn = japanese ? JAPANESE_LEAD_IN_SECONDS : LEAD_IN_SECONDS;
    let focus = -1;
    if (active !== -1) {
      focus = active;
    } else if (
      japanese &&
      upcoming !== -1 &&
      time >= lyrics[upcoming].verseStart - JAPANESE_NEXT_CUE_SECONDS &&
      (recent === -1 || time >= lyrics[recent].verseEnd + JAPANESE_POST_RELEASE_HOLD)
    ) {
      focus = upcoming;
    } else if (recent !== -1) {
      focus = recent;
    } else if (upcoming !== -1 && time >= lyrics[upcoming].verseStart - leadIn) {
      focus = upcoming;
    }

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
      emphasisChanged = wipe(top, time, active, recent, focus, upcoming) || emphasisChanged;
      emphasisChanged = wipe(bottom, time, active, recent, focus, upcoming) || emphasisChanged;
    }
    if (topChanged || bottomChanged || emphasisChanged) fitLines();
  };

  const ownFrames = options.clock
    ? null
    : followPlayback(videoElement, () => drawAt(videoElement.currentTime - globalOffset));
  const unsubscribeClock = options.clock ? options.clock.subscribe(drawAt) : null;

  const redraw = () => {
    lastTime = NaN;
    if (options.clock) drawAt(options.clock.now());
    else ownFrames!.draw();
  };

  const syncModeClasses = () => {
    containerElement.classList.toggle('lyrics-japanese', japanese);
    containerElement.classList.toggle('lyrics-romaji-mode', romajiMode && lyrics.some(v => Boolean(v.romaji?.length)));
    containerElement.classList.toggle(
      'lyrics-gloss-mode',
      glossMode && lyrics.some(v => Boolean(v.romaji?.some(g => Boolean(g.gloss))))
    );
  };

  const setLineMode = (mode: LineMode) => {
    singleLine = mode === 'single';
    containerElement.classList.toggle('lyrics-single-line', singleLine);
    bottom.element.hidden = singleLine;
    top.verseIndex = bottom.verseIndex = UNMOUNTED;
    syncModeClasses();
    redraw();
  };

  const setRomajiMode = (enabled: boolean) => {
    if (romajiMode === enabled) return;
    romajiMode = enabled;
    top.verseIndex = bottom.verseIndex = UNMOUNTED;
    syncModeClasses();
    redraw();
  };

  const setGlossMode = (enabled: boolean) => {
    if (glossMode === enabled) return;
    glossMode = enabled;
    top.verseIndex = bottom.verseIndex = UNMOUNTED;
    syncModeClasses();
    redraw();
  };

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(fitLines) : undefined;
  resizeObserver?.observe(containerElement);
  setLineMode(options.lineMode ?? 'dual');

  const clearLine = (line: LyricLine) => {
    line.element.innerHTML = '';
    line.element.style.fontSize = '';
    line.element.style.visibility = '';
    line.element.classList.remove(
      'k-line-active',
      'k-line-idle',
      'k-line-dense',
      'k-line-romaji',
      'k-line-gloss',
      'k-line-has-ruby'
    );
  };

  return {
    destroy: () => {
      ownFrames?.stop();
      unsubscribeClock?.();
      resizeObserver?.disconnect();
      top.element.removeEventListener('click', onTopClick);
      bottom.element.removeEventListener('click', onBottomClick);
      clearLine(top);
      clearLine(bottom);
      containerElement.style.opacity = '';
      containerElement.classList.remove('lyrics-single-line', 'lyrics-romaji-mode', 'lyrics-gloss-mode', 'lyrics-japanese');
      bottom.element.hidden = false;
    },
    setLineMode,
    setRomajiMode,
    setGlossMode,
    setActiveVoice: () => {},
    refreshTimings: () => {
      lyrics = normalizeLyrics(options.lyricsData);
      japanese = isJapaneseLyrics(lyrics, options.language);
      top.verseIndex = bottom.verseIndex = UNMOUNTED;
      syncModeClasses();
      redraw();
    }
  };
}
