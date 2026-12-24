import { TIER_IDS } from '../data/difficulties';
import { TIERS } from '../data/words';

/** Finding words in the word lists by search, filters, or a pasted list (used by the word picker). */

export interface BankWord {
  word: string;
  /** Index of its word list (0 = EZ … 4 = MAST). */
  tier: number;
  accept: string[];
  definition: string;
  /** The definition as plain lower-case words with a space in front, for matching the start of words. */
  text: string;
}

/** Lower-case letters and single spaces only ("1. Armour!" → "armour"). */
const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();

/** Every word that can be practiced, A to Z. */
export const BANK: BankWord[] = TIER_IDS.flatMap((id, tier) =>
  TIERS[id].filter((w) => !w.charg).map((w) => ({ word: w.word, tier, accept: w.accept, definition: w.definition, text: ` ${clean(w.definition)}` })),
).sort((a, b) => (a.word < b.word ? -1 : 1));

/** Any accepted spelling → the word as the lists have it ("armour" → "armor"). */
const BY_SPELLING = new Map<string, string>();
for (const b of BANK) for (const s of [b.word, ...b.accept]) if (!BY_SPELLING.has(s)) BY_SPELLING.set(s, b.word);

export interface WordFilter {
  /** Word lists to look in. Empty = all of them. */
  tiers: number[];
  /** Word length, in letters (inclusive). null = any. */
  len: [number, number] | null;
}

/** How well a word fits what was typed: 0 = exact, 1 = starts with it, 2 = contains it, 3 = in its meaning, -1 = no. */
function rank(b: BankWord, q: string) {
  const spellings = [b.word, ...b.accept];
  if (spellings.includes(q)) return 0;
  if (spellings.some((s) => s.startsWith(q))) return 1;
  if (spellings.some((s) => s.includes(q))) return 2;
  return q.length > 2 && b.text.includes(` ${q}`) ? 3 : -1;
}

/** Words that fit the search and the filters, best matches first. Commas search for several things at once. */
export function searchWords(query: string, f: WordFilter): BankWord[] {
  const pool = BANK.filter((b) => (!f.tiers.length || f.tiers.includes(b.tier)) && (!f.len || (b.word.length >= f.len[0] && b.word.length <= f.len[1])));
  const terms = query.split(/[,;]/).map(clean).filter(Boolean);
  if (!terms.length) return query.trim() ? [] : pool;
  const groups: BankWord[][] = [[], [], [], []];
  for (const b of pool) {
    const best = Math.min(...terms.map((q) => rank(b, q)).map((r) => (r < 0 ? 9 : r)));
    if (best < 9) groups[best].push(b);
  }
  return groups.flat();
}

export interface ParsedList {
  /** Words from the lists, in the order they were written. */
  found: string[];
  /** What isn't in the word lists. */
  missing: string[];
}

/**
 * Reads a pasted list: one word per line, or separated by commas, semicolons, tabs or spaces.
 * Numbers and bullets are ignored, and "word - what it means" lines count as just the word.
 */
export function parseWordList(text: string): ParsedList {
  const found = new Set<string>();
  const missing = new Set<string>();
  for (const line of text.split(/[\r\n]+/)) {
    const cells = line
      .split(/[,;|/\t:=()]|\s[-–—]+\s/)
      .map(clean)
      .filter(Boolean);
    if (!cells.length) continue;
    // "word - meaning", "word: meaning", "word (n.)": a word, then something that isn't one of ours
    const head = clean(/^(.*?)(?:\s[-–—]+\s|[:=(\t])/.exec(line)?.[1] ?? '');
    const defined = !!head && !head.includes(' ') && !cells.slice(1).some((c) => BY_SPELLING.has(c));
    for (const cell of defined ? [head] : cells) {
      const whole = BY_SPELLING.get(cell);
      if (whole) {
        found.add(whole);
        continue;
      }
      // several words with only spaces between them; a phrase we know nothing of is reported whole
      const parts = cell.split(' ');
      if (parts.some((p) => BY_SPELLING.has(p))) parts.forEach((p) => (BY_SPELLING.has(p) ? found.add(BY_SPELLING.get(p)!) : missing.add(p)));
      else missing.add(cell);
    }
  }
  return { found: [...found], missing: [...missing] };
}

/** Whether pasted text is a list of words, rather than one thing to search for. */
export function looksLikeList(text: string) {
  const t = text.trim();
  return /[\r\n,;\t]/.test(t) || (t.includes(' ') && parseWordList(t).found.length > 1);
}
