import raw from './words.json';
import type { Difficulty } from './difficulties';
import { shuffle } from '../core/dom';

export interface Word {
  word: string;
  definition: string;
  /** Path to a narrator recording in public/assets/voice. null = use text-to-speech. */
  audio: string | null;
}

export const WORDS: Word[] = raw as Word[];

/**
 * Deals words like a shuffled deck so the same word doesn't come up twice
 * until the whole pool has been used.
 */
export class WordDeck {
  private pool: Word[];
  private deck: Word[] = [];

  constructor(d: Difficulty) {
    const fit = WORDS.filter((w) => w.word.length >= d.minLen && w.word.length <= d.maxLen);
    this.pool = fit.length >= 12 ? fit : WORDS;
  }

  next(): Word {
    if (!this.deck.length) this.deck = shuffle(this.pool);
    return this.deck.pop()!;
  }
}
