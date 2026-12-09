import { store, type Stats } from '../core/store';
import { PLAYABLE } from '../data/characters';
import { showAchievement } from '../ui/toast';

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  /** For progress bars: current / goal. Omit for one-off events. */
  goal?: number;
  progress?: (s: Stats) => number;
}

const c = (s: Stats, k: string) => s.counters[k] ?? 0;

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first-word', name: 'First Letters', desc: 'Spell your first word correctly.', goal: 1, progress: (s) => s.wordsCorrect },
  { id: 'streak-10', name: 'On a Roll', desc: 'Reach a 10-word streak.', goal: 10, progress: (s) => s.bestStreak },
  { id: 'streak-25', name: 'Unbroken', desc: 'Reach a 25-word streak.', goal: 25, progress: (s) => s.bestStreak },
  { id: 'centurion', name: 'Centurion', desc: 'Spell 100 words correctly.', goal: 100, progress: (s) => s.wordsCorrect },
  { id: 'lexicon', name: 'Living Lexicon', desc: 'Spell 1,000 words correctly.', goal: 1000, progress: (s) => s.wordsCorrect },
  { id: 'first-win', name: 'Last One Standing', desc: 'Win a match.', goal: 1, progress: (s) => s.wins },
  { id: 'master-win', name: 'Grand Master', desc: 'Win a match on MAST.', goal: 1, progress: (s) => s.byDifficulty.mast?.wins ?? 0 },
  { id: 'ascend', name: 'Ascension', desc: 'Reach Master-tier words in a match.', goal: 4, progress: (s) => s.highestTier },
  { id: 'flawless', name: 'Flawless', desc: 'Win a match without a single miss.' },
  { id: 'close-call', name: 'Close Call', desc: 'Spell a word with under one second left.' },
  { id: 'speed-duel', name: 'Fastest Fingers', desc: 'Win a Speed Typing duel.' },
  { id: 'frozen', name: 'The World', desc: 'Freeze the timer 10 times.', goal: 10, progress: (s) => c(s, 'freezes') },
  { id: 'survivor', name: 'Second Chance', desc: 'Survive a miss with an extra life.' },
  { id: 'lake', name: 'Lake Webster', desc: 'Spell the 45-letter lake word (Charg mode).' },
  { id: 'social', name: 'Social Bee', desc: 'Finish a multiplayer match.', goal: 1, progress: (s) => c(s, 'mpMatches') },
  { id: 'roster', name: 'Full Roster', desc: 'Play a match as every character.', goal: PLAYABLE.length, progress: (s) => PLAYABLE.filter((ch) => s.byCharacter[ch.id]?.matches).length },
];

/** Unlock anything whose goal has been reached, plus any event achievements passed in. */
export function checkAchievements(events: string[] = []) {
  const s = store.get().stats;
  const fresh: Achievement[] = [];
  for (const a of ACHIEVEMENTS) {
    if (s.achievements[a.id]) continue;
    const reached = a.goal && a.progress ? a.progress(s) >= a.goal : events.includes(a.id);
    if (reached) fresh.push(a);
  }
  if (!fresh.length) return;
  store.updateStats((st) => fresh.forEach((a) => (st.achievements[a.id] = Date.now())));
  fresh.forEach((a) => showAchievement(a.name, a.desc));
}
