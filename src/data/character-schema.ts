import type { PortraitSpec } from '../ui/portrait';
import { EFFECTS, type EffectId } from '../game/abilities';

/**
 * The shape of src/data/characters.json.
 * Edit that file by hand, or use the character studio (/studio.html while `npm run dev` is running).
 */

/** The four places a character's image appears. */
export type FrameName = 'menu' | 'select' | 'match' | 'avatar';

export const FRAME_NAMES: FrameName[] = ['menu', 'select', 'match', 'avatar'];

export const FRAME_LABELS: Record<FrameName, string> = {
  menu: 'Main menu',
  select: 'Character select',
  match: 'Match lineup',
  avatar: 'Profile badge',
};

/**
 * How the image sits inside one frame. All numbers are relative to the
 * frame's HEIGHT, so the framing stays the same when a card widens.
 *  - x: move right (+) / left (−), in % of frame height, from the centre
 *  - y: distance from the frame's top edge to the image's top edge, in % of frame height
 *  - scale: image height ÷ frame height (1 = same height as the frame)
 */
export interface Framing {
  x: number;
  y: number;
  scale: number;
}

export interface Character {
  /** Lowercase id, also the folder name in public/characters/<id>/ */
  id: string;
  name: string;
  title: string;
  locked: boolean;
  /** Highlight colour used across the UI while this character is selected. */
  accent: string;
  /** e.g. "/characters/rin/art.png". Empty = generated placeholder drawing. */
  image: string;
  /**
   * Optional looping video (e.g. "/characters/rin/idle.mp4") played over the image on the main menu,
   * with the same framing. Empty = the still image only. Export it on the same canvas as the image.
   */
  video: string;
  /** Also play the video on this character's card while it's hovered or selected in Character select. */
  videoOnSelect: boolean;
  frames: Record<FrameName, Framing>;
  theme: {
    /** Song title shown in the menu. */
    title: string;
    /** e.g. "/characters/rin/theme.mp3". Empty = generated tune below. */
    music: string;
    /** Generated tune used when there is no music file (see src/audio/presets.ts). */
    generated: string;
  };
  /**
   * name/desc are shown to players. effect is what it does in a match
   * (see src/game/abilities.ts); power tunes it (e.g. seconds frozen).
   */
  ability: { name: string; desc: string; effect: EffectId; power?: number };
  /** Settings for the generated placeholder drawing (used only when image is empty). */
  placeholder: PortraitSpec;
  /** The character's atmosphere behind the menu: light, colour wash, particles, rays and the ring around Play. */
  ambience: Ambience;
}

// ---------- ambience ----------
export type ParticleKind = 'none' | 'dust' | 'feathers' | 'sparks' | 'hearts' | 'snow' | 'embers';
export type LightDir = 'none' | 'top' | 'top-left' | 'top-right' | 'left' | 'right' | 'bottom';
export type RingStyle = 'none' | 'ticks' | 'digital' | 'hearts' | 'clock' | 'notched';

export interface Ambience {
  /** What drifts across the background. */
  particles: ParticleKind;
  /** How many particles: 0.25–2, 1 = normal. */
  density: number;
  /** Colour of the light, rays and particles. Empty = the accent colour. */
  color: string;
  /** Where the light comes from. */
  light: LightDir;
  /** Brightness of that light, 0–1. */
  glow: number;
  /** How strongly the background is washed with the colour, 0–1. */
  tint: number;
  /** God rays from the light, 0 = off, 1 = full. */
  rays: number;
  /** Decoration of the ring around the Play button. */
  ring: RingStyle;
  /** The particle style's rare moment (Miku's glitch, Akame's blade glint, Sakuya's time stop). */
  moments: boolean;
}

export const PARTICLE_LABELS: Record<ParticleKind, string> = {
  none: 'None',
  dust: 'Dust motes (drifting light)',
  feathers: 'Feathers (falling, turning)',
  sparks: 'Sparks (rising diamonds)',
  hearts: 'Hearts & sparkles (rising)',
  snow: 'Snow & ice crystals (falling)',
  embers: 'Embers & ash (rising)',
};
export const MOMENT_LABELS: Partial<Record<ParticleKind, string>> = {
  sparks: 'Glitch slice on strong beats',
  embers: 'A blade glint every 15–20 s',
  snow: 'Time stops for a moment every ~20 s',
};
export const LIGHT_LABELS: Record<LightDir, string> = {
  none: 'No light',
  top: 'From above',
  'top-left': 'From the top left',
  'top-right': 'From the top right',
  left: 'From the left',
  right: 'From the right',
  bottom: 'From below',
};
export const RING_LABELS: Record<RingStyle, string> = {
  none: 'No ring',
  ticks: 'Ticks & diamonds',
  digital: 'Digital readout (flickering)',
  hearts: 'Hearts',
  clock: 'Clock face (stepping hand)',
  notched: 'Notched blade',
};

export const DEFAULT_AMBIENCE: Ambience = {
  particles: 'dust',
  density: 1,
  color: '',
  light: 'top',
  glow: 0.5,
  tint: 0.35,
  rays: 0,
  ring: 'ticks',
  moments: true,
};

const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);

export function normalizeAmbience(raw: Partial<Ambience> | undefined): Ambience {
  const r = raw ?? {};
  const d = DEFAULT_AMBIENCE;
  return {
    particles: r.particles && r.particles in PARTICLE_LABELS ? r.particles : d.particles,
    density: clamp(r.density, 0.25, 2, d.density),
    color: /^#[0-9a-f]{6}$/i.test(r.color ?? '') ? r.color! : '',
    light: r.light && r.light in LIGHT_LABELS ? r.light : d.light,
    glow: clamp(r.glow, 0, 1, d.glow),
    tint: clamp(r.tint, 0, 1, d.tint),
    rays: clamp(r.rays, 0, 1, d.rays),
    ring: r.ring && r.ring in RING_LABELS ? r.ring : d.ring,
    moments: r.moments ?? d.moments,
  };
}

export const DEFAULT_ACCENT = '#7c5cff';

/** Starting framing; tuned for the placeholder drawings and a tall portrait image. */
export const DEFAULT_FRAMES: Record<FrameName, Framing> = {
  menu: { x: 0, y: 21.6, scale: 0.92 },
  select: { x: 0, y: 10, scale: 0.9 },
  match: { x: 0, y: 9.3, scale: 1.08 },
  avatar: { x: 0, y: -98, scale: 3.3 },
};

const DEFAULT_PLACEHOLDER: PortraitSpec = { hair: 'long', bangs: 30, side: 190, eyes: 'hidden' };

/** Fill in anything missing so a hand-edited file never breaks the game. */
export function normalizeCharacter(raw: Partial<Character> & { id: string }): Character {
  const frames = { ...DEFAULT_FRAMES } as Record<FrameName, Framing>;
  for (const f of FRAME_NAMES) {
    const r = raw.frames?.[f];
    if (r) {
      frames[f] = {
        x: Number.isFinite(r.x) ? r.x : DEFAULT_FRAMES[f].x,
        y: Number.isFinite(r.y) ? r.y : DEFAULT_FRAMES[f].y,
        scale: Number.isFinite(r.scale) && r.scale > 0 ? r.scale : DEFAULT_FRAMES[f].scale,
      };
    }
  }
  return {
    id: raw.id,
    name: raw.name ?? raw.id,
    title: raw.title ?? '',
    locked: !!raw.locked,
    accent: /^#[0-9a-f]{6}$/i.test(raw.accent ?? '') ? raw.accent! : DEFAULT_ACCENT,
    image: raw.image ?? '',
    video: typeof raw.video === 'string' ? raw.video : '',
    videoOnSelect: !!raw.videoOnSelect,
    frames,
    theme: {
      title: raw.theme?.title ?? '—',
      music: raw.theme?.music ?? '',
      generated: raw.theme?.generated ?? 'lanterns',
    },
    ability: {
      name: raw.ability?.name ?? '???',
      desc: raw.ability?.desc ?? '',
      effect: raw.ability?.effect && raw.ability.effect in EFFECTS ? raw.ability.effect : 'none',
      ...(Number.isFinite(raw.ability?.power) ? { power: raw.ability!.power } : {}),
    },
    placeholder: { ...DEFAULT_PLACEHOLDER, ...(raw.placeholder ?? {}) },
    ambience: normalizeAmbience(raw.ambience),
  };
}

/** Set the UI highlight colour (the lighter tint and glow are derived in CSS). */
export function applyAccent(color: string) {
  const c = color || DEFAULT_ACCENT;
  const root = document.documentElement.style;
  root.setProperty('--accent', c);
  // text on a solid accent fill: dark on light colours (gold, mint), white on deep ones (blue, red)
  root.setProperty('--accent-ink', accentIsLight(c) ? '#0b0b0e' : '#ffffff');
}

/** True when dark text reads better than white on this colour. */
export function accentIsLight(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // contrast against near-black vs against white; white wins ties (it suits saturated reds)
  return (L + 0.05) / 0.0545 > (1.05 / (L + 0.05)) * 1.35;
}
