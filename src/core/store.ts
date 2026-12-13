import type { DifficultyId } from '../data/difficulties';
import { normalizeRecord, type PracticeData } from '../game/practice';
import { DEFAULT_FILTERS, type RoomFilters } from '../net/room';

/** Everything that's remembered between visits (saved in the browser). */

export interface Settings {
  /** 0..1. `match` is the music level during matches, as a share of `music` (0 = off). */
  volume: { master: number; music: number; match: number; sfx: number; voice: number };
  /** Narrator voice name from the browser's list. '' = pick automatically. */
  voiceName: string;
  voiceRate: number;
  /** Timer gets faster and words climb to harder lists as rounds go on. */
  progressive: boolean;
  speedRamp: 'gentle' | 'normal' | 'steep';
  roundsPerTier: number;
  countdown: boolean;
  /** The 45-letter lake word can appear in any difficulty. */
  charg: boolean;
  keys: { ability: string; replay: string; hint: string };
  reduceMotion: 'system' | 'on' | 'off';
  visualizer: 'bars' | 'wave' | 'off';
  bgArt: boolean;
  /** Play characters' looping videos (where they have one) instead of only the still image. */
  artVideo: boolean;
  keyHints: boolean;
  /** Character atmosphere (particles, god rays, rare moments). 'off' keeps only the still colour wash and light. */
  ambience: 'full' | 'reduced' | 'off';
  /** Short particle bursts when abilities fire in a match. */
  bursts: 'none' | 'mine' | 'all';
}

export interface MatchRecord {
  date: number;
  mode: 'solo' | 'host' | 'guest';
  difficulty: DifficultyId;
  characterId: string;
  result: 'win' | 'lose';
  place: number;
  players: number;
  words: number;
  streak: number;
}

export interface Stats {
  matches: number;
  wins: number;
  wordsCorrect: number;
  wordsMissed: number;
  bestStreak: number;
  playSeconds: number;
  longestWord: string;
  /** Highest word tier reached (0 = EZ … 4 = MAST). */
  highestTier: number;
  byDifficulty: Partial<Record<DifficultyId, { matches: number; wins: number }>>;
  byCharacter: Record<string, { matches: number; wins: number }>;
  counters: Record<string, number>;
  history: MatchRecord[];
  /** Achievement id -> time unlocked */
  achievements: Record<string, number>;
}

export interface Profile {
  name: string;
  characterId: string;
  difficulty: DifficultyId;
  musicOn: boolean;
  /** Best number of words spelled in one solo match, per difficulty. */
  best: Partial<Record<DifficultyId, number>>;
  settings: Settings;
  stats: Stats;
  /** Saved practice setups (see game/practice.ts). */
  practice: PracticeData;
  /** Multiplayer choices remembered between visits: whether new rooms are public, and the Browse filters. */
  mp: { isPublic: boolean; filters: RoomFilters };
}

const KEY = 'spellingbee.profile.v1';

export const DEFAULT_SETTINGS: Settings = {
  volume: { master: 0.9, music: 0.7, match: 0.35, sfx: 0.8, voice: 1 },
  voiceName: '',
  voiceRate: 0.92,
  progressive: true,
  speedRamp: 'normal',
  roundsPerTier: 3,
  countdown: true,
  charg: false,
  keys: { ability: 'Tab', replay: ' ', hint: '?' },
  reduceMotion: 'system',
  visualizer: 'bars',
  bgArt: true,
  artVideo: true,
  keyHints: true,
  ambience: 'full',
  bursts: 'all',
};

export const DEFAULT_STATS: Stats = {
  matches: 0,
  wins: 0,
  wordsCorrect: 0,
  wordsMissed: 0,
  bestStreak: 0,
  playSeconds: 0,
  longestWord: '',
  highestTier: 0,
  byDifficulty: {},
  byCharacter: {},
  counters: {},
  history: [],
  achievements: {},
};

const defaults: Profile = {
  name: 'Player',
  characterId: 'rin',
  difficulty: 'norm',
  musicOn: true,
  best: {},
  settings: DEFAULT_SETTINGS,
  stats: DEFAULT_STATS,
  practice: { records: [] },
  mp: { isPublic: true, filters: DEFAULT_FILTERS },
};

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        ...defaults,
        ...p,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(p.settings ?? {}),
          volume: { ...DEFAULT_SETTINGS.volume, ...(p.settings?.volume ?? {}) },
          keys: { ...DEFAULT_SETTINGS.keys, ...(p.settings?.keys ?? {}) },
        },
        stats: { ...DEFAULT_STATS, ...(p.stats ?? {}) },
        practice: { records: Array.isArray(p.practice?.records) ? p.practice.records.map(normalizeRecord) : [] },
        mp: { ...defaults.mp, ...(p.mp ?? {}), filters: { ...DEFAULT_FILTERS, ...(p.mp?.filters ?? {}) } },
      };
    }
  } catch {
    /* storage unavailable: fall back to defaults */
  }
  return structuredClone(defaults);
}

let profile = load();
const listeners = new Set<(p: Profile) => void>();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    /* ignore */
  }
}

export const store = {
  get: (): Profile => profile,
  set(patch: Partial<Profile>) {
    profile = { ...profile, ...patch };
    persist();
    listeners.forEach((fn) => fn(profile));
  },
  setSettings(patch: Partial<Settings>) {
    store.set({ settings: { ...profile.settings, ...patch } });
  },
  /** Change stats in place (e.g. stats => stats.wins++). */
  updateStats(fn: (s: Stats) => void) {
    const s = structuredClone(profile.stats);
    fn(s);
    store.set({ stats: s });
  },
  subscribe(fn: (p: Profile) => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export const settings = () => profile.settings;
