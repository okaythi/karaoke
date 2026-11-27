import { byId } from './dom';

export interface WordGlossController {
  setEnabled(enabled: boolean): void;
  hide(): void;
}

const VIEWPORT_MARGIN = 8;
const GAP_DEFAULT = 8;
const GAP_WITH_RUBY = 16;

interface AnchorBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  hasRuby: boolean;
}

function measureAnchor(target: HTMLElement): AnchorBounds {
  const group = target.dataset.glossGroup;
  const line = group ? target.closest('.k-line') : null;
  const members = line && group
    ? Array.from(line.querySelectorAll<HTMLElement>(`[data-gloss-group="${CSS.escape(group)}"]`))
    : [target];

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let hasRuby = false;

  for (const el of members) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.left < left) left = rect.left;
    if (rect.top < top) top = rect.top;
    if (rect.right > right) right = rect.right;
    if (rect.bottom > bottom) bottom = rect.bottom;
    if (el.classList.contains('word-has-ruby')) hasRuby = true;
  }

  if (!Number.isFinite(left)) {
    const rect = target.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      hasRuby: target.classList.contains('word-has-ruby')
    };
  }

  return { left, top, right, bottom, hasRuby };
}

/**
 * Displays contextual per-word English glosses on hover when the toggle is
 * active, without changing word appearance or interrupting playback.
 */
export function createWordGloss(): WordGlossController {
  const container = byId('lyrics-stage-container');
  const tooltip = byId('word-gloss-tooltip');

  let enabled = false;
  let activeEl: HTMLElement | null = null;
  let activeGroupKey: string | null = null;

  const hide = () => {
    activeEl = null;
    activeGroupKey = null;
    tooltip.hidden = true;
  };

  const position = (anchor: AnchorBounds) => {
    const tipRect = tooltip.getBoundingClientRect();
    const centerX = (anchor.left + anchor.right) / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - tipRect.width - VIEWPORT_MARGIN);
    const left = Math.min(maxLeft, Math.max(VIEWPORT_MARGIN, centerX - tipRect.width / 2));

    const gap = anchor.hasRuby ? GAP_WITH_RUBY : GAP_DEFAULT;
    let top = anchor.top - tipRect.height - gap;
    if (top < VIEWPORT_MARGIN) {
      top = anchor.bottom + GAP_DEFAULT;
    }

    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  };

  const showFor = (target: HTMLElement) => {
    const gloss = target.dataset.gloss;
    if (!gloss) {
      hide();
      return;
    }
    const line = target.closest('.k-line');
    const groupKey = target.dataset.glossGroup
      ? `${line?.id ?? ''}:${target.dataset.glossGroup}`
      : null;

    if (activeEl === target || (groupKey && groupKey === activeGroupKey && !tooltip.hidden)) {
      activeEl = target;
      return;
    }

    activeEl = target;
    activeGroupKey = groupKey;
    tooltip.textContent = gloss;
    tooltip.hidden = false;
    position(measureAnchor(target));
  };

  container.addEventListener('pointerover', event => {
    if (!enabled) return;
    const hit = (event.target as Element | null)?.closest<HTMLElement>('[data-gloss]');
    if (!hit || !container.contains(hit)) {
      if (activeEl) hide();
      return;
    }
    showFor(hit);
  });

  container.addEventListener('pointerout', event => {
    if (!activeEl) return;
    const next = (event.relatedTarget as Element | null)?.closest<HTMLElement>('[data-gloss]');
    if (next && container.contains(next)) return;
    hide();
  });

  container.addEventListener('pointerleave', hide);

  // Clear the tooltip if a verse transitions out from under the pointer.
  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
        if (activeEl && !activeEl.isConnected) hide();
      })
    : null;
  observer?.observe(container, { childList: true, subtree: true });

  return {
    setEnabled(next: boolean) {
      enabled = next;
      if (!enabled) hide();
    },
    hide
  };
}
