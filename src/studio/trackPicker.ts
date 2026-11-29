import type { SongCatalogItem } from '../domain/types';
import type { getStudioElements } from './dom';
import { state } from './state';

type StudioElements = ReturnType<typeof getStudioElements>;

type TrackStatus = { label: string; dot: string; icon: string };

function trackStatus(song: SongCatalogItem): TrackStatus {
  if (!song.isOnR2) return { label: 'No media', dot: 'missing', icon: '🔴 [NO MEDIA]' };
  return song.hasLyrics
    ? { label: 'Synced', dot: 'synced', icon: '🟢 [SYNCED]' }
    : { label: 'Needs sync', dot: 'needs-sync', icon: '🟡 [NEEDS SYNC]' };
}

export interface TrackPickerController {
  refresh(): void;
  setSelection(song: SongCatalogItem): void;
}

export function createTrackPicker(
  els: Pick<
    StudioElements,
    'trackPicker' | 'trackPickerButton' | 'trackPickerSelection' | 'trackPickerList' | 'trackSelector'
  >,
  onSelectSong: (songId: string) => void
): TrackPickerController {
  const { trackPicker, trackPickerButton, trackPickerSelection, trackPickerList, trackSelector } = els;

  const close = (restoreFocus = false) => {
    trackPickerList.hidden = true;
    trackPickerButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trackPickerButton.focus();
  };

  const open = (last = false) => {
    if (trackPickerButton.disabled) return;
    trackPickerList.hidden = false;
    trackPickerButton.setAttribute('aria-expanded', 'true');
    const options = [...trackPickerList.querySelectorAll<HTMLButtonElement>('.track-picker-option')];
    const target = last
      ? options.at(-1)
      : options.find(option => option.getAttribute('aria-selected') === 'true') || options[0];
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  };

  const setSelection = (song: SongCatalogItem) => {
    trackSelector.value = song.id;
    const { label: status, dot: dotClass } = trackStatus(song);
    const dot = document.createElement('span');
    dot.className = `track-status-dot ${dotClass}`;
    dot.setAttribute('aria-hidden', 'true');
    const statusLabel = document.createElement('span');
    statusLabel.className = 'track-picker-current-status';
    statusLabel.textContent = status;
    const label = document.createElement('span');
    label.className = 'track-picker-label';
    label.textContent = `${song.artist} – ${song.title}`;
    trackPickerSelection.replaceChildren(dot, statusLabel, label);
    trackPickerButton.setAttribute('aria-label', `${status}: ${song.artist} – ${song.title}. Select track`);
    trackPickerButton.title = `${status}: ${song.artist} – ${song.title}`;
    trackPickerList.querySelectorAll<HTMLElement>('.track-picker-option').forEach(option => {
      const selected = option.dataset.trackId === song.id;
      option.classList.toggle('selected', selected);
      option.setAttribute('aria-selected', String(selected));
    });
  };

  trackPickerButton.addEventListener('click', () => {
    if (trackPickerList.hidden) open();
    else close();
  });

  trackPickerButton.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowUp');
    }
  });

  trackPickerList.addEventListener('click', event => {
    const option = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.track-picker-option');
    const id = option?.dataset.trackId;
    if (!id) return;
    close(true);
    onSelectSong(id);
  });

  trackPickerList.addEventListener('keydown', event => {
    const options = [...trackPickerList.querySelectorAll<HTMLButtonElement>('.track-picker-option')];
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === 'ArrowDown') next = Math.min(options.length - 1, current + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, current - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const query = event.key.toLocaleLowerCase();
      const ordered = [...options.slice(current + 1), ...options.slice(0, current + 1)];
      const match = ordered.find(option =>
        option.querySelector('.track-option-name')?.textContent?.toLocaleLowerCase().startsWith(query)
      );
      if (match) next = options.indexOf(match);
      else return;
    } else return;
    event.preventDefault();
    options[next]?.focus();
    options[next]?.scrollIntoView({ block: 'nearest' });
  });

  trackSelector.addEventListener('change', () => onSelectSong(trackSelector.value));

  document.addEventListener('pointerdown', event => {
    if (!trackPicker.contains(event.target as Node)) close();
  });
  trackPicker.addEventListener('focusout', event => {
    if (!trackPicker.contains(event.relatedTarget as Node | null)) close();
  });

  const refresh = () => {
    trackSelector.replaceChildren();
    trackPickerList.replaceChildren();
    close();

    const filtered = state.catalog.filter(song => {
      if (state.currentFilter === 'needs_sync') return !song.hasLyrics;
      if (state.currentFilter === 'synced') return song.hasLyrics;
      return true;
    });

    for (const song of filtered) {
      const { label: statusLabel, dot: dotClass, icon: statusIcon } = trackStatus(song);
      const opt = document.createElement('option');
      opt.value = song.id;
      opt.textContent = `${statusIcon} ${song.artist} - ${song.title}`;
      trackSelector.appendChild(opt);

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'track-picker-option';
      item.setAttribute('role', 'option');
      item.dataset.trackId = song.id;
      const dot = document.createElement('span');
      dot.className = `track-status-dot ${dotClass}`;
      dot.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'track-option-name';
      name.textContent = `${song.artist} – ${song.title}`;
      const status = document.createElement('span');
      status.className = 'track-option-status';
      status.textContent = statusLabel;
      item.append(dot, name, status);
      trackPickerList.appendChild(item);
    }

    trackPickerButton.disabled = filtered.length === 0;
    if (filtered.length > 0) {
      if (!state.activeSong || !filtered.some(s => s.id === state.activeSong?.id)) {
        onSelectSong(filtered[0].id);
      } else {
        setSelection(state.activeSong);
      }
    } else {
      trackPickerSelection.textContent = 'No tracks in this filter';
      trackPickerButton.setAttribute('aria-label', 'No tracks in this filter');
    }
  };

  return { refresh, setSelection };
}
