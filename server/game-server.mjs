/**
 * Spelling Bee game server.
 *
 *  - Serves the built game (dist/) over HTTP.
 *  - Runs multiplayer rooms over a WebSocket at /ws:
 *      host  → creates a room and gets a one-time code
 *      join  → enters a room by code (before the match starts)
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

  // ---------- static files ----------
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, bots: botsMode, players: online, rooms: rooms.size }));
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
  });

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
    maxPlayers: MAX_PLAYERS,
    players: room.players.map(publicPlayer),
    config: room.config,
    bots: botsMode,
    started: room.started,
  });
  const send = (ws, msg) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };
  const toAll = (room, msg, except) => room.players.forEach((p) => p.ws !== except && send(p.ws, msg));
  const changed = () => events.emit('rooms');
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
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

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
          if (rooms.size >= MAX_ROOMS) return send(ws, { type: 'error', message: 'The server is full right now. Try again later.' });
          const r = {
            code: makeCode(),
            players: [],
            started: false,
            timers: [],
            config: m.config ?? null,
          };
          r.players.push({ id: ws.id, name: clean(m.name, 24) || 'Player', characterId: clean(m.characterId, 32), isHost: true, isBot: false, ws });
          rooms.set(r.code, r);
          ws.room = r;
          log(`${r.players[0].name} hosts room ${r.code}`);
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
          r.players.push({ id: ws.id, name: clean(m.name, 24) || 'Player', characterId: clean(m.characterId, 32), isHost: false, isBot: false, ws });
          ws.room = r;
          log(`${clean(m.name, 24)} joined room ${r.code}`);
          send(ws, { type: 'room', role: 'guest', you: ws.id, ...roomInfo(r) });
          announcePlayers(r);
          return;
        }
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
        for (const r of [...rooms.values()]) closeRoom(r, 'server-stopped');
        wss.clients.forEach((ws) => ws.terminate());
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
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
