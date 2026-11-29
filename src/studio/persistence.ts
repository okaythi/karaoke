import { LOCAL_SYNC_ORIGIN, isLocalDevHostname } from '../config/site';
import { autoHealTimings, validateSongContract } from '../core/contracts';
import { mergeSongMetadata } from '../domain/metadata';
import type { SaveLyricsPayload } from '../domain/types';
import type { getStudioElements } from './dom';
import { state } from './state';

type StudioElements = ReturnType<typeof getStudioElements>;

const DEFAULT_SAVE_LABELS = new Map<HTMLButtonElement, string>();

function setSaveButtonsLabel(els: StudioElements, label?: string): void {
  const buttons = [els.btnSaveMaster, els.btnSaveTelemetry, els.btnSaveDeck].filter(
    (btn): btn is HTMLButtonElement => Boolean(btn)
  );
  for (const btn of buttons) {
    if (!DEFAULT_SAVE_LABELS.has(btn)) {
      DEFAULT_SAVE_LABELS.set(btn, btn.textContent?.trim() || 'Save');
    }
    btn.textContent = label ?? DEFAULT_SAVE_LABELS.get(btn)!;
  }
}

/**
 * Builds the canonical SaveLyricsPayload from current workstation inputs and
 * preserves all non-form metadata fields (`language`, `itunesCountry`,
 * `instrumentalFile`, `shareCode`, `support`, `hasGloss`, `layoutMode`, etc.).
 */
export function buildPayload(els: StudioElements): SaveLyricsPayload | null {
  if (!state.activeSong) return null;

  autoHealTimings(state.localLyrics);

  const hasRomaji = state.activeSong.hasRomaji || state.localLyrics.some(v => Boolean(v.romaji?.length)) || undefined;
  const hasGloss =
    state.activeSong.hasGloss ||
    state.localLyrics.some(v => Boolean(v.romaji?.some(g => Boolean(g.gloss)))) ||
    undefined;

  const meta = mergeSongMetadata(
    {
      id: els.metaId.value.trim() || state.activeSong.id,
      videoFile: state.activeSong.videoFile,
      title: els.metaTitle.value.trim() || state.activeSong.title,
      artist: els.metaArtist.value.trim() || state.activeSong.artist,
      itunesArtist: els.metaItunesArtist.value.trim() || undefined,
      itunesTrack: els.metaItunesTrack.value.trim() || undefined,
      globalOffset: state.globalOffset,
      hasTranslation: els.metaHasTranslation.checked,
      isDialect: els.metaIsDialect.checked,
      timingRevision: (state.timingRevision ?? 0) + 1,
      ...(hasRomaji ? { hasRomaji: true } : {}),
      ...(hasGloss ? { hasGloss: true } : {})
    },
    state.activeSong
  );

  return {
    ...meta,
    lyricsData: state.localLyrics,
    parts: state.parts.length ? state.parts : undefined
  };
}

/**
 * Saves to the first destination that accepts it:
 * 1. Local Sync Daemon (localhost:4322, in local dev only) -> atomic file write in git
 * 2. Cloudflare Pages Function (/api/admin/karaoke/save) -> R2 live cache + GitHub commit
 * 3. The export modal, so timing work is never lost
 */
export async function saveMaster(
  els: StudioElements,
  showToast: (msg: string, isError?: boolean) => void,
  openExportModal: (payload?: SaveLyricsPayload) => void,
  onSongSaved: () => void
): Promise<void> {
  const payload = buildPayload(els);
  if (!payload) return;

  const validation = validateSongContract(payload);
  if (!validation.valid) {
    showToast(`Validation error: ${validation.errors[0]}`, true);
    return;
  }

  setSaveButtonsLabel(els, 'Saving...');

  const markSaved = (message: string) => {
    setSaveButtonsLabel(els, 'Saved!');
    setTimeout(() => setSaveButtonsLabel(els), 1500);
    showToast(message);
    if (state.activeSong) state.activeSong.hasLyrics = payload.lyricsData.length > 0;
    state.timingRevision = payload.timingRevision ?? state.timingRevision;
    onSongSaved();
  };

  if (typeof location !== 'undefined' && isLocalDevHostname(location.hostname)) {
    try {
      const localRes = await fetch(`${LOCAL_SYNC_ORIGIN}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (localRes.ok) {
        const localData = (await localRes.json()) as { shareCode?: string };
        if (localData.shareCode && state.activeSong) state.activeSong.shareCode = localData.shareCode;
        markSaved(`Saved to local Git repository: src/data/lyrics/${payload.id}.json`);
        return;
      }
    } catch {
      // Local daemon offline; fall through to Cloudflare Pages endpoint.
    }
  }

  try {
    const cfRes = await fetch('/api/admin/karaoke/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (cfRes.ok) {
      const cfData = (await cfRes.json()) as { liveCached?: boolean; githubCommitted?: boolean };
      if (cfData.liveCached || cfData.githubCommitted) {
        const parts: string[] = [];
        if (cfData.liveCached) parts.push('Saved to Cloudflare R2 live overlay');
        if (cfData.githubCommitted) parts.push('committed to GitHub repository');
        markSaved(parts.join(' & '));
        return;
      }
    }
  } catch {
    // Cloudflare endpoint offline.
  }

  setSaveButtonsLabel(els);
  showToast('Sync daemon & remote API unavailable. Exporting JSON...', true);
  openExportModal(payload);
}
