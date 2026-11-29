import { byId } from './dom';

export interface WordGlossController {
  setEnabled(enabled: boolean): void;
  hide(): void;
  destroy(): void;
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

function groupScope(target: HTMLElement): Element | null {
  return target.closest('.k-line, .ensemble-line');
}

function measureAnchor(target: HTMLElement): AnchorBounds {
  const group = target.dataset.glossGroup;
  const line = group ? groupScope(target) : null;
  const members =
    line && group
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
 * Displays contextual per-word English glosses on hover across standard,
 * ensemble, and letterbox stages without changing word appearance or touch seeks.
 */
export function createWordGloss(hostElement?: HTMLElement, tooltipElement?: HTMLElement): WordGlossController {
  const host = hostElement ?? document.querySelector<HTMLElement>('.theater-stage') ?? byId('lyrics-stage-container');
  const tooltip = tooltipElement ?? byId('word-gloss-tooltip');

  let enabled = false;
  let activeEl: HTMLElement | null = null;
  let activeGroupNode: Element | null = null;
  let activeGroupKey: string | null = null;

  const hide = () => {
    activeEl = null;
    activeGroupNode = null;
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

  const repositionActive = () => {
    if (!activeEl || tooltip.hidden) return;
    if (!activeEl.isConnected) {
      hide();
      return;
    }
    position(measureAnchor(activeEl));
  };

  const showFor = (target: HTMLElement) => {
    const gloss = target.dataset.gloss;
    if (!gloss) {
      hide();
      return;
    }
    const line = groupScope(target);
    const groupKey = target.dataset.glossGroup ?? null;

    if (
      activeEl === target ||
      (groupKey && line === activeGroupNode && groupKey === activeGroupKey && !tooltip.hidden)
    ) {
      activeEl = target;
      return;
    }

    activeEl = target;
    activeGroupNode = line;
    activeGroupKey = groupKey;
    tooltip.textContent = gloss;
    tooltip.hidden = false;
    position(measureAnchor(target));
  };

  const onPointerOver = (event: PointerEvent) => {
    if (!enabled || event.pointerType === 'touch') return;
    const hit = (event.target as Element | null)?.closest<HTMLElement>('[data-gloss]');
    if (!hit || !host.contains(hit)) {
      if (activeEl) hide();
      return;
    }
    showFor(hit);
  };

  const onPointerOut = (event: PointerEvent) => {
    if (!activeEl) return;
    const next = (event.relatedTarget as Element | null)?.closest<HTMLElement>('[data-gloss]');
    if (next && host.contains(next)) return;
    hide();
  };

  host.addEventListener('pointerover', onPointerOver);
  host.addEventListener('pointerout', onPointerOut);
  host.addEventListener('pointerleave', hide);
  window.addEventListener('resize', repositionActive);
  window.addEventListener('scroll', repositionActive, true);

  const observer =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          if (activeEl && !activeEl.isConnected) hide();
        })
      : null;
  observer?.observe(host, { childList: true, subtree: true });

  return {
    setEnabled(next: boolean) {
      enabled = next;
      if (!enabled) hide();
    },
    hide,
    destroy() {
      hide();
      observer?.disconnect();
      host.removeEventListener('pointerover', onPointerOver);
      host.removeEventListener('pointerout', onPointerOut);
      host.removeEventListener('pointerleave', hide);
      window.removeEventListener('resize', repositionActive);
      window.removeEventListener('scroll', repositionActive, true);
    }
  };
}
