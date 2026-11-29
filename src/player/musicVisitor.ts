import { detectMusicVisitor } from './store';

/** One tooltip for the whole voting group, shared by both buttons. */
export function initMusicVisitorControls(groupEl?: HTMLElement | null, tooltipEl?: HTMLElement | null): () => void {
  if (!detectMusicVisitor()) return () => {};
  const group = groupEl ?? document.getElementById('deck-vote-group');
  const tooltip = tooltipEl ?? document.getElementById('vote-tooltip');
  if (!group || !tooltip) return () => {};

  group.tabIndex = 0;
  group.setAttribute('aria-describedby', tooltip.id);

  for (const button of group.querySelectorAll('button')) {
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-describedby', tooltip.id);
    button.removeAttribute('title');
  }

  const position = (x: number, y: number) => {
    tooltip.hidden = false;
    const rect = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - rect.width - 8))}px`;
    tooltip.style.top = `${Math.max(8, y + 16 + rect.height > window.innerHeight - 8 ? y - rect.height - 12 : y + 16)}px`;
  };
  const hide = () => {
    tooltip.hidden = true;
  };
  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') position(event.clientX, event.clientY);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') position(event.clientX, event.clientY);
  };
  const onFocusIn = () => {
    const rect = group.getBoundingClientRect();
    position(rect.left, rect.top);
  };
  const onFocusOut = (event: FocusEvent) => {
    if (!group.contains(event.relatedTarget as Node | null)) hide();
  };

  group.addEventListener('pointerenter', onPointerEnter);
  group.addEventListener('pointermove', onPointerMove);
  group.addEventListener('pointerleave', hide);
  group.addEventListener('focusin', onFocusIn);
  group.addEventListener('focusout', onFocusOut);
  window.addEventListener('blur', hide);

  return () => {
    hide();
    group.removeEventListener('pointerenter', onPointerEnter);
    group.removeEventListener('pointermove', onPointerMove);
    group.removeEventListener('pointerleave', hide);
    group.removeEventListener('focusin', onFocusIn);
    group.removeEventListener('focusout', onFocusOut);
    window.removeEventListener('blur', hide);
  };
}
