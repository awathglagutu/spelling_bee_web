import type { Settings } from '../core/store';

export type DifficultyId = 'ez' | 'norm' | 'hard' | 'ext' | 'mast';

export type HintMode = 'full' | 'definition' | 'on-request' | 'none';

export interface Difficulty {
  id: DifficultyId;
  label: string;
  name: string;
  /** Level number shown on the bar, Phigros style. */
  level: number;
  /** Seconds per word = base + letters × perLetter (then sped up as rounds go on). */
  base: number;
  perLetter: number;
  hint: HintMode;
  /** How many extra times the word can be replayed. Infinity = unlimited. */
  replays: number;
  /** Placeholder chance that a bot misspells (bots will be designed later). */
  botMiss: number;
}

export const DIFFICULTIES: Difficulty[] = [
  { id: 'ez', label: 'EZ', name: 'Easy', level: 1, base: 8, perLetter: 0.6, hint: 'full', replays: Infinity, botMiss: 0.3 },
  { id: 'norm', label: 'NORM', name: 'Normal', level: 4, base: 6.5, perLetter: 0.5, hint: 'definition', replays: Infinity, botMiss: 0.22 },
  { id: 'hard', label: 'HARD', name: 'Hard', level: 8, base: 5, perLetter: 0.45, hint: 'on-request', replays: 2, botMiss: 0.15 },
  { id: 'ext', label: 'EXT', name: 'Extreme', level: 12, base: 4, perLetter: 0.4, hint: 'none', replays: 1, botMiss: 0.1 },
  { id: 'mast', label: 'MAST', name: 'Master', level: 16, base: 3.5, perLetter: 0.36, hint: 'none', replays: 0, botMiss: 0.07 },
];

export const TIER_IDS: DifficultyId[] = DIFFICULTIES.map((d) => d.id);

export const difficultyById = (id: DifficultyId) => DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[1];

export const tierIndex = (id: DifficultyId) => Math.max(0, TIER_IDS.indexOf(id));

const RAMP = { gentle: 0.025, normal: 0.04, steep: 0.06 };
const FLOOR = 0.5;

/** Timer multiplier for a round (1 = normal, 0.5 = half the time). */
export function speedFactor(round: number, s: Pick<Settings, 'progressive' | 'speedRamp'>) {
  if (!s.progressive) return 1;
  return Math.max(FLOOR, 1 - RAMP[s.speedRamp] * (round - 1));
}

/** Which word list is used in a round: starts at your difficulty and climbs. */
export function tierFor(start: DifficultyId, round: number, s: Pick<Settings, 'progressive' | 'roundsPerTier'>) {
  const i = tierIndex(start);
  if (!s.progressive) return i;
  return Math.min(TIER_IDS.length - 1, i + Math.floor((round - 1) / Math.max(1, s.roundsPerTier)));
}

/** Seconds allowed for a word. */
export function timeFor(d: Difficulty, word: string, round: number, s: Pick<Settings, 'progressive' | 'speedRamp'>) {
  return (d.base + word.length * d.perLetter) * speedFactor(round, s);
}

/**
 * Extra seconds for a player on a touch screen: tapping letters on the on-screen keyboard is slower
 * than typing. About 1 s plus 0.15 s per letter, shrinking with the timer as rounds speed up.
 */
export function touchBonus(word: string, round: number, s: Pick<Settings, 'progressive' | 'speedRamp'>) {
  return (1 + word.length * 0.15) * speedFactor(round, s);
}

/** Speed Typing duel (Alternate Gameplay): the word is shown, so less time. */
export function speedDuelTime(word: string) {
  return 1.6 + word.length * 0.3;
}

export const HINT_TEXT: Record<HintMode, string> = {
  full: 'Definition + letter count',
  definition: 'Definition',
  'on-request': 'Definition on request',
  none: 'None',
};
