import { useEffect, useState, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(', ');

/** Tabbable, rendered elements inside root (skips tabindex -1 and content of closed <details>). */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length > 0);
}

/**
 * Dialog focus management: moves focus into `ref` on mount, keeps Tab / Shift+Tab inside it,
 * and returns focus to the opener (or #main-viewport) on unmount.
 * `focusContainer` focuses the dialog element itself first instead of its first control.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, opts: { focusContainer?: boolean } = {}) {
  // Captured during the first render: React's autoFocus runs before effects and would hide the opener.
  const [opener] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement));
  const focusContainer = !!opts.focusContainer;

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const focusRoot = () => {
      if (!root.hasAttribute('tabindex')) root.tabIndex = -1;
      root.focus();
    };
    // Keep focus where a child's React autoFocus already put it.
    if (!root.contains(document.activeElement)) {
      const target = focusContainer ? null : (root.querySelector<HTMLElement>('[data-autofocus], [autofocus]') ?? focusables(root)[0] ?? null);
      if (target) target.focus();
      else focusRoot();
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables(root);
      if (!list.length) {
        e.preventDefault();
        focusRoot();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener('keydown', onKey);

    return () => {
      root.removeEventListener('keydown', onKey);
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
        opener.focus();
        return;
      }
      const main = document.getElementById('main-viewport');
      if (main) {
        if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
        main.focus({ preventScroll: true });
      }
    };
  }, [ref, focusContainer, opener]);
}
