import type { TrackDef } from '../audio/music';
import type { PortraitSpec } from '../ui/portrait';

export interface Character {
  id: string;
  name: string;
  title: string;
  /**
   * Optional image for the character art (e.g. "/assets/characters/rin.png").
   * When empty, a generated ink-style placeholder portrait is used.
   */
  art?: string;
  portrait: PortraitSpec;
  /** Main-menu theme. Set `src` to a real music file to replace the generated tune. */
  theme: TrackDef;
  /** Planned ability. Cosmetic only for now. */
  ability: { name: string; desc: string };
  locked?: boolean;
}

export const CHARACTERS: Character[] = [
  {
    id: 'rin',
    name: 'Rin',
    title: 'The Quiet Ink',
    portrait: { hair: 'long', bangs: 46, side: 210, eyes: 'hidden' },
    theme: { title: 'Paper Lanterns', bpm: 84, root: 57, mode: 'minor', prog: [0, 5, 2, 6], arp: [0, 2, 1, 3, 2, 4, 3, 1], lead: 'triangle', kick: false, hats: false, cutoff: 1100 },
    ability: { name: 'Frost Breath', desc: 'Freezes your timer for a few seconds when it is about to run out.' },
  },
  {
    id: 'kael',
    name: 'Kael',
    title: 'Static Knight',
    portrait: { hair: 'short', bangs: 30, side: 150, eyes: 'glasses', braid: true },
    theme: { title: 'Static Knight', bpm: 112, root: 50, mode: 'dorian', prog: [0, 3, 4, 3], arp: [0, 1, 2, 4, 2, 1, 3, 2], lead: 'square', kick: true, hats: true, cutoff: 1400 },
    ability: { name: 'Echo Word', desc: 'Adds a second word to the next opponent’s turn.' },
  },
  {
    id: 'nova',
    name: 'Nova',
    title: 'Starlit Margin',
    portrait: { hair: 'medium', bangs: 26, side: 175, eyes: 'open', ahoge: true, ponytail: true },
    theme: { title: 'Starlit Margin', bpm: 100, root: 60, mode: 'lydian', prog: [0, 1, 5, 4], arp: [0, 2, 4, 5, 4, 2, 3, 1], lead: 'triangle', kick: true, hats: false, cutoff: 1800 },
    ability: { name: 'Second Wind', desc: 'Survive one misspelling per match.' },
  },
  {
    id: 'sable',
    name: 'Sable',
    title: 'Hollow Bell',
    portrait: { hair: 'hood', bangs: 40, side: 190, eyes: 'hidden' },
    theme: { title: 'Hollow Bell', bpm: 72, root: 52, mode: 'phrygian', prog: [0, 1, 0, 6], arp: [0, 3, 2, 5, 1, 4, 2, 3], lead: 'sine', kick: false, hats: false, cutoff: 900 },
    ability: { name: 'Blackout', desc: 'Hides the next opponent’s typed letters from them.' },
  },
  {
    id: 'ivo',
    name: 'Ivo',
    title: 'Afterimage',
    portrait: { hair: 'spiky', bangs: 22, side: 140, eyes: 'open', scarf: true },
    theme: { title: 'Afterimage', bpm: 124, root: 55, mode: 'minor', prog: [0, 6, 5, 6], arp: [0, 4, 2, 4, 1, 4, 3, 5], lead: 'sawtooth', kick: true, hats: true, cutoff: 1500 },
    ability: { name: 'Rewind', desc: 'Replay the word once for free, even on Master.' },
  },
  {
    id: 'locked-1',
    name: '???',
    title: 'Coming soon',
    portrait: { hair: 'long', bangs: 30, side: 200, eyes: 'hidden' },
    theme: { title: '—', bpm: 90, root: 57, mode: 'minor', prog: [0], arp: [0], lead: 'sine', kick: false, hats: false, cutoff: 800 },
    ability: { name: '???', desc: 'Not revealed yet.' },
    locked: true,
  },
  {
    id: 'locked-2',
    name: '???',
    title: 'Coming soon',
    portrait: { hair: 'short', bangs: 30, side: 150, eyes: 'hidden' },
    theme: { title: '—', bpm: 90, root: 57, mode: 'minor', prog: [0], arp: [0], lead: 'sine', kick: false, hats: false, cutoff: 800 },
    ability: { name: '???', desc: 'Not revealed yet.' },
    locked: true,
  },
];

export const PLAYABLE = CHARACTERS.filter((c) => !c.locked);

export const characterById = (id: string) =>
  CHARACTERS.find((c) => c.id === id && !c.locked) ?? PLAYABLE[0];
