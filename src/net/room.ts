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
  /** The host changed the room's name, public/private or match settings (before the match). */
  settings: () => void;
  start: () => void;
  closed: (reason: string) => void;
  bots: () => void;
  left: (id: string) => void;
  game: (data: GameMsg, from: string) => void;
};

export interface Room {
  code: string;
  /** Shown in Browse rooms ("momo's room" unless the host renames it). */
  name: string;
  /** Public rooms are listed in Browse rooms; private ones are joined only with the code. */
  isPublic: boolean;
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
  /** Host only, before the match: change the name, public/private, or the match settings. */
  update(patch: { name?: string; isPublic?: boolean; config?: MatchConfig }): void;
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
  name = '';
  isPublic = true;
  role: 'host' | 'guest' = 'guest';
  maxPlayers = 5;
  players: RoomPlayer[] = [];
  config: MatchConfig | null = null;
  bots: BotsMode = 'off';
  you = '';
  private handlers: { [K in keyof Handlers]: Handlers[K][] } = { players: [], settings: [], start: [], closed: [], bots: [], left: [], game: [] };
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
  init(m: { role: 'host' | 'guest'; you: string; code: string; name?: string; public?: boolean; maxPlayers: number; players: Array<Omit<RoomPlayer, 'isYou'>>; config: MatchConfig | null; bots: BotsMode }) {
    this.role = m.role;
    this.you = m.you;
    this.code = m.code;
    this.name = m.name ?? '';
    this.isPublic = m.public !== false;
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
      case 'room-update':
        this.name = m.name ?? this.name;
        this.isPublic = m.public !== false;
        if (m.config) this.config = m.config;
        this.emit('settings');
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
  update(patch: { name?: string; isPublic?: boolean; config?: MatchConfig }) {
    if (this.role !== 'host') return;
    if (patch.name !== undefined) this.name = patch.name;
    if (patch.isPublic !== undefined) this.isPublic = patch.isPublic;
    if (patch.config) this.config = patch.config;
    this.raw({ type: 'set-room', name: patch.name, public: patch.isPublic, config: patch.config });
  }
  send(data: GameMsg, to?: string) {
    this.raw({ type: 'relay', to, data });
  }
  leave() {
    this.closedByMe = true;
    this.raw({ type: 'leave' });
    this.handlers = { players: [], settings: [], start: [], closed: [], bots: [], left: [], game: [] };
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
    const fail = (msg: string, code?: string) => {
      if (settled) return;
      settled = true;
      ws.close();
      reject(Object.assign(new Error(msg), { code }));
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
        fail(m.message, m.code);
      }
    });
  });
}

export function createRoom(me: { name: string; characterId: string }, config: MatchConfig, opts: { isPublic?: boolean } = {}): Promise<Room> {
  return connect({ type: 'host', ...me, config, public: opts.isPublic !== false });
}

// ---------- Browse rooms ----------

/** One public room in the Browse rooms list. */
export interface RoomSummary {
  code: string;
  name: string;
  host: { name: string; characterId: string };
  players: number;
  bots: number;
  maxPlayers: number;
  difficulty: DifficultyId;
  progressive: boolean;
  started: boolean;
  created: number;
}

/** What Browse rooms filters by. Quick Join uses the same rules (on the server). */
export interface RoomFilters {
  /** Difficulties to show; empty = all. */
  tiers: DifficultyId[];
  prog: 'any' | 'on' | 'off';
  /** Players already in the room: any, 1–2, or 3–4. */
  players: 'any' | 'few' | 'many';
  noBots: boolean;
  /** Also list rooms whose match has started (they can't be joined). */
  showStarted: boolean;
}

export const DEFAULT_FILTERS: RoomFilters = { tiers: [], prog: 'any', players: 'any', noBots: false, showStarted: false };

export function roomFits(r: RoomSummary, f: RoomFilters) {
  if (f.tiers.length && !f.tiers.includes(r.difficulty)) return false;
  if (f.prog === 'on' && !r.progressive) return false;
  if (f.prog === 'off' && r.progressive) return false;
  if (f.players === 'few' && r.players > 2) return false;
  if (f.players === 'many' && r.players < 3) return false;
  if (f.noBots && r.bots > 0) return false;
  if (r.started && !f.showStarted) return false;
  return true;
}

export type WatchState = 'connecting' | 'live' | 'offline';

/**
 * Keep a live list of public rooms. The server sends the whole list again whenever a room opens,
 * fills, changes or closes. Reconnects on its own if the connection drops.
 */
export function watchRooms(onList: (rooms: RoomSummary[], online: number) => void, onState: (s: WatchState) => void) {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry = 0;
  let timer = 0;
  const open = () => {
    if (stopped) return;
    onState('connecting');
    try {
      ws = new WebSocket(wsURL());
    } catch {
      onState('offline');
      return;
    }
    ws.addEventListener('open', () => ws!.send(JSON.stringify({ type: 'watch' })));
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type !== 'rooms') return;
      retry = 0;
      onState('live');
      onList(m.rooms, m.online ?? 0);
    });
    ws.addEventListener('close', () => {
      if (stopped) return;
      onState('offline');
      timer = window.setTimeout(open, Math.min(8000, 1000 * 2 ** retry++));
    });
  };
  open();
  return {
    /** Ask for the list again now (reconnects if needed). */
    refresh() {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'watch' }));
      else {
        clearTimeout(timer);
        retry = 0;
        open();
      }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}

/** Join the best open public room that fits the filters (fullest first). Rejects with code 'no-room' if none. */
export function quickJoin(me: { name: string; characterId: string }, filters: RoomFilters): Promise<Room> {
  return connect({ type: 'quick', ...me, filters });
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
