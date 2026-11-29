import { decodeSongScoreBundle, type SongScore } from '../notation/songs';
import { getProtectedSong, isProtectedSong } from '../security/protectedMedia';
import { invalidateProtectedGrant, prepareProtectedPlayback } from '../security/playback';

export type { SongScore };

export interface AlignmentReport {
  matchedAttacks: number;
  scoreAttacks: number;
  interpolatedAttacks: { id: string; measure: number; predictedTime: number }[];
  performanceEnd: number;
  trailingPerformedNotes: number;
}

// Vite requires literal glob patterns; protected arrangements live in private R2 storage and must never be bundled.
const scoreFiles = import.meta.glob<unknown>(
  ['../data/score/*/{score,timing,style,song}.json', '!../data/score/chopin-fantaisie-impromptu/**'],
  { import: 'default' }
);

const alignmentReports = import.meta.glob<AlignmentReport>(
  ['../data/score/*/alignment-report.json', '!../data/score/chopin-fantaisie-impromptu/**'],
  { import: 'default' }
);

const loaderFor = (id: string, file: string) => scoreFiles[`../data/score/${id}/${file}`];

export function hasSongScore(id: string): boolean {
  return isProtectedSong(id) || loaderFor(id, 'score.json') !== undefined;
}

export async function loadAlignmentReport(id: string): Promise<AlignmentReport | undefined> {
  const loader = alignmentReports[`../data/score/${id}/alignment-report.json`];
  return loader ? await loader() : undefined;
}

export async function loadSongScore(
  id: string,
  options: { signal?: AbortSignal } = {}
): Promise<SongScore | undefined> {
  const protectedConfig = getProtectedSong(id);
  if (protectedConfig) {
    await prepareProtectedPlayback(id);
    if (options.signal?.aborted) return undefined;
    const query = id === 'chopin-fantaisie-impromptu' ? '' : `?song=${encodeURIComponent(id)}`;
    let response = await fetch(`${protectedConfig.scorePath}${query}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal
    });
    if (response.status === 403 && !options.signal?.aborted) {
      invalidateProtectedGrant(id);
      await prepareProtectedPlayback(id);
      response = await fetch(`${protectedConfig.scorePath}${query}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal
      });
    }
    if (!response.ok) throw new Error('The protected arrangement is unavailable.');
    const data = (await response.json()) as { score: unknown; timing: unknown; style?: unknown; song?: unknown };
    return decodeSongScoreBundle(id, data.score, data.timing, data.style, data.song);
  }

  const scoreLoader = loaderFor(id, 'score.json');
  const timingLoader = loaderFor(id, 'timing.json');
  if (!scoreLoader || !timingLoader) return undefined;
  const [scoreJson, timingJson, style, song] = await Promise.all([
    scoreLoader(),
    timingLoader(),
    loaderFor(id, 'style.json')?.(),
    loaderFor(id, 'song.json')?.()
  ]);
  if (options.signal?.aborted) return undefined;
  return decodeSongScoreBundle(id, scoreJson, timingJson, style, song);
}
