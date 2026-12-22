import { useCallback, useEffect, useRef, useState, type ReactNode, type UIEvent } from 'react';
import { BookOpen, ArrowDown, MousePointerClick, X } from 'lucide-react';
import { Slideshow } from '../components/ui';
import { useDialogFocus } from '../components/useDialogFocus';
import { asset } from '../theme/fonts';

const MANUAL_SLIDES = ['images/manual-1.jpg', 'images/manual-2.jpg', 'images/manual-3.jpg', 'images/manual-4.jpg'];

/**
 * Head page keeps the original look: 4-photo slideshow, serif headline, pill buttons.
 * The walkthrough is words only. Scrolling to the end and holding 1.5 s starts the pointer tour.
 */
export function ManualView({ onStartTour }: { onStartTour: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="manual-page-container" id="manual-page">
      <Slideshow slides={MANUAL_SLIDES} opacity={0.36} className="manual-slideshow" />

      <div className="manual-hero" style={{ opacity: open ? 0 : 1, pointerEvents: open ? 'none' : 'auto', transition: 'opacity 0.25s ease' }}>
        <h1 className="hero-headline">
          New to us?
          <br />
          Let's dive in.
        </h1>
        <div className="hero-actions">
          <button type="button" className="btn-clay pill-primary" id="manual-walkthrough-btn" onClick={() => setOpen(true)}>
            <BookOpen size={16} />
            <span>Walkthrough</span>
          </button>
          <button type="button" className="btn-outlined pill-secondary" id="start-tour" onClick={onStartTour}>
            <MousePointerClick size={16} />
            <span>Start tour</span>
          </button>
        </div>
      </div>

      {open && <WalkthroughOverlay onClose={() => setOpen(false)} onStartTour={onStartTour} />}
    </div>
  );
}

function WalkthroughOverlay({ onClose, onStartTour }: { onClose: () => void; onStartTour: () => void }) {
  const [closing, setClosing] = useState(false);
  const [hold, setHold] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(dialogRef, { focusContainer: true });

  const clearHold = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (tick.current) clearInterval(tick.current);
    timer.current = tick.current = null;
    setHold(null);
  }, []);

  useEffect(() => {
    return () => {
      clearHold();
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, [clearHold]);

  const close = useCallback(
    (then?: () => void) => {
      if (closing) return;
      clearHold();
      setClosing(true);
      closeTimer.current = setTimeout(() => {
        onClose();
        then?.();
      }, 320);
    },
    [closing, clearHold, onClose],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    if (atBottom && !closing) {
      if (timer.current) return;
      const started = Date.now();
      setHold(1.5);
      tick.current = setInterval(() => setHold(Math.max(0, 1.5 - (Date.now() - started) / 1000)), 100);
      timer.current = setTimeout(() => {
        clearHold();
        close(onStartTour);
      }, 1500);
    } else if (timer.current) clearHold();
  }

  return (
    <div className={`walkthrough-overlay-container ${closing ? 'closing' : ''}`} id="walkthrough-overlay-page" onScroll={onScroll} role="dialog" aria-modal="true" aria-label="CareerForge guide" ref={dialogRef} tabIndex={-1}>
      <button type="button" className="walkthrough-close btn-outlined" onClick={() => close()} aria-label="Close guide" title="Close (Esc)">
        <X size={16} /> Close
      </button>
      <div aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0, backgroundImage: `url("${asset('images/manual-1.jpg')}")`, backgroundSize: 'cover', backgroundPosition: 'center', opacity: 0.18, filter: 'blur(2px)' }} />
        <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at center, transparent 30%, var(--bg-app) 88%)' }} />
      </div>

      <div className="walkthrough-content-wrapper" style={{ position: 'relative', zIndex: 2, gap: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 820, margin: '0 auto 16px auto' }}>
          <h1 className="hero-headline" style={{ fontSize: 48, margin: '0 0 12px 0' }}>Forge any career simulations, for businesses.</h1>
          <p style={{ fontSize: 18, lineHeight: 1.6, color: 'var(--text-secondary)', fontWeight: 500 }}>
            CareerForge turns the Jira work your team already does into a 3D workplace where new hires and students practise it safely, then get a fair score.
          </p>
        </div>

        <Section title="What CareerForge does">
          <p>It reads Jira issues, hides every name, client, address and key behind typed aliases, and compiles the work into a playable simulation: a 3D office, a real-feeling computer, AI colleagues and an end-of-shift scorecard posted back to Jira.</p>
        </Section>

        <Section title="The five views">
          <Item name="Intake">Pick a Jira project and issues, or load the sample workspace. Add SOP files, a Canva or PowerPoint link, or describe the job by voice. Answer up to four short questions, then build.</Item>
          <Item name="Privacy & Tokens">Raw text on the left is visible only to you. The right side is exactly what any AI receives. The meter shows how many tokens the compact Workflow IR saves.</Item>
          <Item name="Execution Feed">Every MCP tool call, loaded skill and verifier run, live. The five gates are schema, assets and secret references, a zero-PII re-scan, the task graph, and one Brain-to-3D probe.</Item>
          <Item name="Catalog & Vault">Store API keys by name. The AI only ever sees the variable name and its traits. Copy the MCP config for your agent, and browse the 11 occupation templates, rooms, characters and OS skins.</Item>
          <Item name="Simulations">Play the samples, the templates, or anything built from your Jira. Walk with WASD, press T near a colleague to talk and F at a desk to use the computer. End Shift scores the attempt.</Item>
        </Section>

        <Section title="Progressive skill loading">
          <p>An agent first reads a one-page menu of about 515 tokens. It then loads only the one occupation template it needs, or none for a custom build. The other ten templates are never read, so they cost nothing.</p>
        </Section>

        <Section title="Zero-exposure secret vault">
          <p>Keys live in Forge encrypted storage or encrypted Forge variables and are used only by the backend. KEY_1 drives colleague dialogue and KEY_2 grades attempts. If one hits a rate limit, the other takes over. Without any key, colleagues answer from their scripted reply trees and grading uses the deterministic task checks.</p>
        </Section>

        <Section title="Two ways to build">
          <Item name="Path A, inside Jira">Load the sample workspace or pick issues on Intake, answer the questions and press Build simulation. The built-in compiler and all five gates run in Forge.</Item>
          <Item name="Path B, your own agent">Connect Kiro, Claude Code, Cursor or Antigravity to the MCP URL on Catalog &amp; Vault, give it skills/intake-router/SKILL.md, and paste the build prompt. Watch it work in Execution Feed, then refresh Simulations.</Item>
        </Section>

        <Section title="How scoring works">
          <p>Layer 1 checks each Gherkin task against what the trainee actually did in the OS (saved files, sent mail, moved tickets, the pitch), with zero AI tokens. Layer 2 asks the evaluator model to rate the competencies from the evidence only. With no evidence, the score is zero. Service and humanities templates use supportive coaching.</p>
        </Section>

        <div className="walkthrough-bottom-arrow-zone" id="walkthrough-exit-zone" onClick={() => close(onStartTour)} title="Stay here 1.5 s, or click, to start the tour">
          <button type="button" className={`walkthrough-down-arrow-btn ${hold !== null ? 'pulse-hold' : ''}`} aria-label="Start the tour">
            <ArrowDown size={20} />
          </button>
          <span className="text-tertiary" aria-live="polite">
            {hold !== null ? `Starting the tour in ${hold.toFixed(1)} s...` : 'Stay here for a moment to start the tour'}
          </span>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="guide-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Item({ name, children }: { name: string; children: ReactNode }) {
  return (
    <p style={{ marginTop: 10 }}>
      <strong style={{ color: 'var(--text-primary)' }}>{name}.</strong> {children}
    </p>
  );
}
