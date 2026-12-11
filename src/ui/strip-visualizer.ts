import { music } from '../audio/music';
import { store } from '../core/store';
import { reducedMotion } from '../core/dom';

/**
 * Music-reactive bars in a strip (Practice screen).
 *
 *  - 'floor':  bars rise from the bottom edge, leaning with the game's slant, fading out to the left.
 *  - 'mirror': a hairline with bars pushed out above and below it (the record header's waveform).
 *
 * With the music off (or Settings → Display → Visualizer off) only the hairline stays.
 * Several strips can run at once; each reads the same analyser.
 */
interface Options {
  kind: 'floor' | 'mirror';
  /** Gap between bar starts, in px. */
  pitch?: number;
  /** Which end fades out ('left' keeps the right side strong). */
  fade?: 'left' | 'right' | 'both';
  /** Lean of the bars in degrees (floor only), matching --skew. */
  lean?: number;
  /** Screen x where the strip should end (e.g. before buttons), or null to run the full width. */
  stopAt?: () => number | null;
  onBeat?: (bass: number) => void;
}

export function mountStripVisualizer(canvas: HTMLCanvasElement, opts: Options) {
  const ctx = canvas.getContext('2d')!;
  const pitch = opts.pitch ?? 6;
  const fade = opts.fade ?? 'left';
  const lean = Math.tan(((opts.lean ?? 12) * Math.PI) / 180);
  let raf = 0;
  let w = 0;
  let hgt = 0;
  let dpr = 1;
  let n = 0;
  let levels = new Float32Array(0);
  let freq: Uint8Array<ArrayBuffer> = new Uint8Array(1024);
  let wave: Uint8Array<ArrayBuffer> = new Uint8Array(2048);
  let bass = 0;
  let accent = '#7c5cff';
  let colorTimer = 0;
  let t = 0;

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    w = r.width;
    hgt = r.height;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(hgt * dpr));
    n = Math.max(8, Math.floor(w / pitch));
    levels = new Float32Array(n);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  // bars spread on a log scale; the strip reads low → high from the faded end to the strong end
  const binFor = (i: number, sr: number, size: number) => {
    const f = 45 * Math.pow(11000 / 45, i / Math.max(1, n - 1));
    return Math.min(size - 1, Math.round((f / (sr / 2)) * size));
  };

  // where the strip ends, eased so it glides with whatever it stops before
  let end = -1;
  const edgeFade = (x: number) => {
    const u = x / Math.max(1, w);
    if (fade === 'left') return Math.min(1, Math.pow(u, 0.8) * 1.6);
    if (fade === 'right') return Math.min(1, Math.pow(1 - u, 0.8) * 1.6);
    return Math.min(1, Math.min(u, 1 - u) * 4);
  };

  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (!w || !hgt || !canvas.isConnected) return;
    t += 1 / 60;
    if (--colorTimer <= 0) {
      const cs = getComputedStyle(document.documentElement);
      accent = cs.getPropertyValue('--accent').trim() || accent;
      colorTimer = 30;
    }
    const style = store.get().settings.visualizer;
    const an = style === 'off' ? null : music.analyser();
    let energy = 0;
    if (an) {
      if (freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
      if (wave.length !== an.fftSize) wave = new Uint8Array(an.fftSize);
      an.getByteFrequencyData(freq);
      if (opts.kind === 'mirror' && style === 'wave') an.getByteTimeDomainData(wave);
      const sr = an.context.sampleRate;
      for (let k = 0; k < n; k++) {
        // the strong end holds the bass so the beat lands where the eye is
        const i = fade === 'right' ? k : n - 1 - k;
        const a = binFor(i, sr, freq.length);
        const b = Math.max(a + 1, binFor(i + 1, sr, freq.length));
        let sum = 0;
        for (let j = a; j < b; j++) sum += freq[j];
        const v = Math.pow(sum / (b - a) / 255, 1.5);
        levels[k] += (v - levels[k]) * (v > levels[k] ? 0.5 : 0.16);
        energy += levels[k];
      }
      const lows = fade === 'right' ? (levels[1] + levels[3] + levels[5]) / 3 : (levels[n - 2] + levels[n - 4] + levels[n - 6]) / 3;
      bass += (lows - bass) * 0.35;
    } else {
      for (let k = 0; k < n; k++) levels[k] *= 0.9;
      bass *= 0.9;
    }
    opts.onBeat?.(bass);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const silent = energy < 0.01 || reducedMotion();

    const stop = opts.stopAt?.();
    const target = stop == null ? w : Math.max(0, Math.min(w, stop - canvas.getBoundingClientRect().left));
    end = end < 0 ? target : end + (target - end) * 0.25;
    const limited = end < w - 2;
    /** 1 before the end, fading to 0 over the last stretch. */
    const tail = (x: number) => (limited ? Math.max(0, Math.min(1, (end - x) / 70)) : 1);

    if (opts.kind === 'floor') {
      // hairline along the bottom, ending in a small diamond where the strip stops
      const g = ctx.createLinearGradient(0, 0, end, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.7, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, limited ? 'rgba(255,255,255,0.55)' : accent);
      ctx.fillStyle = g;
      ctx.globalAlpha = 0.8;
      ctx.fillRect(0, hgt - 1, end, 1);
      ctx.globalAlpha = 1;
      if (limited && end > 20) {
        const s2 = 4 + bass * 3;
        ctx.save();
        ctx.translate(end, hgt - 1);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = accent;
        ctx.fillRect(-s2 / 2, -s2 / 2, s2, s2);
        ctx.restore();
      }
      if (silent) return;
      const bw = Math.max(1.5, pitch * 0.45);
      for (let k = 0; k < n; k++) {
        const v = levels[k];
        if (v < 0.01) continue;
        const x = k * pitch + pitch / 2;
        const t2 = tail(x + bw + 10);
        if (t2 <= 0) continue;
        const e = edgeFade(x);
        const len = Math.min(hgt - 2, Math.pow(v, 1.25) * hgt * 1.05 * (0.2 + 0.8 * e) * (0.35 + 0.65 * t2));
        // white bars, the character's colour where it's loud (like the main menu)
        ctx.globalAlpha = (0.1 + 0.55 * e) * Math.min(1, 0.3 + v * 1.2) * t2;
        ctx.fillStyle = v > 0.62 ? accent : '#f4f4f6';
        // a slanted bar: a parallelogram leaning like the rest of the interface
        const top = hgt - len;
        ctx.beginPath();
        ctx.moveTo(x, hgt);
        ctx.lineTo(x + bw, hgt);
        ctx.lineTo(x + bw + len * lean, top);
        ctx.lineTo(x + len * lean, top);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }

    // mirror
    const mid = hgt / 2;
    const line = ctx.createLinearGradient(0, 0, w, 0);
    line.addColorStop(0, fade === 'left' ? 'rgba(255,255,255,0)' : accent);
    line.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    line.addColorStop(1, fade === 'right' ? 'rgba(255,255,255,0)' : accent);
    ctx.fillStyle = line;
    ctx.fillRect(0, mid - 0.5, w, 1);
    if (silent) {
      // a resting pulse so the strip doesn't look dead before the music starts
      const x = ((t * 0.18) % 1) * w;
      const pg = ctx.createRadialGradient(x, mid, 0, x, mid, 60);
      pg.addColorStop(0, accent);
      pg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = reducedMotion() ? 0 : 0.35;
      ctx.fillStyle = pg;
      ctx.fillRect(x - 60, mid - 1, 120, 2);
      ctx.globalAlpha = 1;
      return;
    }
    if (style === 'wave') {
      const step = Math.max(1, Math.floor(wave.length / 260));
      ctx.beginPath();
      for (let i = 0, j = 0; i < wave.length; i += step, j++) {
        const px = (i / (wave.length - 1)) * w;
        const y = mid + ((wave[i] - 128) / 128) * mid * 0.95 * edgeFade(px);
        j === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
      }
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      return;
    }
    const bw = Math.max(1, pitch * 0.4);
    for (let k = 0; k < n; k++) {
      const v = levels[k];
      if (v < 0.01) continue;
      const x = k * pitch;
      const e = edgeFade(x);
      const len = v * mid * 0.95 * (0.3 + 0.7 * e);
      ctx.globalAlpha = (0.25 + 0.7 * e) * Math.min(1, 0.4 + v * 1.5);
      ctx.fillStyle = v > 0.62 ? accent : '#f4f4f6';
      ctx.fillRect(x, mid - len, bw, len * 2);
    }
    ctx.globalAlpha = 1;
  };
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
  };
}

