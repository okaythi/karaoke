import { MUSIC_VISITOR_HOSTNAME, PRIMARY_HOSTNAME } from '../config/site';
import type { SongCatalogItem } from '../types/karaoke';
import { byId } from './dom';

const COPIED_LABEL_MS = 1300;
const DEFAULT_SHARE_ORIGIN = `https://${PRIMARY_HOSTNAME}`;
const MUSIC_SHARE_ORIGIN = `https://${MUSIC_VISITOR_HOSTNAME}`;

export interface ShareOriginContext {
  origin?: string;
  hostname?: string;
  musicVisitor?: boolean;
}

/** Builds a clickable share URL for the listener's active domain. */
export function shareUrl(
  song: Pick<SongCatalogItem, 'id' | 'shareCode'>,
  context?: ShareOriginContext
): string {
  const hostname = context?.hostname ?? (typeof location !== 'undefined' ? location.hostname : '');
  const musicVisitor =
    context?.musicVisitor ??
    (typeof document !== 'undefined' && document.documentElement.classList.contains('music-visitor'));
  const origin = context?.origin ?? (typeof location !== 'undefined' ? location.origin : '');
  const base =
    musicVisitor || hostname === MUSIC_VISITOR_HOSTNAME
      ? MUSIC_SHARE_ORIGIN
      : /^https?:\/\//i.test(origin)
        ? origin
        : DEFAULT_SHARE_ORIGIN;
  return `${base.replace(/\/+$/, '')}/${encodeURIComponent(song.shareCode || song.id)}`;
}

/**
 * The share button copies the playing song's short link. It is also the only
 * way anything is copied from the page: every other copy is cancelled.
 */
export function initShareButton(playingSong: () => SongCatalogItem | null, buttonEl?: HTMLButtonElement): () => void {
  const button = buttonEl ?? byId<HTMLButtonElement>('track-share-btn');
  let copying = false;
  let labelTimer: ReturnType<typeof setTimeout> | undefined;

  const onCopy = (event: ClipboardEvent) => {
    if (copying) return;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('copy', onCopy, true);

  const copyFromSelection = (text: string) => {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const legacyExec = Reflect.get(document, 'execCommand') as ((cmd: string) => boolean) | undefined;
    legacyExec?.call(document, 'copy');
    field.remove();
  };

  const copy = async (text: string) => {
    copying = true;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else copyFromSelection(text);
    } catch (error) {
      console.warn('The share link could not be copied:', error);
    } finally {
      copying = false;
    }
  };

  const onClick = async (event: MouseEvent) => {
    event.stopPropagation();
    const song = playingSong();
    if (!song) return;
    await copy(shareUrl(song));

    button.classList.add('copied');
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => button.classList.remove('copied'), COPIED_LABEL_MS);
  };
  button.addEventListener('click', onClick);

  return () => {
    clearTimeout(labelTimer);
    document.removeEventListener('copy', onCopy, true);
    button.removeEventListener('click', onClick);
  };
}
