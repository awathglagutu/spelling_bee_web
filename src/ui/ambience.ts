import { device } from './device';
import { music } from '../audio/music';
import { store } from '../core/store';
import { reducedMotion } from '../core/dom';
import { DEFAULT_AMBIENCE, type Ambience, type Character, type LightDir, type ParticleKind } from '../data/character-schema';

/**
 * Character ambience: the light, colour wash, drifting particles, god rays and
 * rare "moments" behind every screen, plus the short particle bursts used
 * when an ability fires in a match.
 *
 * Two canvases share one animation loop:
 *  - #bg .bg-fx (behind the UI): rays, far and mid particles, moments
 *  - #fx-front (above the UI, below panels): the rare near particles and bursts
 * Everything is drawn in code and cached as small sprites, so it stays sharp at
 * any size and costs a few dozen image draws per frame.
 */

export type Scene = 'quiet' | 'menu' | 'select' | 'practice' | 'match' | 'race';

interface SceneMix {
  particles: number;
  near: boolean;
  rays: number;
  light: number;
  tint: number;
  moments: boolean;
}
const SCENES: Record<Scene, SceneMix> = {
  quiet: { particles: 0, near: false, rays: 0, light: 0.6, tint: 0.8, moments: false },
  menu: { particles: 1, near: true, rays: 1, light: 1, tint: 1, moments: true },
  select: { particles: 0.6, near: false, rays: 0.6, light: 0.85, tint: 1, moments: true },
  practice: { particles: 0.85, near: true, rays: 0.9, light: 0.95, tint: 1, moments: true },
  match: { particles: 0.28, near: false, rays: 0, light: 0.45, tint: 0.75, moments: false },
  race: { particles: 0, near: false, rays: 0, light: 0.3, tint: 0.5, moments: false },
};

// ---------- particle styles ----------
type Mode = 'fall' | 'rise' | 'twinkle' | 'drift';
type Range = [number, number];
interface VariantDef {
  sprite: SpriteName;
  mode: Mode;
  speed: Range;
  size: Range;
  sway?: Range;
  swayF?: Range;
  spin?: Range;
  flip?: boolean;
  life?: Range;
  alpha: number;
  /** Twinkle speed (Hz) for flickering particles. */
  flicker?: number;
}
interface KindDef {
  variants: VariantDef[];
  /** far, mid, near: how many, and the chance of each variant. */
  layers: [LayerDef, LayerDef, LayerDef];
  /** Seconds before a near particle comes back (keeps them rare). */
  nearDelay: Range;
  /** Opacity of the far, mid and near layers (default LAYER_ALPHA). */
  layerAlpha?: [number, number, number];
  /** Depth (size and speed) of the far, mid and near layers (default LAYER_Z). */
  layerZ?: [Range, Range, Range];
}
interface LayerDef {
  count: number;
  weights: number[];
}

type SpriteName = 'dot' | 'featherA' | 'featherB' | 'diamond' | 'cross' | 'heart' | 'sparkle' | 'bokeh' | 'flake' | 'crystal' | 'ember' | 'ash';

const KINDS: Record<Exclude<ParticleKind, 'none'>, KindDef> = {
  dust: {
    variants: [{ sprite: 'dot', mode: 'drift', speed: [4, 12], size: [4, 9], life: [7, 14], alpha: 0.8 }],
    layers: [
      { count: 16, weights: [1] },
      { count: 8, weights: [1] },
      { count: 0, weights: [1] },
    ],
    nearDelay: [8, 16],
  },
  feathers: {
    variants: [
      { sprite: 'featherA', mode: 'fall', speed: [20, 34], size: [52, 68], sway: [18, 46], swayF: [0.1, 0.22], spin: [-0.12, 0.12], flip: true, alpha: 1 },
      { sprite: 'featherB', mode: 'fall', speed: [18, 30], size: [40, 54], sway: [16, 40], swayF: [0.12, 0.26], spin: [-0.15, 0.15], flip: true, alpha: 1 },
    ],
    layers: [
      { count: 8, weights: [1, 1] },
      { count: 6, weights: [1, 1] },
      { count: 1, weights: [1, 1] },
    ],
    nearDelay: [5, 12],
    layerAlpha: [0.6, 0.95, 0.6],
    layerZ: [
      [0.5, 0.66],
      [0.9, 1.1],
      [1.7, 2.1],
    ],
  },
  sparks: {
    variants: [
      { sprite: 'diamond', mode: 'rise', speed: [10, 26], size: [12, 19], sway: [4, 14], swayF: [0.1, 0.3], spin: [-0.6, 0.6], alpha: 0.9, flicker: 2.2 },
      { sprite: 'cross', mode: 'twinkle', speed: [0, 4], size: [16, 26], spin: [-0.3, 0.3], life: [1.6, 3], alpha: 0.9 },
      { sprite: 'dot', mode: 'rise', speed: [6, 16], size: [5, 10], sway: [2, 8], swayF: [0.1, 0.3], alpha: 0.85, flicker: 1.4 },
    ],
    layers: [
      { count: 14, weights: [0.4, 0.1, 0.5] },
      { count: 9, weights: [0.7, 0.3, 0] },
      { count: 1, weights: [1, 0, 0] },
    ],
    nearDelay: [6, 14],
  },
  hearts: {
    variants: [
      { sprite: 'heart', mode: 'rise', speed: [10, 22], size: [17, 27], sway: [8, 22], swayF: [0.12, 0.3], spin: [-0.2, 0.2], alpha: 0.85 },
      { sprite: 'sparkle', mode: 'twinkle', speed: [0, 5], size: [12, 22], spin: [-0.4, 0.4], life: [1.4, 2.8], alpha: 0.95 },
      { sprite: 'bokeh', mode: 'drift', speed: [3, 9], size: [40, 90], life: [8, 14], alpha: 0.5 },
    ],
    layers: [
      { count: 9, weights: [0, 0.3, 0.7] },
      { count: 9, weights: [0.55, 0.45, 0] },
      { count: 1, weights: [1, 0, 0] },
    ],
    nearDelay: [6, 14],
  },
  snow: {
    variants: [
      { sprite: 'flake', mode: 'fall', speed: [14, 30], size: [7, 13], sway: [6, 20], swayF: [0.1, 0.25], alpha: 0.9 },
      { sprite: 'crystal', mode: 'fall', speed: [12, 24], size: [14, 22], sway: [10, 24], swayF: [0.08, 0.2], spin: [-0.4, 0.4], alpha: 0.85 },
    ],
    layers: [
      { count: 22, weights: [1, 0] },
      { count: 13, weights: [0.7, 0.3] },
      { count: 2, weights: [0.4, 0.6] },
    ],
    nearDelay: [4, 10],
  },
  embers: {
    variants: [
      { sprite: 'ember', mode: 'rise', speed: [22, 50], size: [17, 28], sway: [6, 26], swayF: [0.2, 0.6], alpha: 1, flicker: 6 },
      { sprite: 'ash', mode: 'fall', speed: [8, 18], size: [8, 13], sway: [10, 26], swayF: [0.1, 0.3], spin: [-1.2, 1.2], flip: true, alpha: 0.75 },
    ],
    layers: [
      { count: 14, weights: [0.75, 0.25] },
      { count: 12, weights: [0.75, 0.25] },
      { count: 1, weights: [1, 0] },
    ],
    nearDelay: [6, 14],
    layerAlpha: [0.55, 1, 0.5],
  },
};

// depth layers: far (small, soft, dim), mid, near (large, out of focus, rare)
const LAYER_Z: Range[] = [
  [0.38, 0.55],
  [0.75, 0.95],
  [1.5, 1.9],
];
const LAYER_ALPHA = [0.45, 0.8, 0.42];
const LAYER_BLUR: Blur[] = ['soft', 'sharp', 'bokeh'];

// ---------- helpers ----------
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const rr = (r: Range | undefined) => (r ? rnd(r[0], r[1]) : 0);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const pickWeighted = (w: number[]) => {
  const total = w.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return i;
  return w.length - 1;
};
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mixRGB = (a: [number, number, number], b: [number, number, number], t: number) =>
  a.map((v, i) => Math.round(v + (b[i] - v) * t)) as [number, number, number];
const css = (c: [number, number, number], a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const WHITE: [number, number, number] = [255, 255, 255];

// ---------- sprites (drawn once per colour, then reused) ----------
type Blur = 'sharp' | 'soft' | 'bokeh';
const sprites = new Map<string, HTMLCanvasElement>();
const canFilter = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d')!;
    return 'filter' in c;
  } catch {
    return false;
  }
})();

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return [c, c.getContext('2d')!] as const;
}

function drawFeather(ctx: CanvasRenderingContext2D, col: [number, number, number], broad: boolean) {
  // 48 × 128 design box
  ctx.save();
  ctx.translate(24, 64);
  if (broad) {
    ctx.scale(1.7, 0.84);
    ctx.transform(1, 0, -0.08, 1, 0, 0);
  } else ctx.scale(1.45, 1);
  ctx.translate(-24, -64);
  const warm = mixRGB(WHITE, col, 0.2);
  const vane = new Path2D();
  vane.moveTo(24, 6);
  vane.bezierCurveTo(33, 20, 40, 50, 35, 82);
  vane.bezierCurveTo(32, 99, 28, 107, 25, 110);
  vane.lineTo(24, 110);
  vane.bezierCurveTo(19, 106, 15, 98, 13, 80);
  vane.bezierCurveTo(9, 52, 16, 22, 24, 6);
  const g = ctx.createLinearGradient(10, 0, 40, 0);
  g.addColorStop(0, css(warm, 0.7));
  g.addColorStop(0.45, 'rgba(255,255,255,0.98)');
  g.addColorStop(1, css(warm, 0.85));
  ctx.shadowColor = css(col, 0.55);
  ctx.shadowBlur = 7;
  ctx.fillStyle = g;
  ctx.fill(vane);
  ctx.shadowBlur = 0;
  // softer near the base
  const fade = ctx.createLinearGradient(0, 70, 0, 112);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = fade;
  ctx.fill(vane);
  // two small splits in the vane
  ctx.beginPath();
  ctx.moveTo(37.6, 58);
  ctx.lineTo(31, 62.5);
  ctx.lineTo(37.3, 60);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  // barbs
  ctx.strokeStyle = css(mixRGB([110, 92, 70], col, 0.25), 0.12);
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 15; i++) {
    const y = 16 + i * 6.1;
    ctx.beginPath();
    ctx.moveTo(24.4, y + 3);
    ctx.lineTo(24.4 + 9 + Math.sin(i) * 2, y - 2);
    ctx.moveTo(23.6, y + 4);
    ctx.lineTo(23.6 - 8 - Math.cos(i) * 2, y - 1);
    ctx.stroke();
  }
  // shaft and quill
  ctx.strokeStyle = css(mixRGB([238, 225, 196], col, 0.2), 0.95);
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(24, 5);
  ctx.quadraticCurveTo(26.5, 64, 23, 124);
  ctx.stroke();
  // down at the base
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 7; i++) {
    const y = 104 + i * 2;
    ctx.beginPath();
    ctx.moveTo(24, y);
    ctx.quadraticCurveTo(24 + (i % 2 ? 7 : -7), y - 3, 24 + (i % 2 ? 10 : -9), y + 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSprite(name: SpriteName, col: [number, number, number]): HTMLCanvasElement {
  const light = mixRGB(WHITE, col, 0.25);
  switch (name) {
    case 'featherA':
    case 'featherB': {
      const [c, ctx] = canvas(72, 128);
      ctx.translate(12, 0);
      drawFeather(ctx, col, name === 'featherB');
      return c;
    }
    case 'dot': {
      const [c, ctx] = canvas(32, 32);
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.3, css(light, 0.8));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
      return c;
    }
    case 'diamond': {
      const [c, ctx] = canvas(48, 48);
      const g = ctx.createRadialGradient(24, 24, 0, 24, 24, 24);
      g.addColorStop(0, css(col, 0.5));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 48, 48);
      ctx.beginPath();
      ctx.moveTo(24, 10);
      ctx.lineTo(32, 24);
      ctx.lineTo(24, 38);
      ctx.lineTo(16, 24);
      ctx.closePath();
      const f = ctx.createLinearGradient(16, 10, 32, 38);
      f.addColorStop(0, '#fff');
      f.addColorStop(1, css(light));
      ctx.fillStyle = f;
      ctx.fill();
      ctx.strokeStyle = css(col, 0.9);
      ctx.lineWidth = 1;
      ctx.stroke();
      return c;
    }
    case 'cross':
    case 'sparkle': {
      const [c, ctx] = canvas(48, 48);
      const g = ctx.createRadialGradient(24, 24, 0, 24, 24, 20);
      g.addColorStop(0, css(col, 0.45));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 48, 48);
      ctx.fillStyle = '#fff';
      if (name === 'cross') {
        ctx.beginPath();
        ctx.ellipse(24, 24, 1.3, 20, 0, 0, Math.PI * 2);
        ctx.ellipse(24, 24, 13, 1.1, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // four-point star with curved sides
        ctx.beginPath();
        ctx.moveTo(24, 4);
        ctx.quadraticCurveTo(26, 22, 44, 24);
        ctx.quadraticCurveTo(26, 26, 24, 44);
        ctx.quadraticCurveTo(22, 26, 4, 24);
        ctx.quadraticCurveTo(22, 22, 24, 4);
        ctx.shadowColor = css(col, 0.9);
        ctx.shadowBlur = 6;
        ctx.fill();
      }
      return c;
    }
    case 'heart': {
      const [c, ctx] = canvas(64, 60);
      ctx.translate(0, 2);
      const p = new Path2D('M32 54 C14 42 4 30 8 18 C12 6 28 6 32 18 C36 6 52 6 56 18 C60 30 50 42 32 54 Z');
      const g = ctx.createRadialGradient(22, 16, 2, 32, 30, 34);
      g.addColorStop(0, css(mixRGB(WHITE, col, 0.45)));
      g.addColorStop(1, css(col));
      ctx.shadowColor = css(col, 0.8);
      ctx.shadowBlur = 8;
      ctx.fillStyle = g;
      ctx.fill(p);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(19, 19, 4.5, 2.6, -0.7, 0, Math.PI * 2);
      ctx.fill();
      return c;
    }
    case 'bokeh': {
      const [c, ctx] = canvas(64, 64);
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
      g.addColorStop(0, css(light, 0.18));
      g.addColorStop(0.85, css(col, 0.26));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(32, 32, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = css(light, 0.3);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(32, 32, 27, 0, Math.PI * 2);
      ctx.stroke();
      return c;
    }
    case 'flake': {
      const [c, ctx] = canvas(32, 32);
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, css(mixRGB(WHITE, col, 0.15), 0.7));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
      return c;
    }
    case 'crystal': {
      const [c, ctx] = canvas(64, 64);
      ctx.translate(32, 32);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineCap = 'round';
      ctx.shadowColor = css(col, 0.9);
      ctx.shadowBlur = 5;
      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 3);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -26);
        for (const [at, len] of [
          [11, 7],
          [18, 5],
        ]) {
          ctx.moveTo(0, -at);
          ctx.lineTo(len * 0.87, -at - len * 0.5);
          ctx.moveTo(0, -at);
          ctx.lineTo(-len * 0.87, -at - len * 0.5);
        }
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
      return c;
    }
    case 'ember': {
      const [c, ctx] = canvas(32, 48);
      ctx.translate(16, 24);
      ctx.scale(1, 1.5);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 15);
      g.addColorStop(0, 'rgba(255,248,214,1)');
      g.addColorStop(0.22, 'rgba(255,190,90,0.95)');
      g.addColorStop(0.55, css(col, 0.5));
      g.addColorStop(1, css(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill();
      return c;
    }
    case 'ash': {
      const [c, ctx] = canvas(32, 32);
      const pts = [
        [6, 12],
        [14, 5],
        [25, 8],
        [27, 19],
        [18, 27],
        [8, 23],
      ];
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(46,40,40,0.9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,70,0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(25, 8);
      ctx.lineTo(27, 19);
      ctx.lineTo(18, 27);
      ctx.stroke();
      return c;
    }
  }
}

function sprite(name: SpriteName, color: string, blur: Blur) {
  const key = `${name}|${color}|${blur}`;
  let s = sprites.get(key);
  if (s) return s;
  const base = sprites.get(`${name}|${color}|sharp`) ?? drawSprite(name, rgb(color));
  sprites.set(`${name}|${color}|sharp`, base);
  if (blur === 'sharp' || !canFilter) return base;
  const b = Math.max(base.width, base.height) * (blur === 'soft' ? 0.035 : 0.09);
  const pad = Math.ceil(b * 2.5);
  const [c, ctx] = canvas(base.width + pad * 2, base.height + pad * 2);
  ctx.filter = `blur(${b}px)`;
  ctx.drawImage(base, pad, pad);
  sprites.set(key, c);
  return c;
}

/** A soft wedge of light: bright at the narrow end, fading along its length and across. */
function raySprite(color: string) {
  const key = `ray|${color}`;
  const cached = sprites.get(key);
  if (cached) return cached;
  const W = 96;
  const H = 384;
  const [c, ctx] = canvas(W, H);
  const img = ctx.createImageData(W, H);
  const col = mixRGB(WHITE, rgb(color), 0.55);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const along = smooth(0, 0.1, v) * Math.pow(1 - v, 1.5);
    const half = 0.1 + 0.4 * v;
    for (let x = 0; x < W; x++) {
      const d = Math.abs(x / (W - 1) - 0.5) / half;
      const across = d >= 1 ? 0 : Math.pow(1 - d * d, 1.6);
      const i = (y * W + x) * 4;
      img.data[i] = col[0];
      img.data[i + 1] = col[1];
      img.data[i + 2] = col[2];
      img.data[i + 3] = Math.round(255 * along * across);
    }
  }
  ctx.putImageData(img, 0, 0);
  sprites.set(key, c);
  return c;
}

// ---------- particles ----------
interface Particle {
  kind: Exclude<ParticleKind, 'none'>;
  v: number;
  def: VariantDef;
  color: string;
  layer: 0 | 1 | 2;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  z: number;
  rot: number;
  vr: number;
  swayA: number;
  swayF: number;
  phase: number;
  flipF: number;
  flipP: number;
  seed: number;
  t: number;
  life: number;
  wait: number;
  fade: number;
  dying: boolean;
}

interface Burst {
  kind: Exclude<ParticleKind, 'none'>;
  sprite: SpriteName;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  drag: number;
  size: number;
  rot: number;
  vr: number;
  flipF: number;
  t: number;
  life: number;
}
interface Flash {
  x: number;
  y: number;
  color: string;
  t: number;
  size: number;
}

const LIGHT_POS: Record<LightDir, [number, number]> = {
  none: [50, -40],
  top: [54, -14],
  'top-left': [10, -12],
  'top-right': [90, -12],
  left: [-12, 36],
  right: [112, 36],
  bottom: [50, 118],
};
/** Where the god rays aim, as a share of the screen. */
const RAY_AIM: Record<LightDir, [number, number]> = {
  none: [0.5, 1],
  top: [0.62, 1],
  'top-left': [0.62, 1],
  'top-right': [0.4, 1],
  left: [1, 0.62],
  right: [0, 0.62],
  bottom: [0.5, 0],
};

export interface MountOptions {
  /** Element holding .bg-tint, .bg-light and canvas.bg-fx (default #bg). */
  root?: HTMLElement;
  /** Canvas for near particles and bursts (default #fx-front). */
  front?: HTMLCanvasElement;
  /** Element whose size the effects fill (default the window). */
  box?: HTMLElement;
  /** Size multiplier for particles (smaller previews). */
  scale?: number;
  /** Always show the full effect, whatever the player's settings (studio preview). */
  ignoreSettings?: boolean;
}

export class AmbienceEngine {
  private back!: HTMLCanvasElement;
  private front!: HTMLCanvasElement;
  private bctx!: CanvasRenderingContext2D;
  private fctx!: CanvasRenderingContext2D;
  private bg!: HTMLElement;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private parts: Particle[] = [];
  private bursts: Burst[] = [];
  private flashes: Flash[] = [];
  private base: Character | null = null;
  private preview: Character | null = null;
  private amb: Ambience = DEFAULT_AMBIENCE;
  private color = '#7c5cff';
  private scene: Scene = 'quiet';
  private last = 0;
  private reconcileIn = 0;
  private time = 0;
  private beat = 0;
  private beatPrev = 0;
  private freq = new Uint8Array(1024);
  private mouse = { x: 0.5, y: 0.5, sx: 0.5, sy: 0.5 };
  private band: (() => { x: number; y: number; angle: number } | null) | null = null;
  private openLeft: (() => number) | null = null;
  private rays = Array.from({ length: 5 }, (_, i) => ({ off: (i - 2) * 9 + rnd(-3, 3), width: rnd(0.7, 1.25), period: rnd(6, 12), phase: rnd(0, Math.PI * 2), sway: rnd(0, Math.PI * 2) }));
  // moments
  private momentIn = rnd(8, 14);
  private glitch = 0;
  private glitchSlices: Array<{ y: number; h: number; x: number; w: number; dx: number }> = [];
  private glint = -1;
  private glintLine = { x: 0, y: 0 };
  private timeScale = 1;
  private stopT = -1;
  private mounted = false;
  private box: HTMLElement | null = null;
  private scale = 1;
  private ignoreSettings = false;
  private forceMoments = 0;
  private lightEl!: HTMLElement;
  private glow = 0;
  private glowTarget = 0;
  private lastLight = -1;

  mount(opts: MountOptions = {}) {
    if (this.mounted) return;
    this.mounted = true;
    this.bg = opts.root ?? document.getElementById('bg')!;
    this.back = this.bg.querySelector<HTMLCanvasElement>('.bg-fx')!;
    this.lightEl = this.bg.querySelector<HTMLElement>('.bg-light')!;
    this.front = opts.front ?? (document.getElementById('fx-front') as HTMLCanvasElement);
    this.box = opts.box ?? null;
    this.scale = opts.scale ?? 1;
    this.ignoreSettings = !!opts.ignoreSettings;
    this.bctx = this.back.getContext('2d')!;
    this.fctx = this.front.getContext('2d')!;
    this.resize();
    if (this.box) new ResizeObserver(() => this.resize()).observe(this.box);
    else window.addEventListener('resize', () => this.resize());
    window.addEventListener(
      'pointermove',
      (e) => {
        const r = this.box?.getBoundingClientRect();
        this.mouse.x = (e.clientX - (r?.left ?? 0)) / Math.max(1, this.W);
        this.mouse.y = (e.clientY - (r?.top ?? 0)) / Math.max(1, this.H);
      },
      { passive: true },
    );
    store.subscribe(() => this.applySettings());
    this.applySettings();
    requestAnimationFrame((t) => this.frame(t));
  }

  private resize() {
    this.dpr = Math.min(device.phone ? 1 : 1.5, window.devicePixelRatio || 1);
    this.W = this.box ? this.box.clientWidth : window.innerWidth;
    this.H = this.box ? this.box.clientHeight : window.innerHeight;
    for (const c of [this.back, this.front]) {
      c.width = Math.round(this.W * this.dpr);
      c.height = Math.round(this.H * this.dpr);
    }
    this.reconcileIn = 0;
  }

  // ---------- public API ----------
  /** The character whose ambience is shown (the selected one). */
  setCharacter(c: Character) {
    this.base = c;
    this.apply();
  }
  /** Temporarily show another character's ambience (character select hover). null = back to the selected one. */
  setPreview(c: Character | null) {
    this.preview = c;
    this.apply();
  }
  setScene(s: Scene) {
    if (s === this.scene) return;
    this.scene = s;
    this.apply();
  }
  /** A line (e.g. the menu visualizer) that particles soften around so it stays clean. */
  setBand(fn: (() => { x: number; y: number; angle: number } | null) | null) {
    this.band = fn;
  }
  /** Where the open background starts (e.g. right of the menu portrait), so far/mid particles aren't wasted behind it. */
  setOpenLeft(fn: (() => number) | null) {
    this.openLeft = fn;
  }
  /**
   * A short burst of the character's particles at a screen point (ability feedback).
   * `mine` = the ability belongs to this player (for the "Mine" setting).
   */
  burst(c: Character, x: number, y: number, mine: boolean) {
    const mode = store.get().settings.bursts;
    if (!this.ignoreSettings && (mode === 'none' || (mode === 'mine' && !mine) || reducedMotion())) return;
    const a = c.ambience;
    const kind: Exclude<ParticleKind, 'none'> = a.particles === 'none' ? 'dust' : a.particles;
    const color = a.color || c.accent;
    this.flashes.push({ x, y, color, t: 0, size: this.scale });
    const add = (n: number, sp: SpriteName, o: { speed: Range; size: Range; g: number; drag: number; life: Range; up?: number; flip?: boolean; spin?: number }) => {
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const s = rr(o.speed) * this.scale;
        this.bursts.push({
          kind,
          sprite: sp,
          color,
          x: x + rnd(-10, 10),
          y: y + rnd(-10, 10),
          vx: Math.cos(ang) * s,
          vy: Math.sin(ang) * s - (o.up ?? 0) * this.scale,
          g: o.g * this.scale,
          drag: o.drag,
          size: rr(o.size) * this.scale,
          rot: rnd(-Math.PI, Math.PI),
          vr: rnd(-1, 1) * (o.spin ?? 2),
          flipF: o.flip ? rnd(2, 5) : 0,
          t: 0,
          life: rr(o.life),
        });
      }
    };
    switch (kind) {
      case 'feathers':
        add(9, Math.random() < 0.5 ? 'featherA' : 'featherB', { speed: [60, 150], size: [40, 60], g: 28, drag: 2.2, life: [1.6, 2.2], up: 50, flip: true, spin: 0.6 });
        add(6, 'dot', { speed: [40, 140], size: [5, 9], g: 0, drag: 1.5, life: [0.8, 1.2] });
        break;
      case 'snow':
        add(16, 'flake', { speed: [120, 260], size: [9, 15], g: 40, drag: 2, life: [1.1, 1.6] });
        add(8, 'crystal', { speed: [100, 220], size: [18, 28], g: 30, drag: 2, life: [1.2, 1.7], spin: 1.5 });
        break;
      case 'hearts':
        add(10, 'heart', { speed: [90, 200], size: [18, 30], g: -70, drag: 1.8, life: [1.1, 1.5], spin: 0.8 });
        add(7, 'sparkle', { speed: [90, 210], size: [16, 26], g: -30, drag: 2, life: [0.8, 1.2] });
        break;
      case 'embers':
        add(22, 'ember', { speed: [90, 260], size: [14, 24], g: -60, drag: 1.4, life: [0.8, 1.3], up: 90 });
        add(5, 'ash', { speed: [40, 120], size: [6, 10], g: 30, drag: 1.5, life: [1.2, 1.6], flip: true });
        break;
      case 'sparks':
        add(16, 'diamond', { speed: [160, 340], size: [13, 20], g: 0, drag: 2.4, life: [0.8, 1.1], spin: 3 });
        add(6, 'cross', { speed: [60, 160], size: [22, 34], g: 0, drag: 2, life: [0.6, 0.9] });
        break;
      default:
        add(16, 'dot', { speed: [60, 180], size: [5, 10], g: 0, drag: 2, life: [0.8, 1.2] });
    }
  }
  /** Play the current particle style's rare moment now (studio preview). */
  playMoment() {
    this.forceMoments = 3;
    this.momentIn = this.amb.particles === 'sparks' ? -13 : 0;
  }
  /** Burst at the centre of an element. */
  burstAt(c: Character, el: Element | null | undefined, mine: boolean) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    this.burst(c, r.left + r.width / 2, r.top + r.height * 0.42, mine);
  }

  // ---------- state ----------
  private current() {
    return this.preview ?? this.base;
  }
  private settingsMix() {
    if (this.ignoreSettings) return { particles: 1, near: true, rays: 1, moments: true };
    const s = store.get().settings.ambience;
    if (reducedMotion() || s === 'off') return { particles: 0, near: false, rays: 0, moments: false };
    // phones: "Full" is drawn like "Reduced" (lighter on the GPU and battery)
    if (s === 'reduced' || device.phone) return { particles: 0.5, near: false, rays: 0.6, moments: false };
    return { particles: 1, near: true, rays: 1, moments: true };
  }
  private applySettings() {
    if (this.ignoreSettings) return;
    const still = reducedMotion() || store.get().settings.ambience === 'off';
    document.documentElement.classList.toggle('amb-still', still);
    this.reconcileIn = 0;
  }
  private apply() {
    const c = this.current();
    if (!c) return;
    this.amb = c.ambience;
    this.color = this.amb.color || c.accent;
    const sc = SCENES[this.scene];
    const [lx, ly] = LIGHT_POS[this.amb.light];
    const s = this.bg.style;
    s.setProperty('--amb-color', this.color);
    s.setProperty('--amb-lx', `${lx}%`);
    s.setProperty('--amb-ly', `${ly}%`);
    this.glowTarget = this.amb.light === 'none' ? 0 : this.amb.glow * sc.light;
    s.setProperty('--amb-tint', String(this.amb.tint * sc.tint));
    this.bg.dataset.amb = this.amb.particles;
    // particles of another style (or colour) fade out; the new ones fade in
    for (const p of this.parts) if (p.kind !== this.amb.particles || p.color !== this.color) p.dying = true;
    this.reconcileIn = 0;
    if (this.amb.particles !== 'snow') this.endTimeStop();
  }

  private reconcile() {
    const kind = this.amb.particles;
    const sc = SCENES[this.scene];
    const st = this.settingsMix();
    const area = Math.min(1.6, Math.max(0.6, Math.sqrt((this.W * this.H) / (1440 * 860))));
    const live = this.parts.filter((p) => !p.dying);
    for (const layer of [0, 1, 2] as const) {
      let want = 0;
      if (kind !== 'none') {
        const def = KINDS[kind].layers[layer];
        const allowNear = layer < 2 || (sc.near && st.near);
        want = allowNear ? Math.round(def.count * this.amb.density * sc.particles * st.particles * (layer === 2 ? 1 : area)) : 0;
      }
      const have = live.filter((p) => p.layer === layer);
      for (let i = have.length; i < want; i++) this.parts.push(this.spawn(kind as Exclude<ParticleKind, 'none'>, layer, true));
      for (let i = want; i < have.length; i++) have[i].dying = true;
    }
  }

  private spawn(kind: Exclude<ParticleKind, 'none'>, layer: 0 | 1 | 2, initial: boolean): Particle {
    const k = KINDS[kind];
    const v = pickWeighted(k.layers[layer].weights);
    const def = k.variants[v];
    const p: Particle = {
      kind,
      v,
      def,
      color: this.color,
      layer,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 0,
      z: 0,
      rot: 0,
      vr: 0,
      swayA: 0,
      swayF: 0,
      phase: 0,
      flipF: 0,
      flipP: 0,
      seed: Math.random() * 1000,
      t: 0,
      life: Infinity,
      wait: initial ? rnd(0, 1.4) : 0,
      fade: 0,
      dying: false,
    };
    this.reset(p, initial);
    if (layer === 2 && initial) p.wait = rr(k.nearDelay) * 0.5;
    return p;
  }

  /** (Re)start a particle at its entry edge, or anywhere when filling the screen. */
  private reset(p: Particle, anywhere: boolean) {
    const d = p.def;
    p.z = rr((KINDS[p.kind].layerZ ?? LAYER_Z)[p.layer]) * this.scale;
    p.size = rr(d.size) * p.z;
    const sp = rr(d.speed) * p.z;
    p.swayA = rr(d.sway) * p.z;
    p.swayF = rr(d.swayF);
    p.phase = rnd(0, Math.PI * 2);
    p.rot = d.flip ? rnd(-0.6, 0.6) : rnd(-Math.PI, Math.PI);
    p.vr = rr(d.spin);
    p.flipF = d.flip ? rnd(0.12, 0.4) : 0;
    p.flipP = rnd(0, Math.PI * 2);
    p.t = 0;
    p.life = d.life ? rr(d.life) : Infinity;
    const margin = p.size + p.swayA + 20;
    const left = p.layer < 2 && this.openLeft ? Math.min(this.W * 0.6, this.openLeft()) : -margin * 0.5;
    p.x = rnd(left, this.W + margin * 0.5);
    switch (d.mode) {
      case 'fall':
        p.vx = rnd(-0.15, 0.15) * sp;
        p.vy = sp;
        p.y = anywhere ? rnd(-margin, this.H) : -margin - rnd(0, 60);
        break;
      case 'rise':
        p.vx = rnd(-0.2, 0.2) * sp;
        p.vy = -sp;
        p.y = anywhere ? rnd(0, this.H + margin) : this.H + margin + rnd(0, 60);
        break;
      default: {
        const a = rnd(0, Math.PI * 2);
        p.vx = Math.cos(a) * sp;
        p.vy = Math.sin(a) * sp;
        p.y = rnd(0, this.H);
        if (anywhere && p.life !== Infinity) p.t = rnd(0, p.life);
      }
    }
  }

  private endTimeStop() {
    if (this.stopT >= 0) {
      this.stopT = -1;
      document.documentElement.classList.remove('amb-timestop');
    }
  }

  // ---------- loop ----------
  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    if (!this.W) return;
    this.time += dt;

    // music
    const an = music.analyser();
    let bass = 0;
    if (an) {
      if (this.freq.length !== an.frequencyBinCount) this.freq = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(this.freq);
      let sum = 0;
      for (let i = 1; i < 8; i++) sum += this.freq[i];
      bass = Math.pow(sum / 7 / 255, 1.6);
    }
    this.beatPrev = this.beat;
    this.beat += (bass - this.beat) * (bass > this.beat ? 0.4 : 0.08);
    // light: eases towards the character's glow and lifts a little with the bass (opacity only, no repaint)
    this.glow += (this.glowTarget - this.glow) * Math.min(1, dt * 1.6);
    const lv = Math.round(this.glow * (0.6 + this.beat * 0.25) * 200) / 200;
    if (lv !== this.lastLight) {
      this.lastLight = lv;
      this.lightEl.style.opacity = String(lv);
    }

    if ((this.reconcileIn -= dt) <= 0) {
      this.reconcile();
      this.reconcileIn = 0.5;
    }

    const sc = SCENES[this.scene];
    const st = this.settingsMix();
    this.mouse.sx += (this.mouse.x - this.mouse.sx) * Math.min(1, dt * 2.5);
    this.mouse.sy += (this.mouse.y - this.mouse.sy) * Math.min(1, dt * 2.5);
    if (this.forceMoments > 0) this.forceMoments -= dt;
    this.moments(dt, this.forceMoments > 0 || (sc.moments && st.moments && this.amb.moments));
    const ts = this.timeScale;

    const b = this.bctx;
    const f = this.fctx;
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    f.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    b.clearRect(0, 0, this.W, this.H);
    f.clearRect(0, 0, this.W, this.H);

    // god rays
    const rayK = this.amb.rays * sc.rays * st.rays * (this.amb.light === 'none' ? 0 : 1);
    if (rayK > 0.01) this.drawRays(b, rayK);

    // particles
    const band = this.band?.() ?? null;
    const sinA = band ? Math.sin(band.angle) : 0;
    const cosA = band ? Math.cos(band.angle) : 0;
    const motion = st.particles > 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      if (p.dying) p.fade -= dt * 1.25;
      else p.fade += (1 - p.fade) * Math.min(1, dt * 1.4);
      if (p.dying && p.fade <= 0) {
        this.parts.splice(i, 1);
        continue;
      }
      if (p.wait > 0) {
        p.wait -= dt;
        p.fade = 0;
        continue;
      }
      if (motion || p.dying) this.step(p, dt * ts);
      this.drawParticle(p.layer === 2 ? f : b, p, band, sinA, cosA);
    }

    if (this.glitch > 0) this.drawGlitch(b);
    if (this.glint >= 0) this.drawGlint(b);

    // ability bursts
    this.drawBursts(f, dt);
  }

  private step(p: Particle, dt: number) {
    const d = p.def;
    p.t += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.phase += p.swayF * Math.PI * 2 * dt;
    p.flipP += p.flipF * Math.PI * 2 * dt;
    p.rot += p.vr * dt;
    const margin = p.size + p.swayA + 30;
    let out = false;
    if (d.mode === 'fall') out = p.y - margin > this.H;
    else if (d.mode === 'rise') out = p.y + margin < 0;
    else out = p.t >= p.life;
    if (p.x < -margin * 2) p.x += this.W + margin * 2;
    else if (p.x > this.W + margin * 2) p.x -= this.W + margin * 2;
    if (out) {
      this.reset(p, false);
      p.fade = 0;
      if (p.layer === 2) p.wait = rr(KINDS[p.kind].nearDelay);
      else if (d.mode === 'twinkle' || d.mode === 'drift') p.wait = rnd(0, 1.5);
    }
  }

  private drawParticle(ctx: CanvasRenderingContext2D, p: Particle, band: { x: number; y: number } | null, sinA: number, cosA: number) {
    const d = p.def;
    let a = d.alpha * (KINDS[p.kind].layerAlpha ?? LAYER_ALPHA)[p.layer] * p.fade;
    if (d.life && p.life !== Infinity) a *= Math.sin(Math.PI * Math.min(1, p.t / p.life));
    if (d.flicker) a *= 0.65 + 0.35 * Math.sin(p.seed + this.time * d.flicker * Math.PI * 2);
    if (d.mode === 'rise') a *= smooth(0, this.H * 0.22, p.y);
    if (d.mode === 'fall') a *= 1 - 0.55 * smooth(this.H * 0.8, this.H, p.y);
    if (p.kind === 'embers' && d.mode === 'rise') a *= 0.35 + 0.65 * Math.min(1, p.y / this.H);
    if (p.layer === 1) a *= 1 + this.beat * 0.3;
    const flip = d.flip ? Math.cos(p.flipP) : 1;
    if (d.flip) a *= 0.7 + 0.3 * Math.abs(flip);
    const sway = Math.sin(p.phase);
    const px = (this.mouse.sx - 0.5) * -26 * p.z;
    const py = (this.mouse.sy - 0.5) * -14 * p.z;
    const x = p.x + sway * p.swayA + px;
    const y = p.y + py;
    if (band && p.layer < 2) {
      const dist = Math.abs((x - band.x) * sinA - (y - band.y) * cosA);
      a *= 0.3 + 0.7 * smooth(8, 80, dist);
    }
    if (a < 0.01) return;
    const img = sprite(d.sprite, p.color, LAYER_BLUR[p.layer]);
    const base = sprite(d.sprite, p.color, 'sharp');
    const h = p.size;
    const w = (h * base.width) / base.height;
    const kx = img.width / base.width;
    const ky = img.height / base.height;
    ctx.save();
    ctx.globalAlpha = Math.min(1, a);
    ctx.translate(x, y);
    ctx.rotate(p.rot + (d.flip ? sway * 0.35 : 0));
    if (d.flip) ctx.scale(Math.max(0.3, Math.abs(flip)) * Math.sign(flip || 1), 1);
    ctx.drawImage(img, (-w * kx) / 2, (-h * ky) / 2, w * kx, h * ky);
    ctx.restore();
  }

  private drawRays(ctx: CanvasRenderingContext2D, k: number) {
    const [lx, ly] = LIGHT_POS[this.amb.light];
    const ox = (lx / 100) * this.W + (this.mouse.sx - 0.5) * -20;
    const oy = (ly / 100) * this.H;
    const [ax, ay] = RAY_AIM[this.amb.light];
    const tx = ax * this.W;
    const ty = ay * this.H;
    const baseAngle = Math.atan2(ty - oy, tx - ox);
    const len = Math.hypot(tx - ox, ty - oy) * 1.3;
    const img = raySprite(this.color);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rays) {
      const cyc = 0.5 + 0.5 * Math.sin((this.time / r.period) * Math.PI * 2 + r.phase);
      const level = 0.12 + 0.88 * cyc * cyc;
      const alpha = k * (0.3 * level + this.beat * 0.07);
      if (alpha < 0.005) continue;
      const ang = baseAngle + ((r.off + Math.sin(this.time * 0.05 + r.sway) * 2.2) * Math.PI) / 180;
      const width = this.W * 0.2 * r.width;
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.translate(ox, oy);
      ctx.rotate(ang - Math.PI / 2);
      ctx.drawImage(img, -width / 2, 0, width, len);
    }
    ctx.restore();
  }

  // ---------- rare moments ----------
  private moments(dt: number, on: boolean) {
    const kind = this.amb.particles;
    if (!on) {
      this.glitch = 0;
      this.glint = -1;
      this.endTimeStop();
      this.timeScale += (1 - this.timeScale) * Math.min(1, dt * 4);
      return;
    }
    // glitch: on a strong beat, or now and then without music
    if (kind === 'sparks') {
      const hit = this.beat > 0.42 && this.beatPrev <= 0.42;
      this.momentIn -= dt;
      if ((hit && this.momentIn < 0) || this.momentIn < -12) {
        this.glitch = 0.18;
        this.momentIn = rnd(7, 12);
        this.glitchSlices = Array.from({ length: 2 + Math.floor(Math.random() * 3) }, () => ({
          y: rnd(0.1, 0.9) * this.H,
          h: rnd(2, 12),
          x: rnd(-0.1, 0.6) * this.W,
          w: rnd(0.25, 0.6) * this.W,
          dx: rnd(-18, 18),
        }));
      }
    }
    if (this.glitch > 0) this.glitch -= dt;

    // blade glint
    if (kind === 'embers') {
      this.momentIn -= dt;
      if (this.momentIn <= 0 && this.glint < 0) {
        this.glint = 0;
        this.glintLine = { x: rnd(0.35, 0.75) * this.W, y: rnd(0.25, 0.7) * this.H };
        this.momentIn = rnd(15, 20);
      }
    }
    if (this.glint >= 0) {
      this.glint += dt / 0.75;
      if (this.glint > 1.6) this.glint = -1;
    }

    // time stop (snow): everything halts for a moment
    if (kind === 'snow') {
      this.momentIn -= dt;
      if (this.momentIn <= 0 && this.stopT < 0) {
        this.stopT = 0;
        this.momentIn = rnd(18, 26);
        document.documentElement.classList.add('amb-timestop');
      }
    }
    if (this.stopT >= 0) {
      this.stopT += dt;
      const t = this.stopT;
      this.timeScale = t < 0.25 ? 1 - smooth(0, 0.25, t) : t < 1.55 ? 0 : smooth(1.55, 2.1, t);
      if (t > 1.55) document.documentElement.classList.remove('amb-timestop');
      if (t > 2.1) {
        this.stopT = -1;
        this.timeScale = 1;
      }
    } else this.timeScale += (1 - this.timeScale) * Math.min(1, dt * 4);
  }

  private drawGlitch(ctx: CanvasRenderingContext2D) {
    const k = Math.min(1, this.glitch / 0.18);
    ctx.save();
    for (const s of this.glitchSlices) {
      ctx.globalAlpha = 0.2 * k;
      ctx.fillStyle = this.color;
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.globalAlpha = 0.12 * k;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(s.x + s.dx, s.y + s.h * 0.35, s.w * 0.7, Math.max(1, s.h * 0.3));
    }
    ctx.restore();
  }

  private drawGlint(ctx: CanvasRenderingContext2D) {
    const t = this.glint;
    const ang = (-16 * Math.PI) / 180;
    const len = this.W * 0.9;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const { x, y } = this.glintLine;
    const sx = x - (dx * len) / 2;
    const sy = y - (dy * len) / 2;
    const head = Math.min(1, t);
    const tail = Math.max(0, t - 0.45);
    const fadeOut = t > 1 ? 1 - smooth(1, 1.6, t) : 1;
    const g = ctx.createLinearGradient(sx, sy, sx + dx * len, sy + dy * len);
    const stop = (v: number) => Math.min(1, Math.max(0, v));
    g.addColorStop(stop(tail), 'rgba(255,255,255,0)');
    g.addColorStop(stop((tail + head) / 2), css(rgb(this.color), 0.35 * fadeOut));
    g.addColorStop(stop(head - 0.002), `rgba(255,255,255,${0.75 * fadeOut})`);
    g.addColorStop(stop(head), 'rgba(255,255,255,0)');
    ctx.save();
    ctx.strokeStyle = g;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + dx * len, sy + dy * len);
    ctx.stroke();
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.restore();
  }

  private drawBursts(ctx: CanvasRenderingContext2D, dt: number) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const fl = this.flashes[i];
      fl.t += dt / 0.5;
      if (fl.t >= 1) {
        this.flashes.splice(i, 1);
        continue;
      }
      const e = 1 - Math.pow(1 - fl.t, 3);
      ctx.save();
      ctx.globalAlpha = 0.55 * (1 - fl.t);
      ctx.strokeStyle = fl.color;
      ctx.lineWidth = 2;
      ctx.translate(fl.x, fl.y);
      ctx.rotate(Math.PI / 4);
      const r = (14 + e * 70) * fl.size;
      ctx.strokeRect(-r / 2, -r / 2, r, r);
      ctx.restore();
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const p = this.bursts[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.bursts.splice(i, 1);
        continue;
      }
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const k = p.t / p.life;
      let a = k < 0.1 ? k / 0.1 : 1 - smooth(0.45, 1, k);
      if (p.sprite === 'ember') a *= 0.7 + 0.3 * Math.sin(p.t * 40 + p.x);
      const base = sprite(p.sprite, p.color, 'sharp');
      const h = p.size;
      const w = (h * base.width) / base.height;
      const flip = p.flipF ? Math.cos(p.t * p.flipF) : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, a);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.flipF) ctx.scale(Math.max(0.1, Math.abs(flip)), 1);
      ctx.drawImage(base, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
  }
}

export const ambience = new AmbienceEngine();

// handy for poking at moments from the console while developing
if (import.meta.env.DEV) (window as unknown as { __ambience: AmbienceEngine }).__ambience = ambience;
