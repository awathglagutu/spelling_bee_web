/**
 * Spelling Bee launcher: one window to run everything.
 *
 *   npm run launcher      (or double-click Launcher.bat on Windows)
 *
 * Opens http://localhost:7777 (only reachable from this computer) where you can:
 *  - Start / Stop: builds the game if it changed, runs the game server on port 8787 and,
 *    if online sharing is on, a Cloudflare tunnel: either a temporary link (a new one each start)
 *    or your own domain (a named tunnel whose route points at a local port, 5173 by default)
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
/**
 * link: 'quick' = temporary trycloudflare.com link, 'domain' = your own domain.
 * domain.port: the local port your Cloudflare route's service points to (http://localhost:<port>).
 * domain.token: the tunnel's token from the Cloudflare dashboard. Leave it empty if cloudflared is
 * already installed as a Windows service for that tunnel. It stays in launcher/settings.json (not in git)
 * and is never sent to the launcher page.
 */
const DEFAULTS = { bots: 'add', share: true, autoStart: false, link: 'quick', domain: { host: '', port: 5173, token: '' } };
let settings = structuredClone(DEFAULTS);
try {
  const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  settings = { ...settings, ...saved, domain: { ...DEFAULTS.domain, ...(saved.domain ?? {}) } };
} catch {}
const saveSettings = () => fs.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2), () => {});
/** The settings as the launcher page sees them: the token itself never leaves this process. */
const pageSettings = () => {
  const { token, ...domain } = settings.domain;
  return { ...settings, domain: { ...domain, hasToken: !!(token || envToken()) } };
};
const envToken = () => process.env.TUNNEL_TOKEN || process.env.CLOUDFLARE_TUNNEL_TOKEN || '';
/** "https://Example.com/" → "example.com" */
const cleanHost = (h) =>
  String(h ?? '')
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .toLowerCase();

// ---------- state + live updates ----------
const state = {
  phase: 'stopped', // stopped | starting | running | stopping
  step: '',
  build: { status: 'idle', at: 0, stale: true, error: '' },
  server: { status: 'off', port: GAME_PORT, error: '' },
  tunnel: { status: 'off', url: '', error: '', mode: 'quick' },
  studio: { status: 'off', url: '', error: '' },
  settings: pageSettings(),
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
    state.settings = pageSettings();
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
  domainPort = 0;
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

const MISSING_CLOUDFLARED =
  process.platform === 'win32'
    ? 'cloudflared is not installed. Install it with: winget install --id Cloudflare.cloudflared (then restart the launcher).'
    : 'cloudflared is not installed. See developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';

/** The link friends open: the temporary one, or your domain. Also shown in the game's room lobby. */
function setTunnel(t) {
  state.tunnel = { mode: settings.link, ...t };
  gs?.setPublicUrl(state.tunnel.status === 'online' || state.tunnel.status === 'check' ? state.tunnel.url : '');
  changed();
}

function startTunnel() {
  if (settings.link === 'domain') return startDomainTunnel();
  return startQuickTunnel();
}

// ---- temporary link (Cloudflare quick tunnel: a new trycloudflare.com address every start) ----
function startQuickTunnel() {
  const bin = findCloudflared();
  if (!bin) {
    state.tunnel = {
      mode: 'quick',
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
  setTunnel({ status: 'starting', url: '', error: '' });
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
      setTunnel({ status: 'online', url: m[0], error: '' });
      log('tunnel', `Online link: ${m[0]} (it can take a few seconds before it opens)`);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  watchChild(child);
}

/** cloudflared failing or stopping on its own shows up as "Disconnected". */
function watchChild(child) {
  child.on('error', (e) => {
    if (tunnel !== child) return;
    setTunnel({ status: 'error', url: '', error: e.message });
    log('tunnel', e.message);
  });
  // 'close' (not 'exit'): fires after its last output was read, so a refused token is already known
  child.on('close', (code) => {
    if (tunnel !== child) return;
    tunnel = null;
    if (child.refused) return; // already says why
    setTunnel({ status: 'error', url: '', error: `cloudflared stopped (code ${code}). Check the log, then Stop and Start again.` });
    log('tunnel', state.tunnel.error);
  });
}

// ---- your own domain (a named tunnel set up in the Cloudflare dashboard) ----
// The route (Published application) sends https://<your domain> to http://localhost:<port>.
// The game server also answers on that port, and cloudflared connects this computer to the tunnel:
// with the token pasted in the launcher, or through cloudflared already installed as a Windows service.
let domainPort = 0; // the extra port the game server answers on
let checkRun = 0;

function windowsServiceRunning() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => exec('sc query cloudflared', { windowsHide: true }, (err, out) => resolve(!err && /RUNNING/i.test(out))));
}

async function startDomainTunnel() {
  const run = ++checkRun;
  const d = settings.domain;
  const host = cleanHost(d.host);
  const port = Number(d.port) || 5173;
  if (!host) {
    setTunnel({ status: 'error', url: '', error: 'Enter your domain under Options → Online link.' });
    log('tunnel', state.tunnel.error);
    return;
  }
  const url = `https://${host}`;
  setTunnel({ status: 'starting', url: '', error: '' });
  state.step = `Connecting ${host}…`;
  changed();

  // 1) the game answers on the port the route points to
  if (studio && new URL(state.studio.url || 'http://x').port === String(port)) {
    log('studio', `The studio was on port ${port}, which your domain uses. Closed it: press Studio to reopen it on another port.`);
    await stopStudio();
  }
  if (port !== GAME_PORT && gs) {
    if (domainPort && domainPort !== port) gs.unlisten(domainPort);
    try {
      await gs.listenAlso(port);
      domainPort = port;
    } catch (e) {
      if (run !== checkRun) return;
      const why =
        e.code === 'EADDRINUSE'
          ? `Port ${port} is busy, so ${host} can't reach the game. Close what's using it (for example "npm run dev"), then Stop and Start.`
          : e.message;
      setTunnel({ status: 'error', url: '', error: why });
      log('tunnel', why);
      return;
    }
  }
  if (run !== checkRun) return;

  // 2) connect this computer to the tunnel
  const token = d.token || envToken();
  if (token) {
    const bin = findCloudflared();
    if (!bin) {
      setTunnel({ status: 'missing', url: '', error: MISSING_CLOUDFLARED });
      log('tunnel', MISSING_CLOUDFLARED);
      return;
    }
    log('tunnel', `Connecting ${host} through your Cloudflare tunnel…`);
    // the token goes in the environment, not the command line (other programs can read command lines)
    const child = spawn(bin, ['tunnel', '--no-autoupdate', 'run'], { windowsHide: true, env: { ...process.env, TUNNEL_TOKEN: token } });
    tunnel = child;
    let connected = false;
    const onData = (buf) => {
      const text = String(buf);
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (/ERR|error|Registered tunnel|failed|Unauthorized|invalid/i.test(line)) log('tunnel', line.replace(/^\S+\s+(INF|WRN|ERR)\s+/, '$1 '));
        if (/Unauthorized|invalid token|Provided Tunnel token is not valid/i.test(line) && tunnel === child) {
          child.refused = true;
          setTunnel({ status: 'error', url: '', error: 'Cloudflare refused the tunnel token. Copy it again from the dashboard (Networks → Tunnels → your tunnel).' });
        }
      }
      if (!connected && /Registered tunnel connection/i.test(text) && tunnel === child) {
        connected = true;
        checkDomain(url, port, run);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    watchChild(child);
    return;
  }
  if (await windowsServiceRunning()) {
    if (run !== checkRun) return;
    log('tunnel', 'Using the cloudflared Windows service for your tunnel.');
    return checkDomain(url, port, run);
  }
  if (run !== checkRun) return;
  setTunnel({
    status: 'error',
    url: '',
    error: 'No tunnel to connect with. Paste your tunnel token under Options → Online link (Cloudflare dashboard → Networks → Tunnels → your tunnel), or install cloudflared as a service for it.',
  });
  log('tunnel', state.tunnel.error);
}

/** Open https://<domain>/api/info from here: proves the route really reaches this game server. */
async function checkDomain(url, port, run) {
  setTunnel({ status: 'starting', url: '', error: '' });
  log('tunnel', `Checking ${url}…`);
  let last = '';
  for (let i = 0; i < 6; i++) {
    if (run !== checkRun) return;
    try {
      const r = await fetch(`${url}/api/info`, { signal: AbortSignal.timeout(6000), cache: 'no-store' });
      const j = r.ok ? await r.json().catch(() => null) : null;
      if (j?.ok) {
        if (run !== checkRun) return;
        setTunnel({ status: 'online', url, error: '' });
        log('tunnel', `Online at ${url}`);
        return;
      }
      last = r.status >= 500 ? `the domain answers but can't reach the game (HTTP ${r.status})` : `the domain answers with something else (HTTP ${r.status})`;
    } catch (e) {
      last = e.name === 'TimeoutError' ? 'no answer yet' : (e.cause?.code ?? e.message);
    }
    if (i < 5) await new Promise((res) => setTimeout(res, 2000 + i * 1000));
  }
  if (run !== checkRun) return;
  // cloudflared may be fine while the route is wrong: keep the link, say what to check
  setTunnel({
    status: 'check',
    url,
    error: `${url} isn't reaching the game yet: ${last}. In Cloudflare, the route for this domain should point to http://localhost:${port}.`,
  });
  log('tunnel', state.tunnel.error);
}

function stopTunnel() {
  checkRun++;
  const t = tunnel;
  tunnel = null;
  if (t) t.kill();
  if (domainPort) {
    gs?.unlisten(domainPort);
    domainPort = 0;
  }
  setTunnel({ status: 'off', url: '', error: '' });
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
    // never on your domain's port: the studio can save files, so it must not be reachable from the internet
    const avoid = settings.link === 'domain' ? Number(settings.domain.port) || 5173 : 0;
    const studioPort = avoid === 5173 ? 5174 : 5173;
    studio = await v.createServer({
      root: ROOT,
      configFile: path.join(ROOT, 'vite.config.ts'),
      server: { port: studioPort, open: false },
      customLogger: viteLogger('studio'),
    });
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
        let relink = false;
        if (typeof body.share === 'boolean' && body.share !== settings.share) {
          settings.share = body.share;
          if (state.phase === 'running') body.share ? startTunnel() : stopTunnel();
        }
        if (['quick', 'domain'].includes(body.link) && body.link !== settings.link) {
          settings.link = body.link;
          log('tunnel', body.link === 'domain' ? 'Online link: your domain' : 'Online link: temporary link');
          relink = true;
        }
        if (body.domain && typeof body.domain === 'object') {
          const d = settings.domain;
          const next = { ...d };
          if (typeof body.domain.host === 'string') next.host = cleanHost(body.domain.host);
          if (body.domain.port !== undefined) {
            const n = Math.round(Number(body.domain.port));
            if (n >= 1 && n <= 65535 && n !== UI_PORT) next.port = n;
          }
          if (typeof body.domain.token === 'string') next.token = body.domain.token.trim().replace(/^.*\s(?=eyJ)/, ''); // a pasted install command keeps only the token
          if (body.domain.clearToken === true) next.token = '';
          if (next.host !== d.host || next.port !== d.port || next.token !== d.token) {
            settings.domain = next;
            if (settings.link === 'domain') relink = true;
          }
        }
        if (relink && state.phase === 'running' && settings.share) {
          stopTunnel();
          startTunnel();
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
    state.settings = pageSettings();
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
