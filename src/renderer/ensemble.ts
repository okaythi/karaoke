import { healTimings } from '../core/contracts';
import { collectParts } from '../core/parts';
import { isJapaneseLyrics } from '../domain/text';
import type { Verse } from '../domain/types';
import { followPlayback } from '../playback/frames';
import {
  buildEnsembleSections,
  ensembleLayout,
  ensembleVoiceOrder,
  letterboxBarSlot,
  reservedLaneHeight,
  visiblePhrases,
  visibleSection,
  type EnsembleLane,
  type EnsembleSection
} from './ensembleModel';
import type { LineMode, RenderEngineController, RenderEngineOptions, WipeTarget } from './types';
import { populateVerseElement } from './verseMarkup';
import { applyWipeTargets } from './wipe';

interface PhraseLine {
  element: HTMLElement;
  targets: WipeTarget[];
  written: number[];
}

interface VoiceLane {
  element: HTMLElement;
  plan: EnsembleLane;
  target: number;
  phrase: PhraseLine | null;
  colorKey: string;
  typography: string;
  heights: Map<number, number>;
}

function normalizeEnsembleVerses(source?: Verse[]): Verse[] {
  return healTimings(source ?? []);
}

/** One video clock and one stable area per singer, with full romaji, gloss, furigana, and letterbox support. */
export function createEnsembleEngine(options: RenderEngineOptions): RenderEngineController {
  const { videoElement: video, containerElement: container, letterboxBars = false } = options;
  let verses = normalizeEnsembleVerses(options.lyricsData);
  let japanese = isJapaneseLyrics(verses, options.language);
  let parts = collectParts(verses, options.parts ?? []);
  let sections = buildEnsembleSections(verses);
  let voiceOrder = ensembleVoiceOrder(verses);
  let singleLine = options.lineMode === 'single';
  let romajiMode = Boolean(options.romajiMode);
  let glossMode = Boolean(options.glossMode);
  let activeVoice: string | null = options.activeVoice ?? null;

  const stage = document.createElement('div');
  stage.className = `ensemble-stage${letterboxBars ? ' ensemble-letterbox' : ''}`;
  const grid = document.createElement('div');
  grid.className = 'ensemble-grid';
  const shared = document.createElement('div');
  shared.className = 'ensemble-shared';
  stage.appendChild(grid);
  stage.appendChild(shared);
  container.appendChild(stage);
  if (!letterboxBars) container.classList.add('ensemble-lyrics');

  const previousHidden = [options.topLineElement.hidden, options.bottomLineElement.hidden];
  options.topLineElement.hidden = options.bottomLineElement.hidden = true;

  let current: EnsembleSection | undefined;
  const lanes = new Map<string, VoiceLane>();
  let voiceLanes: VoiceLane[] = [];
  let lastTime = NaN;

  const currentOffset = () => options.clock?.getOffset() ?? (options.globalOffset ?? 0);

  const onStageClick = (event: MouseEvent) => {
    const wordEl = (event.target as Element | null)?.closest<HTMLElement>('[data-start]');
    if (!wordEl || !stage.contains(wordEl)) return;
    event.stopPropagation();
    const start = Number(wordEl.dataset.start);
    if (Number.isFinite(start) && start >= 0) {
      video.currentTime = Math.max(0, start + currentOffset());
    }
  };
  stage.addEventListener('click', onStageClick);

  const createPhrase = (target: number): PhraseLine => {
    const verse = verses[target];
    const element = document.createElement('div');
    element.className = 'ensemble-line';
    const targets = populateVerseElement(element, verse, { singleLine, romajiMode, glossMode }, { applyDensity: false });
    return { element, targets, written: [] };
  };

  const probe = document.createElement('div');
  probe.className = 'ensemble-voice ensemble-measure';
  probe.setAttribute('aria-hidden', 'true');

  const reserveLaneHeights = () => {
    for (const lane of lanes.values()) {
      const width = lane.element.getBoundingClientRect().width;
      if (!width) continue;
      const typography = `${width}:${getComputedStyle(lane.element).fontSize}:${romajiMode}:${glossMode}:${singleLine}`;
      if (typography !== lane.typography) {
        lane.typography = typography;
        lane.heights.clear();
      }
      const missing = lane.plan.verses.filter(target => !lane.heights.has(target));
      if (missing.length && lane.element.parentElement) {
        probe.style.width = `${width}px`;
        lane.element.parentElement.appendChild(probe);
        for (const target of missing) {
          const primary = createPhrase(target).element;
          probe.replaceChildren(primary);
          lane.heights.set(target, primary.getBoundingClientRect().height);
        }
        probe.remove();
      }
      lane.element.style.minHeight = `${reservedLaneHeight(lane.plan, lane.heights)}px`;
    }
  };

  const fit = () => {
    if (letterboxBars) {
      grid.style.setProperty('--ensemble-columns', '1');
      voiceLanes.forEach((lane, index) => {
        lane.element.style.gridColumn = '1 / span 1';
        lane.element.style.gridRow = 'auto';
        lane.element.dataset.bar = letterboxBarSlot(lane.plan.key, voiceOrder, index);
        lane.element.classList.remove('ensemble-lead');
      });
      return;
    }
    const { columns, places } = ensembleLayout(voiceLanes.length, container.clientWidth);
    grid.style.setProperty('--ensemble-columns', String(columns));
    voiceLanes.forEach((lane, index) => {
      const place = places[index];
      lane.element.style.gridColumn = `${place.column} / span ${place.span}`;
      lane.element.style.gridRow = String(place.row);
      delete lane.element.dataset.bar;
      lane.element.classList.toggle('ensemble-lead', voiceLanes.length > 2 && index === 0);
    });
    reserveLaneHeights();
  };

  const syncLaneVoiceMute = (lane: VoiceLane, displayedParts?: readonly string[]) => {
    const ids = displayedParts?.length ? displayedParts : lane.plan.partIds;
    const muted = Boolean(activeVoice && ids.length > 0 && !ids.includes(activeVoice));
    lane.element.classList.toggle('ensemble-voice-muted', muted);
  };

  const mountSection = (section: EnsembleSection | undefined) => {
    current = section;
    const keep = new Set<string>();
    voiceLanes = [];
    const mountLane = (plan: EnsembleLane, parent: HTMLElement) => {
      const key = plan.key;
      keep.add(key);
      let lane = lanes.get(key);
      if (!lane) {
        const element = document.createElement('div');
        element.className = 'ensemble-voice';
        lane = { element, plan, target: -1, phrase: null, colorKey: '', typography: '', heights: new Map() };
        lanes.set(key, lane);
      }
      lane.plan = plan;
      lane.element.dataset.parts = JSON.stringify(plan.partIds);
      lane.element.setAttribute(
        'aria-label',
        plan.partIds.map(id => parts.find(part => part.id === id)?.name ?? id).join(' + ') || 'Unassigned'
      );
      syncLaneVoiceMute(lane);
      parent.appendChild(lane.element);
      return lane;
    };
    section?.voices.forEach(plan => voiceLanes.push(mountLane(plan, grid)));
    section?.shared.forEach(plan => mountLane(plan, shared));
    for (const [key, lane] of lanes) {
      if (!keep.has(key)) {
        lane.element.remove();
        lanes.delete(key);
      }
    }
    grid.hidden = voiceLanes.length === 0;
    shared.hidden = !section?.shared.length;
    fit();
  };

  const drawAt = (time: number) => {
    if (time === lastTime) return;
    lastTime = time;
    const section = visibleSection(sections, time);
    if (section !== current) mountSection(section);
    if (letterboxBars) stage.style.opacity = section ? '1' : '0';
    else container.style.opacity = section ? '1' : '0';

    const shown = section ? visiblePhrases(section, verses, time) : undefined;
    for (const [key, lane] of lanes) {
      const displayed = shown?.get(key);
      const target = displayed?.index ?? -1;
      if (target !== lane.target) {
        lane.target = target;
        lane.phrase = target >= 0 ? createPhrase(target) : null;
        lane.element.replaceChildren(...(lane.phrase ? [lane.phrase.element] : []));
        lane.colorKey = '';
      }
      const line = lane.phrase;
      if (!line || !displayed) {
        syncLaneVoiceMute(lane);
        continue;
      }
      const colorKey = JSON.stringify(displayed.partIds);
      if (colorKey !== lane.colorKey) {
        lane.colorKey = colorKey;
        const colors = displayed.partIds.map(id => parts.find(part => part.id === id)?.color ?? '#deb668');
        line.element.style.setProperty('--lyric-highlight', colors[0] ?? '#deb668');
        line.element.style.setProperty(
          '--shared-colors',
          colors.length > 1
            ? `linear-gradient(to right, ${colors
                .map((color, c) => `${color} ${(c / colors.length) * 100}% ${((c + 1) / colors.length) * 100}%`)
                .join(', ')})`
            : 'none'
        );
        line.element.classList.toggle('shared-part', colors.length > 1);
        lane.element.dataset.parts = colorKey;
        lane.element.setAttribute(
          'aria-label',
          displayed.partIds.map(id => parts.find(part => part.id === id)?.name ?? id).join(' + ') || 'Unassigned'
        );
        syncLaneVoiceMute(lane, displayed.partIds);
      }
      const verse = verses[target];
      applyWipeTargets(verse, line.targets, line.written, time, { isActive: true, isPast: false });
    }
  };

  const syncModeClasses = () => {
    stage.classList.toggle('lyrics-japanese', japanese);
    container.classList.toggle('lyrics-japanese', japanese);
    container.classList.toggle('lyrics-romaji-mode', romajiMode && verses.some(v => Boolean(v.romaji?.length)));
    container.classList.toggle(
      'lyrics-gloss-mode',
      glossMode && verses.some(v => Boolean(v.romaji?.some(g => Boolean(g.gloss))))
    );
    container.classList.toggle('lyrics-single-line', singleLine);
  };

  const remountPhrases = () => {
    for (const lane of lanes.values()) {
      lane.target = -1;
      lane.heights.clear();
    }
    syncModeClasses();
    fit();
    lastTime = NaN;
    drawAt(options.clock ? options.clock.now() : video.currentTime - (options.globalOffset ?? 0));
  };

  const fontsLoaded = () => {
    for (const lane of lanes.values()) lane.heights.clear();
    fit();
  };
  document.fonts?.addEventListener('loadingdone', fontsLoaded);

  const ownFrames = options.clock
    ? null
    : followPlayback(video, () => drawAt(video.currentTime - (options.globalOffset ?? 0)));
  const unsubscribeClock = options.clock ? options.clock.subscribe(drawAt) : null;

  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : undefined;
  resize?.observe(container);
  syncModeClasses();
  if (!options.clock) drawAt(video.currentTime - (options.globalOffset ?? 0));

  return {
    refreshTimings() {
      verses = normalizeEnsembleVerses(options.lyricsData);
      japanese = isJapaneseLyrics(verses, options.language);
      parts = collectParts(verses, options.parts ?? []);
      sections = buildEnsembleSections(verses);
      voiceOrder = ensembleVoiceOrder(verses);
      current = undefined;
      remountPhrases();
    },
    setLineMode(mode: LineMode) {
      const next = mode === 'single';
      if (singleLine === next) return;
      singleLine = next;
      remountPhrases();
    },
    setRomajiMode(enabled: boolean) {
      if (romajiMode === enabled) return;
      romajiMode = enabled;
      remountPhrases();
    },
    setGlossMode(enabled: boolean) {
      if (glossMode === enabled) return;
      glossMode = enabled;
      remountPhrases();
    },
    setActiveVoice(partId: string | null) {
      if (activeVoice === partId) return;
      activeVoice = partId;
      for (const lane of lanes.values()) {
        const currentParts = lane.colorKey ? (JSON.parse(lane.colorKey) as string[]) : lane.plan.partIds;
        syncLaneVoiceMute(lane, currentParts);
      }
    },
    destroy() {
      ownFrames?.stop();
      unsubscribeClock?.();
      resize?.disconnect();
      stage.removeEventListener('click', onStageClick);
      stage.remove();
      probe.remove();
      document.fonts?.removeEventListener('loadingdone', fontsLoaded);
      container.classList.remove('lyrics-single-line', 'lyrics-romaji-mode', 'lyrics-gloss-mode', 'lyrics-japanese');
      if (!letterboxBars) {
        container.classList.remove('ensemble-lyrics');
        container.style.opacity = '';
      }
      options.topLineElement.hidden = previousHidden[0];
      options.bottomLineElement.hidden = previousHidden[1];
    }
  };
}
