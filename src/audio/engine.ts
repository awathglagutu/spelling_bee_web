/**
 * One shared AudioContext. Browsers only allow sound after the player
 * interacts with the page, so `unlock()` is called from the title screen tap.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;

export function audioCtx(): AudioContext | null {
  return ctx;
}

export function masterOut(): GainNode | null {
  return master;
}

export async function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') await ctx.resume();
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
