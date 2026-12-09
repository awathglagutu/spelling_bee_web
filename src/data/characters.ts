import raw from './characters.json';
import { normalizeCharacter, type Character } from './character-schema';

/**
 * All characters come from characters.json — edit that file, or use the
 * character studio at /studio.html while `npm run dev` is running.
 */
export type { Character } from './character-schema';

export const CHARACTERS: Character[] = (raw as { characters: Array<Partial<Character> & { id: string }> }).characters.map(
  normalizeCharacter,
);

export const PLAYABLE = CHARACTERS.filter((c) => !c.locked);

export const characterById = (id: string) =>
  CHARACTERS.find((c) => c.id === id && !c.locked) ?? PLAYABLE[0];
