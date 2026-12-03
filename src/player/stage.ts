import type { SongScore } from '../catalog/scores';
import { isLetterboxSong } from '../domain/legacyOverlays';
import type { LyricPart, SongLayoutMode, Verse } from '../domain/types';
import type { ScoreViewController, createScoreView } from '../notation/view/theater';
import { createPlaybackClock, type PlaybackClock } from '../playback/clock';
import { createRenderEngine, type RenderEngineController } from '../renderer/renderEngine';
import { byId, type TheaterStageDom } from './dom';

export { isLetterboxSong };

/** A loaded arrangement and the view that draws it; the view's code arrives with the first scored song. */
export interface LoadedScore {
  bundle: SongScore;
  createView: typeof createScoreView;
}

export interface StageContent {
  songId?: string;
  title?: string;
  language?: string;
  layoutMode?: SongLayoutMode;
  verses: Verse[];
  parts?: LyricPart[];
  globalOffset: number;
  score: LoadedScore | null;
}

export interface Stage {
  clear(): void;
  mount(content: StageContent): void;
  setRomajiMode(enabled: boolean): void;
  setGlossMode(enabled: boolean): void;
  setActiveVoice(partId: string | null): void;
  showStatus(message: string, loading?: boolean): void;
  destroy(): void;
}

/** What is shown with the video: synchronized lyrics, an engraved score, or both. */
export function createStage(video: HTMLVideoElement, stageDom?: TheaterStageDom): Stage {
  const theaterStage = stageDom?.root ?? video.closest<HTMLElement>('.theater-stage');
  const middle = stageDom?.middle ?? byId('stage-middle');
  const lyricsContainer = stageDom?.lyricsContainer ?? byId('lyrics-stage-container');
  const topLine = stageDom?.topLine ?? byId('k-line-top');
  const bottomLine = stageDom?.bottomLine ?? byId('k-line-bottom');
  const scoreContainer = stageDom?.scoreContainer ?? byId('piano-score-container');
  const status = stageDom?.status ?? byId('playback-status');
  const frame = stageDom?.videoFrame ?? video.closest<HTMLElement>('.video-frame-container');

  let clock: PlaybackClock | null = null;
  let lyrics: RenderEngineController | null = null;
  let score: ScoreViewController | null = null;
  let romajiMode = false;
  let glossMode = false;
  let activeVoice: string | null = null;

  const fitFrame = () => {
    if (!frame || !video.videoWidth || !video.videoHeight) return;
    frame.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    frame.style.setProperty('--video-ratio', String(video.videoWidth / video.videoHeight));
  };
  video.addEventListener('loadedmetadata', fitFrame);
  video.addEventListener('durationchange', fitFrame);

  const clear = () => {
    lyrics?.destroy();
    score?.destroy();
    clock?.destroy();
    lyrics = null;
    score = null;
    clock = null;
    scoreContainer.hidden = true;
    scoreContainer.replaceChildren();
    lyricsContainer.hidden = true;
    middle.classList.remove('score-with-lyrics');
    theaterStage?.classList.remove('stage-letterbox');
    if (frame) {
      frame.style.removeProperty('aspect-ratio');
      frame.style.removeProperty('--video-ratio');
    }
  };

  return {
    clear,
    mount({ songId, title, language, layoutMode, verses, parts, globalOffset, score: loaded }) {
      clear();
      const letterbox = loaded === null && isLetterboxSong(songId, title, parts, layoutMode);
      const withScore = loaded !== null && verses.length > 0;
      const host = letterbox && frame ? frame : lyricsContainer;
      lyricsContainer.hidden = letterbox || verses.length === 0;
      middle.classList.toggle('score-with-lyrics', withScore);
      theaterStage?.classList.toggle('stage-letterbox', letterbox);

      clock = createPlaybackClock(video, globalOffset);
      lyrics = createRenderEngine({
        videoElement: video,
        containerElement: host,
        topLineElement: topLine,
        bottomLineElement: bottomLine,
        lyricsData: verses,
        parts,
        language,
        globalOffset,
        clock,
        lineMode: withScore ? 'single' : 'dual',
        letterboxBars: letterbox,
        romajiMode,
        glossMode,
        activeVoice
      });
      if (loaded) {
        scoreContainer.hidden = false;
        score = loaded.createView(video, scoreContainer, loaded.bundle, { globalOffset, clock });
      }
      fitFrame();
    },
    setRomajiMode(enabled) {
      romajiMode = enabled;
      lyrics?.setRomajiMode(enabled);
    },
    setGlossMode(enabled) {
      glossMode = enabled;
      lyrics?.setGlossMode(enabled);
    },
    setActiveVoice(partId) {
      activeVoice = partId;
      lyrics?.setActiveVoice(partId);
    },
    showStatus(message, loading = false) {
      status.replaceChildren();
      status.classList.toggle('is-loading', loading);
      if (loading) {
        const label = document.createElement('span');
        label.className = 'visually-hidden';
        label.textContent = message;
        status.appendChild(label);
      } else {
        status.textContent = message;
      }
      status.hidden = !message;
    },
    destroy() {
      clear();
      video.removeEventListener('loadedmetadata', fitFrame);
      video.removeEventListener('durationchange', fitFrame);
    }
  };
}
