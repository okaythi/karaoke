import { loadCatalog, loadLyrics } from '../catalog/catalog';
import { albumArtQuery, fetchAlbumArt } from '../catalog/itunes';
import { collectParts } from '../core/parts';
import { cleanVersePunctuation } from '../core/punctuation';
import { parseRawLyrics } from '../core/tokenizer';
import type { SongCatalogItem } from '../domain/types';
import { isProtectedSong } from '../security/protectedMedia';
import { prepareProtectedPlayback } from '../security/playback';
import { getStudioElements } from './dom';
import { initModals } from './modals';
import { initParts } from './parts';
import { saveMaster } from './persistence';
import { initPlayer } from './player';
import { renderMatrix, updateTelemetry } from './renderer';
import { pushStudioUndo, resetStudioHistory, state } from './state';
import { initSyncEngine } from './syncEngine';
import { createTrackPicker } from './trackPicker';
import type { FilterMode } from './types';

export async function bootstrapStudio(): Promise<void> {
  const els = getStudioElements();
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let selection = new AbortController();

  const showToast = (msg: string, isError = false) => {
    clearTimeout(toastTimer);
    els.toastMessage.textContent = msg;
    els.toastDot.style.background = isError ? 'var(--accent-red)' : 'var(--accent-green)';
    els.toastHud.classList.add('show');
    toastTimer = setTimeout(() => els.toastHud.classList.remove('show'), 3000);
  };

  const playerController = initPlayer(els);
  const partsController = initParts(els, playerController.renderBlocks);

  const loadSelectedSong = async (songId: string) => {
    const song = state.catalog.find(s => s.id === songId);
    if (!song) return;

    selection.abort();
    selection = new AbortController();
    const { signal } = selection;

    state.activeSong = song;
    resetStudioHistory();
    picker.setSelection(song);

    els.metaId.value = song.id;
    els.metaTitle.value = song.title;
    els.metaArtist.value = song.artist;
    els.metaItunesTrack.value = song.itunesTrack || '';
    els.metaItunesArtist.value = song.itunesArtist || '';
    els.metaHasTranslation.checked = Boolean(song.hasTranslation);
    els.metaIsDialect.checked = Boolean(song.isDialect);

    state.globalOffset = song.globalOffset || 0;
    els.offsetDisplay.textContent = `${state.globalOffset >= 0 ? '+' : ''}${state.globalOffset.toFixed(2)}s`;

    els.statsR2Status.textContent = song.isOnR2 ? '🟢 In Media Bucket' : '🔴 Missing on R2';
    els.statsR2Status.style.color = song.isOnR2 ? 'var(--accent-green)' : 'var(--accent-red)';

    fetchAlbumArt(albumArtQuery(song), els.trackArtImg, { badgeEl: els.artStatusBadge });

    els.vid.pause();
    els.vid.removeAttribute('src');
    els.vid.load();

    const lyricsPromise = loadLyrics(song.id, { live: song.hasLiveLyrics, signal });

    if (song.access === 'protected' || isProtectedSong(song.id)) {
      try {
        await prepareProtectedPlayback(song.id);
      } catch (error) {
        if (signal.aborted) return;
        showToast(error instanceof Error ? error.message : 'Protected playback unavailable', true);
      }
    }
    if (signal.aborted) return;

    els.vid.src = song.videoUrl;
    els.vid.playbackRate = state.playbackRate;
    els.vid.currentTime = 0;

    const lyricsDoc = await lyricsPromise;
    if (signal.aborted) return;

    state.timingRevision = lyricsDoc?.timingRevision ?? 0;
    const parsedLyrics = lyricsDoc?.lyricsData ? structuredClone(lyricsDoc.lyricsData) : [];
    state.localLyrics = cleanVersePunctuation(parsedLyrics);
    state.parts = collectParts(state.localLyrics, lyricsDoc?.parts ?? []);
    state.selectedPart = '*';
    state.recordingPart = null;
    partsController.reset();
    state.loopStart = state.loopEnd = 0;
    els.loopStart.value = els.loopEnd.value = '0';
    state.currentV = 0;
    state.currentW = 0;

    renderMatrix(els, playerController.renderBlocks);
    playerController.renderBlocks();
    updateTelemetry(els);
  };

  const picker = createTrackPicker(els, id => void loadSelectedSong(id));

  const modalController = initModals(
    els,
    showToast,
    () => {
      partsController.reset();
      renderMatrix(els, playerController.renderBlocks);
      playerController.renderBlocks();
      updateTelemetry(els);
    },
    (newSong: SongCatalogItem) => {
      state.catalog.unshift(newSong);
      picker.refresh();
      void loadSelectedSong(newSong.id);
    }
  );

  const triggerSave = () => {
    void saveMaster(els, showToast, modalController.openExportModal, picker.refresh);
  };

  initSyncEngine(
    els,
    triggerSave,
    playerController.renderBlocks,
    playerController.togglePlay,
    playerController.refreshTimings
  );

  els.btnToggleSidebar?.addEventListener('click', () => {
    els.studioGrid?.classList.toggle('sidebar-collapsed');
    playerController.renderBlocks();
  });

  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.currentFilter = (btn.getAttribute('data-filter') || 'all') as FilterMode;
      picker.refresh();
    });
  });

  els.btnWipe.addEventListener('click', () => {
    if (confirm('Wipe ALL timestamps for this track? Words will remain, but timing will reset to 0.')) {
      pushStudioUndo();
      state.localLyrics.forEach(v => {
        v.verseStart = 0;
        v.verseEnd = 0;
        v.words.forEach(w => {
          w.start = 0;
          w.end = 0;
          w.timed = false;
          w.endLocked = false;
        });
      });
      state.currentV = 0;
      state.currentW = 0;
      partsController.reset();
      els.vid.currentTime = 0;
      renderMatrix(els, playerController.renderBlocks);
      playerController.renderBlocks();
      updateTelemetry(els);
      showToast('Timings wiped. Press Ctrl+Z to undo.');
    }
  });

  els.btnAddVerse.addEventListener('click', () => {
    const text = prompt('Enter verse line (or leave blank for empty template):');
    if (text !== null) {
      pushStudioUndo();
      const newVerses = parseRawLyrics(text || 'VerseWord ');
      if (newVerses.length > 0) {
        newVerses.forEach(verse => {
          if (!verse.speaker && state.selectedPart !== '*') verse.speaker = state.selectedPart || undefined;
          verse.words.forEach(word => {
            word.timed = false;
          });
        });
        state.localLyrics.push(...newVerses);
      } else {
        state.localLyrics.push({ verseStart: 0, verseEnd: 0, words: [{ word: 'Word ', start: 0, end: 0, timed: false }] });
      }
      renderMatrix(els, playerController.renderBlocks);
      playerController.renderBlocks();
      updateTelemetry(els);
    }
  });

  els.btnSaveMaster.addEventListener('click', triggerSave);
  els.btnSaveTelemetry?.addEventListener('click', triggerSave);
  els.btnSaveDeck?.addEventListener('click', triggerSave);

  try {
    state.catalog = await loadCatalog();
    picker.refresh();
  } catch (err) {
    console.error('Failed to load initial catalog:', err);
    showToast('Failed to load track catalog', true);
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => void bootstrapStudio());
}
