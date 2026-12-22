import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Page } from './Sidebar';
import { useDialogFocus } from './useDialogFocus';

export interface TourStep {
  target: string;
  page: Page;
  title: string;
  text: string;
}

/** Pointer walkthrough of the important controls. Next / Cancel, Enter or Right arrow = Next, Esc = Cancel. */
export const TOUR: TourStep[] = [
  { target: 'load-sample', page: 'intake', title: 'Load the sample workspace', text: 'Creates a demo ACME project full of fake names, clients and keys, so you can test everything without touching real Jira data.' },
  { target: 'jira-picker', page: 'intake', title: 'Or pick your own Jira work', text: 'Choose a project and the issues that describe the job. Add an SOP file or a Canva link if you have one.' },
  { target: 'run-scrub', page: 'intake', title: 'Scrub and extract', text: 'Replaces every person, client, email, host and secret with a typed alias before any AI sees it.' },
  { target: 'copy-mcp-prompt', page: 'intake', title: 'Build with your own agent', text: 'Copies a prompt for Kiro, Claude Code, Cursor or Antigravity. The agent builds through the CareerForge MCP tools.' },
  { target: 'alias-diff', page: 'privacy', title: 'Raw vs aliased', text: 'Only you see the raw text. The AI only ever receives the aliased side.' },
  { target: 'token-meter', page: 'privacy', title: 'Token savings', text: 'Raw Jira JSON compared with the compact Workflow IR the AI reads.' },
  { target: 'status-card', page: 'feed', title: 'Live build status', text: 'What the agent is doing now, and whether the last build passed all five gates.' },
  { target: 'gate-checklist', page: 'feed', title: 'Five verification gates', text: 'Schema, assets, PII re-scan, task graph and the 3D brain probe. Failures list the exact field to fix.' },
  { target: 'vault-panel', page: 'vault', title: 'Secret vault', text: 'Keys are stored encrypted. The AI only sees the variable name and its traits, never the value.' },
  { target: 'sim-launcher', page: 'stage', title: 'Play a simulation', text: 'Open a sample or a freshly compiled simulation, do the work, then end the shift for your scorecard.' },
  { target: 'nav-manual', page: 'stage', title: 'Manual', text: 'Come back here any time to read the guide or replay this tour.' },
];

export function Tour({ step, onNext, onCancel, onPage }: { step: number; onNext: () => void; onCancel: () => void; onPage: (p: Page) => void }) {
  const s = TOUR[step]!;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  useDialogFocus(tipRef);

  useEffect(() => {
    onPage(s.page);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    let el: HTMLElement | null = null;
    const place = () => {
      el?.classList.remove('tour-highlight');
      el = document.getElementById(s.target);
      if (el) {
        el.classList.add('tour-highlight');
        el.scrollIntoView({ block: 'nearest' });
        setRect(el.getBoundingClientRect());
      } else setRect(null);
    };
    const t = setTimeout(place, 220);
    window.addEventListener('resize', place);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', place);
      el?.classList.remove('tour-highlight');
    };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    nextRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Typing in a highlighted field must not advance or cancel the tour.
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable)) return;
      if (e.key === 'Escape') onCancel();
      // Enter on a focused button or link keeps its own action (e.g. Enter on Cancel cancels).
      else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !(t instanceof Element && t.closest('button, a')))) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Right of the target when it fits; otherwise below it, so the tip never covers the next control.
  // Sidebar targets get the tip on their right; content targets (rows of buttons) get it below.
  const roomBelow = !!rect && rect.bottom + 230 <= window.innerHeight;
  const fitsRight = !!rect && rect.right + 336 <= window.innerWidth && (rect.left < 240 || !roomBelow);
  const below = !!rect && !fitsRight;
  const left = rect ? (fitsRight ? rect.right + 16 : Math.max(12, Math.min(window.innerWidth - 312, rect.left))) : window.innerWidth / 2 - 150;
  const top = rect ? (below ? Math.min(window.innerHeight - 200, rect.bottom + 12) : Math.max(12, Math.min(window.innerHeight - 200, rect.top - 6))) : window.innerHeight / 2 - 80;
  const last = step === TOUR.length - 1;
  return (
    <>
      <div className="tour-back" onClick={onCancel} aria-hidden />
      <div className="tour-tip" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" style={{ left, top }} ref={tipRef}>
        {rect && fitsRight && <span className="arrow" aria-hidden />}
        <div className="tour-step">
          Step {step + 1} of {TOUR.length}
        </div>
        <h3 id="tour-title">{s.title}</h3>
        <p id="tour-text">{s.text}</p>
        <div className="inline">
          <button ref={nextRef} className="btn-clay" onClick={onNext} id="tour-next">
            {last ? 'Finish' : 'Next'}
          </button>
          <button className="btn-outlined" onClick={onCancel} id="tour-cancel">
            Cancel
          </button>
          <span className="text-tertiary">Enter = Next, Esc = Cancel</span>
        </div>
      </div>
    </>
  );
}
