import { loadCatalog, loadLyrics, localCatalog } from '../catalog/catalog';
import { hasSongScore, loadSongScore } from '../catalog/scores';
import type { SongCatalogItem } from '../domain/types';
import { isProtectedSong } from '../security/protectedMedia';
import { prepareProtectedPlayback } from '../security/playback';
import { createAudioMix } from './audioMix';
import { resolveTheaterDom, type TheaterDom } from './dom';
import { createFullscreenController } from './fullscreen';
import { createIdentity } from './identity';
import { createLibrary } from './library';
import { createMediaSession } from './mediaSession';
import { adjacentSong, buildSongHistoryUrl, seekWhenReady } from './navigation';
import { createNowPlaying } from './nowPlaying';
import { initShareButton } from './share';
import { SEEK_STEP_SECONDS, bindTheaterShortcuts } from './shortcuts';
import { createStage, type LoadedScore } from './stage';
import { createTheaterStore } from './store';
import { createTransport } from './transport';
import { createViewCounter } from './viewCounter';
import { createVotes } from './votes';

const GRANT_RENEWAL_MS = 60_000;

const hasScore = (song: SongCatalogItem): boolean => hasSongScore(song.id);
const playable = (catalog: SongCatalogItem[]): SongCatalogItem[] =>
  catalog.filter(song => song.isOnR2 && (song.hasLyrics || hasScore(song)));

async function loadScore(songId: string, signal: AbortSignal): Promise<LoadedScore | null> {
  const [bundle, { createScoreView }] = await Promise.all([
    loadSongScore(songId, { signal }),
    import('../notation/view/theater')
  ]);
  return bundle ? { bundle, createView: createScoreView } : null;
}

export interface TheaterOptions {
  showLibrary(): void;
  dom?: TheaterDom;
}

export interface TheaterController {
  destroy(): void;
}

/** Wires the theater page: picking a song loads it onto the stage and starts it. */
export function initKaraokeTheater({ showLibrary, dom: providedDom }: TheaterOptions): TheaterController {
  const dom = providedDom ?? resolveTheaterDom();
  const { video } = dom.stage;
  const store = createTheaterStore();
  const identity = createIdentity();
  const stage = createStage(video, dom.stage);
  const audioMix = createAudioMix(video, {
    deck: dom.deck,
    voicePill: dom.voicePill,
    onVoiceChange: voiceId => stage.setActiveVoice(voiceId)
  });
  const nowPlaying = createNowPlaying({
    store,
    header: dom.header,
    deck: dom.deck,
    sidebar: dom.sidebar
  });
  const votes = createVotes(identity, { store, deck: dom.deck });
  const views = createViewCounter(video, identity);
  const transport = createTransport(video, () => void togglePlay(), { deck: dom.deck, stage: dom.stage });
  const library = createLibrary(song => void selectSong(song, { syncUrl: true }), dom.sidebar);
  const fullscreen = createFullscreenController(dom.stage.root, dom.deck.fullscreenButton, video);

  const unsubscribeStore = store.subscribe((next, prev) => {
    if (next.romajiEnabled !== prev.romajiEnabled) {
      stage.setRomajiMode(next.romajiEnabled);
    }
    if (next.glossEnabled !== prev.glossEnabled) {
      stage.setGlossMode(next.glossEnabled);
    }
  });

  let selection = new AbortController();
  let loadingSong = false;
  const destroyShare = initShareButton(() => store.getState().activeSong, dom.header.shareButton);

  const seekBy = (deltaSeconds: number) => {
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + deltaSeconds));
  };

  const stepTrack = (direction: -1 | 1) => {
    const next = adjacentSong(library.visibleSongs(), store.getState().activeSong?.id ?? null, direction);
    if (next) void selectSong(next, { syncUrl: true });
  };

  const mediaSession = createMediaSession(video, {
    onPlay: () => void togglePlay(),
    onPause: () => video.pause(),
    onSeekBackward: () => seekBy(-SEEK_STEP_SECONDS),
    onSeekForward: () => seekBy(SEEK_STEP_SECONDS),
    onPreviousTrack: () => stepTrack(-1),
    onNextTrack: () => stepTrack(1)
  });

  function play(): void {
    video
      .play()
      .then(() => transport.showPlaying(true))
      .catch(error => {
        console.warn('Playback was prevented or failed:', error);
        transport.showPlaying(false);
      });
  }

  async function selectSong(
    song: SongCatalogItem,
    options: { syncUrl?: boolean; startAt?: number } = {}
  ): Promise<void> {
    const currentActive = store.getState().activeSong;
    if (currentActive?.id === song.id && !options.startAt) {
      if (loadingSong) return;
      if (video.getAttribute('src')) {
        if (video.paused) await togglePlay();
        return;
      }
    }

    selection.abort();
    selection = new AbortController();
    const { signal } = selection;
    loadingSong = true;
    store.update({ activeSong: song });

    if (options.syncUrl) {
      const nextUrl = buildSongHistoryUrl(location.search, location.pathname, song);
      history.replaceState(null, '', nextUrl);
    }

    library.setActive(song.id);
    nowPlaying.show(song);
    mediaSession.show(song);
    votes.show(song.videoFile);
    views.watch(song.videoFile);
    stage.clear();
    stage.setActiveVoice(null);
    audioMix.setStem(song.instrumentalUrl ?? null);
    audioMix.setVoiceTracks(song.voiceTracks ?? []);

    const isProtected = song.access === 'protected' || isProtectedSong(song.id);
    stage.showStatus(isProtected ? 'Preparing playback' : '', isProtected);
    if (isProtected) transport.hideCenterPlay();
    video.pause();
    video.removeAttribute('src');
    video.load();

    const lyricsPromise = song.scoreOnly ? Promise.resolve(null) : loadLyrics(song.id, { live: song.hasLiveLyrics, signal });

    try {
      if (isProtected) await prepareProtectedPlayback(song.id);
    } catch (error) {
      if (signal.aborted) return;
      loadingSong = false;
      stage.showStatus(error instanceof Error ? error.message : 'Protected playback is unavailable.');
      transport.showPlaying(false);
      return;
    }
    if (signal.aborted) return;

    const scorePromise = hasScore(song) ? loadScore(song.id, signal).catch(() => 'failed' as const) : Promise.resolve(null);

    stage.showStatus('');
    video.src = song.videoUrl;
    video.load();
    video.currentTime = 0;
    if (options.startAt && options.startAt > 0) {
      seekWhenReady(video, options.startAt, signal);
    }
    transport.reset();

    const [lyricFile, loadedScore] = await Promise.all([lyricsPromise, scorePromise]);
    if (signal.aborted) return;
    loadingSong = false;

    nowPlaying.setRomajiAvailable(
      Boolean(song.hasRomaji || lyricFile?.hasRomaji || lyricFile?.lyricsData?.some(v => Boolean(v.romaji?.length)))
    );
    nowPlaying.setGlossAvailable(
      Boolean(
        song.hasGloss ||
          lyricFile?.hasGloss ||
          lyricFile?.lyricsData?.some(v => Boolean(v.romaji?.some(g => Boolean(g.gloss))))
      )
    );

    stage.mount({
      songId: song.id,
      title: song.title,
      language:
        lyricFile?.language ??
        song.language ??
        ((lyricFile?.itunesCountry ?? song.itunesCountry)?.toLowerCase() === 'jp' ? 'ja' : undefined),
      layoutMode: lyricFile?.layoutMode ?? song.layoutMode,
      verses: lyricFile?.lyricsData ?? [],
      parts: lyricFile?.parts,
      globalOffset: lyricFile?.globalOffset ?? song.globalOffset ?? 0,
      score: loadedScore === 'failed' ? null : loadedScore
    });
    if (loadedScore === 'failed') {
      stage.showStatus('The arrangement could not be loaded. Select the song again to retry.');
    }

    play();
  }

  async function togglePlay(): Promise<void> {
    if (!video.paused) {
      video.pause();
      return;
    }
    const activeSong = store.getState().activeSong;
    if (activeSong && !video.getAttribute('src')) {
      await selectSong(activeSong);
      return;
    }
    const { signal } = selection;
    if (activeSong && (activeSong.access === 'protected' || isProtectedSong(activeSong.id))) {
      try {
        await prepareProtectedPlayback(activeSong.id);
      } catch (error) {
        stage.showStatus(error instanceof Error ? error.message : 'Protected playback is unavailable.');
        transport.showPlaying(false);
        return;
      }
      if (signal.aborted) return;
      stage.showStatus('');
    }
    play();
  }

  const renewalTimer = setInterval(() => {
    const activeSong = store.getState().activeSong;
    if (!activeSong || !(activeSong.access === 'protected' || isProtectedSong(activeSong.id)) || video.paused || document.hidden) {
      return;
    }
    prepareProtectedPlayback(activeSong.id).catch(() => {
      video.pause();
      transport.showPlaying(false);
      stage.showStatus('Playback session expired. Press play to continue.');
    });
  }, GRANT_RENEWAL_MS);

  const onPrevClick = () => stepTrack(-1);
  const onNextClick = () => stepTrack(1);
  const onShuffleClick = () => {
    const activeId = store.getState().activeSong?.id;
    const others = library.visibleSongs().filter(song => song.id !== activeId);
    if (others.length > 0) {
      void selectSong(others[Math.floor(Math.random() * others.length)], { syncUrl: true });
    }
  };
  const onEnded = () => {
    if (library.visibleSongs().length > 1) stepTrack(1);
  };

  dom.deck.prevButton.addEventListener('click', onPrevClick);
  dom.deck.nextButton.addEventListener('click', onNextClick);
  dom.deck.shuffleButton.addEventListener('click', onShuffleClick);
  video.addEventListener('ended', onEnded);

  const destroyShortcuts = bindTheaterShortcuts({
    ownsKey: event => library.ownsKey(event),
    onTogglePlay: () => void togglePlay(),
    onSeekBy: seekBy,
    onToggleMute: () => audioMix.toggleMute(),
    onToggleVocals: () => audioMix.toggleVocals(),
    onToggleFullscreen: () => fullscreen.toggle(),
    onStepTrack: stepTrack,
    onFocusSearch: () => {
      showLibrary();
      library.focusSearch();
    }
  });

  const params = new URLSearchParams(location.search);
  const linkedId = params.get('song');
  const startAt = parseFloat(params.get('t') || params.get('time') || '0');
  const linkedIn = (songs: SongCatalogItem[]) =>
    linkedId ? songs.find(song => song.id === linkedId || song.shareCode === linkedId) : undefined;

  const open = (songs: SongCatalogItem[]) => {
    const linked = linkedIn(songs);
    library.open(linked);
    const first = linked ?? library.visibleSongs()[0];
    if (!first) return;
    void selectSong(first, {
      syncUrl: Boolean(linked),
      startAt: startAt > 0 ? startAt : undefined
    });
  };

  const reconcile = (songs: SongCatalogItem[]) => {
    library.setCatalog(songs, hasScore);
    const activeSong = store.getState().activeSong;
    if (!activeSong) return;
    const current = songs.find(song => song.id === activeSong.id);
    if (!current) {
      // Optimistic local song is not in R2; advance cleanly to the first available track.
      const fallback = library.visibleSongs()[0];
      if (fallback) void selectSong(fallback);
      return;
    }
    if ((current.instrumentalUrl ?? null) !== (activeSong.instrumentalUrl ?? null)) {
      audioMix.setStem(current.instrumentalUrl ?? null);
    }
    if (JSON.stringify(current.voiceTracks ?? []) !== JSON.stringify(activeSong.voiceTracks ?? [])) {
      audioMix.setVoiceTracks(current.voiceTracks ?? []);
    }
    store.update({ activeSong: current });
  };

  const local = playable(localCatalog());
  const listed = loadCatalog().then(playable);
  library.setCatalog(local, hasScore);
  if (linkedId && !linkedIn(local)) {
    void listed.then(songs => {
      library.setCatalog(songs, hasScore);
      open(songs);
    });
  } else {
    open(local);
    void listed.then(reconcile);
  }

  return {
    destroy() {
      selection.abort();
      clearInterval(renewalTimer);
      unsubscribeStore();
      destroyShare();
      destroyShortcuts();
      fullscreen.destroy();
      stage.destroy();
      audioMix.destroy();
      nowPlaying.destroy();
      library.destroy();
      transport.destroy();
      votes.destroy();
      views.destroy();
      dom.deck.prevButton.removeEventListener('click', onPrevClick);
      dom.deck.nextButton.removeEventListener('click', onNextClick);
      dom.deck.shuffleButton.removeEventListener('click', onShuffleClick);
      video.removeEventListener('ended', onEnded);
    }
  };
}
