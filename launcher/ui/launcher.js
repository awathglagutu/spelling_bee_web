// Spelling Bee launcher page. Talks to launcher.mjs: live state over /api/events, actions via POST.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let state = null;
let chars = [];

// ---------- actions ----------
async function api(p, body) {
  const r = await fetch(`/api/${p}`, { method: 'POST', headers: { 'x-launcher': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  return r.json().catch(() => ({}));
}

let toastTimer = 0;
function toast(msg) {
  let t = $('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    document.body.append(t);
  }
  t.textContent = msg;
  t.classList.add('is-in');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-in'), 1800);
}
async function copy(text, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(what);
}

// ---------- character panel (cycles through the cast) ----------
let ci = 0;
let portTimer = 0;
let portFront = true;
function showChar(i) {
  if (!chars.length) return;
  ci = (i + chars.length) % chars.length;
  const c = chars[ci];
  document.documentElement.style.setProperty('--accent', c.accent);
  $('.js-port-name').textContent = c.name;
  $('.js-port-title').textContent = c.title;
  const [a, b] = [$('.js-port-img'), $('.js-port-img2')];
  const next = portFront ? b : a;
  const prev = portFront ? a : b;
  portFront = !portFront;
  if (c.image) {
    next.onload = () => {
      next.classList.add('is-in');
      prev.classList.remove('is-in');
    };
    next.src = c.image;
    $('.js-bg-art').style.backgroundImage = `url("${c.image}")`;
  } else {
    prev.classList.remove('is-in');
  }
  $$('.js-port-dots i').forEach((d, k) => d.classList.toggle('is-on', k === ci));
  clearTimeout(portTimer);
  portTimer = setTimeout(() => showChar(ci + 1), 7000);
}
$('.js-port').addEventListener('click', () => showChar(ci + 1));

// ---------- render ----------
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
function node(name, s, text, title = '') {
  const n = $(`.js-node[data-node="${name}"]`);
  n.dataset.s = s;
  $('b', n).textContent = text;
  n.title = title;
}

function render() {
  const st = state;
  if (!st) return;
  const running = st.phase === 'running';
  const busy = st.phase === 'starting' || st.phase === 'stopping';

  // header pill
  const pill = $('.js-pill');
  pill.classList.toggle('is-on', running);
  pill.classList.toggle('is-busy', busy);
  $('span', pill).textContent = busy ? (st.phase === 'starting' ? 'Starting' : 'Stopping') : running ? (st.tunnel.status === 'online' ? 'Online' : 'Running locally') : 'Offline';

  // chain
  const b = st.build;
  if (b.status === 'building') node('build', 'busy', 'Building…');
  else if (b.status === 'error') node('build', 'bad', 'Build failed', b.error);
  else if (!b.at) node('build', 'warn', 'Not built yet');
  else if (b.stale) node('build', 'warn', 'Changes not built', 'You changed the game since the last build. Rebuild to include them.');
  else node('build', 'ok', `Built ${ago(b.at)}`);

  const sv = st.server;
  if (sv.status === 'online') node('server', 'ok', `:${sv.port} · ${st.online} online`);
  else if (sv.status === 'starting') node('server', 'busy', 'Starting…');
  else if (sv.status === 'error') node('server', 'bad', 'Could not start', sv.error);
  else node('server', 'off', 'Stopped');

  const tn = st.tunnel;
  // a launcher started before the "My domain" update sends no link/domain settings: it needs a restart
  const outdated = !st.settings.domain;
  const domain = !outdated && st.settings.link === 'domain';
  if (!st.settings.share) node('tunnel', 'off', 'Sharing off');
  else if (tn.status === 'online') node('tunnel', 'ok', 'Connected', domain ? tn.url : '');
  else if (tn.status === 'check') node('tunnel', 'warn', 'Check the route', tn.error);
  else if (tn.status === 'starting') node('tunnel', 'busy', 'Connecting…');
  else if (tn.status === 'missing') node('tunnel', 'warn', 'cloudflared missing', tn.error);
  else if (tn.status === 'error') node('tunnel', 'bad', 'Disconnected', tn.error);
  else node('tunnel', 'off', 'Waiting');
  $('.js-wire[data-wire="1"]').classList.toggle('is-live', running);
  $('.js-wire[data-wire="2"]').classList.toggle('is-live', running && tn.status === 'online');
  $('.js-node[data-node="tunnel"] small').textContent = domain ? 'Your domain' : 'Online link';

  // launch button
  const L = $('.js-launch');
  L.classList.toggle('is-running', running);
  L.classList.toggle('is-busy', busy);
  L.disabled = busy;
  $('.js-launch-label').textContent = busy ? (st.phase === 'starting' ? 'Starting' : 'Stopping') : running ? 'Stop' : 'Start';
  $('.js-launch-sub').textContent = busy ? st.step || 'One moment…' : running ? 'Stops the server and the link' : 'Build · Serve · Share';
  L.querySelector('.launch-ico svg').innerHTML = running ? '<rect x="6.5" y="6.5" width="11" height="11" rx="1"/>' : '<path d="M8 5.5v13l10.5-6.5z"/>';

  // quick buttons
  const play = $('.js-play');
  play.href = st.local;
  play.classList.toggle('is-disabled', !running);
  const sb = $('.js-studio');
  sb.classList.toggle('is-busy', st.studio.status === 'starting');
  $('.js-studio-label').textContent = st.studio.status === 'starting' ? 'Opening…' : 'Studio';
  const rb = $('.js-rebuild');
  rb.disabled = b.status === 'building' || busy;
  rb.classList.toggle('is-busy', b.status === 'building');

  // share card
  const share = $('.js-share');
  const live = running && tn.status === 'online' && tn.url;
  const shown = running && (tn.status === 'online' || tn.status === 'check') && tn.url;
  share.classList.toggle('is-live', !!live);
  const url = $('.js-url');
  url.textContent = shown
    ? tn.url.replace(/^https:\/\//, '')
    : running
      ? st.settings.share
        ? tn.status === 'missing'
          ? 'cloudflared isn’t installed'
          : tn.status === 'error'
            ? 'No online link'
            : domain
              ? 'Connecting your domain…'
              : 'Getting a link…'
        : 'Online sharing is off'
      : 'Press Start to get a link';
  url.href = shown ? tn.url : '#';
  $('.js-open-url').href = shown ? tn.url : '#';
  const ss = $('.js-share-state');
  ss.className = `share-state js-share-state ${live ? 'is-ok' : ['missing', 'error', 'check'].includes(tn.status) ? 'is-warn' : ''}`;
  ss.textContent = live ? '● Live' : tn.status === 'missing' ? 'Setup needed' : tn.status === 'error' ? 'Disconnected' : tn.status === 'check' ? 'Check setup' : '';
  const hint = $('.js-share-hint');
  if (tn.status === 'check' && st.settings.share) {
    hint.textContent = `${tn.error} The local links below still work.`;
  } else if (tn.status === 'missing' && st.settings.share) {
    hint.innerHTML = `To share online, install Cloudflare’s free tunnel tool once: <code class="js-copy-cmd" title="Click to copy">winget install --id Cloudflare.cloudflared</code> then close and reopen the launcher. Until then, friends on the same Wi-Fi can use the links below.`;
  } else if (tn.status === 'error' && st.settings.share) {
    hint.textContent = `${tn.error} The local links below still work.`;
  } else {
    hint.innerHTML = domain
      ? 'Friends open your domain, press <b>Multiplayer → Join</b> and type your room code. The address stays the same every time.'
      : 'Friends open the link, press <b>Multiplayer → Join</b> and type your room code. The link changes every time you start.';
  }
  $('.js-links').innerHTML = running
    ? [['This computer', st.local], ...st.lan.map((u) => ['Same Wi-Fi', u])]
        .map(([k, u]) => `<span>${k} <a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^http:\/\//, ''))}</a><button data-copy="${esc(u)}">Copy</button></span>`)
        .join('')
    : '';

  // options
  $$('.js-bots button').forEach((bt) => bt.classList.toggle('is-on', bt.dataset.v === st.settings.bots));
  $('.js-bots-note').textContent = {
    off: 'Rooms are for real players only.',
    add: 'The host can add bots to empty seats from the room lobby (and remove them).',
    auto: 'Two bots join every new room on their own, like the old preview. The host can still add or remove them.',
  }[st.settings.bots];
  $$('.js-toggle').forEach((sw) => {
    const on = !!st.settings[sw.dataset.k];
    sw.classList.toggle('is-on', on);
    sw.setAttribute('aria-checked', String(on));
  });

  // online link: temporary or your domain
  const lo = $('.js-link-opt');
  lo.hidden = !st.settings.share;
  lo.classList.toggle('is-outdated', outdated);
  lo.title = outdated ? 'Restart the launcher to use this (close its window, then run Launcher.bat again)' : '';
  lo.classList.toggle('is-domain', domain);
  $$('.js-link button').forEach((bt) => bt.classList.toggle('is-on', bt.dataset.v === (outdated ? 'quick' : st.settings.link)));
  if (outdated) return renderRooms(st);
  const d = st.settings.domain;
  const focused = document.activeElement;
  if (focused !== $('.js-d-host')) $('.js-d-host').value = d.host;
  if (focused !== $('.js-d-port')) $('.js-d-port').value = d.port;
  $('.js-d-token').placeholder = d.hasToken ? 'Saved · paste to replace' : 'Paste it from Cloudflare';
  $('.js-d-clear').hidden = !d.hasToken;
  $('.js-domain-note').innerHTML = d.hasToken
    ? `Your Cloudflare route should send <b>${esc(d.host || 'your domain')}</b> to <code>http://localhost:${esc(d.port)}</code>.`
    : 'Token: Cloudflare dashboard → Networks → Tunnels → your tunnel. Leave it empty if cloudflared already runs as a Windows service for this tunnel.';
  renderRooms(st);
}

function renderRooms(st) {
  const running = st.phase === 'running';
  // rooms
  $('.js-online').innerHTML = `<b>${st.online}</b> online`;
  const charById = (id) => chars.find((c) => c.id === id);
  $('.js-rooms').innerHTML = st.rooms.length
    ? st.rooms
        .map(
          (r) => `
      <div class="room">
        <div class="room-top"><span class="room-code" title="${esc(r.name || '')}">${esc(r.code)}</span><span class="room-state ${r.started ? 'is-playing' : ''}">${r.public === false ? 'Private · ' : ''}${r.started ? 'Playing' : 'Lobby'} · ${r.players.length}/5</span></div>
        <div class="room-players">${r.players
          .map((p) => {
            const c = charById(p.characterId);
            return `<span class="rp" style="--c:${c?.accent ?? '#555'}">${c?.image ? `<img src="${esc(c.image)}" alt="">` : '<i class="rp-x"></i>'}${esc(p.name)}${p.isHost ? ' <small>host</small>' : p.isBot ? ' <small>bot</small>' : ''}</span>`;
          })
          .join('')}</div>
      </div>`,
        )
        .join('')
    : `<p class="room-empty">${running ? 'No rooms yet. Rooms appear here when someone presses Multiplayer → Host.' : 'Start the server to host rooms.'}</p>`;
}

// ---------- log ----------
const logBox = $('.js-log');
function addLog(e) {
  const t = new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const ln = document.createElement('div');
  ln.className = 'ln';
  ln.dataset.src = e.src;
  ln.innerHTML = `<time>${t}</time><b>${esc(e.src)}</b><span>${esc(e.msg)}</span>`;
  const atEnd = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 20;
  logBox.append(ln);
  while (logBox.childElementCount > 400) logBox.firstElementChild.remove();
  if (atEnd) logBox.scrollTop = logBox.scrollHeight;
  $('.js-last').textContent = `${e.src} · ${e.msg}`;
}
$('.js-console-toggle').addEventListener('click', () => {
  $('.js-console').classList.toggle('is-open');
  logBox.scrollTop = logBox.scrollHeight;
});

// ---------- full-screen messages ----------
function veil(kicker, title, text, actions = []) {
  const v = $('.js-veil');
  $('.js-veil-kicker').textContent = kicker;
  $('.js-veil-title').textContent = title;
  $('.js-veil-text').textContent = text;
  const box = $('.js-veil-actions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = `vbtn ${a.danger ? 'vbtn--danger' : ''}`;
    b.textContent = a.label;
    b.addEventListener('click', a.run);
    box.append(b);
  }
  v.hidden = false;
}
const unveil = () => ($('.js-veil').hidden = true);

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target;
  const cp = t.closest('[data-copy]');
  if (cp) return copy(cp.dataset.copy, 'Link copied');
  if (t.closest('.js-copy-cmd')) return copy(t.closest('.js-copy-cmd').textContent, 'Command copied');
  if (t.closest('.js-copy-url') && state?.tunnel.url) return copy(state.tunnel.url, 'Link copied');
  if (t.closest('.js-launch')) {
    if (!state || state.phase === 'starting' || state.phase === 'stopping') return;
    if (state.phase === 'running' && state.rooms.some((r) => r.players.some((p) => !p.isBot))) {
      return veil('Stop the server', 'Players are connected', 'Stopping ends every room and match right away.', [
        { label: 'Cancel', run: unveil },
        { label: 'Stop', danger: true, run: () => (unveil(), api('stop')) },
      ]);
    }
    return api(state.phase === 'running' ? 'stop' : 'start');
  }
  if (t.closest('.js-studio')) {
    // open the tab now (popup blockers allow it during the click), then point it at the studio once it's up
    const w = window.open('about:blank', '_blank');
    const r = await api('studio');
    if (r.url && w) w.location.href = r.url;
    else {
      w?.close();
      toast(r.error || 'Could not start the studio');
    }
    return;
  }
  if (t.closest('.js-rebuild')) {
    const r = await api('rebuild');
    toast(r.error ? 'Build failed: see the log' : state?.phase === 'running' ? 'Rebuilt. Players see it after a reload.' : 'Rebuilt');
    return;
  }
  const bot = t.closest('.js-bots button');
  if (bot) return api('settings', { bots: bot.dataset.v });
  const lk = t.closest('.js-link button');
  if (lk) {
    if (!state?.settings.domain) {
      if (lk.dataset.v === 'quick') return; // that's what an older launcher already uses
      return veil('Launcher', 'Restart the launcher', 'The launcher still running was started before this update. Close its window (or press the power button), then run Launcher.bat again to use your own domain.', [{ label: 'OK', run: unveil }]);
    }
    return api('settings', { link: lk.dataset.v });
  }
  if (t.closest('.js-d-clear')) {
    e.preventDefault();
    return veil('Tunnel token', 'Remove the saved token?', 'The launcher then uses the cloudflared Windows service for your domain, if one is installed.', [
      { label: 'Cancel', run: unveil },
      { label: 'Remove', danger: true, run: () => (unveil(), api('settings', { domain: { clearToken: true } }).then(() => toast('Token removed'))) },
    ]);
  }
  const sw = t.closest('.js-toggle');
  if (sw) {
    e.preventDefault();
    return api('settings', { [sw.dataset.k]: !state.settings[sw.dataset.k] });
  }
  if (t.closest('.js-quit')) {
    return veil('Quit', 'Close the launcher?', 'This stops the server, the online link and the studio.', [
      { label: 'Cancel', run: unveil },
      {
        label: 'Quit',
        danger: true,
        run: async () => {
          await api('quit');
          closed = true;
          veil('Launcher', 'Launcher closed', 'Everything is stopped. You can close this tab. Run the launcher again to start.');
        },
      },
    ]);
  }
});
// domain fields save when you leave them or press Enter
async function saveDomain(input) {
  const k = input.name;
  const v = input.value.trim();
  if (k === 'token') {
    if (!v) return;
    input.value = '';
    await api('settings', { domain: { token: v } });
    return toast('Token saved');
  }
  if (String(state?.settings.domain[k] ?? '') === v) return;
  await api('settings', { domain: { [k]: k === 'port' ? Number(v) : v } });
  toast('Saved');
}
$('.js-domain').addEventListener('change', (e) => saveDomain(e.target));
$('.js-domain').addEventListener('submit', (e) => {
  e.preventDefault();
  if (document.activeElement?.name) saveDomain(document.activeElement);
});

// keyboard: Enter/Space on the launch button work natively; L toggles the log
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'l' && !e.target.closest('input, textarea')) $('.js-console-toggle').click();
});

// ---------- connection ----------
let closed = false;
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'hello') {
      state = m.state;
      logBox.innerHTML = '';
      m.logs.forEach(addLog);
      if (!$('.js-veil').hidden && !closed) unveil();
      render();
    } else if (m.type === 'state') {
      state = m.state;
      render();
    } else if (m.type === 'log') addLog(m.entry);
    else if (m.type === 'bye') closed = true;
  };
  es.onerror = () => {
    if (closed) {
      es.close();
      return;
    }
    veil('Launcher', 'Launcher not running', 'This page lost contact with the launcher. Start it again (Launcher.bat or npm run launcher); this page reconnects by itself.');
  };
}

(async () => {
  chars = await fetch('/api/characters')
    .then((r) => r.json())
    .catch(() => []);
  $('.js-port-dots').innerHTML = chars.map(() => '<i></i>').join('');
  showChar(Math.floor(Math.random() * Math.max(1, chars.length)));
  connect();
  setInterval(render, 30000); // keep "built x min ago" fresh
})();
