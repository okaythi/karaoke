import { createEnsembleEngine } from './ensemble';
import { createSoloEngine } from './soloEngine';
import type { LineMode, RenderEngineController, RenderEngineOptions } from './types';
import { pieceTiming, wordProgress } from './wipe';

export type { LineMode, RenderEngineController, RenderEngineOptions };
export { pieceTiming, wordProgress };

function isEnsembleSong(options: RenderEngineOptions): boolean {
  return Boolean(
    options.parts?.length ||
    options.lyricsData?.some(verse => Boolean(verse?.speaker || verse?.speakers?.length))
  );
}

/**
 * Mounts synchronized karaoke lyrics onto the stage, choosing the multi-voice
 * ensemble layout when speaker parts are present and the dual/single-line solo
 * layout otherwise.
 */
export function createRenderEngine(options: RenderEngineOptions): RenderEngineController {
  return isEnsembleSong(options) ? createEnsembleEngine(options) : createSoloEngine(options);
}
