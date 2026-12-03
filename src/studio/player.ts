import { isTimed, isVerseTimed, partColor, partIds } from '../core/parts';
import { createPlaybackClock } from '../playback/clock';
import { createRenderEngine, type RenderEngineController } from '../renderer/renderEngine';
import type { getStudioElements } from './dom';
import { formatTime } from './format';
import { state } from './state';
import { matchesPart } from './timing';

type StudioElements = ReturnType<typeof getStudioElements>;

export function initPlayer(els: StudioElements) {
  const { vid, timelineTrack } = els;
  const clock = createPlaybackClock(vid, state.globalOffset);
  let preview: RenderEngineController | null = null;

  const togglePlay = () => {
    if (vid.paused) vid.play().catch(console.warn);
    else vid.pause();
  };

  vid.addEventListener('play', () => {
    els.playPauseLabel.textContent = 'Pause (K)';
  });
  vid.addEventListener('pause', () => {
    els.playPauseLabel.textContent = 'Play (K)';
  });
  els.btnPlayPause.addEventListener('click', togglePlay);
  els.btnSeekBack.addEventListener('click', () => {
    vid.currentTime = Math.max(0, vid.currentTime - 2);
  });
  els.btnSeekFwd.addEventListener('click', () => {
    if (Number.isFinite(vid.duration)) vid.currentTime = Math.min(vid.duration, vid.currentTime + 2);
  });
  timelineTrack.addEventListener('click', e => {
    const rect = timelineTrack.getBoundingClientRect();
    if (Number.isFinite(vid.duration) && vid.duration > 0 && rect.width > 0) {
      vid.currentTime = Math.max(0, Math.min(vid.duration, ((e.clientX - rect.left) / rect.width) * vid.duration));
    }
  });

  let singing = new Set<string>();
  let lastTick = -1;

  const updatePlaybackFrame = (adjusted: number) => {
    const time = vid.currentTime;
    const tick = Math.floor(time * 10);
    if (tick === lastTick) return;
    lastTick = tick;

    els.hudCurrentTime.textContent = formatTime(time);
    els.hudTotalTime.textContent = formatTime(vid.duration || 0);
    if (vid.duration > 0) els.timelinePlayhead.style.left = `${(time / vid.duration) * 100}%`;

    const next = new Set<string>();
    state.localLyrics.forEach((verse, v) => {
      if (verse.verseEnd <= verse.verseStart || adjusted < verse.verseStart || adjusted >= verse.verseEnd) return;
      verse.words.forEach((word, w) => {
        if (isTimed(word) && adjusted >= word.start && adjusted < word.end) next.add(`chip-${v}-${w}`);
      });
    });
    for (const id of singing) if (!next.has(id)) document.getElementById(id)?.classList.remove('active-singing');
    for (const id of next) if (!singing.has(id)) document.getElementById(id)?.classList.add('active-singing');
    singing = next;
  };

  clock.subscribe(updatePlaybackFrame);

  const renderBlocks = () => {
    lastTick = -1;
    singing = new Set();
    clock.setOffset(state.globalOffset);
    renderTimelineBlocks(els.timelineBlocksContainer, vid.duration);
    preview?.destroy();
    preview = createRenderEngine({
      videoElement: vid,
      containerElement: els.activeHud,
      topLineElement: els.activeHudWords,
      bottomLineElement: els.activeHudTranslation,
      lyricsData: state.localLyrics,
      parts: state.parts.length ? state.parts : undefined,
      language:
        state.activeSong?.language ??
        (state.activeSong?.itunesCountry?.toLowerCase() === 'jp' ? 'ja' : undefined),
      globalOffset: state.globalOffset,
      clock
    });
    clock.redraw();
  };

  vid.addEventListener('loadedmetadata', renderBlocks);

  const refreshTimings = (indices: number[]) => {
    clock.setOffset(state.globalOffset);
    updateTimelineTimings(els.timelineBlocksContainer, vid.duration, indices);
    preview?.refreshTimings();
    lastTick = -1;
    clock.redraw();
  };

  return { togglePlay, renderBlocks, refreshTimings };
}

export function renderTimelineBlocks(container: HTMLElement, duration: number): void {
  container.replaceChildren();
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const ids =
    state.selectedPart === '*'
      ? [...state.parts.map(part => part.id), ...(state.localLyrics.some(verse => !partIds(verse).length) ? [''] : [])]
      : [state.selectedPart];
  if (!ids.length) ids.push('');
  container.parentElement?.style.setProperty('--timeline-lanes', String(ids.length));

  ids.forEach((id, row) => {
    const lane = document.createElement('div');
    lane.className = 'timeline-lane';
    lane.dataset.part = id;
    lane.style.top = `${row * 24}px`;
    const label = document.createElement('span');
    label.className = 'timeline-lane-name';
    label.textContent = state.parts.find(part => part.id === id)?.name ?? 'Unassigned';
    lane.appendChild(label);

    state.localLyrics.forEach((verse, verseIndex) => {
      if (!matchesPart(verse, id)) return;
      const block = document.createElement('div');
      block.className = 'timeline-verse-block';
      block.dataset.verse = String(verseIndex);
      writeTimelineTiming(block, verse, dur);
      const color = partColor(verse, state.parts);
      block.style.borderColor = color;
      block.style.background = `${color}33`;
      lane.appendChild(block);
    });
    container.appendChild(lane);
  });
}

function writeTimelineTiming(block: HTMLElement, verse: (typeof state.localLyrics)[number], duration: number): void {
  block.hidden = !isVerseTimed(verse);
  if (block.hidden) return;
  const start = Math.max(0, Math.min(100, ((verse.verseStart + state.globalOffset) / duration) * 100));
  const end = Math.max(0, Math.min(100, ((verse.verseEnd + state.globalOffset) / duration) * 100));
  block.style.left = `${start}%`;
  block.style.width = `${Math.max(0.2, end - start)}%`;
}

export function updateTimelineTimings(container: HTMLElement, duration: number, indices: number[]): void {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 1;
  for (const index of new Set(indices)) {
    const verse = state.localLyrics[index];
    if (!verse) continue;
    container
      .querySelectorAll<HTMLElement>(`[data-verse="${index}"]`)
      .forEach(block => writeTimelineTiming(block, verse, dur));
  }
}
