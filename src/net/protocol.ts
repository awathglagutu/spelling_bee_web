import type { Word } from '../data/words';

/**
 * Match messages relayed by the game server.
 *
 * The host's game runs the match and tells everyone what happens (HostMsg).
 * The other players only send what they do on their own turn (PlayerMsg).
 * Seat ids are the room's player ids, the same on every screen.
 */

export type Reason = 'submit' | 'timeout' | 'fatal';

export type HostMsg =
  | { t: 'countdown' }
  | { t: 'turn'; seat: string; word: Word; round: number; tier: number; seconds: number }
  | { t: 'typed'; seat: string; text: string }
  | { t: 'outcome'; seat: string; word: Word; attempt: string; reason: Reason; correct: boolean }
  | { t: 'round'; round: number; tier: number }
  | { t: 'mark'; holder: string; pool: string[]; start: number; steps: number; target: string }
  | { t: 'mark-clear' }
  | { t: 'freeze'; seat: string; seconds: number }
  | { t: 'callout'; seat: string; text: string; burst?: boolean }
  /** soft: a racer is on a touch screen, so the eraser is gentler (game/race.ts → touchTune) */
  | { t: 'race-start'; holder: string; racers: string[]; words: string[]; tiers: number[]; soft?: boolean }
  | { t: 'race-pos'; pos: Record<string, [number, number]> }
  | { t: 'race-hit'; seat: string; survives: boolean; progress: number }
  | { t: 'race-end'; loser: string; why: 'caught' | 'fatal'; scores: Record<string, number> }
  | { t: 'left'; seat: string }
  | { t: 'end'; winner: string | null };

export type PlayerMsg =
  | { t: 'p-typed'; text: string }
  | { t: 'p-done'; attempt: string; reason: Reason; left: number }
  | { t: 'p-ability' }
  | { t: 'p-fx'; text: string }
  /** Sent when the match starts by a player on a touch screen (gets a little more time per word). */
  | { t: 'p-touch' }
  | { t: 'p-race-pos'; progress: number; wi: number }
  | { t: 'p-race-hit'; why: 'caught' | 'fatal' };

export type GameMsg = HostMsg | PlayerMsg;
