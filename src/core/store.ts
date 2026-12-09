import type { DifficultyId } from '../data/difficulties';

/** Everything about the player that is remembered between visits. */
export interface Profile {
  name: string;
  characterId: string;
  difficulty: DifficultyId;
  musicOn: boolean;
  /** Best number of words spelled in one solo match, per difficulty. */
  best: Partial<Record<DifficultyId, number>>;
}

const KEY = 'spellingbee.profile.v1';

const defaults: Profile = {
  name: 'Player',
  characterId: 'rin',
  difficulty: 'norm',
  musicOn: true,
  best: {},
};

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable: fall back to defaults */
  }
  return { ...defaults };
}

let profile = load();
const listeners = new Set<(p: Profile) => void>();

export const store = {
  get: (): Profile => profile,
  set(patch: Partial<Profile>) {
    profile = { ...profile, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(profile));
    } catch {
      /* ignore */
    }
    listeners.forEach((fn) => fn(profile));
  },
  subscribe(fn: (p: Profile) => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
