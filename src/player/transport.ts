import { formatDurationClock } from '../domain/text';
import { byId, type TheaterDeckDom, type TheaterStageDom } from './dom';

export interface Transport {
  showPlaying(playing: boolean): void;
  hideCenterPlay(): void;
  reset(): void;
  destroy(): void;
}

export interface TransportDom {
  deck?: Pick<TheaterDeckDom, 'playButton' | 'timeCurrent' | 'timeDuration' | 'scrubber'>;
  stage?: Pick<TheaterStageDom, 'centerPlay'>;
}

/** Play button, clock and scrubber. Deciding what a press of play does is the caller's. */
export function createTransport(video: HTMLVideoElement, onToggle: () => void, dom?: TransportDom): Transport {
  const playButton = dom?.deck?.playButton ?? byId<HTMLButtonElement>('deck-play-btn');
  const centerPlay = dom?.stage?.centerPlay ?? byId<HTMLButtonElement>('center-play-btn');
  const current = dom?.deck?.timeCurrent ?? byId('deck-time-current');
  const duration = dom?.deck?.timeDuration ?? byId('deck-time-duration');
  const scrubber = dom?.deck?.scrubber ?? byId<HTMLInputElement>('deck-progress-scrubber');
  let scrubbing = false;

  const showPlaying = (playing: boolean) => {
    playButton.dataset.state = playing ? 'playing' : 'paused';
    centerPlay.classList.toggle('hidden', playing);
  };

  const showProgress = (percent: number) => scrubber.style.setProperty('--progress', `${percent}%`);

  const showTime = () => {
    if (!video.duration) return;
    current.textContent = formatDurationClock(video.currentTime);
    duration.textContent = formatDurationClock(video.duration);
  };

  const onCenterClick = (event: MouseEvent) => {
    event.stopPropagation();
    onToggle();
  };
  const onPlay = () => showPlaying(true);
  const onPause = () => showPlaying(false);
  const onError = () => {
    console.error('Video playback error:', video.error);
    showPlaying(false);
  };
  const onTimeUpdate = () => {
    if (!video.duration) return;
    showTime();
    const percent = (video.currentTime / video.duration) * 100;
    showProgress(percent);
    if (!scrubbing) scrubber.value = String(percent);
  };
  const onScrubInput = () => {
    scrubbing = true;
    const percent = parseFloat(scrubber.value);
    showProgress(percent);
    if (!video.duration) return;
    video.currentTime = (percent / 100) * video.duration;
    current.textContent = formatDurationClock(video.currentTime);
  };
  const onScrubChange = () => {
    scrubbing = false;
  };

  playButton.addEventListener('click', onToggle);
  video.addEventListener('click', onToggle);
  centerPlay.addEventListener('click', onCenterClick);
  video.addEventListener('play', onPlay);
  video.addEventListener('pause', onPause);
  video.addEventListener('error', onError);
  video.addEventListener('loadedmetadata', showTime);
  video.addEventListener('durationchange', showTime);
  video.addEventListener('timeupdate', onTimeUpdate);
  scrubber.addEventListener('input', onScrubInput);
  scrubber.addEventListener('change', onScrubChange);

  return {
    showPlaying,
    hideCenterPlay: () => centerPlay.classList.add('hidden'),
    reset() {
      scrubber.value = '0';
      showProgress(0);
      current.textContent = '0:00';
      duration.textContent = '0:00';
    },
    destroy() {
      playButton.removeEventListener('click', onToggle);
      video.removeEventListener('click', onToggle);
      centerPlay.removeEventListener('click', onCenterClick);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('error', onError);
      video.removeEventListener('loadedmetadata', showTime);
      video.removeEventListener('durationchange', showTime);
      video.removeEventListener('timeupdate', onTimeUpdate);
      scrubber.removeEventListener('input', onScrubInput);
      scrubber.removeEventListener('change', onScrubChange);
    }
  };
}
