import { albumArtQuery, fetchAlbumArt } from '../catalog/itunes';
import { escapeHtml, safeHref } from '../core/html';
import { supportLinks } from '../domain/metadata';
import { hasJapaneseLetters } from '../domain/text';
import type { SongCatalogItem } from '../domain/types';
import { byId, type TheaterDeckDom, type TheaterHeaderDom, type TheaterSidebarDom } from './dom';
import type { TheaterStore } from './store';

export interface NowPlaying {
  show(song: SongCatalogItem): void;
  setRomajiAvailable(available: boolean): void;
  setGlossAvailable(available: boolean): void;
  destroy(): void;
}

const HEADER_ART_SIZE = 120;
const JAPANESE_LOGO_DELAY_MS = 5500;

const EXTERNAL_LINK_ICON =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';

const isJapanese = (song: SongCatalogItem): boolean =>
  song.language === 'ja' ||
  song.itunesCountry?.toLowerCase() === 'jp' ||
  hasJapaneseLetters(`${song.title} ${song.artist}`);

export interface NowPlayingOptions {
  store: TheaterStore;
  header?: TheaterHeaderDom;
  deck?: Pick<TheaterDeckDom, 'romajiButton' | 'glossButton'>;
  sidebar?: Pick<TheaterSidebarDom, 'logoFrame'>;
}

/** The header's account of the playing song: cover, title, artist, badges and ways to support the artist. */
export function createNowPlaying({ store, header, deck, sidebar }: NowPlayingOptions): NowPlaying {
  const artwork = header?.artwork ?? byId<HTMLImageElement>('active-track-art');
  const title = header?.title ?? byId('active-track-title-text');
  const artist = header?.artist ?? byId('active-track-artist');
  const translationBadge = header?.translationBadge ?? byId<HTMLButtonElement>('badge-translation');
  const dialectBadge = header?.dialectBadge ?? byId<HTMLButtonElement>('badge-dialect');
  const romajiButton = deck?.romajiButton ?? byId<HTMLButtonElement>('deck-romaji-btn');
  const glossButton = deck?.glossButton ?? byId<HTMLButtonElement>('deck-gloss-btn');
  const support = header?.supportContainer ?? byId('support-dropdown-container');
  const supportButton = header?.supportButton ?? byId<HTMLButtonElement>('support-artist-btn');
  const supportMenu = header?.supportMenu ?? byId('support-menu');
  const logoFrame = sidebar?.logoFrame ?? byId('brand-logo-frame');

  let logoTimer: ReturnType<typeof setTimeout> | undefined;

  const renderControls = () => {
    const { subtitlesVisible, romajiEnabled, romajiAvailable, glossEnabled, glossAvailable } = store.getState();

    document.documentElement.classList.toggle('hide-translations', !subtitlesVisible);
    const subPressed = String(subtitlesVisible);
    translationBadge.setAttribute('aria-pressed', subPressed);
    dialectBadge.setAttribute('aria-pressed', subPressed);
    translationBadge.classList.toggle('badge-muted', !subtitlesVisible);
    dialectBadge.classList.toggle('badge-muted', !subtitlesVisible);

    romajiButton.hidden = !romajiAvailable;
    romajiButton.setAttribute('aria-pressed', String(romajiEnabled));
    romajiButton.classList.toggle('active', romajiEnabled);
    const romajiLabel = romajiEnabled ? 'Switch to Japanese Lyrics' : 'Switch to Romaji Lyrics';
    romajiButton.title = romajiLabel;
    romajiButton.setAttribute('aria-label', romajiLabel);

    glossButton.hidden = !glossAvailable;
    glossButton.setAttribute('aria-pressed', String(glossEnabled));
    glossButton.classList.toggle('active', glossEnabled);
    const glossLabel = glossEnabled ? 'Hide Word Translations on Hover' : 'Show Word Translations on Hover';
    glossButton.title = glossLabel;
    glossButton.setAttribute('aria-label', glossLabel);
  };

  const toggleSubtitles = (event: MouseEvent) => {
    event.stopPropagation();
    store.update({ subtitlesVisible: !store.getState().subtitlesVisible });
  };

  const toggleRomaji = (event: MouseEvent) => {
    event.stopPropagation();
    store.update({ romajiEnabled: !store.getState().romajiEnabled });
  };

  const toggleGloss = (event: MouseEvent) => {
    event.stopPropagation();
    store.update({ glossEnabled: !store.getState().glossEnabled });
  };

  const toggleSupport = (event: MouseEvent) => {
    event.stopPropagation();
    supportMenu.hidden = !supportMenu.hidden;
  };

  const closeSupportOutside = (event: MouseEvent) => {
    if (!support.contains(event.target as Node)) supportMenu.hidden = true;
  };

  translationBadge.addEventListener('click', toggleSubtitles);
  dialectBadge.addEventListener('click', toggleSubtitles);
  romajiButton.addEventListener('click', toggleRomaji);
  glossButton.addEventListener('click', toggleGloss);
  supportButton.addEventListener('click', toggleSupport);
  document.addEventListener('click', closeSupportOutside);

  const unsubscribe = store.subscribe(renderControls);
  renderControls();

  const showLogo = (japanese: boolean) => {
    if (!japanese) {
      clearTimeout(logoTimer);
      logoTimer = undefined;
      logoFrame.classList.remove('japanese-visible');
    } else if (!logoFrame.classList.contains('japanese-visible') && !logoTimer) {
      logoTimer = setTimeout(() => {
        logoFrame.classList.add('japanese-visible');
        logoTimer = undefined;
      }, JAPANESE_LOGO_DELAY_MS);
    }
  };

  return {
    show(song) {
      title.textContent = song.title;
      artist.textContent = song.artist;
      translationBadge.hidden = !song.hasTranslation || song.isDialect;
      dialectBadge.hidden = !song.hasTranslation || !song.isDialect;
      store.update({
        romajiAvailable: Boolean(song.hasRomaji),
        glossAvailable: Boolean(song.hasGloss)
      });
      renderControls();
      fetchAlbumArt(albumArtQuery(song), artwork, { size: HEADER_ART_SIZE });

      const links = supportLinks(song);
      support.hidden = links.length === 0;
      supportMenu.hidden = true;
      supportMenu.innerHTML = links
        .map(
          link => `
        <a href="${safeHref(link.itemLink)}" target="_blank" rel="noopener noreferrer" class="support-menu-item">
          <span>${escapeHtml(link.itemName)}</span>
          ${EXTERNAL_LINK_ICON}
        </a>
      `
        )
        .join('');

      showLogo(isJapanese(song));
    },
    setRomajiAvailable(available) {
      store.update({ romajiAvailable: available });
    },
    setGlossAvailable(available) {
      store.update({ glossAvailable: available });
    },
    destroy() {
      clearTimeout(logoTimer);
      unsubscribe();
      translationBadge.removeEventListener('click', toggleSubtitles);
      dialectBadge.removeEventListener('click', toggleSubtitles);
      romajiButton.removeEventListener('click', toggleRomaji);
      glossButton.removeEventListener('click', toggleGloss);
      supportButton.removeEventListener('click', toggleSupport);
      document.removeEventListener('click', closeSupportOutside);
    }
  };
}
