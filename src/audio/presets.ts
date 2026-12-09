import type { TrackDef } from './music';

/**
 * Generated placeholder tunes. A character uses one of these until you give
 * them a real music file (theme.music in characters.json).
 */
export const MUSIC_PRESETS: Record<string, Omit<TrackDef, 'title' | 'src'>> = {
  lanterns: { bpm: 84, root: 57, mode: 'minor', prog: [0, 5, 2, 6], arp: [0, 2, 1, 3, 2, 4, 3, 1], lead: 'triangle', kick: false, hats: false, cutoff: 1100 },
  static: { bpm: 112, root: 50, mode: 'dorian', prog: [0, 3, 4, 3], arp: [0, 1, 2, 4, 2, 1, 3, 2], lead: 'square', kick: true, hats: true, cutoff: 1400 },
  starlit: { bpm: 100, root: 60, mode: 'lydian', prog: [0, 1, 5, 4], arp: [0, 2, 4, 5, 4, 2, 3, 1], lead: 'triangle', kick: true, hats: false, cutoff: 1800 },
  hollow: { bpm: 72, root: 52, mode: 'phrygian', prog: [0, 1, 0, 6], arp: [0, 3, 2, 5, 1, 4, 2, 3], lead: 'sine', kick: false, hats: false, cutoff: 900 },
  afterimage: { bpm: 124, root: 55, mode: 'minor', prog: [0, 6, 5, 6], arp: [0, 4, 2, 4, 1, 4, 3, 5], lead: 'sawtooth', kick: true, hats: true, cutoff: 1500 },
  calm: { bpm: 90, root: 57, mode: 'minor', prog: [0], arp: [0], lead: 'sine', kick: false, hats: false, cutoff: 800 },
};

export const PRESET_NAMES = Object.keys(MUSIC_PRESETS);

/** Turn a character's theme settings into something the music player can play. */
export function themeTrack(theme: { title: string; music?: string; generated?: string }): TrackDef {
  const preset = MUSIC_PRESETS[theme.generated ?? ''] ?? MUSIC_PRESETS.lanterns;
  return { ...preset, title: theme.title, src: theme.music || undefined };
}
