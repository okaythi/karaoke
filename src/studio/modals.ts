import { validateSongContract } from '../core/contracts';
import { parseLyricImport, type LyricImport } from '../core/lyricImport';
import { collectParts } from '../core/parts';
import { canonicalSongId, canonicalVideoFilename, parseSongInfoFromFilename } from '../core/tokenizer';
import brunoDraft from '../data/lyric-drafts/vi-pratar-inte-om-bruno.sv.txt?raw';
import { mediaUrl, videoMimeType } from '../domain/media';
import type { SaveLyricsPayload, SongCatalogItem } from '../domain/types';
import { findProtectedSongByVideoKey } from '../security/protectedMedia';
import type { getStudioElements } from './dom';
import { buildPayload } from './persistence';
import { pushStudioUndo, state } from './state';

type StudioElements = ReturnType<typeof getStudioElements>;

export function initModals(
  els: StudioElements,
  showToast: (msg: string, isError?: boolean) => void,
  onLyricsIngested: () => void,
  onNewTrackUploaded: (newSong: SongCatalogItem) => void
) {
  const {
    uploadModal,
    btnOpenUpload,
    btnCloseUpload,
    btnCancelUpload,
    btnStartUpload,
    uploadFileInput,
    uploadArtistInput,
    uploadTitleInput,
    uploadCanonicalKey,
    uploadProgressContainer,
    uploadProgressFill,
    uploadStatusText,
    uploadPctText,
    ingestModal,
    btnOpenIngest,
    btnCloseIngest,
    btnCancelIngest,
    btnApplyIngest,
    rawLyricsInput,
    shortcutsModal,
    btnShortcuts,
    btnCloseShortcuts,
    btnDismissShortcuts,
    exportModal,
    btnExportJson,
    btnCloseExport,
    btnCopyExport,
    btnDownloadExport,
    exportJsonDisplay
  } = els;

  let selectedUploadExt = 'mp4';

  btnShortcuts.addEventListener('click', () => shortcutsModal.classList.add('open'));
  btnCloseShortcuts.addEventListener('click', () => shortcutsModal.classList.remove('open'));
  btnDismissShortcuts.addEventListener('click', () => shortcutsModal.classList.remove('open'));

  btnOpenIngest.addEventListener('click', () => ingestModal.classList.add('open'));
  btnCloseIngest.addEventListener('click', () => ingestModal.classList.remove('open'));
  btnCancelIngest.addEventListener('click', () => ingestModal.classList.remove('open'));

  const parseInput = (): LyricImport & { offset?: number } => {
    const text = rawLyricsInput.value.trim();
    if (text.startsWith('{')) {
      const document = JSON.parse(text) as SaveLyricsPayload;
      const validation = validateSongContract(document);
      if (!validation.valid) throw new Error(validation.errors.join('\n'));
      return {
        verses: document.lyricsData,
        parts: collectParts(document.lyricsData, document.parts ?? []),
        warnings: [],
        offset: document.globalOffset
      };
    }
    return parseLyricImport(text);
  };

  const preview = () => {
    try {
      const parsed = parseInput();
      const unassigned = parsed.verses.filter(verse => !verse.speaker && !verse.speakers?.length).length;
      els.ingestPreview.textContent = `${parsed.verses.length} phrases; ${parsed.parts.map(part => part.name).join(', ') || 'no characters'}; ${unassigned} unassigned. ${parsed.warnings.join(' ')}`;
      els.ingestPreview.classList.remove('import-error');
      btnApplyIngest.disabled = !parsed.verses.length;
    } catch (error) {
      els.ingestPreview.textContent = error instanceof Error ? error.message : String(error);
      els.ingestPreview.classList.add('import-error');
      btnApplyIngest.disabled = true;
    }
  };

  rawLyricsInput.addEventListener('input', preview);
  btnOpenIngest.addEventListener('click', preview);
  els.btnBrunoDraft.addEventListener('click', () => {
    rawLyricsInput.value = brunoDraft;
    preview();
  });
  els.ingestFile.addEventListener('change', async () => {
    const file = els.ingestFile.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      showToast('Lyric imports must be under 1 MB.', true);
      return;
    }
    rawLyricsInput.value = await file.text();
    preview();
    els.ingestFile.value = '';
  });

  btnApplyIngest.addEventListener('click', () => {
    try {
      const parsed = parseInput();
      if (!parsed.verses.length) return;
      if (state.localLyrics.length && !confirm('Replace the current lyrics and timings with this import?')) return;
      pushStudioUndo();
      state.localLyrics = parsed.verses;
      state.parts = parsed.parts;
      if (state.parts.length && window.innerWidth > 1050) els.studioGrid.classList.add('sidebar-collapsed');
      state.selectedPart = '*';
      state.recordingPart = null;
      state.partCursors = {};
      state.lastStamped = null;
      state.currentV = 0;
      state.currentW = 0;
      if (parsed.offset !== undefined) {
        state.globalOffset = parsed.offset;
        els.offsetDisplay.textContent = `${parsed.offset >= 0 ? '+' : ''}${parsed.offset.toFixed(2)}s`;
      }
      onLyricsIngested();
      ingestModal.classList.remove('open');
      showToast(`Imported ${parsed.verses.length} phrases across ${parsed.parts.length} parts.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true);
    }
  });

  const openExportModal = (payload?: SaveLyricsPayload) => {
    const data = payload ||
      buildPayload(els) || {
        id: state.activeSong?.id || 'track',
        videoFile: state.activeSong?.videoFile || 'track.mp4',
        title: state.activeSong?.title || 'Title',
        artist: state.activeSong?.artist || 'Artist',
        globalOffset: state.globalOffset,
        hasTranslation: false,
        isDialect: false,
        parts: state.parts,
        lyricsData: state.localLyrics
      };

    exportJsonDisplay.value = JSON.stringify(data, null, 2);
    exportModal.classList.add('open');
  };

  btnExportJson.addEventListener('click', () => openExportModal());
  btnCloseExport.addEventListener('click', () => exportModal.classList.remove('open'));

  btnCopyExport.addEventListener('click', () => {
    void navigator.clipboard.writeText(exportJsonDisplay.value);
    showToast('JSON copied to clipboard!');
  });

  btnDownloadExport.addEventListener('click', () => {
    const blob = new Blob([exportJsonDisplay.value], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${els.metaId.value || 'lyrics'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  btnOpenUpload.addEventListener('click', () => uploadModal.classList.add('open'));
  btnCloseUpload.addEventListener('click', () => uploadModal.classList.remove('open'));
  btnCancelUpload.addEventListener('click', () => uploadModal.classList.remove('open'));

  uploadFileInput.addEventListener('change', () => {
    const file = uploadFileInput.files?.[0];
    if (!file) return;
    const info = parseSongInfoFromFilename(file.name);
    selectedUploadExt = info.ext;
    uploadArtistInput.value = info.artist;
    uploadTitleInput.value = info.title;
    uploadCanonicalKey.value = canonicalVideoFilename(info.artist, info.title, selectedUploadExt);
  });

  const syncUploadKey = () => {
    uploadCanonicalKey.value = canonicalVideoFilename(
      uploadArtistInput.value,
      uploadTitleInput.value,
      selectedUploadExt
    );
  };
  uploadArtistInput.addEventListener('input', syncUploadKey);
  uploadTitleInput.addEventListener('input', syncUploadKey);

  btnStartUpload.addEventListener('click', async () => {
    const file = uploadFileInput.files?.[0];
    if (!file) {
      showToast('Please select a video file first.', true);
      return;
    }

    const canonicalKey = uploadCanonicalKey.value.trim() || file.name;
    uploadProgressContainer.style.display = 'block';
    uploadProgressFill.style.width = '0%';
    uploadPctText.textContent = '0%';
    uploadStatusText.textContent = 'Uploading to R2...';
    btnStartUpload.disabled = true;

    try {
      const uploadUrl = `/api/admin/karaoke/upload?filename=${encodeURIComponent(canonicalKey)}`;

      const res = await new Promise<{ ok: boolean; status: number; statusText: string; body: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', uploadUrl);
        xhr.setRequestHeader('Content-Type', file.type || videoMimeType(canonicalKey));

        xhr.upload.onprogress = e => {
          if (e.lengthComputable && e.total > 0) {
            const pct = Math.round((e.loaded / e.total) * 100);
            uploadProgressFill.style.width = `${pct}%`;
            uploadPctText.textContent = `${pct}%`;
            if (pct >= 100) {
              uploadStatusText.textContent = 'Registering with R2 & D1...';
            }
          }
        };

        xhr.onload = () => {
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            statusText: xhr.statusText,
            body: xhr.responseText
          });
        };

        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.ontimeout = () => reject(new Error('Upload timed out'));
        xhr.send(file);
      });

      if (!res.ok) {
        let errorMsg = `HTTP ${res.status} ${res.statusText || ''}`.trim();
        try {
          const parsed = JSON.parse(res.body) as { error?: string };
          if (parsed?.error) errorMsg = parsed.error;
        } catch {
          if (res.body?.trim()) errorMsg += `: ${res.body.slice(0, 120)}`;
        }
        throw new Error(errorMsg);
      }

      let uploadedShareCode: string | undefined;
      try {
        const parsed = JSON.parse(res.body) as { shareCode?: string | null };
        if (parsed.shareCode) uploadedShareCode = parsed.shareCode;
      } catch {
        // Optional response body metadata.
      }

      uploadModal.classList.remove('open');
      showToast(`Uploaded "${canonicalKey}" to R2!`);

      const artist = uploadArtistInput.value.trim() || 'Unknown';
      const title = uploadTitleInput.value.trim() || 'Untitled';
      const newSlug = canonicalSongId(artist, title);
      const protectedSong = findProtectedSongByVideoKey(canonicalKey);

      const newSong: SongCatalogItem = {
        id: newSlug,
        videoFile: canonicalKey,
        title,
        artist,
        globalOffset: 0,
        hasTranslation: false,
        isDialect: false,
        ...(uploadedShareCode ? { shareCode: uploadedShareCode } : {}),
        isOnR2: true,
        hasLyrics: false,
        videoUrl: protectedSong ? protectedSong.mediaPath : mediaUrl(canonicalKey)
      };

      onNewTrackUploaded(newSong);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Upload failed: ${msg}`, true);
    } finally {
      btnStartUpload.disabled = false;
      uploadProgressContainer.style.display = 'none';
    }
  });

  return { openExportModal };
}
