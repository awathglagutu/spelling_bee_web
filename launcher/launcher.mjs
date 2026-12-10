/**
 * Spelling Bee launcher: one window to run everything.
 *
 *   npm run launcher      (or double-click Launcher.bat on Windows)
 *
 * Opens http://localhost:7777 (only reachable from this computer) where you can:
 *  - Start / Stop: builds the game if it changed, runs the game server on port 8787 and,
 *    if online sharing is on, a Cloudflare quick tunnel that gives you a public link
 *  - copy or open that link, open the game, open the character studio
 *  - choose how bots work in multiplayer rooms, and watch rooms and players live
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../server/game-server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT); // vite and the studio work from the project folder
const UI_DIR = path.join(ROOT, 'launcher/ui');
const SETTINGS_FILE = path.join(ROOT, 'launcher/settings.json');
const UI_PORT = Number(process.env.LAUNCHER_PORT) || 7777;
const GAME_PORT = Number(process.env.PORT) || 8787;
const DIST = path.join(ROOT, 'dist');

// ---------- settings (remembered between runs) ----------
const DEFAULTS = { bots: 'add', share: true, autoStart: false };
let settings = { ...DEFAULTS };
try {
  settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
} catch {}
const saveSettings = () => fs.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2), () => {});

// ---------- state + live updates ----------
const state = {
  phase: 'stopped', // stopped | starting | running | stopping
  step: '',
  build: { status: 'idle', at: 0, stale: true, error: '' },
  server: { status: 'off', port: GAME_PORT, error: '' },
  tunnel: { status: 'off', url: '', error: '' },
  studio: { status: 'off', url: '', error: '' },
  settings,
  rooms: [],
  online: 0,
  local: `http://localhost:${GAME_PORT}`,
  lan: [],
};
const logs = [];
const clients = new Set();
const push = (msg) => {
  const data = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of clients) res.write(data);
};
let pushTimer = null;
const changed = () => {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    push({ type: 'state', state });
  }, 40);
};
const log = (src, msg) => {
  for (const line of String(msg).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = { t: Date.now(), src, msg: line.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 400) };
    logs.push(entry);
    if (logs.length > 400) logs.shift();
    push({ type: 'log', entry });
    console.log(`[${src}] ${entry.msg}`);
  }
};

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${GAME_PORT}`);
    }
  }
  return out;
}

// ---------- build ----------
function newestMtime(p) {
  let newest = 0;
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'characters.backup.json') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else newest = Math.max(newest, fs.statSync(full).mtimeMs);
    }
  };
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) walk(p);
  else if (fs.existsSync(p)) newest = fs.statSync(p).mtimeMs;
  return newest;
}
function checkStale() {
  let built = 0;
  try {
    built = fs.statSync(path.join(DIST, 'index.html')).mtimeMs;
  } catch {}
  const src = Math.max(...['src', 'public', 'index.html', 'vite.config.ts'].map((p) => newestMtime(path.join(ROOT, p))));
  const stale = !built || src > built;
  if (stale !== state.build.stale || built !== state.build.at) {
    state.build.stale = stale;
    state.build.at = built;
    changed();
  }
  return stale;
}

let vite = null;
const loadVite = async () => (vite ??= await import('vite'));
function viteLogger(src) {
  const warned = new Set();
  return {
    hasWarned: false,
    info: (m) => log(src, m),
    warn: (m) => log(src, m),
    warnOnce: (m) => {
      if (!warned.has(m)) {
        warned.add(m);
        log(src, m);
      }
    },
    error: (m) => log(src, m),
    clearScreen: () => {},
    hasErrorLogged: () => false,
  };
}

async function build() {
  state.build.status = 'building';
  state.build.error = '';
  state.step = 'Building the game…';
  changed();
  log('build', 'Building the game…');
  try {
    const v = await loadVite();
    await v.build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), logLevel: 'warn', customLogger: viteLogger('build') });
    state.build.status = 'done';
    log('build', 'Build finished.');
  } catch (e) {
    state.build.status = 'error';
    state.build.error = e.message ?? String(e);
    log('build', `Build failed: ${state.build.error}`);
    throw e;
  } finally {
    checkStale();
    changed();
  }
}

// ---------- game server ----------
let gs = null;
async function startServer() {
  state.server.status = 'starting';
  state.server.error = '';
  state.step = 'Starting the game server…';
  changed();
  gs = createGameServer({ port: GAME_PORT, bots: settings.bots, log: (m) => log('game', m) });
  gs.events.on('rooms', () => {
    state.rooms = gs?.rooms() ?? [];
    state.online = gs?.online() ?? 0;
    changed();
  });
  try {
    await gs.listen();
  } catch (e) {
    gs = null;
    state.server.status = 'error';
    state.server.error = e.code === 'EADDRINUSE' ? `Port ${GAME_PORT} is already in use. Is another launcher or "npm run serve" running?` : e.message;
    log('game', state.server.error);
    changed();
    throw e;
  }
  state.server.status = 'online';
  state.lan = lanAddresses();
  changed();
}
async function stopServer() {
  if (!gs) return;
  const g = gs;
  gs = null;
  await g.close();
  state.server.status = 'off';
  state.rooms = [];
  state.online = 0;
  changed();
  log('game', 'Server stopped.');
}

// ---------- cloudflare tunnel ----------
let tunnel = null;
function findCloudflared() {
  if (process.env.CLOUDFLARED && fs.existsSync(process.env.CLOUDFLARED)) return process.env.CLOUDFLARED;
  const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const p = path.join(dir, exe);
    if (dir && fs.existsSync(p)) return p;
  }
  const guesses =
    process.platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
          'C:\\Program Files\\cloudflared\\cloudflared.exe',
          path.join(os.homedir(), 'AppData\\Local\\Microsoft\\WinGet\\Links\\cloudflared.exe'),
          path.join(ROOT, 'cloudflared.exe'),
        ]
      : ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared', path.join(ROOT, 'cloudflared')];
  return guesses.find((p) => fs.existsSync(p)) ?? null;
}

function startTunnel() {
  const bin = findCloudflared();
  if (!bin) {
    state.tunnel = {
      status: 'missing',
      url: '',
      error:
        process.platform === 'win32'
          ? 'cloudflared is not installed. Install it with: winget install --id Cloudflare.cloudflared (then restart the launcher).'
          : 'cloudflared is not installed. See developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    };
    log('tunnel', state.tunnel.error);
    changed();
    return;
  }
  state.tunnel = { status: 'starting', url: '', error: '' };
  state.step = 'Opening the online link…';
  changed();
  log('tunnel', `Starting ${path.basename(bin)}…`);
  const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${GAME_PORT}`], { windowsHide: true });
  tunnel = child;
  const onData = (buf) => {
    const text = String(buf);
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      // keep the log readable: only the useful cloudflared lines
      if (/trycloudflare|ERR|error|Registered tunnel|failed|Thank you/i.test(line)) log('tunnel', line.replace(/^\S+\s+(INF|WRN|ERR)\s+/, '$1 '));
    }
    const m = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && tunnel === child && !state.tunnel.url) {
      state.tunnel.url = m[0];
      state.tunnel.status = 'online';
      log('tunnel', `Online link: ${m[0]} (it can take a few seconds before it opens)`);
      changed();
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (e) => {
    if (tunnel !== child) return;
    state.tunnel = { status: 'error', url: '', error: e.message };
    log('tunnel', e.message);
    changed();
  });
  child.on('exit', (code) => {
    if (tunnel !== child) return;
    tunnel = null;
    state.tunnel = { status: 'error', url: '', error: `cloudflared stopped (code ${code}). Try Stop and Start again.` };
    log('tunnel', state.tunnel.error);
    changed();
  });
}
function stopTunnel() {
  const t = tunnel;
  tunnel = null;
  if (t) t.kill();
  state.tunnel = { status: 'off', url: '', error: '' };
  changed();
}

// ---------- studio (vite dev server) ----------
let studio = null;
async function startStudio() {
  if (studio) return state.studio.url;
  state.studio = { status: 'starting', url: '', error: '' };
  changed();
  log('studio', 'Starting the character studio…');
  try {
    const v = await loadVite();
    studio = await v.createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), server: { port: 5173, open: false }, customLogger: viteLogger('studio') });
    await studio.listen();
    const base = (studio.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/').replace(/\/$/, '');
    state.studio = { status: 'online', url: `${base}/studio.html`, error: '' };
    log('studio', `Studio ready: ${state.studio.url}`);
  } catch (e) {
    studio = null;
    state.studio = { status: 'error', url: '', error: e.message };
    log('studio', `Studio failed: ${e.message}`);
  }
  changed();
  return state.studio.url;
}
async function stopStudio() {
  const s = studio;
  studio = null;
  if (s) await s.close();
  state.studio = { status: 'off', url: '', error: '' };
  changed();
  log('studio', 'Studio stopped.');
}

// ---------- start / stop ----------
async function start() {
  if (state.phase !== 'stopped') return;
  state.phase = 'starting';
  changed();
  try {
    if (checkStale() || !fs.existsSync(path.join(DIST, 'index.html'))) await build();
    await startServer();
    if (settings.share) startTunnel();
    state.phase = 'running';
    state.step = '';
  } catch {
    state.phase = 'stopped';
    state.step = '';
    stopTunnel();
    await stopServer();
  }
  changed();
}
async function stop() {
  if (state.phase !== 'running') return;
  state.phase = 'stopping';
  changed();
  stopTunnel();
  await stopServer();
  state.phase = 'stopped';
  state.step = '';
  changed();
}

// ---------- the launcher's own page + API ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.avif': 'image/avif' };
const sendFile = (res, file) => {
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
};
const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const readJSON = (req) =>
  new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        resolve({});
      }
    });
  });

function characters() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/characters.json'), 'utf8'))
      .characters.filter((c) => !c.locked)
      .map((c) => ({ id: c.id, name: c.name, title: c.title, accent: c.accent, image: c.image }));
  } catch {
    return [];
  }
}

const ui = http.createServer(async (req, res) => {
  // only answer pages on this computer (guards against other websites poking the launcher)
  const host = (req.headers.host ?? '').split(':')[0];
  if (!['localhost', '127.0.0.1'].includes(host)) return res.writeHead(403).end();
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = url.pathname;

  if (req.method === 'POST') {
    if (req.headers['x-launcher'] !== '1') return res.writeHead(403).end();
    const body = await readJSON(req);
    switch (p) {
      case '/api/start':
        start();
        return json(res, 200, { ok: true });
      case '/api/stop':
        await stop();
        return json(res, 200, { ok: true });
      case '/api/rebuild':
        try {
          await build();
          return json(res, 200, { ok: true });
        } catch (e) {
          return json(res, 500, { error: e.message });
        }
      case '/api/studio': {
        const u = await startStudio();
        return json(res, u ? 200 : 500, { url: u, error: state.studio.error });
      }
      case '/api/studio-stop':
        await stopStudio();
        return json(res, 200, { ok: true });
      case '/api/settings': {
        if (['off', 'add', 'auto'].includes(body.bots)) {
          settings.bots = body.bots;
          gs?.setBots(body.bots);
          log('game', `Bots: ${{ off: 'off', add: 'host can add them', auto: 'join rooms on their own' }[body.bots]}`);
        }
        if (typeof body.share === 'boolean' && body.share !== settings.share) {
          settings.share = body.share;
          if (state.phase === 'running') body.share ? startTunnel() : stopTunnel();
        }
        if (typeof body.autoStart === 'boolean') settings.autoStart = body.autoStart;
        saveSettings();
        changed();
        return json(res, 200, { ok: true });
      }
      case '/api/quit':
        json(res, 200, { ok: true });
        setTimeout(shutdown, 100);
        return;
    }
    return res.writeHead(404).end();
  }

  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'hello', state, logs })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/state') return json(res, 200, state);
  if (p === '/api/characters') return json(res, 200, characters());
  if (p === '/' || p === '/index.html') return sendFile(res, path.join(UI_DIR, 'index.html'));
  if (p.startsWith('/styles/')) {
    const f = path.normalize(path.join(ROOT, 'src/styles', p.slice('/styles/'.length)));
    if (!f.startsWith(path.join(ROOT, 'src/styles'))) return res.writeHead(403).end();
    return sendFile(res, f);
  }
  if (p.startsWith('/characters/')) {
    const f = path.normalize(path.join(ROOT, 'public', decodeURIComponent(p)));
    if (!f.startsWith(path.join(ROOT, 'public', 'characters'))) return res.writeHead(403).end();
    return sendFile(res, f);
  }
  const f = path.normalize(path.join(UI_DIR, p));
  if (!f.startsWith(UI_DIR)) return res.writeHead(403).end();
  sendFile(res, f);
});

// keep the "changes not built yet" hint fresh
const staleTimer = setInterval(checkStale, 4000);
checkStale();

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

let quitting = false;
async function shutdown() {
  if (quitting) return;
  quitting = true;
  log('launcher', 'Shutting down…');
  push({ type: 'bye' });
  clearInterval(staleTimer);
  stopTunnel();
  await stopServer().catch(() => {});
  await stopStudio().catch(() => {});
  for (const c of clients) c.end();
  ui.close();
  setTimeout(() => process.exit(0), 200);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown); // Windows: the console window was closed
process.on('exit', () => tunnel?.kill());

ui.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`The launcher is already running. Opening http://localhost:${UI_PORT}`);
    openBrowser(`http://localhost:${UI_PORT}`);
    process.exit(0);
  }
  throw e;
});
ui.listen(UI_PORT, '127.0.0.1', () => {
  log('launcher', `Launcher ready at http://localhost:${UI_PORT}`);
  if (!process.argv.includes('--no-open')) openBrowser(`http://localhost:${UI_PORT}`);
  if (settings.autoStart || process.argv.includes('--start')) start();
});
