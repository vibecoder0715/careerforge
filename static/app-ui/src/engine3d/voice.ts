// Browser voice layer adapted from CareerSim audio/voiceEngine.ts: Web Speech synthesis with
// per-character voice profiles, ElevenLabs clip playback (from the ttsSynthesize resolver), and
// SpeechRecognition with interim results. Every path has a silent, caption-only fallback.

export interface VoiceProfile { pitch: number; rate: number; preferFemale: boolean }

let current: { stop: () => void } | null = null;

export function stopSpeaking(): void {
  current?.stop();
  current = null;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}

function pickVoice(preferFemale: boolean): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  const en = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const female = /female|samantha|victoria|karen|zira|aria|jenny|moira|tessa|libby|sonia/i;
  const male = /male|daniel|alex|david|mark|guy|oliver|fred|ryan|thomas/i;
  return en.find((v) => (preferFemale ? female : male).test(v.name)) ?? en[0];
}

/** Speak through the browser. Resolves when speech ends (or after an estimated duration). */
export function speakBrowser(text: string, profile: VoiceProfile, opts: { muted?: boolean } = {}): Promise<void> {
  const clean = text.replace(/\[([A-Z]+)_([A-Z0-9]+)\]/g, (_m, t: string, n: string) => `${t.toLowerCase()} ${n}`).replace(/[*`#_]/g, ' ').trim();
  return new Promise((resolve) => {
    const estimated = Math.min(16000, Math.max(1400, clean.length * 62));
    if (opts.muted || !('speechSynthesis' in window) || !clean) {
      let handle: { stop: () => void };
      const t = setTimeout(() => {
        if (current === handle) current = null;
        resolve();
      }, opts.muted ? Math.min(4000, estimated) : 300);
      handle = {
        stop: () => {
          clearTimeout(t);
          if (current === handle) current = null;
          resolve();
        },
      };
      current = handle;
      return;
    }
    try {
      const u = new SpeechSynthesisUtterance(clean);
      u.pitch = profile.pitch;
      u.rate = profile.rate;
      const v = pickVoice(profile.preferFemale);
      if (v) u.voice = v;
      let handle: { stop: () => void };
      const done = () => {
        clearTimeout(safety);
        if (current === handle) current = null;
        resolve();
      };
      const safety = setTimeout(done, estimated + 4000);
      u.onend = u.onerror = done;
      handle = {
        stop: () => {
          clearTimeout(safety);
          if (current === handle) current = null;
          window.speechSynthesis.cancel();
          resolve();
        },
      };
      current = handle;
      window.speechSynthesis.speak(u);
    } catch {
      resolve();
    }
  });
}

/** Play an MP3 clip returned by ttsSynthesize; rejects so the caller can fall back to browser speech. */
export function playClip(base64: string, contentType = 'audio/mpeg'): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
      const audio = new Audio(url);
      let handle: { stop: () => void };
      const done = () => {
        URL.revokeObjectURL(url);
        if (current === handle) current = null;
        resolve();
      };
      audio.onended = done;
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        if (current === handle) current = null;
        reject(new Error('audio playback failed'));
      };
      handle = { stop: () => (audio.pause(), done()) };
      current = handle;
      audio.play().catch((e) => {
        URL.revokeObjectURL(url);
        if (current === handle) current = null;
        reject(e);
      });
    } catch (e) {
      reject(e);
    }
  });
}

type RecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function speechRecognitionSupported(): boolean {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export interface Listener { stop: () => void }

/**
 * Continuous speech-to-text. `onText(finalSoFar, interim)` fires on every result. If recognition is
 * unavailable or blocked, onError explains it and the UI keeps the editable transcript box.
 */
export function startListening(handlers: { onText: (finalText: string, interim: string) => void; onError: (msg: string) => void; onEnd?: () => void; continuous?: boolean }): Listener | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    handlers.onError('Live speech-to-text is not available in this browser. Type your words in the transcript box instead.');
    return null;
  }
  let finalText = '';
  let stopped = false;
  let rec = new Ctor();
  const launch = () => {
    rec.lang = 'en-US';
    rec.interimResults = true;
    rec.continuous = handlers.continuous !== false;
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finalText = `${finalText} ${r[0].transcript}`.trim();
        else interim += r[0].transcript;
      }
      handlers.onText(finalText, interim.trim());
    };
    rec.onerror = (e) => {
      const code = String(e.error ?? '');
      if (code === 'no-speech' || code === 'aborted') return;
      stopped = true;
      handlers.onError(code === 'not-allowed' || code === 'service-not-allowed' ? 'Microphone access is blocked. Allow the mic for this site or type in the transcript box.' : `Speech recognition stopped (${code || 'unknown'}). You can keep typing.`);
    };
    rec.onend = () => {
      if (!stopped && handlers.continuous !== false) {
        try {
          rec = new Ctor();
          launch();
          return;
        } catch {
          // fall through
        }
      }
      handlers.onEnd?.();
    };
    rec.start();
  };
  try {
    launch();
  } catch {
    handlers.onError('Could not start the microphone. Type in the transcript box instead.');
    return null;
  }
  return {
    stop: () => {
      stopped = true;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    },
  };
}
