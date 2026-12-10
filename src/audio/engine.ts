/**
 * One shared AudioContext. Browsers only allow sound after the player
 * interacts with the page, so `unlock()` is called from the title screen tap.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
const levels = { master: 0.9, sfx: 0.8 };

export function audioCtx(): AudioContext | null {
  return ctx;
}

export function masterOut(): GainNode | null {
  return master;
}

/** UI sounds go through their own volume control. */
export function sfxOut(): GainNode | null {
  return sfxBus;
}

/** Apply master / sound-effect volume (0..1) from settings. */
export function setLevels(v: { master: number; sfx: number }) {
  levels.master = v.master;
  levels.sfx = v.sfx;
  if (!ctx || !master || !sfxBus) return;
  master.gain.setTargetAtTime(v.master, ctx.currentTime, 0.05);
  sfxBus.gain.setTargetAtTime(v.sfx, ctx.currentTime, 0.05);
}

/**
 * Creates the audio engine and asks the browser to start sound. Call it from a tap or key press.
 * It doesn't wait: phones only allow sound once a tap *finishes*, so if this tap didn't count,
 * the next tap or key press anywhere switches sound on (see listeners below).
 */
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = levels.master;
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    sfxBus.gain.value = levels.sfx;
    sfxBus.connect(master);
    listenForGestures();
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}

/** Things to retry once a gesture allows audio (e.g. a music file that wasn't allowed to play). */
const onGesture = new Set<() => void>();
export function whenAudioAllowed(fn: () => void): () => void {
  onGesture.add(fn);
  return () => onGesture.delete(fn);
}
function listenForGestures() {
  const kick = () => {
    if (!ctx) return;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    onGesture.forEach((fn) => fn());
  };
  for (const ev of ['pointerup', 'touchend', 'click', 'keydown'] as const) window.addEventListener(ev, kick, { capture: true, passive: true });
}

let noise: AudioBuffer | null = null;
export function noiseBuffer(c: AudioContext) {
  if (!noise) {
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
