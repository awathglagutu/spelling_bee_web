/**
 * Placeholder opponent behaviour so the match screen can be tried out.
 * Bots will be designed properly later; this just types the word with
 * an occasional mistake.
 */
export function botAttempt(word: string, missChance: number): string {
  if (Math.random() >= missChance) return word;
  const w = word.split('');
  const i = Math.max(1, Math.floor(Math.random() * (w.length - 1)));
  switch (Math.floor(Math.random() * 4)) {
    case 0: // swap two letters
      [w[i], w[i - 1]] = [w[i - 1], w[i]];
      break;
    case 1: // drop a letter
      w.splice(i, 1);
      break;
    case 2: // double a letter
      w.splice(i, 0, w[i]);
      break;
    default: {
      // wrong vowel
      const vowels = 'aeiou';
      const vi = w.findIndex((ch, k) => k >= i && vowels.includes(ch));
      const k = vi >= 0 ? vi : i;
      w[k] = vowels.replace(w[k], '')[Math.floor(Math.random() * 4)] ?? 'e';
    }
  }
  const out = w.join('');
  return out === word ? word + 'e' : out;
}

/** Delay before a bot starts typing, and between letters. */
export const botTiming = {
  think: () => 700 + Math.random() * 900,
  letter: () => 95 + Math.random() * 120,
};
