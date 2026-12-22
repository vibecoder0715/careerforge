import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraOff, ChevronLeft, ChevronRight, Mic, MicOff, Flag, ExternalLink, Timer } from 'lucide-react';
import { isWhitelistedEmbed, toEmbedUrl } from '@shared/osContract';
import { useSim } from '../vfsStore';
import { startListening, speechRecognitionSupported, type Listener } from '../../engine3d/voice';
import type { AppProps } from './common';

// Live presentation stage (adapted from CareerSim MeetingOverlay.tsx): whitelisted Canva / Google
// Slides / Office embed OR interactive fallback slides, live webcam PiP + mic speech-to-text with an
// always-editable transcript, slide mirroring onto the 3D screen, and presenter:pitch_completed.
export function PresenterApp({ store, cartridge, onSlide, setTitle, active }: AppProps) {
  const deck = cartridge.osProfile.presentationDeck;
  const presenter = useSim(store, (s) => s.presenter);
  const slides = useMemo(() => (deck.fallbackSlides.length ? deck.fallbackSlides : [{ heading: deck.title || 'Presentation', bullets: ['Explain the problem', 'Your recommendation', 'Next steps'] }]), [deck]);
  const embed = deck.embedUrl && isWhitelistedEmbed(deck.embedUrl) ? deck.embedUrl : null;
  const embedSrc = useMemo(() => toEmbedUrl(deck.embedUrl), [deck.embedUrl]);
  const [mode, setMode] = useState<'slides' | 'embed'>(embedSrc ? 'embed' : 'slides');
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(new Set([0]));
  const [camErr, setCamErr] = useState('');
  const [micErr, setMicErr] = useState('');
  const [interim, setInterim] = useState('');
  const [transcript, setTranscript] = useState(presenter.transcript);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [finishedSec, setFinishedSec] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  // Hidden desktop: stop speech-to-text so office chatter never lands in the graded transcript.
  useEffect(() => {
    if (active === false && listener.current) {
      listener.current.stop();
      listener.current = null;
      store.setPresenter({ listening: false });
      setInterim('');
    }
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const listener = useRef<Listener | null>(null);
  const base = useRef('');
  const mounted = useRef(true);
  const requesting = useRef(false);

  // Keep the live transcript in the store so End Shift grades it even before "Finish pitch".
  useEffect(() => {
    if (!presenter.completed) store.setPresenter({ transcript });
  }, [transcript]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setTitle(`Presenter — ${deck.title || 'Deck'}`);
    onSlide?.(slides[index] ?? null, index, slides.length, deck.title);
  }, [index, slides]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!startedAt || presenter.completed) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [startedAt, presenter.completed]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      listener.current?.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      // Reset shared presenter state so the next open starts clean and the 3D screen is released.
      store.setPresenter({ cameraOn: false, listening: false });
      onSlide?.(null, 0, 0, '');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (i: number) => {
    const n = Math.max(0, Math.min(slides.length - 1, i));
    setIndex(n);
    setSeen((s) => new Set(s).add(n));
  };
  const begin = () => setStartedAt((s) => s ?? Date.now());

  const camera = async () => {
    setCamErr('');
    if (presenter.cameraOn) {
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      store.setPresenter({ cameraOn: false });
      return;
    }
    if (requesting.current || stream.current) return; // permission prompt already open
    requesting.current = true;
    try {
      // Video only: speech-to-text opens its own mic, so no second audio track stays live.
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' }, audio: false });
      if (!mounted.current || stream.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play().catch(() => {});
      }
      store.setPresenter({ cameraOn: true });
      begin();
    } catch {
      if (mounted.current) setCamErr('Camera blocked or unavailable. You can still present with the mic or by typing.');
    } finally {
      requesting.current = false;
    }
  };

  const mic = () => {
    setMicErr('');
    if (presenter.listening) {
      listener.current?.stop();
      listener.current = null;
      store.setPresenter({ listening: false });
      setInterim('');
      return;
    }
    base.current = transcript;
    begin();
    listener.current = startListening({
      continuous: true,
      onText: (finalText, partial) => {
        setTranscript(`${base.current} ${finalText}`.trim());
        setInterim(partial);
      },
      onError: (m) => {
        setMicErr(m);
        store.setPresenter({ listening: false });
      },
      onEnd: () => store.setPresenter({ listening: false }),
    });
    if (listener.current) store.setPresenter({ listening: true });
  };

  const finish = () => {
    // Include the still-interim phrase the textarea is showing, or the last sentence is never graded.
    const spoken = (interim ? `${transcript} ${interim}` : transcript).trim();
    listener.current?.stop();
    listener.current = null;
    store.setPresenter({ listening: false });
    setInterim('');
    setTranscript(spoken);
    const durationSec = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;
    setFinishedSec(durationSec);
    store.completePitch({ transcript: spoken, durationSec, slidesCovered: seen.size });
  };
  const elapsed = finishedSec ?? (startedAt ? Math.round((Date.now() - startedAt) / 1000) + tick * 0 : 0);
  const words = (interim ? `${transcript} ${interim}` : transcript).split(/\s+/).filter(Boolean).length;
  const slide = slides[index]!;

  return (
    <div className="app-presenter">
      <div className="presenter-stage">
        {embed && (
          <div className="presenter-mode">
            <button className={mode === 'embed' ? 'active' : ''} onClick={() => setMode('embed')}>Live deck</button>
            <button className={mode === 'slides' ? 'active' : ''} onClick={() => setMode('slides')}>Fallback slides</button>
            <a href={embed} target="_blank" rel="noreferrer" className="os-icon-btn" title="Open deck in a new tab">
              <ExternalLink size={13} />
            </a>
          </div>
        )}
        {mode === 'embed' && embedSrc ? (
          <iframe className="presenter-embed" src={embedSrc} title={deck.title} allow="fullscreen" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" />
        ) : (
          <div className="presenter-slide">
            <span className="slide-count">{index + 1} / {slides.length}</span>
            <h2>{slide.heading}</h2>
            <ul>{slide.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
          </div>
        )}
        <div className="presenter-pip">
          <video ref={video} muted playsInline className={presenter.cameraOn ? '' : 'hidden'} />
          {!presenter.cameraOn && <span>Camera off</span>}
        </div>
      </div>
      <div className="presenter-controls">
        <button className="os-icon-btn" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous slide">
          <ChevronLeft size={16} />
        </button>
        <button className="os-icon-btn" onClick={() => go(index + 1)} disabled={index >= slides.length - 1} aria-label="Next slide">
          <ChevronRight size={16} />
        </button>
        <button className={`os-btn ${presenter.cameraOn ? 'primary' : ''}`} onClick={camera}>
          {presenter.cameraOn ? <Camera size={14} /> : <CameraOff size={14} />} Camera {deck.requireCameraPreview ? '(required)' : ''}
        </button>
        <button className={`os-btn ${presenter.listening ? 'danger' : ''}`} onClick={mic} disabled={!speechRecognitionSupported() && !presenter.listening} title={speechRecognitionSupported() ? '' : 'Speech-to-text unavailable: type below'}>
          {presenter.listening ? <MicOff size={14} /> : <Mic size={14} />} {presenter.listening ? 'Stop mic' : 'Speak'}
        </button>
        <span className="presenter-timer">
          <Timer size={13} /> {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} · {words} words · {seen.size}/{slides.length} slides
        </span>
        <button className="os-btn primary" onClick={finish} disabled={presenter.completed || words < 3}>
          <Flag size={14} /> {presenter.completed ? 'Pitch completed' : 'Finish pitch'}
        </button>
      </div>
      {(camErr || micErr) && <div className="os-note warn">{camErr || micErr}</div>}
      <label className="presenter-transcript">
        {presenter.completed ? 'Live transcript — submitted (locked for grading)' : `Live transcript ${deck.requireMicTranscript ? '(graded)' : ''} — speak, or type/edit here`}
        <textarea value={interim ? `${transcript} ${interim}` : transcript} readOnly={presenter.listening || presenter.completed} onChange={(e) => (setTranscript(e.target.value), begin())} placeholder="Your pitch appears here as you speak. You can type or correct it." />
      </label>
    </div>
  );
}
