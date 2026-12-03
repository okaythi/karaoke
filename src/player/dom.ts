/** The element with this id. The page's markup is fixed, so a missing one is a build mistake worth failing on. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`The page has no #${id} element`);
  return element as T;
}

export interface TheaterHeaderDom {
  artwork: HTMLImageElement;
  title: HTMLElement;
  artist: HTMLElement;
  shareButton: HTMLButtonElement;
  translationBadge: HTMLButtonElement;
  dialectBadge: HTMLButtonElement;
  supportContainer: HTMLElement;
  supportButton: HTMLButtonElement;
  supportMenu: HTMLElement;
  mobileQueueButton: HTMLButtonElement;
}

export interface TheaterDeckDom {
  prevButton: HTMLButtonElement;
  playButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  timeCurrent: HTMLElement;
  timeDuration: HTMLElement;
  scrubber: HTMLInputElement;
  voteGroup: HTMLElement;
  likeButton: HTMLButtonElement;
  dislikeButton: HTMLButtonElement;
  likeCount: HTMLElement;
  dislikeCount: HTMLElement;
  glossButton: HTMLButtonElement;
  romajiButton: HTMLButtonElement;
  voiceSelectButton: HTMLButtonElement;
  voiceSelectDot: HTMLElement;
  voiceSelectLabel: HTMLElement;
  muteButton: HTMLButtonElement;
  volumeSlider: HTMLInputElement;
  voiceButton: HTMLButtonElement;
  shuffleButton: HTMLButtonElement;
  fullscreenButton: HTMLButtonElement;
}

export interface TheaterSidebarDom {
  drawer: HTMLElement;
  logoFrame: HTMLElement;
  searchInput: HTMLInputElement;
  clearSearch: HTMLButtonElement;
  modeSwitch: HTMLElement;
  modeLyrics: HTMLInputElement;
  modePiano: HTMLInputElement;
  modeLyricsCount: HTMLElement;
  modePianoCount: HTMLElement;
  listStatus: HTMLElement;
  songList: HTMLElement;
  handle: HTMLButtonElement;
  scrim: HTMLElement;
}

export interface TheaterStageDom {
  root: HTMLElement;
  videoWrapper: HTMLElement;
  videoFrame: HTMLElement;
  video: HTMLVideoElement;
  status: HTMLElement;
  centerPlay: HTMLButtonElement;
  middle: HTMLElement;
  lyricsContainer: HTMLElement;
  topLine: HTMLElement;
  bottomLine: HTMLElement;
  scoreContainer: HTMLElement;
}

export interface TheaterDom {
  app: HTMLElement;
  header: TheaterHeaderDom;
  deck: TheaterDeckDom;
  sidebar: TheaterSidebarDom;
  stage: TheaterStageDom;
  voicePill: HTMLElement;
  voteTooltip: HTMLElement;
}

function queryRequired<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`The page has no ${selector} element`);
  return el;
}

/** Resolves all Theater DOM elements once into component-scoped groups. */
export function resolveTheaterDom(): TheaterDom {
  const app = queryRequired('.theater-app');
  const stageRoot = queryRequired('.theater-stage', app);
  const videoWrapper = byId('video-stage-wrapper');
  const videoFrame = queryRequired('.video-frame-container', videoWrapper);

  return {
    app,
    header: {
      artwork: byId<HTMLImageElement>('active-track-art'),
      title: byId('active-track-title-text'),
      artist: byId('active-track-artist'),
      shareButton: byId<HTMLButtonElement>('track-share-btn'),
      translationBadge: byId<HTMLButtonElement>('badge-translation'),
      dialectBadge: byId<HTMLButtonElement>('badge-dialect'),
      supportContainer: byId('support-dropdown-container'),
      supportButton: byId<HTMLButtonElement>('support-artist-btn'),
      supportMenu: byId('support-menu'),
      mobileQueueButton: byId<HTMLButtonElement>('mobile-queue-btn')
    },
    deck: {
      prevButton: byId<HTMLButtonElement>('deck-prev-btn'),
      playButton: byId<HTMLButtonElement>('deck-play-btn'),
      nextButton: byId<HTMLButtonElement>('deck-next-btn'),
      timeCurrent: byId('deck-time-current'),
      timeDuration: byId('deck-time-duration'),
      scrubber: byId<HTMLInputElement>('deck-progress-scrubber'),
      voteGroup: byId('deck-vote-group'),
      likeButton: byId<HTMLButtonElement>('deck-like-btn'),
      dislikeButton: byId<HTMLButtonElement>('deck-dislike-btn'),
      likeCount: byId('deck-like-count'),
      dislikeCount: byId('deck-dislike-count'),
      glossButton: byId<HTMLButtonElement>('deck-gloss-btn'),
      romajiButton: byId<HTMLButtonElement>('deck-romaji-btn'),
      voiceSelectButton: byId<HTMLButtonElement>('deck-voice-select-btn'),
      voiceSelectDot: byId('deck-voice-select-dot'),
      voiceSelectLabel: byId('deck-voice-select-label'),
      muteButton: byId<HTMLButtonElement>('deck-vol-btn'),
      volumeSlider: byId<HTMLInputElement>('deck-volume-slider'),
      voiceButton: byId<HTMLButtonElement>('deck-voice-btn'),
      shuffleButton: byId<HTMLButtonElement>('deck-shuffle-btn'),
      fullscreenButton: byId<HTMLButtonElement>('deck-fullscreen-btn')
    },
    sidebar: {
      drawer: byId('theater-sidebar'),
      logoFrame: byId('brand-logo-frame'),
      searchInput: byId<HTMLInputElement>('search-pill-input'),
      clearSearch: byId<HTMLButtonElement>('search-pill-clear'),
      modeSwitch: byId('library-mode'),
      modeLyrics: byId<HTMLInputElement>('library-mode-lyrics'),
      modePiano: byId<HTMLInputElement>('library-mode-piano'),
      modeLyricsCount: byId('library-mode-lyrics-count'),
      modePianoCount: byId('library-mode-piano-count'),
      listStatus: byId('song-list-status'),
      songList: byId('sidebar-song-list'),
      handle: byId<HTMLButtonElement>('drawer-handle'),
      scrim: byId('drawer-scrim')
    },
    stage: {
      root: stageRoot,
      videoWrapper,
      videoFrame,
      video: byId<HTMLVideoElement>('theater-video'),
      status: byId('playback-status'),
      centerPlay: byId<HTMLButtonElement>('center-play-btn'),
      middle: byId('stage-middle'),
      lyricsContainer: byId('lyrics-stage-container'),
      topLine: byId('k-line-top'),
      bottomLine: byId('k-line-bottom'),
      scoreContainer: byId('piano-score-container')
    },
    voicePill: byId('voice-pointer-pill'),
    voteTooltip: byId('vote-tooltip')
  };
}
