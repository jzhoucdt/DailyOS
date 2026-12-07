/**
 * Clean Web Audio API utility for pleasant focus completion chimes.
 * Uses synthesized tones (no external files), gracefully no-ops when unavailable.
 */

let audioContext: AudioContext | null = null;

/** @internal Reset cached AudioContext for tests. */
export function resetAudioContextForTest() {
  audioContext = null;
}

function getAudioContext(): AudioContext | null {
  if (audioContext) {
    if (audioContext.state === 'suspended') {
      void audioContext.resume?.().catch(() => {});
    }
    return audioContext;
  }

  if (typeof AudioContext === 'undefined' && typeof (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext === 'undefined') {
    return null;
  }

  try {
    audioContext = new ((window as typeof window & { webkitAudioContext?: typeof AudioContext }).AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext!)();
    if (audioContext.state === 'suspended') {
      void audioContext.resume?.().catch(() => {});
    }
    return audioContext;
  } catch {
    return null;
  }
}

/**
 * Play a gentle, pleasant completion chime.
 */
export function playCompletionChime() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    // Two-tone gentle chime: C5 (523.25 Hz) → E5 (659.25 Hz)
    osc1.frequency.setValueAtTime(523.25, now);
    osc2.frequency.setValueAtTime(659.25, now + 0.15);

    osc1.type = 'sine';
    osc2.type = 'sine';

    // Smooth attack & decay envelope
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.15);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.17);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc1.stop(now + 0.15);
    osc2.start(now + 0.15);
    osc2.stop(now + 0.5);
  } catch {
    // Gracefully no-op on any playback error
  }
}

/**
 * Play a gentle break-end reminder chime.
 */
export function playBreakEndChime() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    // Single soft reminder tone: A4 (440 Hz)
    osc.frequency.setValueAtTime(440, now);
    osc.type = 'sine';

    // Gentle fade in & out
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.1, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.4);
  } catch {
    // Gracefully no-op
  }
}
