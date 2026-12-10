import { audioCtx, sfxOut, noiseBuffer } from './engine';

/** Small synthesized UI sounds. Swap any of these for sample files later. */

function tone(
  freq: number,
  dur: number,
  { type = 'sine' as OscillatorType, gain = 0.06, to = 0, delay = 0, cutoff = 0 } = {},
) {
  const c = audioCtx();
  const out = sfxOut();
  if (!c || !out) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node: AudioNode = o;
  if (cutoff) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    o.connect(f);
    node = f;
  }
  node.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(dur: number, { gain = 0.05, from = 800, to = 4000, type = 'bandpass' as BiquadFilterType, delay = 0 } = {}) {
  const c = audioCtx();
  const out = sfxOut();
  if (!c || !out) return;
  const t = c.currentTime + delay;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.Q.value = 0.9;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.05);
}

export const sfx = {
  hover: () => tone(1500, 0.04, { gain: 0.018, type: 'sine' }),
  click: () => tone(720, 0.08, { to: 1100, gain: 0.05, type: 'triangle' }),
  back: () => tone(640, 0.09, { to: 380, gain: 0.045, type: 'triangle' }),
  confirm: () => {
    tone(660, 0.12, { gain: 0.05, type: 'triangle' });
    tone(990, 0.18, { gain: 0.05, type: 'triangle', delay: 0.07 });
  },
  whoosh: () => noise(0.38, { gain: 0.045, from: 400, to: 5000 }),
  panel: () => noise(0.24, { gain: 0.03, from: 2500, to: 600 }),
  type: () => tone(1800 + Math.random() * 300, 0.025, { gain: 0.016, type: 'square', cutoff: 3000 }),
  erase: () => tone(900, 0.03, { gain: 0.014, type: 'square', cutoff: 2000 }),
  tick: () => tone(1200, 0.05, { gain: 0.04, type: 'square', cutoff: 2400 }),
  count: () => tone(660, 0.14, { gain: 0.06, type: 'triangle' }),
  go: () => {
    tone(990, 0.25, { gain: 0.06, type: 'triangle' });
    tone(1485, 0.3, { gain: 0.035, type: 'sine', delay: 0.03 });
  },
  correct: () => {
    tone(880, 0.12, { gain: 0.05, type: 'triangle' });
    tone(1318, 0.22, { gain: 0.05, type: 'triangle', delay: 0.08 });
  },
  wrong: () => tone(240, 0.35, { to: 110, gain: 0.07, type: 'sawtooth', cutoff: 900 }),
  eliminate: () => {
    noise(0.5, { gain: 0.09, from: 3000, to: 200, type: 'lowpass' });
    tone(130, 0.5, { to: 40, gain: 0.14, type: 'sine' });
  },
  join: () => {
    tone(523, 0.1, { gain: 0.04, type: 'triangle' });
    tone(784, 0.16, { gain: 0.04, type: 'triangle', delay: 0.08 });
  },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.4, { gain: 0.05, type: 'triangle', delay: i * 0.09 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.45, { gain: 0.05, type: 'triangle', delay: i * 0.14, cutoff: 1400 })),
  deny: () => tone(200, 0.12, { gain: 0.05, type: 'square', cutoff: 800 }),
  achievement: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.35, { gain: 0.04, type: 'triangle', delay: i * 0.06 })),
  ability: () => {
    noise(0.3, { gain: 0.05, from: 600, to: 6000 });
    [523, 784, 1046].forEach((f, i) => tone(f, 0.3, { gain: 0.045, type: 'sawtooth', delay: i * 0.05, cutoff: 2600 }));
  },
  freeze: () => {
    [2093, 1568, 2637, 1975].forEach((f, i) => tone(f, 0.5, { gain: 0.03, type: 'sine', delay: i * 0.07 }));
    noise(0.8, { gain: 0.04, from: 9000, to: 3000, type: 'highpass' });
  },
  unfreeze: () => noise(0.25, { gain: 0.04, from: 2000, to: 8000, type: 'highpass' }),
  slash: () => {
    noise(0.22, { gain: 0.12, from: 7000, to: 900, type: 'bandpass' });
    tone(90, 0.4, { to: 40, gain: 0.14, type: 'sine', delay: 0.05 });
  },
  shield: () => {
    tone(1200, 0.08, { gain: 0.05, type: 'square', cutoff: 3000 });
    noise(0.35, { gain: 0.07, from: 5000, to: 600, type: 'bandpass', delay: 0.03 });
    tone(660, 0.4, { gain: 0.04, type: 'triangle', delay: 0.12 });
  },
  mark: () => {
    noise(0.5, { gain: 0.1, from: 9000, to: 1500, type: 'bandpass' });
    tone(1760, 0.6, { to: 1320, gain: 0.035, type: 'sine', delay: 0.02 });
    tone(110, 0.5, { to: 55, gain: 0.12, type: 'sine', delay: 0.04 });
  },
  /** Little Heart's Voices: one rising chime per letter that writes itself in. */
  grace: (i: number) => {
    const steps = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    tone(1046 * Math.pow(2, steps[Math.min(i, steps.length - 1)] / 12), 0.22, { gain: 0.026, type: 'sine' });
  },
  reveal: () => [1318, 1760, 2349].forEach((f, i) => tone(f, 0.25, { gain: 0.03, type: 'sine', delay: i * 0.05 })),
  tierUp: () => [440, 554, 659, 880].forEach((f, i) => tone(f, 0.22, { gain: 0.045, type: 'triangle', delay: i * 0.07 })),
};
