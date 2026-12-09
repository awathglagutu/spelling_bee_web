import { pick } from '../core/dom';
import { PLAYABLE } from '../data/characters';

/**
 * Multiplayer rooms with one-time codes.
 *
 * There is no server yet, so this file simulates one: when you host, a test
 * player "joins" after a few seconds; when you join, a simulated host starts
 * the match shortly after. The game screen only talks to the `Room`
 * interface, so a real WebSocket version can replace `createRoom`/`joinRoom`
 * later without touching the UI.
 */

export interface RoomPlayer {
  id: string;
  name: string;
  characterId: string;
  isHost: boolean;
  isYou: boolean;
}

export type RoomEvent = 'players' | 'start' | 'closed';

export interface Room {
  code: string;
  role: 'host' | 'guest';
  maxPlayers: number;
  players: RoomPlayer[];
  on(event: RoomEvent, fn: () => void): void;
  /** Host only: start the match (needs at least 2 players). */
  start(): void;
  leave(): void;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O/0, I/1
export const CODE_LENGTH = 6;

export function makeCode() {
  return Array.from({ length: CODE_LENGTH }, () => pick(CODE_CHARS.split(''))).join('');
}

export function normalizeCode(s: string) {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

const FAKE_NAMES = ['Mika', 'Jun', 'Aria', 'Theo', 'Lina', 'Hana', 'Zed', 'Iris'];

class MockRoom implements Room {
  players: RoomPlayer[] = [];
  maxPlayers = 5;
  private handlers: Record<RoomEvent, Array<() => void>> = { players: [], start: [], closed: [] };
  private timers: number[] = [];

  constructor(
    public code: string,
    public role: 'host' | 'guest',
    me: { name: string; characterId: string },
  ) {
    const meP: RoomPlayer = { id: 'me', name: me.name, characterId: me.characterId, isHost: role === 'host', isYou: true };
    if (role === 'host') {
      this.players = [meP];
      // Simulated players joining your room
      this.later(3200, () => this.addFake());
      this.later(9000, () => this.addFake());
    } else {
      this.players.push(this.fake(true));
      this.players.push(this.fake(false));
      this.players.push(meP);
      // Simulated host starts the match
      this.later(6500, () => this.emit('start'));
    }
  }

  private fake(isHost: boolean): RoomPlayer {
    const used = new Set(this.players.map((p) => p.name));
    const name = FAKE_NAMES.find((n) => !used.has(n) && Math.random() > 0.3) ?? FAKE_NAMES.find((n) => !used.has(n))!;
    return { id: `p${Math.random().toString(36).slice(2, 7)}`, name, characterId: pick(PLAYABLE).id, isHost, isYou: false };
  }

  private addFake() {
    if (this.players.length >= this.maxPlayers) return;
    this.players.push(this.fake(false));
    this.emit('players');
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private emit(e: RoomEvent) {
    this.handlers[e].forEach((fn) => fn());
  }

  on(event: RoomEvent, fn: () => void) {
    this.handlers[event].push(fn);
  }

  start() {
    if (this.role !== 'host' || this.players.length < 2) return;
    this.timers.forEach(clearTimeout);
    this.emit('start');
  }

  leave() {
    this.timers.forEach(clearTimeout);
    this.handlers = { players: [], start: [], closed: [] };
  }
}

export function createRoom(me: { name: string; characterId: string }): Room {
  return new MockRoom(makeCode(), 'host', me);
}

export async function joinRoom(code: string, me: { name: string; characterId: string }): Promise<Room> {
  await new Promise((r) => setTimeout(r, 1100));
  if (normalizeCode(code).length !== CODE_LENGTH) throw new Error('That code is not complete.');
  return new MockRoom(normalizeCode(code), 'guest', me);
}
