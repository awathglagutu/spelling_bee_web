import { go } from '../core/router';
import { h, $, $$, esc, reducedMotion } from '../core/dom';
import { store } from '../core/store';
import { characterById } from '../data/characters';
import { DIFFICULTIES, difficultyById, tierIndex, type DifficultyId } from '../data/difficulties';
import { artHTML } from '../ui/art';
import { icons } from '../ui/icons';
import { hasOverlay } from '../ui/overlay';
import { ambience } from '../ui/ambience';
import { device } from '../ui/device';
import { music } from '../audio/music';
import { sfx } from '../audio/sfx';
import { playerLevel } from './panels/profile';
import {
  CODE_LENGTH,
  DEFAULT_FILTERS,
  configFrom,
  createRoom,
  joinRoom,
  normalizeCode,
  quickJoin,
  roomFits,
  watchRooms,
  type RoomFilters,
  type RoomSummary,
  type WatchState,
} from '../net/room';

/**
 * Browse rooms (Multiplayer → Join): every public room on this server, live.
 *
 *   your card | search + room list | filters
 *                                    Join quickly
 *
 * Each room shows its host's character, its name, difficulty and how full it is. Tap a room to select it,
 * Join (or Enter) to go in. The search box also takes a room code, which is how private rooms are joined.
 * Join quickly picks the fullest open room that fits the filters (the server decides, so two players
 * can't both take the last seat).
 * On narrow windows the card folds into a small badge and the filters into a drawer.
 */
const info = () => `Tap a room, then Join. Got a code? Type it in the search box.${device.touch ? '' : ' <kbd>Q</kbd> joins quickly.'}`;

export function roomsScreen(root: HTMLElement) {
  music.duck(false);
  ambience.setScene('practice');
  const me = store.get();
  const char = characterById(me.characterId);
  const lvl = playerLevel(me.stats.wordsCorrect).lv;
  let filters: RoomFilters = { ...DEFAULT_FILTERS, ...me.mp.filters };

  const el = h(`
  <div class="rb">
    <button class="rb-port reveal-left" style="--d:.05s" data-act="character" data-sfx aria-label="Change character">
      <span class="rb-port-frame">
        <span class="rb-art">${artHTML(char, 'select', { size: 'lg' })}</span>
        <span class="rb-port-tag" aria-hidden="true">Play together<i></i>Spell better</span>
      </span>
      <span class="rb-port-tip" aria-hidden="true">✦</span>
      <span class="rb-plate">
        <small><i>/</i>Your profile</small>
        <span class="rb-plate-row">
          <span class="rb-avatar">${artHTML(char, 'avatar')}</span>
          <span class="rb-plate-text"><b>${esc(me.name)}</b><em>Lv. ${lvl} · ${esc(char.name)}</em></span>
        </span>
        <span class="rb-plate-go">Change character ${icons.chevron}</span>
      </span>
    </button>

    <header class="rb-head reveal-down" style="--d:.1s">
      <button class="rb-back" data-act="back" data-sfx>${icons.back}<span>Back</span></button>
      <span class="rb-crumb"><span>Multiplayer</span><i>/</i><span>Join room</span><i class="pr-hatch"></i></span>
    </header>
    <div class="rb-top reveal-down" style="--d:.16s">
      <span class="rb-live js-live" data-state="connecting"><i></i><span class="js-live-text">Connecting…</span></span>
      <button class="rb-me" data-act="character" data-sfx aria-label="Change character">
        <span class="rb-avatar">${artHTML(char, 'avatar')}</span><b>${esc(me.name)}</b><small>Lv. ${lvl}</small>
      </button>
    </div>

    <section class="rb-main" aria-label="Public rooms">
      <div class="rb-search-row reveal-down" style="--d:.14s">
        <label class="rb-search">
          ${icons.search}
          <span class="sr-only">Search rooms or enter a room code</span>
          <input class="js-search" type="text" maxlength="28" autocomplete="off" spellcheck="false" placeholder="Search rooms, or type a room code">
          <kbd>/</kbd>
        </label>
        <button class="rb-sq js-refresh" data-act="refresh" data-sfx aria-label="Refresh the list" title="Refresh">${icons.retry}</button>
        <button class="rb-sq rb-filter-btn" data-act="filters" data-sfx aria-label="Filters">${icons.filter}<b class="js-fcount"></b></button>
      </div>

      <div class="rb-list">
        <span class="rb-list-bg" aria-hidden="true"></span>
        <div class="rb-list-head reveal-down" style="--d:.18s">
          <span class="rb-list-ico">${icons.users}</span>
          <b>Public rooms</b>
          <i class="rb-list-line"></i>
          <span class="rb-list-count js-count"></span>
        </div>
        <div class="rb-scroll js-scroll" role="listbox" aria-label="Rooms"></div>
      </div>
    </section>

    <aside class="rb-filter reveal-right" style="--d:.2s" aria-label="Filters">
      <div class="rb-f-head">${icons.filter}<b>Filter</b><i class="pr-hatch"></i><button class="rb-f-reset" data-act="reset" data-sfx>Reset</button></div>
      <div class="rb-f-scroll">
        <div class="rb-f-sec">
          <h3><i>/</i>Difficulty</h3>
          <div class="rb-chips rb-chips--tiers js-tiers"></div>
        </div>
        <div class="rb-f-sec">
          <h3><i>/</i>Players in room</h3>
          <div class="rb-chips js-players"></div>
        </div>
        <div class="rb-f-sec">
          <h3><i>/</i>Progression</h3>
          <div class="rb-chips js-prog"></div>
        </div>
        <div class="rb-f-sec rb-f-toggles">
          <div class="rb-toggle"><span><b>Show rooms in a match</b><small>Greyed out until they finish.</small></span><button class="switch js-started" role="switch" data-sfx aria-label="Show rooms in a match"><span></span></button></div>
          <div class="rb-toggle"><span><b>Hide rooms with bots</b><small>Real players only.</small></span><button class="switch js-nobots" role="switch" data-sfx aria-label="Hide rooms with bots"><span></span></button></div>
        </div>
      </div>
      <p class="rb-f-foot">${icons.bolt}Join quickly uses these filters too.</p>
    </aside>
    <button class="rb-scrim" data-act="filters" tabindex="-1" aria-label="Close filters"></button>

    <p class="rb-info reveal-up" style="--d:.3s">${icons.info}<span class="js-info">${info()}</span></p>
    <button class="rb-quick reveal-up" style="--d:.26s" data-act="quick" data-sfx>
      <span class="rb-quick-in">${icons.bolt}<span><b>Join quickly</b><small class="js-qsub">Finding rooms…</small></span>${icons.chevron}</span>
    </button>
    <div class="rb-note" role="status" aria-live="polite"></div>
  </div>`);
  root.append(el);

  const scroll = $(el, '.js-scroll');
  const search = $<HTMLInputElement>(el, '.js-search');
  const note = $(el, '.rb-note');
  let rooms: RoomSummary[] = [];
  let online = 0;
  let state: WatchState = 'connecting';
  let selected = '';
  let busy = false;
  let firstList = true;
  let dead = false;

  // ---------- filters ----------
  const saveFilters = () => store.set({ mp: { ...store.get().mp, filters } });
  const filterCount = () =>
    (filters.tiers.length ? 1 : 0) + (filters.players !== 'any' ? 1 : 0) + (filters.prog !== 'any' ? 1 : 0) + (filters.noBots ? 1 : 0) + (filters.showStarted ? 1 : 0);

  const renderFilters = () => {
    const tierOn = (id: DifficultyId) => filters.tiers.includes(id);
    $(el, '.js-tiers').innerHTML =
      DIFFICULTIES.map(
        (d, i) =>
          `<button class="rb-chip tier-${i} ${tierOn(d.id) ? 'is-on' : ''}" data-tier="${d.id}" aria-pressed="${tierOn(d.id)}" data-sfx><i></i><b>${d.label}</b></button>`,
      ).join('') +
      `<button class="rb-chip rb-chip--all ${filters.tiers.length ? '' : 'is-on'}" data-tier="all" aria-pressed="${!filters.tiers.length}" data-sfx><b>All</b></button>`;
    const seg = (key: 'players' | 'prog', opts: Array<[string, string]>) =>
      opts
        .map(([v, label]) => `<button class="rb-chip ${filters[key] === v ? 'is-on' : ''}" data-${key}="${v}" aria-pressed="${filters[key] === v}" data-sfx><b>${label}</b></button>`)
        .join('');
    $(el, '.js-players').innerHTML = seg('players', [
      ['any', 'Any'],
      ['few', '1–2'],
      ['many', '3–4'],
    ]);
    $(el, '.js-prog').innerHTML = seg('prog', [
      ['any', 'Any'],
      ['on', 'On'],
      ['off', 'Off'],
    ]);
    const sw = (sel: string, on: boolean) => {
      const b = $(el, sel);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', String(on));
    };
    sw('.js-started', filters.showStarted);
    sw('.js-nobots', filters.noBots);
    const n = filterCount();
    $(el, '.js-fcount').textContent = n ? String(n) : '';
  };

  // ---------- list ----------
  const query = () => search.value.trim().toLowerCase();
  /** A full room code typed in the search box. */
  const typedCode = () => {
    const c = normalizeCode(search.value);
    return c.length === CODE_LENGTH && /^[A-Z0-9]{6}$/.test(search.value.trim().toUpperCase()) ? c : '';
  };
  const visible = () => {
    const q = query();
    return rooms
      .filter((r) => roomFits(r, filters))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.host.name.toLowerCase().includes(q) || r.code.toLowerCase() === q)
      .sort((a, b) => Number(a.started) - Number(b.started) || b.players - a.players || a.created - b.created);
  };
  const open = (r: RoomSummary) => !r.started && r.players < r.maxPlayers;

  const rowHTML = (r: RoomSummary, i: number) => {
    const c = characterById(r.host.characterId);
    const d = difficultyById(r.difficulty);
    const t = tierIndex(d.id);
    const full = r.players >= r.maxPlayers;
    const pips = Array.from({ length: r.maxPlayers }, (_, k) => `<i class="${k < r.players ? 'on' : ''}"></i>`).join('');
    const action = r.started
      ? `<span class="rr-state">In match</span>`
      : full
        ? `<span class="rr-state">Full</span>`
        : `<button class="rr-join" data-act="join" data-code="${r.code}" data-sfx><span>Join</span></button>`;
    return `
      <div class="rr ${r.code === selected ? 'is-sel' : ''} ${r.started ? 'is-started' : ''} ${full ? 'is-full' : ''}" role="option" tabindex="0"
           aria-selected="${r.code === selected}" data-code="${r.code}" style="--i:${Math.min(i, 8)};--c:${c.accent}">
        <span class="rr-thumb">${artHTML(c, 'match')}</span>
        <span class="rr-body">
          <b class="rr-name">${esc(r.name)}</b>
          <span class="rr-host">${icons.crown}${esc(r.host.name)}<i>·</i>${esc(c.name)}</span>
          <span class="rr-tags">
            <span class="rr-tag rr-tag--tier tier-${t}">${d.label}<small>Lv.${d.level}</small></span>
            <span class="rr-tag">${r.progressive ? 'Progressive' : 'Fixed'}</span>
            <span class="rr-tag rr-tag--seats">${icons.users}${r.players}/${r.maxPlayers}</span>
            ${r.bots ? `<span class="rr-tag">${icons.robot}${r.bots} bot${r.bots > 1 ? 's' : ''}</span>` : ''}
          </span>
        </span>
        <span class="rr-count" title="${r.players} of ${r.maxPlayers} seats taken">
          <span class="rr-num">${icons.users}<b>${r.players}</b>/${r.maxPlayers}</span>
          <span class="rr-pips" aria-hidden="true">${pips}</span>
        </span>
        <span class="rr-act">${action}</span>
      </div>`;
  };

  const emptyHTML = (title: string, sub: string, actions: string) => `
    <div class="rb-empty">
      <span class="rb-empty-ico">${icons.target}</span>
      <b>${title}</b>
      <p>${sub}</p>
      <div class="rb-empty-actions">${actions}</div>
    </div>`;

  const render = () => {
    const list = visible();
    if (selected && !list.some((r) => r.code === selected && open(r))) selected = '';
    const code = typedCode();
    const codeRow =
      code && !list.some((r) => r.code === code)
        ? `<button class="rb-code" data-act="code" data-sfx>${icons.lock}<span>Join room <b>${code}</b> with this code</span><kbd>Enter</kbd></button>`
        : '';
    let body: string;
    if (state === 'offline' && !rooms.length) {
      body = emptyHTML(
        'Can’t reach the game server',
        'Rooms are run by the launcher on the host’s computer. Check it’s started, then try again.',
        `<button class="btn" data-act="refresh" data-sfx>${icons.retry} Try again</button>`,
      );
    } else if (state === 'connecting' && !rooms.length) {
      body = `<div class="rb-loading"><i></i><i></i><i></i></div>`;
    } else if (!list.length) {
      body = rooms.some((r) => !r.started)
        ? emptyHTML(
            'No rooms match',
            'Try loosening the filters, or host a room others can find.',
            `<button class="btn" data-act="reset" data-sfx>Clear filters</button><button class="btn btn--primary" data-act="host" data-sfx>${icons.host} Host a public room</button>`,
          )
        : emptyHTML(
            'No open rooms yet',
            'Be the first: host a public room and it shows up here for everyone.',
            `<button class="btn btn--primary" data-act="host" data-sfx>${icons.host} Host a public room</button>`,
          );
    } else {
      body = `<div class="rb-rows ${firstList ? 'is-in' : ''}">${list.map(rowHTML).join('')}</div>`;
      firstList = false;
    }
    const top = scroll.scrollTop;
    scroll.innerHTML = codeRow + body;
    scroll.scrollTop = top;

    const openRooms = rooms.filter(open);
    const fitting = openRooms.filter((r) => roomFits(r, filters)).length;
    $(el, '.js-count').innerHTML =
      state === 'live' ? (filterCount() || query() ? `Showing <b>${list.length}</b> of ${rooms.length}` : `<b>${rooms.length}</b> room${rooms.length === 1 ? '' : 's'}`) : '';
    $(el, '.js-qsub').textContent =
      state !== 'live' ? 'Waiting for the server…' : fitting ? `${fitting} open room${fitting === 1 ? '' : 's'} fit your filters` : 'No room fits: host one instead';
    const live = $(el, '.js-live');
    live.dataset.state = state;
    $(el, '.js-live-text').textContent = state === 'live' ? `Live · ${online} online` : state === 'connecting' ? 'Connecting…' : 'Server offline';
  };

  const select = (code: string, focus = false) => {
    const r = rooms.find((x) => x.code === code);
    if (!r || !open(r)) return;
    if (selected !== code) sfx.click();
    selected = code;
    $$(scroll, '.rr').forEach((row) => {
      const on = row.dataset.code === code;
      row.classList.toggle('is-sel', on);
      row.setAttribute('aria-selected', String(on));
      if (on && focus) {
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    });
  };

  // ---------- notes ----------
  let noteTimer = 0;
  const say = (text: string, actions = '') => {
    note.innerHTML = `<span>${esc(text)}</span>${actions}`;
    note.classList.add('is-in');
    clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => note.classList.remove('is-in'), actions ? 6000 : 3400);
  };

  // ---------- joining ----------
  const who = () => ({ name: store.get().name, characterId: store.get().characterId });
  const setBusy = (on: boolean, label?: string) => {
    busy = on;
    el.classList.toggle('is-busy', on);
    if (label) $(el, '.js-info').textContent = label;
    else if (!on) $(el, '.js-info').innerHTML = info();
  };

  const join = async (code: string) => {
    if (busy) return;
    const row = scroll.querySelector<HTMLElement>(`.rr[data-code="${code}"]`);
    row?.classList.add('is-joining');
    const label = row?.querySelector('.rr-join span');
    if (label) label.textContent = 'Joining…';
    setBusy(true, `Joining room ${code}…`);
    sfx.confirm();
    try {
      const room = await joinRoom(code, who());
      if (dead) return room.leave();
      sfx.join();
      go('game', { mode: 'guest', room });
    } catch (e) {
      sfx.deny();
      row?.classList.remove('is-joining');
      if (label) label.textContent = 'Join';
      row?.classList.add('is-shake');
      setTimeout(() => row?.classList.remove('is-shake'), 450);
      say((e as Error).message || 'Could not join that room.');
      setBusy(false);
      watcher.refresh();
    }
  };

  const quick = async () => {
    if (busy) return;
    const btn = $(el, '.rb-quick');
    btn.classList.add('is-fire');
    setTimeout(() => btn.classList.remove('is-fire'), 600);
    setBusy(true, 'Finding a room…');
    $(el, '.js-qsub').textContent = 'Finding a room…';
    sfx.confirm();
    try {
      const room = await quickJoin(who(), filters);
      if (dead) return room.leave();
      sfx.join();
      go('game', { mode: 'guest', room });
    } catch (e) {
      sfx.deny();
      setBusy(false);
      render();
      const err = e as Error & { code?: string };
      if (err.code === 'no-room')
        say('No open room fits your filters right now.', `<button class="rb-note-btn" data-act="host" data-sfx>${icons.host}Host a public room</button>`);
      else say(err.message || 'Could not join a room.');
    }
  };

  const host = async () => {
    if (busy) return;
    setBusy(true, 'Opening a public room…');
    sfx.confirm();
    try {
      store.set({ mp: { ...store.get().mp, isPublic: true } });
      const p = store.get();
      const room = await createRoom(who(), configFrom(p), { isPublic: true });
      if (dead) return room.leave();
      go('game', { mode: 'host', room });
    } catch (e) {
      sfx.deny();
      setBusy(false);
      say((e as Error).message || 'Could not open a room.');
    }
  };

  // ---------- filters drawer (narrow windows) ----------
  const toggleFilters = (on = !el.classList.contains('show-filters')) => {
    el.classList.toggle('show-filters', on);
    on ? sfx.panel() : sfx.back();
  };

  const back = () => {
    if (el.classList.contains('show-filters')) return toggleFilters(false);
    sfx.back();
    go('menu');
  };

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    const act = t.closest<HTMLElement>('[data-act]');
    if (act) {
      switch (act.dataset.act) {
        case 'back':
          return back();
        case 'character':
          sfx.confirm();
          return go('characters', { back: 'rooms' });
        case 'refresh': {
          const b = $(el, '.js-refresh');
          b.classList.remove('is-spin');
          void b.offsetWidth;
          b.classList.add('is-spin');
          return watcher.refresh();
        }
        case 'filters':
          return toggleFilters();
        case 'reset':
          sfx.back();
          filters = { ...DEFAULT_FILTERS };
          saveFilters();
          renderFilters();
          return render();
        case 'join':
          e.stopPropagation();
          return join(act.dataset.code!);
        case 'code':
          return join(typedCode());
        case 'quick':
          return quick();
        case 'host':
          note.classList.remove('is-in');
          return host();
      }
    }
    const row = t.closest<HTMLElement>('.rr');
    if (row && !busy) {
      if (row.dataset.code === selected) join(selected);
      else select(row.dataset.code!);
      return;
    }
    // filters
    const tier = t.closest<HTMLElement>('[data-tier]');
    const players = t.closest<HTMLElement>('[data-players]');
    const prog = t.closest<HTMLElement>('[data-prog]');
    if (tier) {
      const id = tier.dataset.tier!;
      if (id === 'all') filters.tiers = [];
      else {
        const set = new Set(filters.tiers);
        set.has(id as DifficultyId) ? set.delete(id as DifficultyId) : set.add(id as DifficultyId);
        // every difficulty picked is the same as All
        filters.tiers = set.size === DIFFICULTIES.length ? [] : DIFFICULTIES.map((d) => d.id).filter((d) => set.has(d));
      }
    } else if (players) filters.players = players.dataset.players as RoomFilters['players'];
    else if (prog) filters.prog = prog.dataset.prog as RoomFilters['prog'];
    else if (t.closest('.js-started')) filters.showStarted = !filters.showStarted;
    else if (t.closest('.js-nobots')) filters.noBots = !filters.noBots;
    else return;
    filters = { ...filters };
    saveFilters();
    renderFilters();
    render();
  });

  search.addEventListener('input', () => render());
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const code = typedCode();
      const first = visible().find(open);
      if (code) join(code);
      else if (first) join(selected || first.code);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (search.value) {
        search.value = '';
        render();
      } else search.blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const first = visible().find(open);
      if (first) select(first.code, true);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (hasOverlay() || e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      back();
    } else if (k === '/') {
      e.preventDefault();
      search.focus();
      search.select();
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      const list = visible().filter(open);
      if (!list.length) return;
      e.preventDefault();
      const cur = list.findIndex((r) => r.code === selected);
      const next = cur < 0 ? 0 : Math.max(0, Math.min(list.length - 1, cur + (k === 'ArrowDown' ? 1 : -1)));
      select(list[next].code, true);
    } else if (k === 'Enter' && selected && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      join(selected);
    } else if (k.toLowerCase() === 'q') {
      quick();
    } else if (k.toLowerCase() === 'f') {
      toggleFilters();
    } else if (k.toLowerCase() === 'c') {
      go('characters', { back: 'rooms' });
    }
  };
  window.addEventListener('keydown', onKey);

  // ---------- live list ----------
  const watcher = watchRooms(
    (list, n) => {
      rooms = list;
      online = n;
      if (!dead) render();
    },
    (s) => {
      state = s;
      if (!dead) render();
    },
  );

  renderFilters();
  render();

  return () => {
    dead = true;
    clearTimeout(noteTimer);
    watcher.stop();
    window.removeEventListener('keydown', onKey);
  };
}
