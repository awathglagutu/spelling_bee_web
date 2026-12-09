export type DifficultyId = 'ez' | 'norm' | 'hard' | 'ext' | 'mast';

export type HintMode = 'full' | 'definition' | 'on-request' | 'none';

export interface Difficulty {
  id: DifficultyId;
  label: string;
  name: string;
  /** Level number shown on the bar, Phigros style. */
  level: number;
  /** Base seconds per word. Longer words get a little more (see timeFor). */
  time: number;
  /** Word length range used to pick words. */
  minLen: number;
  maxLen: number;
  hint: HintMode;
  /** How many extra times the word can be replayed. Infinity = unlimited. */
  replays: number;
  /** Placeholder chance that a bot misspells (bots will be designed later). */
  botMiss: number;
}

export const DIFFICULTIES: Difficulty[] = [
  { id: 'ez', label: 'EZ', name: 'Easy', level: 1, time: 15, minLen: 3, maxLen: 6, hint: 'full', replays: Infinity, botMiss: 0.3 },
  { id: 'norm', label: 'NORM', name: 'Normal', level: 4, time: 12, minLen: 4, maxLen: 8, hint: 'definition', replays: Infinity, botMiss: 0.22 },
  { id: 'hard', label: 'HARD', name: 'Hard', level: 8, time: 10, minLen: 6, maxLen: 10, hint: 'on-request', replays: 2, botMiss: 0.15 },
  { id: 'ext', label: 'EXT', name: 'Extreme', level: 12, time: 8, minLen: 7, maxLen: 13, hint: 'none', replays: 1, botMiss: 0.1 },
  { id: 'mast', label: 'MAST', name: 'Master', level: 16, time: 6, minLen: 8, maxLen: 20, hint: 'none', replays: 0, botMiss: 0.07 },
];

export const difficultyById = (id: DifficultyId) =>
  DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[1];

/** Seconds allowed for a word: base time plus a bit for long words. */
export function timeFor(d: Difficulty, word: string) {
  return d.time + Math.max(0, word.length - 6) * 0.75;
}

export const HINT_TEXT: Record<HintMode, string> = {
  full: 'Definition + letter count',
  definition: 'Definition',
  'on-request': 'Definition on request',
  none: 'None',
};
