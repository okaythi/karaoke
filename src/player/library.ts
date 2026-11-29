import { albumArtQuery, observeAlbumArt } from '../catalog/itunes';
import { escapeHtml } from '../core/html';
import type { SongCatalogItem } from '../domain/types';
import { byId, type TheaterSidebarDom } from './dom';
import { fuzzyFilterSongs } from './fuzzySearch';
import {
  LIBRARY_MODES,
  groupSongsByMode,
  otherMode,
  readStoredMode,
  resolveInitialMode,
  storeMode,
  type LibraryMode,
  type SongsByMode
} from './libraryMode';

export interface Library {
  setCatalog(songs: SongCatalogItem[], hasScore: (song: SongCatalogItem) => boolean): void;
  open(linked?: SongCatalogItem): void;
  setActive(songId: string): void;
  visibleSongs(): SongCatalogItem[];
  focusSearch(): void;
  ownsKey(event: KeyboardEvent): boolean;
  destroy(): void;
}

const COPY: Record<LibraryMode, { label: string; one: string; many: string; placeholder: string }> = {
  lyrics: { label: 'Lyrics', one: 'song', many: 'songs', placeholder: 'Search songs or artists...' },
  piano: { label: 'Piano', one: 'piece', many: 'pieces', placeholder: 'Search pieces or composers...' }
};

const PLACEHOLDER_COLOURS = ['#c5a14c', '#4b5366', '#a66887', '#8a6448', '#547770', '#556d8a', '#7d7367', '#6e6284'];
const CARD_ART_SIZE = 120;

interface CachedCard {
  element: HTMLElement;
  signature: string;
}

function cardSignature(song: SongCatalogItem): string {
  return `${song.title}\0${song.artist}\0${song.hasTranslation}\0${song.isDialect}\0${song.hasRomaji ?? false}\0${song.coverUrl ?? ''}`;
}

function renderCardBadge(song: SongCatalogItem): string {
  if (!song.hasTranslation) {
    return song.hasRomaji ? '<span class="badge badge-romaji" title="Romaji Lyrics">ROMAJI</span>' : '';
  }
  return song.isDialect
    ? '<span class="badge badge-dialect" title="Dialect Vernacular">Dialect</span>'
    : '<span class="badge badge-trans" title="Localized Translation">SUB</span>';
}

function createCard(song: SongCatalogItem, colour: string): CachedCard {
  const card = document.createElement('div');
  card.className = 'song-card';
  card.dataset.id = song.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `${song.title} by ${song.artist}`);

  const placeholder = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='44' height='44' fill='${encodeURIComponent(colour)}'><rect width='44' height='44' rx='4'/></svg>`;
  card.innerHTML = `
    <span class="song-card-num"></span>
    <img class="song-card-art" src="${placeholder}" alt="" loading="lazy" />
    <div class="song-card-info">
      <div class="song-card-title">${escapeHtml(song.title)}</div>
      <div class="song-card-artist">${escapeHtml(song.artist)}</div>
    </div>
    ${renderCardBadge(song)}
  `;
  observeAlbumArt(albumArtQuery(song), card.querySelector<HTMLImageElement>('.song-card-art')!, { size: CARD_ART_SIZE });
  return { element: card, signature: cardSignature(song) };
}

function syncCardMetadata(cached: CachedCard, song: SongCatalogItem): void {
  const nextSig = cardSignature(song);
  if (cached.signature === nextSig) return;
  cached.signature = nextSig;
  cached.element.setAttribute('aria-label', `${song.title} by ${song.artist}`);
  const titleEl = cached.element.querySelector('.song-card-title');
  const artistEl = cached.element.querySelector('.song-card-artist');
  if (titleEl) titleEl.textContent = song.title;
  if (artistEl) artistEl.textContent = song.artist;
  cached.element.querySelector('.badge')?.remove();
  const badgeHtml = renderCardBadge(song);
  if (badgeHtml) cached.element.insertAdjacentHTML('beforeend', badgeHtml);
}

/** The song list with its search box and Lyrics/Piano switch. */
export function createLibrary(onSelect: (song: SongCatalogItem) => void, sidebarDom?: TheaterSidebarDom): Library {
  const list = sidebarDom?.songList ?? byId('sidebar-song-list');
  const search = sidebarDom?.searchInput ?? byId<HTMLInputElement>('search-pill-input');
  const clearSearch = sidebarDom?.clearSearch ?? byId<HTMLButtonElement>('search-pill-clear');
  const status = sidebarDom?.listStatus ?? byId('song-list-status');
  const modeSwitch = sidebarDom?.modeSwitch ?? byId('library-mode');
  const modeInputs = {
    lyrics: sidebarDom?.modeLyrics ?? byId<HTMLInputElement>('library-mode-lyrics'),
    piano: sidebarDom?.modePiano ?? byId<HTMLInputElement>('library-mode-piano')
  };
  const modeCounts = {
    lyrics: sidebarDom?.modeLyricsCount ?? byId('library-mode-lyrics-count'),
    piano: sidebarDom?.modePianoCount ?? byId('library-mode-piano-count')
  };

  let songsByMode: SongsByMode = { lyrics: [], piano: [] };
  let mode: LibraryMode = 'lyrics';
  let visible: SongCatalogItem[] = [];
  let activeId: string | null = null;
  const cards = new Map<string, CachedCard>();

  const cardFor = (song: SongCatalogItem): HTMLElement => {
    let cached = cards.get(song.id);
    if (!cached) {
      cached = createCard(song, PLACEHOLDER_COLOURS[cards.size % PLACEHOLDER_COLOURS.length]);
      cards.set(song.id, cached);
    } else {
      syncCardMetadata(cached, song);
    }
    return cached.element;
  };

  const showEmpty = (query: string, matchesElsewhere: number) => {
    const other = otherMode(mode);
    const title = query ? `No ${COPY[mode].many} match “${escapeHtml(query)}”` : `No ${COPY[mode].many} yet`;
    const hint = !query
      ? ''
      : matchesElsewhere > 0
        ? `<button class="empty-search-switch" type="button">${matchesElsewhere} ${matchesElsewhere === 1 ? 'match' : 'matches'} in ${COPY[other].label}</button>`
        : '<div class="empty-search-hint">Try a different title or artist</div>';
    list.innerHTML = `<div class="empty-search-state"><div class="empty-search-title">${title}</div>${hint}</div>`;
    list.querySelector('.empty-search-switch')?.addEventListener('click', () => {
      setMode(other);
      modeInputs[other].focus();
    });
  };

  const refresh = () => {
    const query = search.value.trim();
    clearSearch.hidden = !search.value;
    const matches = {
      lyrics: fuzzyFilterSongs(songsByMode.lyrics, query),
      piano: fuzzyFilterSongs(songsByMode.piano, query)
    };
    for (const each of LIBRARY_MODES) modeCounts[each].textContent = String(matches[each].length);

    visible = matches[mode];
    status.textContent = `${visible.length} ${visible.length === 1 ? COPY[mode].one : COPY[mode].many}`;
    if (visible.length === 0) {
      showEmpty(query, matches[otherMode(mode)].length);
      return;
    }
    list.replaceChildren(
      ...visible.map((song, index) => {
        const card = cardFor(song);
        const isActive = song.id === activeId;
        card.classList.toggle('active', isActive);
        card.setAttribute('aria-current', isActive ? 'true' : 'false');
        card.querySelector('.song-card-num')!.textContent = String(index + 1).padStart(2, '0');
        return card;
      })
    );
  };

  const setMode = (next: LibraryMode, remember = true) => {
    mode = next;
    modeInputs[next].checked = true;
    search.placeholder = COPY[next].placeholder;
    if (remember) storeMode(next);
    list.scrollTop = 0;
    refresh();
  };

  const onModeLyrics = () => setMode('lyrics');
  const onModePiano = () => setMode('piano');
  modeInputs.lyrics.addEventListener('change', onModeLyrics);
  modeInputs.piano.addEventListener('change', onModePiano);

  const activateCard = (card: HTMLElement | null) => {
    const id = card?.dataset.id;
    const song = visible.find(candidate => candidate.id === id);
    if (song) onSelect(song);
  };

  const onListClick = (event: MouseEvent) => {
    activateCard((event.target as Element).closest<HTMLElement>('.song-card'));
  };

  const onListKeyDown = (event: KeyboardEvent) => {
    const card = (event.target as Element).closest<HTMLElement>('.song-card');
    if (!card) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activateCard(card);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const cardsInList = Array.from(list.querySelectorAll<HTMLElement>('.song-card'));
      const index = cardsInList.indexOf(card);
      const next = cardsInList[index + (event.key === 'ArrowDown' ? 1 : -1)];
      next?.focus();
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      const firstCard = list.querySelector<HTMLElement>('.song-card');
      if (firstCard) {
        event.preventDefault();
        firstCard.focus();
      }
    } else if (event.key === 'Enter' && visible.length > 0) {
      event.preventDefault();
      onSelect(visible[0]);
    }
  };

  const onClearSearch = () => {
    search.value = '';
    refresh();
    search.focus();
  };

  list.addEventListener('click', onListClick);
  list.addEventListener('keydown', onListKeyDown);
  search.addEventListener('input', refresh);
  search.addEventListener('keydown', onSearchKeyDown);
  clearSearch.addEventListener('click', onClearSearch);

  return {
    setCatalog(songs, hasScore) {
      songsByMode = groupSongsByMode(songs, hasScore);
      const offered = new Set(songs.map(song => song.id));
      for (const id of cards.keys()) {
        if (!offered.has(id)) cards.delete(id);
      }
      refresh();
    },
    open(linked) {
      setMode(resolveInitialMode(songsByMode, readStoredMode(), linked), false);
      for (const each of LIBRARY_MODES) modeInputs[each].disabled = false;
      requestAnimationFrame(() => modeSwitch.classList.add('is-settled'));
    },
    setActive(songId) {
      activeId = songId;
      for (const [id, cached] of cards) {
        const isActive = id === songId;
        cached.element.classList.toggle('active', isActive);
        cached.element.setAttribute('aria-current', isActive ? 'true' : 'false');
      }
    },
    visibleSongs: () => visible,
    focusSearch() {
      search.focus();
      search.select();
    },
    ownsKey(event) {
      if (document.activeElement === search) {
        if (event.key === 'Escape') search.blur();
        return true;
      }
      return document.activeElement instanceof HTMLElement && list.contains(document.activeElement);
    },
    destroy() {
      modeInputs.lyrics.removeEventListener('change', onModeLyrics);
      modeInputs.piano.removeEventListener('change', onModePiano);
      list.removeEventListener('click', onListClick);
      list.removeEventListener('keydown', onListKeyDown);
      search.removeEventListener('input', refresh);
      search.removeEventListener('keydown', onSearchKeyDown);
      clearSearch.removeEventListener('click', onClearSearch);
    }
  };
}
