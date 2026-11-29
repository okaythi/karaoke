import type { LyricPart, Verse } from '../domain/types';
import type { StudioState } from './types';

interface HistorySnapshot {
  lyrics: Verse[];
  parts: LyricPart[];
  globalOffset: number;
  currentV: number;
  currentW: number;
}

const MAX_UNDO_STEPS = 50;

export function createInitialStudioState(): StudioState {
  return {
    catalog: [],
    currentFilter: 'all',
    activeSong: null,
    localLyrics: [],
    parts: [],
    selectedPart: '*',
    recordingPart: null,
    partCursors: {},
    lastStamped: null,
    loopStart: 0,
    loopEnd: 0,
    loopEnabled: false,
    globalOffset: 0,
    timingRevision: 0,
    currentV: 0,
    currentW: 0,
    playbackRate: 1.0
  };
}

/** Workstation state object read and updated by Studio controllers. */
export const state: StudioState = createInitialStudioState();

let undoStack: HistorySnapshot[] = [];
let redoStack: HistorySnapshot[] = [];

function snapshotCurrent(): HistorySnapshot {
  return {
    lyrics: structuredClone(state.localLyrics),
    parts: structuredClone(state.parts),
    globalOffset: state.globalOffset,
    currentV: state.currentV,
    currentW: state.currentW
  };
}

function applySnapshot(snap: HistorySnapshot): void {
  state.localLyrics = structuredClone(snap.lyrics);
  state.parts = structuredClone(snap.parts);
  state.globalOffset = snap.globalOffset;
  state.currentV = Math.min(snap.currentV, Math.max(0, state.localLyrics.length));
  state.currentW = Math.min(snap.currentW, Math.max(0, (state.localLyrics[state.currentV]?.words.length ?? 1) - 1));
  state.partCursors = {};
  state.lastStamped = null;
}

export function resetStudioHistory(): void {
  undoStack = [];
  redoStack = [];
}

export function pushStudioUndo(): void {
  undoStack.push(snapshotCurrent());
  if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
  redoStack = [];
}

export function undoStudioEdit(): boolean {
  const prev = undoStack.pop();
  if (!prev) return false;
  redoStack.push(snapshotCurrent());
  applySnapshot(prev);
  return true;
}

export function redoStudioEdit(): boolean {
  const next = redoStack.pop();
  if (!next) return false;
  undoStack.push(snapshotCurrent());
  applySnapshot(next);
  return true;
}
