import { music } from '../audio/music';

/**
 * Music-reactive visualizer for the main menu.
 *
 * A thin horizon line runs through the play button; the music pushes bars
 * out of it, radiating from the button (bass closest, treble towards the
 * edges) and mirrored above and below. "Wave" draws the waveform instead. With the music off the
 * analyser hears silence, so it settles back into a flat line.
 * It also reports the bass level so other elements can pulse with the beat.
 */
export type VisualizerStyle = 'bars' | 'wave' | 'off';

interface Options {
  style: () => VisualizerStyle;
  /** Gap (px) left empty around the centre, e.g. where the play button sits. */
  centerGap?: () => number;
  /** CSS rotation of the canvas in degrees (to map screen positions into it). */
  rotation?: number;
  /** Screen rectangles where bars should fade out (e.g. text labels). */
  masks?: () => DOMRect[];
  onBeat?: (level: number, bands: number[]) => void;
}

const BARS = 84;

export function mountVisualizer(canvas: HTMLCanvasElement, opts: Options) {
  const ctx = canvas.getContext('2d')!;
  let raf = 0;
  let w = 0;
  let hgt = 0;
  let dpr = 1;
  let freq: Uint8Array<ArrayBuffer> = new Uint8Array(1024);
  let wave: Uint8Array<ArrayBuffer> = new Uint8Array(2048);
  const levels = new Float32Array(BARS);
  let bass = 0;
  let accent = '#7c5cff';
  let accentTimer = 0;

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    w = r.width;
    hgt = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  // Bars are spread on a log scale (more detail in the bass/mids).
  const binFor = (i: number, sampleRate: number, size: number) => {
    const fMin = 40;
    const fMax = 12000;
    const f = fMin * Math.pow(fMax / fMin, i / (BARS - 1));
    return Math.min(size - 1, Math.round((f / (sampleRate / 2)) * size));
  };

  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (!w || !hgt) return;
    if (--accentTimer <= 0) {
      accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accent;
      accentTimer = 30;
    }
    const style = opts.style();
    const an = music.analyser();
    let energy = 0;
    if (an) {
      if (freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
      if (wave.length !== an.fftSize) wave = new Uint8Array(an.fftSize);
      an.getByteFrequencyData(freq);
      an.getByteTimeDomainData(wave);
      const sr = an.context.sampleRate;
      for (let i = 0; i < BARS; i++) {
        const a = binFor(i, sr, freq.length);
        const b = Math.max(a + 1, binFor(i + 1, sr, freq.length));
        let sum = 0;
        for (let k = a; k < b; k++) sum += freq[k];
        const v = sum / (b - a) / 255;
        const shaped = Math.pow(v, 1.6);
        levels[i] += (shaped - levels[i]) * (shaped > levels[i] ? 0.55 : 0.18);
        energy += levels[i];
      }
      const lows = (levels[2] + levels[4] + levels[6] + levels[8]) / 4;
      bass += (lows - bass) * 0.35;
    } else {
      for (let i = 0; i < BARS; i++) levels[i] *= 0.9;
      bass *= 0.9;
    }
    opts.onBeat?.(bass, [levels[4], levels[18], levels[38], levels[60]]);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const mid = hgt / 2;
    const silent = energy < 0.01;

    // Fade the bars softly behind text labels so they stay readable
    const knockout = () => {
      const rects = opts.masks?.();
      if (!rects?.length) return;
      const box = canvas.getBoundingClientRect();
      const bcx = box.left + box.width / 2;
      const bcy = box.top + box.height / 2;
      const th = (-(opts.rotation ?? 0) * Math.PI) / 180;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      for (const r of rects) {
        const dx = r.left + r.width / 2 - bcx;
        const dy = r.top + r.height / 2 - bcy;
        const lx = dx * Math.cos(th) - dy * Math.sin(th) + w / 2;
        const ly = dx * Math.sin(th) + dy * Math.cos(th) + hgt / 2;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.scale(r.width / 2 + 26, r.height / 2 + 16);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, 'rgba(0,0,0,0.92)');
        g.addColorStop(0.6, 'rgba(0,0,0,0.75)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
      ctx.restore();
    };

    const drawLine = () => {
      // The signal line (always visible; the "flat line" when there's no music).
      // It starts at the portrait's edge (left end) and runs through the play button.
      const line = ctx.createLinearGradient(0, 0, w, 0);
      line.addColorStop(0, accent);
      line.addColorStop(0.1, 'rgba(255,255,255,0.32)');
      line.addColorStop(0.75, 'rgba(255,255,255,0.26)');
      line.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = line;
      ctx.fillRect(0, mid - 0.5, w, 1);
    };

    if (style === 'off' || silent) {
      drawLine();
      return;
    }

    if (style === 'bars') {
      const cx = w / 2;
      const inner = Math.min(cx * 0.6, opts.centerGap?.() ?? 0);
      // Leave the first stretch of the line clear so it reads as a cable out of the portrait
      const step = Math.max(2, (cx - inner - 70) / BARS);
      const bw = Math.max(1.5, step * 0.5);
      for (let i = 0; i < BARS; i++) {
        const v = levels[i];
        if (v < 0.004) continue;
        const edge = Math.min(1, (BARS - 1 - i) / 14); // fade towards the outer ends
        const len = v * mid * 0.82 * (0.35 + 0.65 * edge);
        ctx.globalAlpha = 0.3 + 0.6 * edge * Math.min(1, v * 1.6);
        ctx.fillStyle = v > 0.5 ? accent : '#f4f4f6';
        const off = inner + i * step;
        ctx.fillRect(cx + off, mid - len, bw, len * 2);
        ctx.fillRect(cx - off - bw, mid - len, bw, len * 2);
      }
      ctx.globalAlpha = 1;
      knockout();
    } else {
      // Mirrored waveform
      const step = Math.max(1, Math.floor(wave.length / 220));
      for (const [dir, alpha, color] of [
        [1, 0.85, '#f4f4f6'],
        [-1, 0.45, accent],
      ] as const) {
        ctx.beginPath();
        for (let i = 0, x = 0; i < wave.length; i += step, x++) {
          const px = (i / (wave.length - 1)) * w;
          const edge = Math.min(1, Math.min(px, w - px) / (w * 0.18));
          const y = mid + ((wave[i] - 128) / 128) * mid * 0.9 * edge * dir;
          x === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
        }
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      knockout();
    }
    drawLine();
  };
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
  };
}
