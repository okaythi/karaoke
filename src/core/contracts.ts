import { VIDEO_EXTENSION } from '../domain/media';
import { isValidSongId } from '../domain/text';
import type { RomajiWordGroup, SaveLyricsPayload, SupportItem, Verse, Word } from '../domain/types';
import { isTimed, partIds, partKey } from './parts';

function isValidSupportItem(item: unknown): item is SupportItem {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Partial<SupportItem>;
  return (
    typeof candidate.itemName === 'string' &&
    candidate.itemName.trim().length > 0 &&
    typeof candidate.itemLink === 'string' &&
    /^https?:\/\//i.test(candidate.itemLink)
  );
}

function validateRomajiGroups(groups: unknown, wordCount: number, vIdx: number, errors: string[]): void {
  if (!Array.isArray(groups)) {
    errors.push(`Verse #${vIdx + 1} romaji must be an array.`);
    return;
  }
  groups.forEach((group: Partial<RomajiWordGroup> | null, gIdx) => {
    if (!group || typeof group !== 'object' || !Array.isArray(group.pieces) || group.pieces.length === 0) {
      errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} must have a non-empty pieces array.`);
      return;
    }
    if (group.gloss !== undefined && typeof group.gloss !== 'string') {
      errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} gloss must be a string.`);
    }
    for (const piece of group.pieces) {
      if (!piece || typeof piece !== 'object') {
        errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} contains an invalid piece.`);
        continue;
      }
      if (!Number.isInteger(piece.wordIndex) || piece.wordIndex < 0 || piece.wordIndex >= wordCount) {
        errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} wordIndex ${piece.wordIndex} is out of bounds.`);
      }
      if (typeof piece.romaji !== 'string') {
        errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} piece romaji must be a string.`);
      }
      if (piece.japanese !== undefined && typeof piece.japanese !== 'string') {
        errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} piece japanese must be a string.`);
      }
      if (piece.slice !== undefined) {
        if (
          !Array.isArray(piece.slice) ||
          piece.slice.length !== 2 ||
          typeof piece.slice[0] !== 'number' ||
          typeof piece.slice[1] !== 'number' ||
          !Number.isFinite(piece.slice[0]) ||
          !Number.isFinite(piece.slice[1]) ||
          piece.slice[0] < 0 ||
          piece.slice[1] > 1 ||
          piece.slice[0] >= piece.slice[1]
        ) {
          errors.push(`Verse #${vIdx + 1}, romaji group #${gIdx + 1} piece has invalid slice ratios.`);
        }
      }
    }
  });
}

/**
 * Validates a SaveLyricsPayload against strict structural and timing invariants.
 */
export function validateSongContract(payload: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['Payload must be a non-null object'] };
  }

  const p = payload as Partial<SaveLyricsPayload>;

  if (!isValidSongId(p.id)) {
    errors.push(`Invalid song ID: "${p.id}". Must be non-empty and URL-safe.`);
  }

  if (!p.videoFile || typeof p.videoFile !== 'string' || !VIDEO_EXTENSION.test(p.videoFile)) {
    errors.push(`Invalid videoFile: "${p.videoFile}". Must end with .mp4, .webm, or .mkv.`);
  }

  if (!p.title || typeof p.title !== 'string' || !p.title.trim()) {
    errors.push('Song title must not be empty.');
  }

  if (!p.artist || typeof p.artist !== 'string' || !p.artist.trim()) {
    errors.push('Song artist must not be empty.');
  }

  if (typeof p.globalOffset !== 'number' || !Number.isFinite(p.globalOffset)) {
    errors.push('globalOffset must be a valid number.');
  }

  if (Array.isArray(p.support) && !p.support.every(isValidSupportItem)) {
    errors.push('support array entries must each have itemName and an http(s) itemLink.');
  }
  if (p.supportItems !== undefined && (!Array.isArray(p.supportItems) || !p.supportItems.every(isValidSupportItem))) {
    errors.push('supportItems must be an array of valid { itemName, itemLink } objects.');
  }

  const knownParts = new Set<string>();
  if (p.parts !== undefined) {
    if (!Array.isArray(p.parts)) {
      errors.push('parts must be an array.');
    } else {
      for (const part of p.parts) {
        if (
          !part ||
          typeof part.id !== 'string' ||
          !part.id.trim() ||
          typeof part.name !== 'string' ||
          !part.name.trim() ||
          typeof part.color !== 'string' ||
          !/^#[0-9a-f]{6}$/i.test(part.color)
        ) {
          errors.push('Each part needs an id, name and #RRGGBB colour.');
          continue;
        }
        const key = partKey(part.id);
        if (knownParts.has(key)) errors.push(`Duplicate part: ${part.id}`);
        knownParts.add(key);
      }
    }
  }

  if (!Array.isArray(p.lyricsData)) {
    errors.push('lyricsData must be an array of verses.');
  } else {
    p.lyricsData.forEach((verse, vIdx) => {
      if (!verse || typeof verse !== 'object') {
        errors.push(`Verse #${vIdx + 1} must be an object.`);
        return;
      }
      if (verse.speaker !== undefined && typeof verse.speaker !== 'string') {
        errors.push(`Verse #${vIdx + 1} has an invalid speaker.`);
      }
      if (verse.translation !== undefined && typeof verse.translation !== 'string') {
        errors.push(`Verse #${vIdx + 1} translation must be a string.`);
      }
      const validSpeakers =
        verse.speakers === undefined ||
        (Array.isArray(verse.speakers) && verse.speakers.every(id => typeof id === 'string' && id.trim()));
      if (!validSpeakers) errors.push(`Verse #${vIdx + 1} has invalid shared parts.`);
      if (Array.isArray(p.parts) && validSpeakers && (verse.speaker === undefined || typeof verse.speaker === 'string')) {
        for (const id of partIds(verse)) {
          if (!knownParts.has(id)) errors.push(`Verse #${vIdx + 1} references unknown part: ${id}`);
        }
      }
      if (typeof verse.verseStart !== 'number' || !Number.isFinite(verse.verseStart) || verse.verseStart < 0) {
        errors.push(`Verse #${vIdx + 1} has invalid verseStart: ${verse.verseStart}`);
      }
      if (typeof verse.verseEnd !== 'number' || !Number.isFinite(verse.verseEnd) || verse.verseEnd < verse.verseStart) {
        errors.push(`Verse #${vIdx + 1} has invalid verseEnd (${verse.verseEnd} < ${verse.verseStart})`);
      }
      if (!Array.isArray(verse.words)) {
        errors.push(`Verse #${vIdx + 1} words must be an array.`);
      } else {
        verse.words.forEach((w, wIdx) => {
          if (!w || typeof w !== 'object') {
            errors.push(`Verse #${vIdx + 1} contains an invalid word.`);
            return;
          }
          if (w.timed !== undefined && typeof w.timed !== 'boolean') errors.push('timed must be a boolean.');
          if (w.endLocked !== undefined && typeof w.endLocked !== 'boolean') errors.push('endLocked must be a boolean.');
          if (w.spaceAfter !== undefined && typeof w.spaceAfter !== 'boolean') errors.push('spaceAfter must be a boolean.');
          if (w.furigana !== undefined && typeof w.furigana !== 'string') errors.push('furigana must be a string.');
          if (typeof w.word !== 'string') {
            errors.push(`Verse #${vIdx + 1}, Word #${wIdx + 1} word must be a string.`);
          }
          if (typeof w.start !== 'number' || !Number.isFinite(w.start) || w.start < 0) {
            errors.push(`Verse #${vIdx + 1}, Word "${w.word}" has invalid start time: ${w.start}`);
          }
          if (typeof w.end !== 'number' || !Number.isFinite(w.end) || w.end < w.start) {
            errors.push(`Verse #${vIdx + 1}, Word "${w.word}" has invalid end time: ${w.end} (start: ${w.start})`);
          }
        });
        if (verse.romaji !== undefined) {
          validateRomajiGroups(verse.romaji, verse.words.length, vIdx, errors);
        }
      }
    });
  }

  return { valid: errors.length === 0, errors };
}

/**
 * In-place timing healer for workstation buffers and contract normalization.
 */
export function autoHealTimings(verses: Verse[]): Verse[] {
  verses.forEach((verse, vIdx) => {
    let innerDurSum = 0;
    let innerCount = 0;
    for (let j = 0; j < verse.words.length - 1; j++) {
      const d = verse.words[j].end - verse.words[j].start;
      if (d > 0.05 && d < 4.0) {
        innerDurSum += d;
        innerCount++;
      }
    }
    const avgDur = innerCount > 0 ? innerDurSum / innerCount : 0.4;

    const currentParts = partIds(verse);
    const isEnsemble = currentParts.length > 0;

    let nextVerseStart = 0;
    for (let k = vIdx + 1; k < verses.length; k++) {
      if (isEnsemble) {
        const nextParts = partIds(verses[k]);
        if (!nextParts.some(p => currentParts.includes(p))) continue;
      }
      const firstTimed = verses[k].words.find(isTimed);
      if (firstTimed && firstTimed.start > 0) {
        nextVerseStart = firstTimed.start;
        break;
      }
      if (verses[k].verseStart > 0) {
        nextVerseStart = verses[k].verseStart;
        break;
      }
    }

    let maxWordEnd = 0;
    verse.words.forEach((w, idx) => {
      if (isTimed(w)) {
        if (!w.endLocked && (!w.end || w.end <= w.start)) {
          const next = verse.words[idx + 1];
          if (next && isTimed(next) && next.start > w.start) {
            w.end = next.start;
          } else {
            let naturalHold = Math.max(0.8, Math.min(1.8, avgDur * 2.0));
            if (nextVerseStart > w.start) {
              naturalHold = Math.min(naturalHold, Math.max(0.05, nextVerseStart - w.start));
            }
            w.end = parseFloat((w.start + naturalHold).toFixed(3));
          }
        } else if (!w.endLocked && nextVerseStart > w.start && w.end > nextVerseStart) {
          w.end = nextVerseStart;
        }

        if (w.end > maxWordEnd) {
          maxWordEnd = w.end;
        }
      }
    });

    const timedWords = verse.words.filter(isTimed);
    if (timedWords.length > 0) {
      verse.verseStart = Math.min(...timedWords.map(word => word.start));
      verse.verseEnd = Math.max(verse.verseStart, maxWordEnd);
    }
  });

  return verses;
}

/**
 * Pure, non-mutating variant of `autoHealTimings` used by read-only playback
 * renderers so caller-owned `lyricsData` arrays are never mutated in place.
 */
export function healTimings(verses: readonly Verse[]): Verse[] {
  const cloned: Verse[] = verses.map(verse => ({
    ...verse,
    words: verse.words.map((word): Word => ({ ...word }))
  }));
  return autoHealTimings(cloned);
}
