/**
 * Scan feedback beeps (WebAudio). Every entry point is guarded: no window,
 * no AudioContext, or a throwing constructor all become a silent no-op
 * returning `false`, so scanner code can call this unconditionally,
 * including during SSR and in unit tests (Node has no AudioContext).
 *
 * The mute flag itself is owned by the component, which persists it in
 * localStorage via readSoundMuted/writeSoundMuted below.
 */

export type ScanSoundKind = "success" | "fail" | "undo";

export const SOUND_MUTED_STORAGE_KEY = "cdm-counter-scan-sound-muted";

const FREQUENCIES: Record<ScanSoundKind, { frequency: number; durationMs: number }> = {
  success: { frequency: 880, durationMs: 80 },
  fail: { frequency: 160, durationMs: 160 },
  undo: { frequency: 520, durationMs: 80 },
};

/** Structural subset of the WebAudio types we use (keeps tests DOM-free). */
export interface OscillatorLike {
  type: string;
  frequency: { value: number };
  connect: (destination: unknown) => void;
  start: (when?: number) => void;
  stop: (when?: number) => void;
}

export interface GainLike {
  gain: {
    value: number;
    setValueAtTime: (value: number, startTime: number) => void;
    exponentialRampToValueAtTime: (value: number, endTime: number) => void;
  };
  connect: (destination: unknown) => void;
}

export interface AudioContextLike {
  currentTime: number;
  state?: string;
  destination: unknown;
  resume?: () => Promise<void> | void;
  createOscillator: () => OscillatorLike;
  createGain: () => GainLike;
}

export function defaultAudioContextFactory(): AudioContextLike | null {
  if (typeof window === "undefined") return null;
  const ctor = (
    window as unknown as {
      AudioContext?: new () => AudioContextLike;
      webkitAudioContext?: new () => AudioContextLike;
    }
  ).AudioContext ?? (window as unknown as { webkitAudioContext?: new () => AudioContextLike }).webkitAudioContext;
  if (!ctor) return null;
  try {
    return new ctor();
  } catch {
    return null;
  }
}

let cachedContext: AudioContextLike | null = null;

/**
 * Play a short beep. Returns true only when a beep was actually scheduled.
 * Never throws.
 */
export function playScanSound(
  kind: ScanSoundKind,
  options: {
    muted?: boolean;
    createContext?: () => AudioContextLike | null;
  } = {}
): boolean {
  if (options.muted) return false;
  try {
    const ctx = options.createContext
      ? options.createContext()
      : (cachedContext ??= defaultAudioContextFactory());
    if (!ctx) return false;
    if (ctx.state === "suspended") {
      void ctx.resume?.();
    }
    const { frequency, durationMs } = FREQUENCIES[kind];
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const seconds = durationMs / 1000;
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + seconds);
    return true;
  } catch {
    return false;
  }
}

/** Persisted mute flag (localStorage), safe to call anywhere. Default: sound on. */
export function readSoundMuted(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(SOUND_MUTED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSoundMuted(muted: boolean): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(SOUND_MUTED_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    // Storage unavailable (private mode, SSR) — the toggle simply won't persist.
  }
}
