import type { DifficultyId } from '../data/difficulties';
import type { GameMsg } from './protocol';

/**
 * Multiplayer rooms with one-time codes, over a WebSocket to the game server
 * (server/game-server.mjs, started by the launcher). The game screen only
 * talks to the `Room` interface.
 */

export interface RoomPlayer {
  id: string;
  name: string;
  characterId: string;
  isHost: boolean;
  isBot: boolean;
  isYou: boolean;
}

/** The host's match settings; every player uses them so timers and word lists match. */
export interface MatchConfig {
  difficulty: DifficultyId;
  progressive: boolean;
  speedRamp: 'gentle' | 'normal' | 'steep';
  roundsPerTier: number;
  charg: boolean;
  countdown: boolean;
}

export type BotsMode = 'off' | 'add' | 'auto';

type Handlers = {
  players: () => void;
  start: () => void;
  closed: (reason: string) => void;
  bots: () => void;
  left: (id: string) => void;
  game: (data: GameMsg, from: string) => void;
};

export interface Room {
  code: string;
  role: 'host' | 'guest';
  maxPlayers: number;
  players: RoomPlayer[];
  config: MatchConfig | null;
  /** What the server allows for bots: off, host can add, or they join on their own. */
  bots: BotsMode;
  you: string;
  on<E extends keyof Handlers>(event: E, fn: Handlers[E]): void;
  /** Host only: start the match (needs at least 2 players, bots count). */
  start(config: MatchConfig): void;
  addBot(): void;
  removeBot(id: string): void;
  /** Match messages: the host sends to everyone (or one player), players send to the host. */
  send(data: GameMsg, to?: string): void;
  leave(): void;
}

export const CODE_LENGTH = 6;

export function normalizeCode(s: string) {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

const wsURL = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

class NetRoom implements Room {
  code = '';
  role: 'host' | 'guest' = 'guest';
  maxPlayers = 5;
  players: RoomPlayer[] = [];
  config: MatchConfig | null = null;
  bots: BotsMode = 'off';
  you = '';
  private handlers: { [K in keyof Handlers]: Handlers[K][] } = { players: [], start: [], closed: [], bots: [], left: [], game: [] };
  private closedByMe = false;

  constructor(private ws: WebSocket) {
    ws.addEventListener('message', (e) => this.onMessage(JSON.parse(String(e.data))));
    ws.addEventListener('close', () => {
      if (!this.closedByMe) this.emit('closed', 'connection-lost');
    });
  }

  private mapPlayers(list: Array<Omit<RoomPlayer, 'isYou'>>) {
    this.players = list.map((p) => ({ ...p, isYou: p.id === this.you }));
  }

  /** First message after host/join. */
  init(m: { role: 'host' | 'guest'; you: string; code: string; maxPlayers: number; players: Array<Omit<RoomPlayer, 'isYou'>>; config: MatchConfig | null; bots: BotsMode }) {
    this.role = m.role;
    this.you = m.you;
    this.code = m.code;
    this.maxPlayers = m.maxPlayers;
    this.config = m.config;
    this.bots = m.bots;
    this.mapPlayers(m.players);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private onMessage(m: any) {
    switch (m.type) {
      case 'players':
        this.mapPlayers(m.players);
        this.emit('players');
        break;
      case 'start':
        this.mapPlayers(m.players);
        if (m.config) this.config = m.config;
        this.emit('start');
        break;
      case 'bots':
        this.bots = m.bots;
        this.emit('bots');
        break;
      case 'left':
        this.emit('left', m.id);
        break;
      case 'closed':
        this.closedByMe = true;
        this.emit('closed', m.reason);
        this.ws.close();
        break;
      case 'relay':
        this.emit('game', m.data, m.from);
        break;
    }
  }

  private emit<E extends keyof Handlers>(e: E, ...args: Parameters<Handlers[E]>) {
    (this.handlers[e] as Array<(...a: Parameters<Handlers[E]>) => void>).forEach((fn) => fn(...args));
  }

  on<E extends keyof Handlers>(event: E, fn: Handlers[E]) {
    this.handlers[event].push(fn);
  }

  private raw(m: object) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  start(config: MatchConfig) {
    if (this.role !== 'host' || this.players.length < 2) return;
    this.config = config;
    this.raw({ type: 'start', config });
  }
  addBot() {
    this.raw({ type: 'add-bot' });
  }
  removeBot(id: string) {
    this.raw({ type: 'remove-bot', id });
  }
  send(data: GameMsg, to?: string) {
    this.raw({ type: 'relay', to, data });
  }
  leave() {
    this.closedByMe = true;
    this.raw({ type: 'leave' });
    this.handlers = { players: [], start: [], closed: [], bots: [], left: [], game: [] };
    setTimeout(() => this.ws.close(), 50);
  }
}

function connect(first: object): Promise<NetRoom> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsURL());
    } catch {
      reject(new Error('Could not reach the game server.'));
      return;
    }
    const room = new NetRoom(ws);
    let settled = false;
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      ws.close();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('The game server did not answer. Is it running? Start it from the launcher.'), 8000);
    ws.addEventListener('open', () => ws.send(JSON.stringify(first)));
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      fail('No multiplayer server here. Start the game from the launcher (npm run launcher), then open its link.');
    });
    ws.addEventListener('message', (e) => {
      if (settled) return;
      const m = JSON.parse(String(e.data));
      if (m.type === 'room') {
        settled = true;
        clearTimeout(timer);
        room.init(m);
        resolve(room);
      } else if (m.type === 'error') {
        clearTimeout(timer);
        fail(m.message);
      }
    });
  });
}

export function createRoom(me: { name: string; characterId: string }, config: MatchConfig): Promise<Room> {
  return connect({ type: 'host', ...me, config });
}

export function joinRoom(code: string, me: { name: string; characterId: string }): Promise<Room> {
  if (normalizeCode(code).length !== CODE_LENGTH) return Promise.reject(new Error('That code is not complete.'));
  return connect({ type: 'join', code: normalizeCode(code), ...me });
}

/** The host's settings that every player in the room follows. */
export function configFrom(p: { difficulty: DifficultyId; settings: { progressive: boolean; speedRamp: MatchConfig['speedRamp']; roundsPerTier: number; charg: boolean; countdown: boolean } }): MatchConfig {
  const s = p.settings;
  return { difficulty: p.difficulty, progressive: s.progressive, speedRamp: s.speedRamp, roundsPerTier: s.roundsPerTier, charg: s.charg, countdown: s.countdown };
}
