import { DIFFICULTIES, TIER_IDS, type DifficultyId, type HintMode } from '../data/difficulties';
import { TIERS, type Word } from '../data/words';
import { shuffle } from '../core/dom';
import type { EffectId } from './abilities';

/**
 * Practice mode: saved setups ("records") the player can come back to.
 *
 * A record is a configuration plus a little history. Records live in the saved
 * profile (store.ts → practice.records) and are edited in place on the Practice
 * screen; every change is saved straight away.
 *
 * Words are drawn by rules (word lists + length range), or picked by hand in the word
 * picker (screens/panels/words.ts): `PracticeConfig.words` holds the picks.
 */

export type TimerMode = 'off' | 'fixed' | 'formula';
export type WordOrder = 'shuffle' | 'short' | 'long';
export type MissRule = 'continue' | 'lives' | 'sudden';

/** What a character's ability does in practice (only the part for the selected character is shown). */
export interface PracticeAbility {
  /** Off by default: practice is about your own spelling. */
  on: boolean;
  /** Miku · Typing race: which word list the paragraph uses (-1 = climb from EZ, as in matches). */
  raceTier: number;
  /** Miku · how fast the eraser starts. */
  raceStart: 'gentle' | 'normal' | 'fierce';
  /** Miku · the eraser surges when you pull far ahead. */
  raceSurge: boolean;
  /** Nene · guided letters: how clearly a stuck word's letters show when you press Enter. */
  guide: 'faint' | 'clear';
  /** Sakuya · seconds the timer stops for. */
  freezeSec: number;
  /** Sakuya · recharge after this many correct words (1 = every word). */
  freezeEvery: number;
  /** Mahiru · share of the timer that passes before letters appear (0.25 / 0.5 / 0.75). */
  revealAt: number;
  /** Mahiru · share of the missing letters revealed. */
  revealShare: number;
  /** Mahiru · the ability key completes the word (scores, but not toward accuracy). */
  complete: boolean;
  /** Akame · how often a word is under Fatal edge (1 = every word, 3 = every third). */
  edgeEvery: number;
}

export interface PracticeConfig {
  /** Word lists the words are drawn from. */
  tiers: DifficultyId[];
  /** Word length range, in letters (inclusive). */
  minLen: number;
  maxLen: number;
  /** Words in a run. 0 = endless, -1 = each hand-picked word once. */
  batch: number;
  order: WordOrder;
  /** Missed words come back later in the same run. */
  requeue: boolean;
  timer: TimerMode;
  /** Seconds per word when timer = 'fixed'. */
  fixed: number;
  /** timer = 'formula': seconds = base + letters × perLetter. */
  base: number;
  perLetter: number;
  /** The timer gets a little shorter with every word. */
  speedUp: boolean;
  hint: HintMode;
  /** Extra listens per word. -1 = unlimited (JSON has no Infinity). */
  replays: number;
  /** Show the correct spelling after a miss. */
  showAnswer: boolean;
  onMiss: MissRule;
  /** Lives when onMiss = 'lives'. */
  lives: number;
  ability: PracticeAbility;
  /** Hand-picked words. Empty = draw by rules. */
  words: string[];
  /** Hand-picked words set aside while the record draws by rules, so switching back finds them again. */
  kept: string[];
}

export interface PracticeResult {
  date: number;
  correct: number;
  total: number;
}

export interface PracticeRecord {
  id: string;
  /** Shown name. Follows the setup (see autoName) until the player renames it. */
  name: string;
  named: boolean;
  /** Kept at the top of the list. */
  pinned: boolean;
  created: number;
  edited: number;
  plays: number;
  last?: PracticeResult;
  best?: PracticeResult;
  /** Reserved: a picture chosen for this record. Empty = the selected character's image. */
  image?: string;
  config: PracticeConfig;
}

export interface PracticeData {
  records: PracticeRecord[];
}

export const MIN_LETTERS = 3;
export const MAX_LETTERS = Math.max(...TIER_IDS.flatMap((t) => TIERS[t].filter((w) => !w.charg).map((w) => w.word.length)));

export const DEFAULT_ABILITY: PracticeAbility = {
  on: false,
  raceTier: -1,
  raceStart: 'normal',
  raceSurge: true,
  guide: 'faint',
  freezeSec: 4,
  freezeEvery: 3,
  revealAt: 0.5,
  revealShare: 0.35,
  complete: true,
  edgeEvery: 1,
};

export function defaultConfig(tier: DifficultyId = 'norm'): PracticeConfig {
  const d = DIFFICULTIES.find((x) => x.id === tier) ?? DIFFICULTIES[1];
  return {
    tiers: [d.id],
    minLen: MIN_LETTERS,
    maxLen: MAX_LETTERS,
    batch: 20,
    order: 'shuffle',
    requeue: true,
    timer: 'formula',
    fixed: 10,
    base: d.base,
    perLetter: d.perLetter,
    speedUp: false,
    hint: d.hint,
    replays: d.replays === Infinity ? -1 : d.replays,
    showAnswer: true,
    onMiss: 'continue',
    lives: 3,
    ability: { ...DEFAULT_ABILITY },
    words: [],
    kept: [],
  };
}

/** Fill in anything missing from a saved config (older saves, new fields). */
export function normalizeConfig(c: Partial<PracticeConfig> | undefined): PracticeConfig {
  const d = defaultConfig();
  const out: PracticeConfig = { ...d, ...(c ?? {}), ability: { ...DEFAULT_ABILITY, ...(c?.ability ?? {}) } };
  out.tiers = (out.tiers ?? []).filter((t) => TIER_IDS.includes(t));
  if (!out.tiers.length) out.tiers = ['norm'];
  out.minLen = clamp(Math.round(out.minLen), MIN_LETTERS, MAX_LETTERS);
  out.maxLen = clamp(Math.round(out.maxLen), out.minLen, MAX_LETTERS);
  out.words = Array.isArray(out.words) ? out.words : [];
  out.kept = Array.isArray(out.kept) ? out.kept : [];
  return out;
}

export function normalizeRecord(r: Partial<PracticeRecord>): PracticeRecord {
  const now = Date.now();
  return {
    id: r.id || newId(),
    name: r.name || 'Practice',
    named: !!r.named,
    pinned: !!r.pinned,
    created: r.created ?? now,
    edited: r.edited ?? r.created ?? now,
    plays: r.plays ?? 0,
    last: r.last,
    best: r.best,
    image: r.image ?? '',
    config: normalizeConfig(r.config),
  };
}

export const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ---------- reading a config ----------

const tierIdx = (t: DifficultyId) => TIER_IDS.indexOf(t);

/** Selected word lists in EZ → MAST order. */
export const sortedTiers = (c: PracticeConfig) => [...c.tiers].sort((a, b) => tierIdx(a) - tierIdx(b));

/** Which word list each word comes from (for colours and levels). */
const TIER_OF = new Map<string, number>();
TIER_IDS.forEach((t, i) => TIERS[t].forEach((w) => TIER_OF.has(w.word) || TIER_OF.set(w.word, i)));
export const tierOfWord = (w: Word) => TIER_OF.get(w.word) ?? 1;

/** Hand-picked words (e.g. the ones missed in a run), when a record has them. */
const handPicked = (c: PracticeConfig) => {
  if (!c.words.length) return null;
  const want = new Set(c.words);
  const out: Word[] = [];
  for (const t of TIER_IDS) for (const w of TIERS[t]) if (want.has(w.word) && !w.charg) (want.delete(w.word), out.push(w));
  return out;
};

/** Draw by rules (word lists + length). Hand-picked words are set aside, not lost. */
export function drawByRules(c: PracticeConfig) {
  if (c.words.length) c.kept = c.words;
  c.words = [];
  if (c.batch < 0) c.batch = 20; // "each once" only makes sense for hand-picked words
}

/** Use these hand-picked words. None = back to drawing by rules. */
export function pickWords(c: PracticeConfig, words: string[]) {
  if (words.length) {
    if (!c.words.length) c.batch = -1;
    c.words = words;
  } else {
    c.words = [];
    drawByRules(c);
  }
  c.kept = [];
}

/** Words the run draws from: the hand-picked ones, or those matching the rules (word lists + length). */
export function poolWords(c: PracticeConfig) {
  return handPicked(c) ?? sortedTiers(c).flatMap((t) => TIERS[t].filter((w) => !w.charg && w.word.length >= c.minLen && w.word.length <= c.maxLen));
}

/** Words in one run (Infinity = endless). */
export const runLength = (c: PracticeConfig) => (c.batch < 0 ? poolWords(c).length : c.batch || Infinity);

/**
 * Deals a run's words: in the chosen order, without repeats until the pool is used up,
 * and with missed words coming back a few words later (at most twice each) when that's on.
 */
export class PracticeDeck {
  private queue: Word[] = [];
  private later: Array<{ w: Word; at: number }> = [];
  private repeats = new Map<string, number>();
  /** Words dealt so far, and how many of them were new (not a missed word coming back). */
  dealt = 0;
  fresh = 0;
  readonly total: number;
  constructor(private c: PracticeConfig) {
    this.total = runLength(c);
  }
  private refill() {
    const pool = shuffle(poolWords(this.c));
    if (this.c.order !== 'shuffle') pool.sort((a, b) => (this.c.order === 'short' ? 1 : -1) * (a.word.length - b.word.length));
    this.queue = pool;
  }
  /** The next word, or null when the run is done. */
  next(): { word: Word; again: boolean } | null {
    const due = this.later.findIndex((x) => x.at <= this.dealt);
    // a missed word comes back when it's due, or straight away once the new words are used up
    if (due >= 0 || (this.fresh >= this.total && this.later.length)) {
      const [x] = this.later.splice(due >= 0 ? due : 0, 1);
      this.dealt++;
      return { word: x.w, again: true };
    }
    if (this.fresh >= this.total) return null;
    if (!this.queue.length) this.refill();
    const w = this.queue.shift();
    if (!w) return null;
    this.dealt++;
    this.fresh++;
    return { word: w, again: false };
  }
  /** A word was missed: bring it back a few words later. */
  missed(w: Word) {
    if (!this.c.requeue) return;
    const n = this.repeats.get(w.word) ?? 0;
    if (n >= 2) return;
    this.repeats.set(w.word, n + 1);
    this.later.push({ w, at: this.dealt + 2 + Math.floor(Math.random() * 3) });
  }
  /** Words still to come (Infinity when endless). */
  remaining() {
    return this.total === Infinity ? Infinity : this.total - this.fresh + this.later.length;
  }
}

/** How many words of each length are in the selected lists (for the length chart). */
export function lengthHistogram(c: PracticeConfig) {
  const counts = new Array(MAX_LETTERS + 1).fill(0) as number[];
  for (const t of c.tiers) for (const w of TIERS[t]) if (!w.charg) counts[w.word.length]++;
  return counts;
}

/** Seconds for a word of this many letters, at word number `n` (1-based) of a run. null = no timer. */
export function secondsFor(c: PracticeConfig, letters: number, n = 1): number | null {
  if (c.timer === 'off') return null;
  const t = c.timer === 'fixed' ? c.fixed : c.base + letters * c.perLetter;
  const f = c.speedUp ? Math.max(0.5, 1 - 0.02 * (n - 1)) : 1;
  return t * f;
}

/** Short timer label for record cards: "no timer", "10s", "6s+". */
export function timerShort(c: PracticeConfig) {
  if (c.timer === 'off') return 'no timer';
  if (c.timer === 'fixed') return `${trim(c.fixed)}s${c.speedUp ? '↓' : ''}`;
  return `${trim(c.base)}s+${c.speedUp ? '↓' : ''}`;
}

const trim = (n: number) => String(Math.round(n * 100) / 100);

/** A name that describes the setup: "EXT + MAST drill", "HARD, untimed", "Typing race · MAST". */
export function autoName(c: PracticeConfig, effect: EffectId): string {
  if (effect === 'speed-duel' && c.ability.on) {
    return `Typing race · ${c.ability.raceTier < 0 ? 'Climb' : DIFFICULTIES[c.ability.raceTier].label}`;
  }
  if (c.words.length) return `${c.words.length} hand-picked word${c.words.length === 1 ? '' : 's'}`;
  const t = sortedTiers(c);
  const lists = t.length === 5 ? 'All lists' : t.length >= 3 ? `${DIFFICULTIES[tierIdx(t[0])].label}–${DIFFICULTIES[tierIdx(t[t.length - 1])].label}` : t.map((x) => DIFFICULTIES[tierIdx(x)].label).join(' + ');
  if (c.timer === 'off') return `${lists}, untimed`;
  if (c.onMiss === 'sudden') return `${lists} · sudden death`;
  if (c.timer === 'formula' && c.base <= 3.5) return `${lists} sprint`;
  return `${lists} drill`;
}

/** One line for a record card: "20 words · 6s+ · 17/20". */
export function metaLine(r: PracticeRecord, effect: EffectId) {
  const c = r.config;
  if (effect === 'speed-duel' && c.ability.on) {
    return `Typing race · ${c.ability.raceStart} eraser${r.last ? ` · ${r.last.correct} words` : ''}`;
  }
  const words = c.batch < 0 ? `${poolWords(c).length} words` : c.batch ? `${c.batch} words` : 'Endless';
  const res = r.last ? `${r.last.correct}/${r.last.total}` : 'not played';
  return `${words} · ${timerShort(c)} · ${res}`;
}

/**
 * A rough level for the setup on the same scale as the difficulties (EZ 1 … MAST 16),
 * so players can see how close a drill is to the real thing.
 */
export function estimateLevel(c: PracticeConfig, effect: EffectId): number {
  const tiers = sortedTiers(c);
  if (effect === 'speed-duel' && c.ability.on) {
    const base = c.ability.raceTier < 0 ? 9 : DIFFICULTIES[c.ability.raceTier].level;
    const sp = { gentle: -2, normal: 0, fierce: 3 }[c.ability.raceStart];
    return Math.round(clamp(base + sp + (c.ability.raceSurge ? 1 : 0), 1, 18));
  }
  // the level of the words in the pool, on average
  const pool = poolWords(c);
  let lv = pool.length ? pool.reduce((sum, w) => sum + DIFFICULTIES[tierOfWord(w)].level, 0) / pool.length : DIFFICULTIES[tierIdx(tiers[0])].level;
  // timer against the hardest list's own timer, for a typical word of that list
  const top = DIFFICULTIES[pool.length ? Math.max(...pool.map(tierOfWord)) : tierIdx(tiers[tiers.length - 1])];
  const letters = Math.round(avgLen(c) || 8);
  const mine = secondsFor(c, letters, 6);
  const theirs = top.base + letters * top.perLetter;
  lv += mine === null ? -3 : clamp(Math.log2(theirs / Math.max(0.5, mine)) * 4, -4, 5);
  if (c.speedUp && c.timer !== 'off') lv += 1;
  lv += { full: -1.5, definition: -0.5, 'on-request': 0, none: 1 }[c.hint];
  lv += c.replays < 0 ? -0.5 : c.replays === 0 ? 0.5 : 0;
  lv += c.onMiss === 'sudden' ? 1.5 : c.onMiss === 'lives' ? 0.5 : 0;
  if (c.ability.on) lv += effect === 'fatal-edge' ? 1 : effect === 'none' ? 0 : -1;
  return Math.round(clamp(lv, 1, 18));
}

function avgLen(c: PracticeConfig) {
  const p = poolWords(c);
  return p.length ? p.reduce((s, w) => s + w.word.length, 0) / p.length : 0;
}

/** Rough length of a run, in minutes (for the Start button). */
export function estimateMinutes(c: PracticeConfig) {
  const n = c.batch < 0 ? poolWords(c).length : c.batch || 30;
  const letters = avgLen(c) || 8;
  const per = (secondsFor(c, letters) ?? letters * 0.9 + 4) * 0.7 + 3;
  return Math.max(1, Math.round((n * per) / 60));
}

/** A stable pseudo-random waveform for a record (its "signature" on the card). */
export function signature(id: string, bars = 28): number[] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const r = ((h >>> 0) % 1000) / 1000;
    const env = Math.sin((i / (bars - 1)) * Math.PI) * 0.7 + 0.3;
    out.push(0.15 + r * 0.85 * env);
  }
  return out;
}
