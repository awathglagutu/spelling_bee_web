/**
 * Spelling Bee game server.
 *
 *  - Serves the built game (dist/) over HTTP.
 *  - Runs multiplayer rooms over a WebSocket at /ws:
 *      host  → creates a room and gets a one-time code
 *      join  → enters a room by code (before the match starts)
 *      watch → receives the live list of public rooms (the Browse rooms screen)
 *      quick → joins the best open public room that fits the player's filters
 *      set-room → host changes the room's name, public/private or match settings while waiting
 *      start → host starts the match (needs 2+ players, bots count)
 *      relay → passes match messages between the host and the other players.
 *    The host's game runs the match (turns, words, abilities, bots); everyone
 *    else's game follows the host's messages. The server only keeps rooms and
 *    relays, so it never needs to know the game rules.
 *
 * Run it on its own with `npm run serve`, or from the launcher (`npm run launcher`).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O/0, I/1
const CODE_LENGTH = 6;
const MAX_PLAYERS = 5;
const MAX_ROOMS = 200;
const NAME_MAX = 28;
const TIER_IDS = ['ez', 'norm', 'hard', 'ext', 'mast'];
const BOT_NAMES = ['Mika', 'Jun', 'Aria', 'Theo', 'Lina', 'Hana', 'Zed', 'Iris', 'Kai', 'Noor'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

const rid = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 9)}`;
const clean = (s, max) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, max);

/** Playable characters, for bots (read fresh so studio edits show up). */
function playableIds() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/characters.json'), 'utf8'));
    const ids = data.characters.filter((c) => !c.locked).map((c) => c.id);
    return ids.length ? ids : ['rin'];
  } catch {
    return ['rin'];
  }
}

/**
 * @param {{ port?: number, host?: string, distDir?: string, bots?: 'off'|'add'|'auto', log?: (msg: string) => void }} opts
 */
export function createGameServer(opts = {}) {
  const port = opts.port ?? 8787;
  const distDir = opts.distDir ?? path.join(ROOT, 'dist');
  const log = opts.log ?? ((m) => console.log(`[game] ${m}`));
  const events = new EventEmitter();
  let botsMode = opts.bots ?? 'add';

  /** @type {Map<string, any>} code -> room */
  const rooms = new Map();
  let online = 0;

  /** The address friends use (temporary tunnel link or your own domain), set by the launcher. */
  let publicUrl = '';

  // ---------- static files ----------
  const handle = (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, bots: botsMode, players: online, rooms: rooms.size, publicUrl }));
      return;
    }
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = path.normalize(path.join(distDir, rel));
    if (!file.startsWith(distDir)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(file, (err, st) => {
      if (!err && st.isDirectory()) file = path.join(file, 'index.html');
      else if (err || !st.isFile()) {
        // unknown paths (and the studio page, which only exists in dev) fall back to the game
        if (path.extname(rel) && !rel.endsWith('.html')) {
          res.writeHead(404).end('Not found');
          return;
        }
        file = path.join(distDir, 'index.html');
      }
      fs.stat(file, (err2, st2) => {
        if (err2) {
          res.writeHead(503, { 'Content-Type': 'text/plain' }).end('The game has not been built yet. Use the launcher (or run npm run build).');
          return;
        }
        const ext = path.extname(file).toLowerCase();
        const hashed = file.includes(`${path.sep}assets${path.sep}`); // names carry a content hash
        // let browsers keep files and cheaply check whether they changed (304 = "you already have it")
        const etag = `W/"${st2.size.toString(36)}-${Math.floor(st2.mtimeMs).toString(36)}"`;
        const lastMod = new Date(Math.floor(st2.mtimeMs / 1000) * 1000).toUTCString();
        const headers = {
          'Content-Type': TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=300, must-revalidate',
          ETag: etag,
          'Last-Modified': lastMod,
          'Accept-Ranges': 'bytes',
        };
        const inm = req.headers['if-none-match'];
        const ims = req.headers['if-modified-since'];
        if ((inm && inm === etag) || (!inm && ims && Date.parse(ims) >= Date.parse(lastMod))) {
          res.writeHead(304, headers);
          res.end();
          return;
        }
        // byte ranges: browsers ask for parts of music files
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        if (range && (range[1] || range[2])) {
          let start = range[1] ? Number(range[1]) : st2.size - Number(range[2]);
          let end = range[1] && range[2] ? Number(range[2]) : st2.size - 1;
          start = Math.max(0, start);
          end = Math.min(st2.size - 1, end);
          if (start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${st2.size}` });
            res.end();
            return;
          }
          res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st2.size}`, 'Content-Length': end - start + 1 });
          if (req.method === 'HEAD') return res.end();
          fs.createReadStream(file, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, { ...headers, 'Content-Length': st2.size });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).pipe(res);
      });
    });
  };
  const server = http.createServer(handle);

  // ---------- rooms ----------
  const makeCode = () => {
    for (;;) {
      const c = Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
      if (!rooms.has(c)) return c;
    }
  };
  const publicPlayer = (p) => ({ id: p.id, name: p.name, characterId: p.characterId, isHost: p.isHost, isBot: p.isBot });
  const roomInfo = (room) => ({
    code: room.code,
    name: room.name,
    public: room.public,
    maxPlayers: MAX_PLAYERS,
    players: room.players.map(publicPlayer),
    config: room.config,
    bots: botsMode,
    started: room.started,
  });
  /** One line of the Browse rooms list (public rooms only). */
  const summary = (room) => {
    const host = room.players.find((p) => p.isHost);
    return {
      code: room.code,
      name: room.name,
      host: { name: host?.name ?? 'Player', characterId: host?.characterId ?? '' },
      players: room.players.length,
      bots: room.players.filter((p) => p.isBot).length,
      maxPlayers: MAX_PLAYERS,
      difficulty: room.config?.difficulty ?? 'norm',
      progressive: room.config?.progressive ?? true,
      started: room.started,
      created: room.created,
    };
  };
  /** Does a room fit the player's Browse filters? (the same rules as the list on screen) */
  const fits = (room, f = {}) => {
    const tiers = Array.isArray(f.tiers) && f.tiers.length ? f.tiers : TIER_IDS;
    const n = room.players.length;
    if (!tiers.includes(room.config?.difficulty ?? 'norm')) return false;
    if (f.prog === 'on' && room.config?.progressive === false) return false;
    if (f.prog === 'off' && room.config?.progressive !== false) return false;
    if (f.players === 'few' && n > 2) return false;
    if (f.players === 'many' && n < 3) return false;
    if (f.noBots && room.players.some((p) => p.isBot)) return false;
    return true;
  };
  const cleanConfig = (c) => (c && typeof c === 'object' && !Array.isArray(c) && TIER_IDS.includes(c.difficulty) ? c : null);
  const send = (ws, msg) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };
  const toAll = (room, msg, except) => room.players.forEach((p) => p.ws !== except && send(p.ws, msg));
  /** Sockets on the Browse rooms screen: they get the public list whenever it changes. */
  const watchers = new Set();
  let listTimer = null;
  const roomList = () => [...rooms.values()].filter((r) => r.public).map(summary);
  const sendList = (ws) => send(ws, { type: 'rooms', rooms: roomList(), online });
  const changed = () => {
    events.emit('rooms');
    if (listTimer || !watchers.size) return;
    // a burst of changes (a bot joining, the host editing settings) goes out as one update
    listTimer = setTimeout(() => {
      listTimer = null;
      watchers.forEach(sendList);
    }, 150);
  };
  const announcePlayers = (room) => {
    toAll(room, { type: 'players', players: room.players.map(publicPlayer) });
    changed();
  };

  const addBot = (room) => {
    if (room.started || room.players.length >= MAX_PLAYERS) return false;
    const used = new Set(room.players.map((p) => p.name));
    const name = BOT_NAMES.filter((n) => !used.has(n))[Math.floor(Math.random() * 4)] ?? BOT_NAMES.find((n) => !used.has(n)) ?? 'Bot';
    const ids = playableIds();
    room.players.push({ id: rid('b_'), name, characterId: ids[Math.floor(Math.random() * ids.length)], isHost: false, isBot: true, ws: null });
    announcePlayers(room);
    return true;
  };

  const closeRoom = (room, reason) => {
    room.timers.forEach(clearTimeout);
    toAll(room, { type: 'closed', reason });
    rooms.delete(room.code);
    log(`room ${room.code} closed (${reason})`);
    changed();
  };

  const leave = (ws) => {
    const room = ws.room;
    if (!room) return;
    ws.room = null;
    const me = room.players.find((p) => p.ws === ws);
    if (!me) return;
    if (me.isHost) {
      room.players = room.players.filter((p) => p !== me);
      closeRoom(room, 'host-left');
      return;
    }
    room.players = room.players.filter((p) => p !== me);
    log(`${me.name} left room ${room.code}`);
    if (room.started) {
      const host = room.players.find((p) => p.isHost);
      send(host?.ws, { type: 'left', id: me.id });
    }
    if (!room.players.some((p) => !p.isBot)) closeRoom(room, 'empty');
    else announcePlayers(room);
  };

  // ---------- websocket ----------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const upgrade = (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', upgrade);

  /** Extra ports serving the same game and rooms (e.g. the one a Cloudflare route points to). */
  const extra = new Map();

  /** Seat a player in a room (by code or by Quick Join). */
  const enter = (ws, r, m) => {
    watchers.delete(ws);
    r.players.push({ id: ws.id, name: clean(m.name, 24) || 'Player', characterId: clean(m.characterId, 32), isHost: false, isBot: false, ws });
    ws.room = r;
    log(`${clean(m.name, 24)} joined room ${r.code}`);
    send(ws, { type: 'room', role: 'guest', you: ws.id, ...roomInfo(r) });
    announcePlayers(r);
  };

  wss.on('connection', (ws) => {
    online++;
    changed();
    ws.id = rid('p_');
    ws.room = null;
    ws.isAlive = true;
    ws.msgs = 0;
    ws.on('pong', () => (ws.isAlive = true));

    ws.on('message', (buf) => {
      if (++ws.msgs > 400) return; // flood guard (reset every second)
      let m;
      try {
        m = JSON.parse(String(buf));
      } catch {
        return;
      }
      const room = ws.room;
      const me = room?.players.find((p) => p.ws === ws);
      switch (m.type) {
        case 'host': {
          if (room) leave(ws);
          watchers.delete(ws);
          if (rooms.size >= MAX_ROOMS) return send(ws, { type: 'error', message: 'The server is full right now. Try again later.' });
          const hostName = clean(m.name, 24) || 'Player';
          const r = {
            code: makeCode(),
            name: clean(m.roomName, NAME_MAX) || `${hostName}'s room`,
            public: m.public !== false,
            created: Date.now(),
            players: [],
            started: false,
            timers: [],
            config: cleanConfig(m.config),
          };
          r.players.push({ id: ws.id, name: hostName, characterId: clean(m.characterId, 32), isHost: true, isBot: false, ws });
          rooms.set(r.code, r);
          ws.room = r;
          log(`${r.players[0].name} hosts ${r.public ? 'public' : 'private'} room ${r.code}`);
          send(ws, { type: 'room', role: 'host', you: ws.id, ...roomInfo(r) });
          changed();
          if (botsMode === 'auto') {
            r.timers.push(setTimeout(() => rooms.has(r.code) && addBot(r), 3200));
            r.timers.push(setTimeout(() => rooms.has(r.code) && addBot(r), 9000));
          }
          return;
        }
        case 'join': {
          if (room) leave(ws);
          const code = clean(m.code, CODE_LENGTH).toUpperCase();
          const r = rooms.get(code);
          if (!r) return send(ws, { type: 'error', message: 'No room with that code. Check it with the host.' });
          if (r.started) return send(ws, { type: 'error', message: 'That match has already started.' });
          if (r.players.length >= MAX_PLAYERS) return send(ws, { type: 'error', message: 'That room is full.' });
          enter(ws, r, m);
          return;
        }
        case 'quick': {
          if (room) leave(ws);
          // fullest room first (its match starts sooner), then the one waiting longest
          const pick = [...rooms.values()]
            .filter((r) => r.public && !r.started && r.players.length < MAX_PLAYERS && fits(r, m.filters))
            .sort((a, b) => b.players.length - a.players.length || a.created - b.created)[0];
          if (!pick) return send(ws, { type: 'error', code: 'no-room', message: 'No open room fits your filters right now.' });
          enter(ws, pick, m);
          return;
        }
        case 'set-room': {
          if (!me?.isHost || room.started) return;
          if (typeof m.public === 'boolean') room.public = m.public;
          if (typeof m.name === 'string') room.name = clean(m.name, NAME_MAX) || `${me.name}'s room`;
          const c = cleanConfig(m.config);
          if (c) room.config = c;
          toAll(room, { type: 'room-update', name: room.name, public: room.public, config: room.config });
          changed();
          return;
        }
        case 'watch':
          watchers.add(ws);
          sendList(ws);
          return;
        case 'unwatch':
          watchers.delete(ws);
          return;
        case 'add-bot':
          if (me?.isHost && botsMode !== 'off') addBot(room);
          return;
        case 'remove-bot':
          if (me?.isHost && !room.started) {
            const before = room.players.length;
            room.players = room.players.filter((p) => !(p.isBot && p.id === m.id));
            if (room.players.length !== before) announcePlayers(room);
          }
          return;
        case 'start':
          if (!me?.isHost || room.started || room.players.length < 2) return;
          room.started = true;
          room.timers.forEach(clearTimeout);
          if (m.config) room.config = m.config;
          log(`room ${room.code} started with ${room.players.length} players`);
          toAll(room, { type: 'start', players: room.players.map(publicPlayer), config: room.config });
          changed();
          return;
        case 'relay': {
          if (!me || !room.started) return;
          const msg = { type: 'relay', from: me.id, data: m.data };
          if (me.isHost) {
            if (m.to && m.to !== 'all') send(room.players.find((p) => p.id === m.to)?.ws, msg);
            else toAll(room, msg, ws);
          } else send(room.players.find((p) => p.isHost)?.ws, msg);
          return;
        }
        case 'leave':
          leave(ws);
          return;
      }
    });

    ws.on('close', () => {
      online--;
      watchers.delete(ws);
      leave(ws);
      changed();
    });
  });

  // keep connections alive through proxies/tunnels and drop dead ones; reset flood counters
  const beat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 25000);
  const flood = setInterval(() => wss.clients.forEach((ws) => (ws.msgs = 0)), 1000);

  return {
    events,
    /** Start listening. Resolves once the port is open. */
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, opts.host ?? '0.0.0.0', () => {
          server.off('error', reject);
          log(`listening on http://localhost:${port}`);
          resolve(port);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        clearInterval(beat);
        clearInterval(flood);
        clearTimeout(listTimer);
        for (const r of [...rooms.values()]) closeRoom(r, 'server-stopped');
        wss.clients.forEach((ws) => ws.terminate());
        for (const list of extra.values())
          for (const s of list) {
            s.close();
            s.closeAllConnections?.();
          }
        extra.clear();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
    /**
     * Also answer on another port: same game, same rooms. Used for a custom domain whose Cloudflare
     * route points at a fixed local port. Only this computer can reach it by default (cloudflared runs here).
     */
    listenAlso: async (p) => {
      if (p === port || extra.has(p)) return p;
      // both loopback addresses: "localhost" can mean 127.0.0.1 or ::1 (often ::1 on Windows),
      // and cloudflared must find the game whichever one it tries
      const open = (host) =>
        new Promise((resolve, reject) => {
          const s = http.createServer(handle);
          s.on('upgrade', upgrade);
          s.once('error', reject);
          s.listen({ port: p, host, ipv6Only: host === '::1' }, () => {
            s.off('error', reject);
            resolve(s);
          });
        });
      const list = [await open('127.0.0.1')];
      try {
        list.push(await open('::1'));
      } catch (e) {
        if (e.code === 'EADDRINUSE') {
          list[0].close();
          throw e; // something else holds localhost:<port> over IPv6 (e.g. "npm run dev")
        }
        // no IPv6 on this computer: 127.0.0.1 is enough
      }
      extra.set(p, list);
      log(`also listening on http://localhost:${p}`);
      return p;
    },
    /** Stop answering on an extra port. */
    unlisten(p) {
      const list = extra.get(p);
      if (!list) return;
      extra.delete(p);
      for (const s of list) {
        s.close();
        s.closeAllConnections?.();
      }
    },
    /** Tell the game which address friends should open (shown in the room lobby). */
    setPublicUrl(u) {
      publicUrl = u || '';
    },
    setBots(mode) {
      botsMode = mode;
      for (const r of rooms.values()) toAll(r, { type: 'bots', bots: mode });
      changed();
    },
    get bots() {
      return botsMode;
    },
    rooms: () =>
      [...rooms.values()].map((r) => ({
        code: r.code,
        name: r.name,
        public: r.public,
        started: r.started,
        players: r.players.map((p) => ({ name: p.name, characterId: p.characterId, isHost: p.isHost, isBot: p.isBot })),
      })),
    online: () => online,
    port,
  };
}

// `node server/game-server.mjs` runs the server on its own
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8787;
  const bots = ['off', 'add', 'auto'].includes(process.env.BOTS) ? process.env.BOTS : 'add';
  const gs = createGameServer({ port, bots });
  gs.listen().catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : e);
    process.exit(1);
  });
}
