import * as F from '../core/fraction';
import { engrave, type Engraving } from '../layout/engrave';
import { ScoreIndex } from '../model/query';
import { GlideController } from '../playback/glide';
import { playheadAnchors, playheadTime, playheadX, type PlayheadAnchor } from '../playback/playhead';
import { renderSystemView, type RenderedSystem } from '../render/svg';
import type { SongScore } from '../songs';
import { DEFAULT_SHEET, StyleResolver } from '../style/style';
import type { PlaybackClock } from '../../playback/clock';
import { followPlayback } from '../../playback/frames';

export interface ScoreViewController {
  renderNow(): void;
  destroy(): void;
}

export interface ScoreViewOptions {
  globalOffset?: number;
  clock?: PlaybackClock;
}

const COMPACT_QUERY = '(max-width: 768px) and (orientation: portrait)';
const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDE_FRAME = 30;
const DESKTOP_FRAME = 20;
const WIDE_SPACING_SCALE = 0.9568;
const COMPACT_MIN_SPACES = 46;
const COMPACT_MAX_SPACES = 80;
const COMPACT_GAP = 10;
const MARGIN = 1.2;
const LEFT_ROOM = 3;
const MAX_CACHED_ENGRAVINGS = 6;

interface Shown {
  readonly system: number;
  readonly view: RenderedSystem;
  readonly glide: GlideController;
  readonly anchors: readonly PlayheadAnchor[];
  readonly playhead: SVGLineElement;
}

interface Slot {
  readonly element: HTMLDivElement;
  shown?: Shown;
}

function maxNoteEnd(song: SongScore): number {
  let max = 0;
  for (const note of song.timing.notes.values()) {
    if (note.soundingEnd > max) max = note.soundingEnd;
  }
  return max;
}

function staffBounds(staffTops: ReadonlyMap<string, number>): { minTop: number; maxTop: number } {
  let minTop = Infinity;
  let maxTop = -Infinity;
  for (const top of staffTops.values()) {
    if (top < minTop) minTop = top;
    if (top > maxTop) maxTop = top;
  }
  return Number.isFinite(minTop) ? { minTop, maxTop } : { minTop: 0, maxTop: 0 };
}

export function createScoreView(
  video: HTMLMediaElement,
  container: HTMLElement,
  song: SongScore,
  options: ScoreViewOptions = {}
): ScoreViewController {
  const index = new ScoreIndex(song.score);
  const style = new StyleResolver(song.style ? [DEFAULT_SHEET, song.style] : [DEFAULT_SHEET], {
    measureNumber: measure => song.score.measures[measure].number,
    sectionOf: measure => {
      for (let search = measure; search >= 0; search--) {
        if (song.score.measures[search].section) return song.score.measures[search].section;
      }
      return undefined;
    }
  });
  const compactQuery = typeof matchMedia === 'function' ? matchMedia(COMPACT_QUERY) : undefined;
  let compact = false;
  let engraving: Engraving | undefined;
  let frame = { top: -6, bottom: 21 };
  let width = 0;
  let starts: number[] = [];
  let slots: Slot[] = [];
  const finalEnd = maxNoteEnd(song);
  const engravings = new Map<number, Engraving>();
  let destroyed = false;
  let lastTime = NaN;
  let laidOutFor = '';

  const currentOffset = () => options.clock?.getOffset() ?? (options.globalOffset ?? 0);

  function getEngraving(widthKey: number, targetWidth: number): Engraving {
    const cached = engravings.get(widthKey);
    if (cached) {
      engravings.delete(widthKey);
      engravings.set(widthKey, cached);
      return cached;
    }
    const created = engrave(song.score, { width: targetWidth, settings: song.layout });
    if (engravings.size >= MAX_CACHED_ENGRAVINGS) {
      const oldest = engravings.keys().next().value;
      if (oldest !== undefined) engravings.delete(oldest);
    }
    engravings.set(widthKey, created);
    return created;
  }

  function layout(): void {
    const rect = container.getBoundingClientRect();
    compact = Boolean(compactQuery?.matches);
    const room = compact ? container.parentElement?.clientHeight ?? 0 : rect.height;
    const key = `${Math.round(rect.width)}x${Math.round(room)}:${compact}`;
    if (!rect.width || key === laidOutFor) return;
    laidOutFor = key;
    const slotCount = compact ? 2 : 1;
    const slotWidth = rect.width;
    const byHeight = (room - COMPACT_GAP) / (2 * WIDE_FRAME);
    const spacePx = compact
      ? Math.max(slotWidth / COMPACT_MAX_SPACES, Math.min(slotWidth / COMPACT_MIN_SPACES, byHeight))
      : Math.max(4, rect.height / DESKTOP_FRAME);
    width = Math.max(24, (slotWidth / spacePx - LEFT_ROOM - MARGIN) * (compact ? 1 : WIDE_SPACING_SCALE));
    const widthKey = Math.round(width * 100);
    engraving = getEngraving(widthKey, width);

    let minY = Infinity;
    let maxY = -Infinity;
    for (const sys of engraving.systems) {
      if (sys.box.y0 < minY) minY = sys.box.y0;
      if (sys.box.y1 > maxY) maxY = sys.box.y1;
    }
    frame = Number.isFinite(minY) ? { top: minY, bottom: maxY } : { top: -6, bottom: 21 };
    starts = engraving.systems.map(system => song.timing.timeAt(F.toNumber(index.measureStarts[system.first])));

    container.replaceChildren();
    container.classList.toggle('score-halves', compact);
    const aspect = `${width + LEFT_ROOM + MARGIN} / ${frame.bottom - frame.top + 2 * MARGIN}`;
    container.style.setProperty('--score-half-aspect', aspect);
    slots = Array.from({ length: slotCount }, () => {
      const element = document.createElement('div');
      element.className = compact ? 'score-half' : 'score-page';
      container.appendChild(element);
      return { element };
    });
    lastTime = NaN;
  }

  function show(slot: Slot, system: number, animate: boolean): void {
    slot.element.replaceChildren();
    slot.shown = undefined;
    const engraved = engraving?.systems[system];
    if (!engraved) return;
    const view = renderSystemView(engraved, {
      style,
      glides: true,
      margin: MARGIN,
      frame: compact ? frame : { top: engraved.box.y0, bottom: engraved.box.y1 },
      extent: compact
        ? { left: -LEFT_ROOM, right: width }
        : {
            left: Math.min(engraved.box.x0, 0) - MARGIN,
            right: Math.max(engraved.box.x1, engraved.width)
          },
      title: `Score, bars ${song.score.measures[engraved.first].number}–${song.score.measures[engraved.last].number}`
    });
    view.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const anchors = playheadAnchors(engraved, index, song.timing);
    const playhead = document.createElementNS(SVG_NS, 'line');
    playhead.setAttribute('class', 'score-playhead');
    const { minTop, maxTop } = staffBounds(engraved.staffTops);
    playhead.setAttribute('y1', String(minTop - 1.5));
    playhead.setAttribute('y2', String(maxTop + 5.5));
    view.svg.appendChild(playhead);
    view.svg.addEventListener('click', event => {
      const ctm = view.svg.getScreenCTM();
      if (!ctm || !anchors.length) return;
      const svgX = (event.clientX - ctm.e) / ctm.a;
      video.currentTime = Math.max(0, playheadTime(anchors, svgX) + currentOffset());
    });
    slot.element.appendChild(view.svg);
    slot.shown = { system, view, glide: new GlideController(view.glides, song.timing), anchors, playhead };
    if (animate) {
      slot.element.classList.remove('score-half-turned');
      void slot.element.offsetWidth;
      slot.element.classList.add('score-half-turned');
    }
  }

  function currentSystem(time: number): number {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= time) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  }

  function renderAt(time: number): void {
    if (destroyed || !engraving) return;
    const current = currentSystem(time);
    let changed = false;
    slots.forEach((slot, position) => {
      const wanted = compact ? (current % 2 === position ? current : current + 1) : current;
      if (slot.shown?.system === wanted) return;
      const turning = compact && slot.shown !== undefined && Math.abs(wanted - slot.shown.system) === 2 && !video.paused;
      show(slot, wanted, turning);
      changed = true;
    });
    if (!changed && time === lastTime) return;
    lastTime = time;
    for (const slot of slots) {
      const shown = slot.shown;
      if (!shown) continue;
      shown.glide.update(time);
      const active = shown.system === current;
      shown.playhead.setAttribute('visibility', active ? 'visible' : 'hidden');
      if (active) {
        const x = String(Math.round(playheadX(shown.anchors, time) * 1000) / 1000);
        shown.playhead.setAttribute('x1', x);
        shown.playhead.setAttribute('x2', x);
      }
    }
    container.style.opacity = String(1 - Math.max(0, Math.min(1, time - finalEnd)));
  }

  function renderNow(): void {
    renderAt(options.clock ? options.clock.now() : video.currentTime - (options.globalOffset ?? 0));
  }

  let resizeTimer = 0;
  const relayout = () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      layout();
      renderNow();
    }, 120);
  };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : undefined;
  resizeObserver?.observe(container);
  compactQuery?.addEventListener('change', relayout);
  layout();

  const ownFrames = options.clock ? null : followPlayback(video, renderNow);
  const unsubscribeClock = options.clock ? options.clock.subscribe(renderAt) : null;
  if (!options.clock) renderNow();

  return {
    renderNow,
    destroy() {
      destroyed = true;
      ownFrames?.stop();
      unsubscribeClock?.();
      clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      compactQuery?.removeEventListener('change', relayout);
      container.classList.remove('score-halves');
      container.style.removeProperty('--score-half-aspect');
      container.style.removeProperty('opacity');
      container.replaceChildren();
    }
  };
}
