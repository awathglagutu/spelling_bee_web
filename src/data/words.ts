import raw from './words.json';
import { TIER_IDS, type DifficultyId } from './difficulties';
import { shuffle } from '../core/dom';

/**
 * Word lists per difficulty live in words.json:
 *   { "tiers": { "ez": [ { "word": "armor", "accept": ["armor","armour"], "definition": "..." } ], ... } }
 * - word: what the narrator says
 * - accept: every spelling that counts as correct (British/American, homophones)
 * - definition: hint text ("" = looked up online when needed)
 * - audio (optional): path to a narrator recording, e.g. "/assets/voice/armor.mp3"
 */
export interface Word {
  word: string;
  accept: string[];
  definition: string;
  audio?: string | null;
  /** The 45-letter lake word (Charg mode). */
  charg?: boolean;
}

export const TIERS = (raw as { tiers: Record<DifficultyId, Word[]> }).tiers;

const CHARG = TIERS.mast.find((w) => w.charg);

export const isCorrect = (w: Word, attempt: string) => w.accept.includes(attempt.toLowerCase());

/** True while what's typed could still become a correct spelling. */
export const isPrefix = (w: Word, typed: string) => w.accept.some((a) => a.startsWith(typed.toLowerCase()));

/**
 * Deals words like shuffled decks (one per difficulty) so a word doesn't
 * come back until its whole list has been used.
 */
export class WordDeck {
  private decks: Partial<Record<DifficultyId, Word[]>> = {};

  constructor(private charg = false) {}

  next(tier: number): Word {
    if (this.charg && CHARG && Math.random() < 1 / 25) return CHARG;
    const id = TIER_IDS[Math.max(0, Math.min(TIER_IDS.length - 1, tier))];
    let d = this.decks[id];
    if (!d || !d.length) d = this.decks[id] = shuffle(TIERS[id].filter((w) => !w.charg || !this.charg));
    return d.pop()!;
  }
}

// ---------- definitions for words that don't have one yet ----------
const DEF_CACHE = 'spellingbee.defs.v1';
let cache: Record<string, string> = {};
try {
  cache = JSON.parse(localStorage.getItem(DEF_CACHE) ?? '{}');
} catch {
  /* ignore */
}

/** The word's definition, looked up online (and remembered) if words.json has none. */
export async function definitionFor(w: Word): Promise<string> {
  if (w.definition) return w.definition;
  if (w.word in cache) return cache[w.word];
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3500);
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w.word)}`, { signal: ctrl.signal });
    clearTimeout(t);
    const data = r.ok ? await r.json() : null;
    const def: string = data?.[0]?.meanings?.[0]?.definitions?.[0]?.definition ?? '';
    cache[w.word] = def;
    localStorage.setItem(DEF_CACHE, JSON.stringify(cache));
    return def;
  } catch {
    return '';
  }
}
