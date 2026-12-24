import { go } from '../core/router';
import { h, $, $$, esc, reducedMotion, sleep } from '../core/dom';
import { store } from '../core/store';
import { characterById, type Character } from '../data/characters';
import { DIFFICULTIES, TIER_IDS, type DifficultyId } from '../data/difficulties';
import { TIERS } from '../data/words';
import { artHTML } from '../ui/art';
import { icons, abilityIcon } from '../ui/icons';
import { openOverlay, hasOverlay } from '../ui/overlay';
import { mountStripVisualizer } from '../ui/strip-visualizer';
import { ambience } from '../ui/ambience';
import { music } from '../audio/music';
import { sfx } from '../audio/sfx';
import { keyLabel } from './panels/settings';
import { openWordPicker } from './panels/words';
import type { EffectId } from '../game/abilities';
import {
  MAX_LETTERS,
  MIN_LETTERS,
  autoName,
  defaultConfig,
  drawByRules,
  estimateLevel,
  estimateMinutes,
  lengthHistogram,
  metaLine,
  newId,
  pickWords,
  poolWords,
  secondsFor,
  tierOfWord,
  signature,
  type PracticeConfig,
  type PracticeRecord,
} from '../game/practice';

/**
 * Practice: the player's saved setups ("records") on the left, and a settings-style
 * configuration window that slides in from the right when one is picked.
 *
 *   list state:  portrait | records (centred)
 *   open state:  portrait (narrower) | records | configuration → Start
 *
 * Tap the same record again, press Esc, × or the arrow between the two to close it.
 * Tap the portrait to change character (Character select comes back here).
 * Runs themselves aren't playable yet: Start explains that.
 */

/** The record that was open when we left (e.g. to change character), reopened on return. */
let openId: string | null = null;

/** Open this record when the Practice screen shows next (coming back from a run, or a new "missed words" record). */
export function reopenPractice(id: string) {
  openId = id;
}

const LEAN = Math.tan((8 * Math.PI) / 180); // matches --skew-soft

const fmtDate = (t: number, time = false) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}${time ? `  ${p(d.getHours())}:${p(d.getMinutes())}` : ''}`;
};
const num = (n: number) => String(Math.round(n * 100) / 100);
/** Hand-picked words listed in the record's window; the rest are a tap away in the word picker. */
const CHIPS_SHOWN = 24;

/** What each ability becomes in practice, and its own settings. */
const ABILITY_TEXT: Record<EffectId, { title: string; desc: string }> = {
  'speed-duel': { title: 'Typing race', desc: 'Practice the race on your own: type a running paragraph before the eraser catches you. Pick which word list it uses.' },
  'extra-life': {
    title: 'Guided letters',
    desc: 'Stuck on a word? Press Enter and its letters appear faintly in their places, so you can type over them. Made for players just starting out.',
  },
  'time-freeze': { title: 'Time freeze', desc: `Press the ability key to stop the timer for a moment.` },
  reveal: { title: 'Letter reveal', desc: 'Some missing letters appear once part of the timer has passed.' },
  'fatal-edge': { title: 'Edge drill', desc: 'One wrong letter fails the word straight away. Good for precision.' },
  none: { title: 'No ability', desc: 'This character has no ability to practice.' },
};

export function practiceScreen(root: HTMLElement) {
  music.duck(false);
  ambience.setScene('practice');

  const el = h(`
  <div class="pr">
    <canvas class="pr-floor" aria-hidden="true"></canvas>

    <button class="pr-port reveal-left" style="--d:.05s" data-act="character" data-sfx>
      <span class="pr-port-frame">
        <span class="pr-art"></span>
        <span class="pr-sheen"></span>
      </span>
      <span class="pr-rim"></span>
      <span class="pr-vert" aria-hidden="true"><i>+</i><b>Practice</b><i>+</i></span>
      <span class="pr-plate">
        <small>Practicing as</small>
        <b class="js-char"></b>
        <em class="js-char-title"></em>
        <span class="pr-plate-go">Change<span class="pr-plate-long">&nbsp;character</span> ${icons.chevron}</span>
      </span>
    </button>

    <header class="pr-head reveal-down" style="--d:.12s">
      <button class="pr-back" data-act="back" data-sfx>${icons.back}<span>Back</span></button>
      <span class="pr-crumb"><span>Practice mode</span><i class="pr-hatch"></i></span>
    </header>
    <div class="pr-tag reveal-down" style="--d:.2s"><span class="pr-spark">✦</span>Train at your own pace.<i class="pr-hatch"></i></div>

    <section class="pr-records" aria-label="Practice records">
      <span class="pr-rec-bg" aria-hidden="true"></span>
      <div class="pr-rec-head pr-follow reveal-down" style="--d:.18s">
        <span class="pr-rec-ico">${icons.records}</span>
        <b>Records</b>
        <i class="pr-rec-line"></i>
        <span class="pr-rec-total">Total: <b class="js-total">0</b></span>
      </div>
      <div class="pr-rec-scroll" role="listbox" aria-label="Records"></div>
      <span class="pr-rail" aria-hidden="true"><i></i></span>
      <button class="pr-new pr-follow reveal-up" style="--d:.3s" data-act="new" data-sfx>${icons.plus}<span>Create new record</span><kbd>N</kbd></button>
    </section>

    <button class="pr-link" data-act="close" aria-label="Close configuration" tabindex="-1">${icons.chevron}${icons.chevron}</button>

    <aside class="pr-cfg" aria-label="Record configuration" aria-hidden="true">
      <span class="shard shard--a"></span><span class="shard shard--b"></span>
      <div class="pc-swap">
        <header class="pc-head">
          <span class="pc-thumb"><span class="pc-thumb-in js-thumb"></span><span class="pc-flash"></span></span>
          <div class="pc-id">
            <span class="pc-eyebrow"><span class="js-num"></span><b class="pc-lv-inline js-lv-inline"></b><i class="pc-edited">Edited</i></span>
            <div class="pc-name-row">
              <h2 class="pc-name js-name"></h2>
              <button class="pc-rename" data-act="rename" data-sfx aria-label="Rename record" title="Rename">${icons.edit}</button>
            </div>
            <span class="pc-meta js-meta"></span>
            <span class="pc-date">${icons.clock}<span class="js-date"></span></span>
          </div>
          <div class="pc-side">
            <div class="pc-side-btns">
              <button class="pc-pin pc-del" data-act="delete" data-sfx aria-label="Delete record" title="Delete this record">${icons.trash}</button>
              <button class="pc-pin" data-act="pin" data-sfx aria-pressed="false" title="Keep at the top">${icons.crown}</button>
              <button class="icon-btn icon-btn--sm" data-act="close" data-sfx aria-label="Close" title="Close (Esc)">${icons.x}</button>
            </div>
            <span class="pc-lv" title="Estimated level, on the same scale as EZ 1 … MAST 16"><small>Est. level</small><b class="js-lv"></b></span>
          </div>
          <canvas class="pc-wave" aria-hidden="true"></canvas>
        </header>
        <div class="pc-body"></div>
      </div>
    </aside>

    <div class="pr-dock" aria-hidden="true">
      <button class="pr-reset" data-act="reset" data-sfx title="Undo your changes since you opened this record">${icons.undo}<span>Reset</span></button>
      <button class="pr-start" data-act="start" data-sfx>
        <span class="pr-start-in">${icons.play}<b>Start</b></span>
        <small class="js-start-meta"></small>
      </button>
    </div>

    <p class="pr-info reveal-up" style="--d:.35s">${icons.info}<span class="js-info"></span></p>
    <div class="pr-note" role="status" aria-live="polite"></div>
  </div>`);
  root.append(el);

  const port = $(el, '.pr-port');
  const panel = $(el, '.pr-records');
  const scroll = $(el, '.pr-rec-scroll');
  const cfg = $(el, '.pr-cfg');
  const dock = $(el, '.pr-dock');
  const body = $(el, '.pc-body');
  const swap = $(el, '.pc-swap');

  let char: Character = characterById(store.get().characterId);
  let effect: EffectId = char.ability.effect;
  /** The open record's settings when it was opened (Reset goes back to them). */
  let snapshot: PracticeConfig | null = null;

  // ---------- records in the store ----------
  const all = () => store.get().practice.records;
  /** Favourites first, then newest first. Doesn't move while you edit. */
  const sorted = () => [...all()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created - a.created);
  const byId = (id: string | null) => all().find((r) => r.id === id) ?? null;
  const saveRecords = (records: PracticeRecord[]) => store.set({ practice: { ...store.get().practice, records } });

  const update = (id: string, fn: (r: PracticeRecord) => void, touch = true) => {
    const records = all().map((r) => {
      if (r.id !== id) return r;
      const n = structuredClone(r);
      fn(n);
      if (touch) n.edited = Date.now();
      if (!n.named) n.name = autoName(n.config, effect);
      return n;
    });
    saveRecords(records);
    return byId(id)!;
  };

  // ---------- character ----------
  const showCharacter = () => {
    char = characterById(store.get().characterId);
    effect = char.ability.effect;
    $(el, '.pr-art').innerHTML = artHTML(char, 'menu');
    $(el, '.js-char').textContent = char.name;
    $(el, '.js-char-title').textContent = char.title;
    port.setAttribute('aria-label', `Change character (now ${char.name})`);
  };
  showCharacter();
  // names that follow the setup also follow the character (Miku's records say "Typing race")
  {
    const rs = all();
    const named = rs.map((r) => (r.named ? r : { ...r, name: autoName(r.config, effect) }));
    if (named.some((r, i) => r.name !== rs[i].name)) saveRecords(named);
  }

  // ---------- record cards ----------
  const waveSVG = (id: string) => {
    const s = signature(id, 30);
    return `<svg class="rc-wave" viewBox="0 0 120 24" preserveAspectRatio="none" aria-hidden="true"><g>${s
      .map((v, i) => `<rect x="${i * 4}" y="${12 - v * 11}" width="2" height="${Math.max(1.2, v * 22)}" style="--k:${i}"/>`)
      .join('')}</g></svg>`;
  };

  const cardHTML = (r: PracticeRecord, i: number) => `
    <div class="rc ${r.id === openId ? 'is-on' : ''}" role="option" tabindex="0" aria-selected="${r.id === openId}" aria-label="${esc(r.name)}" data-id="${r.id}" data-sfx style="--i:${i}">
      <span class="rc-in">
        <span class="rc-thumb">
          <span class="rc-thumb-in">${artHTML(char, 'avatar')}</span>
          <span class="rc-acts">
            <button class="rc-act ${r.pinned ? 'is-on' : ''}" data-card-act="pin" aria-pressed="${r.pinned}" aria-label="${r.pinned ? 'Unpin' : 'Keep at the top'}" title="${r.pinned ? 'Unpin' : 'Keep at the top'}" data-sfx>${icons.crown}</button>
            <button class="rc-act rc-act--del" data-card-act="delete" aria-label="Delete record" title="Delete" data-sfx>${icons.trash}</button>
          </span>
        </span>
        <span class="rc-text">
          <span class="rc-title"><span class="rc-pin" ${r.pinned ? '' : 'hidden'} title="Kept at the top">${icons.crown}</span><b class="rc-name">${esc(r.name)}</b></span>
          <small class="rc-meta">${esc(metaLine(r, effect))}</small>
          <span class="rc-foot">${waveSVG(r.id)}<span class="rc-date">${icons.clock}${fmtDate(r.edited)}</span></span>
        </span>
        <span class="rc-lv">Lv.${estimateLevel(r.config, effect)}</span>
      </span>
    </div>`;

  const emptyHTML = `
    <div class="pr-empty pr-follow">
      <span class="pr-empty-ico">${icons.target}</span>
      <b>No records yet</b>
      <p>Create a record first to start practicing.</p>
      <small>A record keeps one practice setup (word lists, timer and assists) so you can come back to it in one tap.</small>
    </div>`;

  const renderList = (animate = false) => {
    const rs = sorted();
    scroll.innerHTML = rs.length ? `<div class="pr-rec-list ${animate ? 'is-in' : ''}">${rs.map(cardHTML).join('')}</div>` : emptyHTML;
    $(el, '.js-total').textContent = String(rs.length);
    el.classList.toggle('is-empty', !rs.length);
    followSlant();
    syncRail();
    syncInfo();
  };

  const cardFor = (id: string | null) => (id ? $<HTMLElement>(scroll, `.rc[data-id="${id}"]`) : null);

  const refreshCard = (r: PracticeRecord) => {
    const card = cardFor(r.id);
    if (!card) return;
    $(card, '.rc-name').textContent = r.name;
    $(card, '.rc-meta').textContent = metaLine(r, effect);
    $(card, '.rc-lv').textContent = `Lv.${estimateLevel(r.config, effect)}`;
    $(card, '.rc-date').innerHTML = `${icons.clock}${fmtDate(r.edited)}`;
    $(card, '.rc-pin').hidden = !r.pinned;
    const pb = $(card, '[data-card-act="pin"]');
    pb.classList.toggle('is-on', r.pinned);
    pb.setAttribute('aria-pressed', String(r.pinned));
    card.setAttribute('aria-label', r.name);
  };

  // Cards follow the panel's slant (Phigros-style list): each one shifts by its height on screen.
  // On phones the whole screen is drawn scaled down: positions measured on screen are divided by it
  const screenScale = () =>
    document.documentElement.classList.contains('compact') ? el.getBoundingClientRect().width / (el.offsetWidth || 1) || 1 : 1;
  const followSlant = () => {
    const pr = panel.getBoundingClientRect();
    if (!pr.height) return;
    const k = screenScale();
    const cy = pr.top + pr.height / 2;
    el.style.setProperty('--slant-pad', `${Math.ceil((pr.height / 2 / k) * LEAN) + 10}px`);
    for (const item of [...$$<HTMLElement>(panel, '.pr-follow'), ...$$<HTMLElement>(scroll, '.rc')]) {
      const b = item.getBoundingClientRect();
      item.style.setProperty('--shift', `${((-(b.top + b.height / 2 - cy) / k) * LEAN).toFixed(1)}px`);
    }
    placeLink();
  };

  // A slim slanted scrollbar beside the list (drag it, or scroll the list)
  const rail = $(el, '.pr-rail');
  const thumb = $(rail, 'i');
  const syncRail = () => {
    const max = scroll.scrollHeight - scroll.clientHeight;
    rail.classList.toggle('is-idle', max <= 2);
    const frac = scroll.clientHeight / Math.max(1, scroll.scrollHeight);
    thumb.style.height = `${Math.max(12, frac * 100)}%`;
    thumb.style.top = `${max > 0 ? (scroll.scrollTop / max) * (100 - Math.max(12, frac * 100)) : 0}%`;
  };
  rail.addEventListener('pointerdown', (e) => {
    const r = rail.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const f = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      scroll.scrollTop = f * (scroll.scrollHeight - scroll.clientHeight);
    };
    move(e);
    rail.setPointerCapture(e.pointerId);
    rail.addEventListener('pointermove', move);
    rail.addEventListener('pointerup', () => rail.removeEventListener('pointermove', move), { once: true });
  });

  let slantRaf = 0;
  scroll.addEventListener(
    'scroll',
    () => {
      cancelAnimationFrame(slantRaf);
      slantRaf = requestAnimationFrame(() => {
        followSlant();
        syncRail();
      });
    },
    { passive: true },
  );

  // The double arrow between the open record and the configuration window
  const placeLink = () => {
    const card = cardFor(openId);
    const link = $(el, '.pr-link');
    if (!card) return;
    const er = el.getBoundingClientRect();
    const sr = scroll.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const k = screenScale();
    const y = Math.max(sr.top + 20 * k, Math.min(sr.bottom - 20 * k, cr.top + cr.height / 2));
    // just past the card's right edge (at the card's middle, allowing for its slant)
    link.style.setProperty('--y', `${(y - er.top) / k}px`);
    link.style.setProperty('--lx', `${(cr.right - (cr.height / 2) * LEAN - er.left) / k + 12}px`);
  };

  // ---------- info line ----------
  const syncInfo = () => {
    const t = !all().length
      ? 'Create a record first to start practicing.'
      : openId
        ? 'Changes save as you go. Tap the record again, or press Esc, to close.'
        : 'Tap a record to view and edit its configuration.';
    $(el, '.js-info').textContent = t;
  };

  // ---------- configuration window ----------
  const isEdited = (r: PracticeRecord) => !!snapshot && JSON.stringify(snapshot) !== JSON.stringify(r.config);

  const renderHead = (r: PracticeRecord) => {
    const idx = [...all()].sort((a, b) => a.created - b.created).findIndex((x) => x.id === r.id) + 1;
    $(el, '.js-thumb').innerHTML = artHTML(char, 'avatar');
    $(el, '.js-num').textContent = `Record ${String(idx).padStart(2, '0')}`;
    $(el, '.js-name').textContent = r.name;
    $(el, '.js-meta').textContent = metaLine(r, effect);
    $(el, '.js-date').textContent = `Edited ${fmtDate(r.edited, true)}`;
    $(el, '.js-lv').textContent = `≈ Lv.${estimateLevel(r.config, effect)}`;
    $(el, '.js-lv-inline').textContent = `≈ Lv.${estimateLevel(r.config, effect)}`;
    const pin = $(el, '.pc-pin[data-act="pin"]');
    pin.classList.toggle('is-on', r.pinned);
    pin.setAttribute('aria-pressed', String(r.pinned));
    cfg.classList.toggle('is-edited', isEdited(r));
    dock.classList.toggle('is-edited', isEdited(r));
    const pool = poolWords(r.config).length;
    const race = effect === 'speed-duel' && r.config.ability.on;
    $(el, '.js-start-meta').textContent = race
      ? 'Typing race · until caught'
      : pool
        ? `${r.config.batch < 0 ? `${pool} words` : r.config.batch ? `${r.config.batch} words` : 'Endless'} · ~${estimateMinutes(r.config)} min`
        : 'No words match';
  };

  // controls (the settings panel's look, with the character's colour on what's chosen)
  const row = (label: string, desc: string, control: string, extra = '') =>
    `<div class="set-row ${extra}"><div class="set-label"><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="set-control">${control}</div></div>`;
  const toggle = (key: string, on: boolean) =>
    `<button class="switch ${on ? 'is-on' : ''}" role="switch" aria-checked="${on}" data-toggle="${key}" data-sfx><span></span></button>`;
  const seg = (key: string, value: string | number, options: Array<[string | number, string]>, numeric = false) =>
    `<div class="seg pc-seg" data-seg="${key}" ${numeric ? 'data-num' : ''}>${options
      .map(([v, l]) => `<button class="seg-opt ${String(v) === String(value) ? 'is-on' : ''}" data-v="${v}" data-sfx>${l}</button>`)
      .join('')}</div>`;
  const stepper = (key: string, value: number, unit = '') =>
    `<div class="stepper pc-stepper" data-step="${key}"><button data-d="-1" data-sfx aria-label="Less">−</button><b>${num(value)}<small>${unit}</small></b><button data-d="1" data-sfx aria-label="More">+</button></div>`;

  const STEPS: Record<string, [step: number, min: number, max: number]> = {
    fixed: [1, 3, 30],
    base: [0.5, 1, 15],
    perLetter: [0.05, 0.1, 1.2],
    lives: [1, 1, 9],
    'ability.freezeSec': [1, 2, 8],
  };

  const tierChips = (c: PracticeConfig) => `
    <div class="pc-tiers" data-tiers>
      ${DIFFICULTIES.map((d, i) => {
        const on = c.tiers.includes(d.id);
        return `<button class="pc-tier tier-${i} ${on ? 'is-on' : ''}" data-tier="${d.id}" aria-pressed="${on}" data-sfx>
          <i></i><b>${d.label}</b><small>${TIERS[d.id].filter((w) => !w.charg).length}</small></button>`;
      }).join('')}
    </div>`;

  const lengthBlock = (c: PracticeConfig) => {
    const hist = lengthHistogram(c);
    const peak = Math.max(1, ...hist);
    const span = MAX_LETTERS - MIN_LETTERS;
    return `
      <div class="pc-len" style="--a:${(c.minLen - MIN_LETTERS) / span};--b:${(c.maxLen - MIN_LETTERS) / span}">
        <div class="pc-hist">${Array.from({ length: span + 1 }, (_, k) => {
          const L = k + MIN_LETTERS;
          return `<i class="${L >= c.minLen && L <= c.maxLen ? 'is-in' : ''}" style="--h:${hist[L] / peak}" title="${L} letters: ${hist[L]} words"></i>`;
        }).join('')}</div>
        <div class="pc-range">
          <span class="pc-range-track"><span class="pc-range-fill"></span></span>
          <input type="range" min="${MIN_LETTERS}" max="${MAX_LETTERS}" step="1" value="${c.minLen}" data-len="min" aria-label="Shortest word" />
          <input type="range" min="${MIN_LETTERS}" max="${MAX_LETTERS}" step="1" value="${c.maxLen}" data-len="max" aria-label="Longest word" />
        </div>
        <div class="pc-len-scale"><span>${MIN_LETTERS}</span><span>${MAX_LETTERS} letters</span></div>
      </div>`;
  };

  const lengthText = (c: PracticeConfig) =>
    c.minLen === MIN_LETTERS && c.maxLen === MAX_LETTERS ? 'Any length' : c.minLen === c.maxLen ? `${c.minLen} letters` : `${c.minLen}–${c.maxLen} letters`;

  const poolText = (c: PracticeConfig) => {
    const n = poolWords(c).length;
    if (!n) return `<span class="pc-warn">No words match. Widen the length or add a list.</span>`;
    const repeat = c.batch && c.batch > n ? ` · only ${n}, so some repeat` : '';
    return `<b>${n}</b> word${n === 1 ? '' : 's'} match${repeat}`;
  };

  const timePreview = (c: PracticeConfig) => {
    const ls = [5, 9, 14, 20, 30];
    const ts = ls.map((L) => secondsFor(c, L));
    const max = Math.max(10, ...ts.map((t) => t ?? 0));
    return `<div class="pc-time ${c.timer === 'off' ? 'is-off' : ''}">
      ${ls
        .map(
          (L, i) => `<div class="pc-time-row"><small>${L} letters</small><span class="pc-time-bar"><i style="--w:${(ts[i] ?? 0) / max}"></i></span><b>${ts[i] === null ? '∞' : `${num(Math.round(ts[i]! * 10) / 10)}s`}</b></div>`,
        )
        .join('')}
    </div>`;
  };

  const abilityRows = (c: PracticeConfig) => {
    const a = c.ability;
    const dis = a.on ? '' : 'is-disabled';
    switch (effect) {
      case 'speed-duel':
        return [
          row(
            'Race word list',
            'Climb starts easy and gets harder the further you type, like in matches.',
            seg('ability.raceTier', a.raceTier, [[-1, 'Climb'], ...DIFFICULTIES.map((d, i) => [i, d.label] as [number, string])], true),
            `set-row--stack ${dis}`,
          ),
          row('Eraser start', 'How fast it moves at first: 18, 26 or 40 wpm.', seg('ability.raceStart', a.raceStart, [['gentle', 'Gentle'], ['normal', 'Normal'], ['fierce', 'Fierce']]), dis),
          row('Surge', 'The eraser speeds up when you pull far ahead.', toggle('ability.raceSurge', a.raceSurge), dis),
        ].join('');
      case 'extra-life':
        return row(
          'Letters show',
          'Faint is a nudge; clear is easier to read. Once per word, the timer refills, and the word counts as guided.',
          seg('ability.guide', a.guide, [['faint', 'Faint'], ['clear', 'Clear']]),
          dis,
        );
      case 'time-freeze':
        return [
          row('Freeze length', 'Seconds the timer stops for.', stepper('ability.freezeSec', a.freezeSec, 's'), dis),
          row('Recharge', 'Correct words needed before it works again.', seg('ability.freezeEvery', a.freezeEvery, [[1, 'Every word'], [2, 'After 2'], [3, 'After 3']], true), dis),
        ].join('');
      case 'reveal':
        return [
          row('Letters appear at', 'How much of the timer passes first.', seg('ability.revealAt', a.revealAt, [[0.25, '25%'], [0.5, '50%'], [0.75, '75%']], true), dis),
          row('Letters revealed', 'Share of the missing letters shown.', seg('ability.revealShare', a.revealShare, [[0.2, '20%'], [0.35, '35%'], [0.5, '50%']], true), dis),
          row('Complete the word', `${keyLabel(store.get().settings.keys.ability)} fills in the rest. It scores, but not toward accuracy.`, toggle('ability.complete', a.complete), dis),
        ].join('');
      case 'fatal-edge':
        return row('Words on the edge', 'Which words are under Fatal edge.', seg('ability.edgeEvery', a.edgeEvery, [[1, 'Every word'], [3, 'Every 3rd']], true), dis);
      default:
        return '';
    }
  };

  /** Where the words come from: rules (lists + length), or the player's own picks. */
  const sourceRow = (c: PracticeConfig) => {
    const mine = c.words.length || c.kept.length;
    return row(
      'Choose words',
      '',
      `<div class="seg pc-seg" data-source><button class="seg-opt ${c.words.length ? '' : 'is-on'}" data-v="rules" data-sfx>By rules</button><button class="seg-opt ${c.words.length ? 'is-on' : ''}" data-v="mine" data-sfx>${mine ? `My words · ${mine}` : 'Pick words…'}</button></div>`,
    );
  };

  const myWordsRow = (c: PracticeConfig) => {
    const words = poolWords(c);
    const more = words.length - CHIPS_SHOWN;
    return row(
      'My words',
      `<b>${words.length}</b> ${words.length === 1 ? 'word' : 'words'} · × drops one`,
      `<div class="pc-words">${words
        .slice(0, CHIPS_SHOWN)
        .map(
          (w) =>
            `<span class="pc-word tier-${tierOfWord(w)}" data-word="${esc(w.word)}"><i></i><b>${esc(w.word)}</b><button class="pc-word-x" data-unpick="${esc(w.word)}" aria-label="Remove ${esc(w.word)}" title="Remove" data-sfx>${icons.x}</button></span>`,
        )
        .join('')}${more > 0 ? `<button class="pc-more" data-pick data-sfx>+${more} more</button>` : ''}</div><button class="btn pc-pick" data-pick data-sfx>${icons.edit} Add or change words</button>`,
      'set-row--stack',
    );
  };

  const renderBody = (r: PracticeRecord, animate = false) => {
    const c = r.config;
    const keep = body.scrollTop;
    const race = effect === 'speed-duel' && c.ability.on;
    const at = ABILITY_TEXT[effect];
    const timed = c.timer !== 'off';
    body.innerHTML = `
      ${race ? `<p class="pc-race-note">${icons.bolt}<span>Typing race uses its own paragraph and eraser, so Words, Timer and Assists are set aside. Its options are in <b>04 Ability</b>.</span></p>` : ''}
      <section class="set-group pc-group ${race ? 'is-aside' : ''}">
        <h3><b>01</b> Words</h3>
        ${sourceRow(c)}
        ${
          c.words.length
            ? myWordsRow(c)
            : row('Word lists', `<span class="js-pool">${poolText(c)}</span>`, tierChips(c), 'set-row--stack') +
              row('Word length', `<span class="js-len-text">${lengthText(c)}</span>`, lengthBlock(c), 'set-row--stack')
        }
        ${row(
          'Words per run',
          '',
          seg('batch', c.batch, c.words.length ? [[-1, 'Each once'], [10, '10'], [20, '20'], [0, '∞']] : [[10, '10'], [20, '20'], [30, '30'], [50, '50'], [0, '∞']], true),
        )}
        ${row('Order', '', seg('order', c.order, [['shuffle', 'Shuffle'], ['short', 'Short first'], ['long', 'Long first']]))}
        ${row('Bring back missed words', 'They come up again later in the run.', toggle('requeue', c.requeue))}
      </section>
      <section class="set-group pc-group ${race ? 'is-aside' : ''}">
        <h3><b>02</b> Timer</h3>
        ${row('Timer', '', seg('timer', c.timer, [['off', 'Off'], ['fixed', 'Fixed'], ['formula', 'Formula']]))}
        ${c.timer === 'fixed' ? row('Seconds per word', 'The same for every word.', stepper('fixed', c.fixed, 's')) : ''}
        ${
          c.timer === 'formula'
            ? row('Base', 'Seconds every word gets.', stepper('base', c.base, 's')) +
              row('Per letter', 'Added for each letter.', stepper('perLetter', c.perLetter, 's')) +
              row(
                'Match a difficulty',
                'Copy a difficulty’s timer.',
                `<div class="seg pc-seg" data-preset>${DIFFICULTIES.map(
                  (d) => `<button class="seg-opt ${d.base === c.base && d.perLetter === c.perLetter ? 'is-on' : ''}" data-v="${d.id}" data-sfx>${d.label}</button>`,
                ).join('')}</div>`,
                'set-row--stack',
              )
            : ''
        }
        ${row('Speed up', 'Each word gets 2% less time, down to half.', toggle('speedUp', c.speedUp), timed ? '' : 'is-disabled')}
        ${row('Time per word', c.timer === 'off' ? 'No timer: take as long as you need.' : 'For words of different lengths.', timePreview(c), 'set-row--stack')}
      </section>
      <section class="set-group pc-group ${race ? 'is-aside' : ''}">
        <h3><b>03</b> Assists</h3>
        ${row('Hints', '', seg('hint', c.hint, [['full', 'Full'], ['definition', 'Definition'], ['on-request', 'On request'], ['none', 'None']]))}
        ${row('Replays', 'Extra listens per word.', seg('replays', c.replays, [[0, '0'], [1, '1'], [2, '2'], [-1, '∞']], true))}
        ${row('Show the answer after a miss', 'See the right spelling before moving on.', toggle('showAnswer', c.showAnswer))}
        ${row('On a miss', '', seg('onMiss', c.onMiss, [['continue', 'Keep going'], ['lives', 'Lives'], ['sudden', 'Sudden death']]))}
        ${c.onMiss === 'lives' ? row('Lives', 'Each miss costs one; the run ends when they’re gone.', stepper('lives', c.lives)) : ''}
      </section>
      <section class="set-group pc-group pc-ability ${effect === 'none' ? 'is-none' : ''}">
        <h3><b>04</b> Ability <span class="pc-ab-tag"><span class="pc-ab-ico"><i></i>${abilityIcon(effect)}</span>${esc(char.ability.name)}</span></h3>
        ${
          effect === 'none'
            ? `<p class="pc-ab-none">${at.desc}</p>`
            : row(`Practice with ${esc(at.title.toLowerCase())}`, at.desc, toggle('ability.on', c.ability.on)) + abilityRows(c)
        }
      </section>`;
    body.scrollTop = keep;
    if (animate) {
      body.classList.remove('is-in');
      void body.offsetWidth;
      body.classList.add('is-in');
    }
  };

  const playSwap = () => {
    if (reducedMotion()) return;
    swap.classList.remove('is-swap');
    void swap.offsetWidth;
    swap.classList.add('is-swap');
    const f = $(el, '.pc-flash');
    f.classList.remove('is-on');
    void f.offsetWidth;
    f.classList.add('is-on');
  };

  const openRecord = (id: string) => {
    const r = byId(id);
    if (!r) return;
    const wasOpen = el.classList.contains('is-open');
    if (openId === id && wasOpen) {
      closeRecord();
      return;
    }
    openId = id;
    snapshot = structuredClone(r.config);
    $$(scroll, '.rc').forEach((c) => {
      const on = c.dataset.id === id;
      c.classList.toggle('is-on', on);
      c.setAttribute('aria-selected', String(on));
    });
    const card = cardFor(id);
    if (card) {
      card.classList.remove('is-picked');
      void card.offsetWidth;
      card.classList.add('is-picked');
    }
    renderHead(r);
    renderBody(r, true);
    body.scrollTop = 0;
    if (wasOpen) {
      sfx.click();
      playSwap();
    } else {
      sfx.panel();
      el.classList.add('is-open');
      cfg.setAttribute('aria-hidden', 'false');
      dock.setAttribute('aria-hidden', 'false');
      playSwap();
    }
    syncInfo();
    // the list reflows while the window slides in: keep the slant and the arrow following
    settle();
    requestAnimationFrame(() => card?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }));
  };

  const closeRecord = () => {
    if (!el.classList.contains('is-open')) return;
    sfx.back();
    el.classList.remove('is-open');
    cfg.setAttribute('aria-hidden', 'true');
    dock.setAttribute('aria-hidden', 'true');
    const was = openId;
    openId = null;
    snapshot = null;
    $$(scroll, '.rc').forEach((c) => {
      c.classList.remove('is-on');
      c.setAttribute('aria-selected', 'false');
    });
    syncInfo();
    settle();
    cardFor(was)?.focus({ preventScroll: true });
  };

  /** Keep the slanted list lined up while the layout animates (portrait and list resize). */
  let settleRaf = 0;
  const settle = (ms = 700) => {
    cancelAnimationFrame(settleRaf);
    const end = performance.now() + ms;
    const step = () => {
      followSlant();
      syncRail();
      if (performance.now() < end) settleRaf = requestAnimationFrame(step);
    };
    step();
  };

  // ---------- editing ----------
  const getPath = (o: any, path: string) => path.split('.').reduce((v, k) => v?.[k], o);
  const setPath = (o: any, path: string, value: unknown) => {
    const ks = path.split('.');
    const last = ks.pop()!;
    ks.reduce((v, k) => v[k], o)[last] = value;
  };

  /** Change the open record. `rebuild` re-renders the window (for changes that add or remove rows). */
  const edit = (fn: (c: PracticeConfig) => void, rebuild = true) => {
    if (!openId) return;
    const r = update(openId, (x) => fn(x.config));
    renderHead(r);
    refreshCard(r);
    if (rebuild) renderBody(r);
  };

  /** The word picker, for the open record. Its picks are saved once, when it closes. */
  const pick = () => {
    const r = byId(openId);
    if (!r) return;
    const had = r.config.words;
    openWordPicker({
      picked: had,
      onDone: (words) => {
        if (words.length === had.length && words.every((w) => had.includes(w))) return;
        edit((c) => pickWords(c, words));
        note(words.length ? `This record now uses your ${words.length === 1 ? 'word' : `${words.length} words`}.` : 'No words picked, so this record draws by rules.');
      },
    });
  };

  body.addEventListener('click', (e) => {
    const t = e.target as Element;
    const r = byId(openId);
    if (!r) return;

    const unpick = t.closest<HTMLElement>('[data-unpick]');
    if (unpick) {
      const word = unpick.dataset.unpick!;
      if (r.config.words.length <= 1) {
        sfx.deny();
        shake(unpick.closest('.pc-word')!);
        note('Keep at least one word, or switch to By rules.');
        return;
      }
      sfx.back();
      const chip = unpick.closest<HTMLElement>('.pc-word');
      const left = r.config.words.length - 1;
      const apply = () => {
        edit((c) => {
          c.words = c.words.filter((x) => x !== word);
        });
        note(`Removed “${word}”. ${left} ${left === 1 ? 'word' : 'words'} left${left === 1 ? ' to focus on' : ''}.`);
      };
      // the chip folds away first, then the rest close up
      if (chip && !reducedMotion()) {
        chip.classList.add('is-leaving');
        setTimeout(apply, 220);
      } else apply();
      return;
    }
    if (t.closest('[data-pick]')) {
      pick();
      return;
    }
    const source = t.closest<HTMLElement>('[data-source] [data-v]');
    if (source) {
      const mine = source.dataset.v === 'mine';
      const kept = r.config.kept;
      if (mine === !!r.config.words.length) return;
      if (mine && !kept.length) {
        pick();
        return;
      }
      sfx.click();
      edit((c) => (mine ? pickWords(c, kept) : drawByRules(c)));
      note(mine ? `Back to your ${kept.length === 1 ? 'word' : `${kept.length} words`}.` : 'Now drawing words by rules. Your own words are kept for later.');
      return;
    }
    const tier = t.closest<HTMLElement>('[data-tier]');
    if (tier) {
      const id = tier.dataset.tier as DifficultyId;
      const on = r.config.tiers.includes(id);
      if (on && r.config.tiers.length === 1) {
        sfx.deny();
        shake(tier);
        note('Keep at least one word list.');
        return;
      }
      sfx.click();
      edit((c) => {
        c.tiers = on ? c.tiers.filter((x) => x !== id) : TIER_IDS.filter((x) => x === id || c.tiers.includes(x));
      });
      return;
    }

    const sw = t.closest<HTMLElement>('[data-toggle]');
    if (sw) {
      const key = sw.dataset.toggle!;
      edit((c) => setPath(c, key, !getPath(c, key)));
      return;
    }

    const preset = t.closest<HTMLElement>('[data-preset] [data-v]');
    if (preset) {
      const d = DIFFICULTIES.find((x) => x.id === preset.dataset.v)!;
      edit((c) => {
        c.base = d.base;
        c.perLetter = d.perLetter;
      });
      return;
    }

    const opt = t.closest<HTMLElement>('[data-seg] [data-v]');
    if (opt) {
      const s = opt.closest<HTMLElement>('[data-seg]')!;
      const v = s.hasAttribute('data-num') ? Number(opt.dataset.v) : opt.dataset.v;
      edit((c) => setPath(c, s.dataset.seg!, v));
      return;
    }

    const step = t.closest<HTMLElement>('[data-step] [data-d]');
    if (step) {
      const key = step.closest<HTMLElement>('[data-step]')!.dataset.step!;
      const [inc, min, max] = STEPS[key];
      const cur = getPath(r.config, key) as number;
      const next = Math.round(Math.max(min, Math.min(max, cur + inc * Number(step.dataset.d))) * 100) / 100;
      if (next === cur) {
        sfx.deny();
        return;
      }
      sfx.click();
      edit((c) => setPath(c, key, next));
    }
  });

  // word length: two thumbs on one track, updated live without rebuilding the window
  body.addEventListener('input', (e) => {
    const inp = e.target as HTMLInputElement;
    const which = inp.dataset.len;
    if (!which || !openId) return;
    const r = byId(openId)!;
    let lo = r.config.minLen;
    let hi = r.config.maxLen;
    const v = Number(inp.value);
    if (which === 'min') lo = Math.min(v, hi);
    else hi = Math.max(v, lo);
    inp.value = String(which === 'min' ? lo : hi);
    edit((c) => {
      c.minLen = lo;
      c.maxLen = hi;
    }, false);
    const fresh = byId(openId)!;
    const box = $(body, '.pc-len');
    const span = MAX_LETTERS - MIN_LETTERS;
    box.style.setProperty('--a', String((lo - MIN_LETTERS) / span));
    box.style.setProperty('--b', String((hi - MIN_LETTERS) / span));
    $$(box, '.pc-hist i').forEach((b, k) => b.classList.toggle('is-in', k + MIN_LETTERS >= lo && k + MIN_LETTERS <= hi));
    $(body, '.js-len-text').textContent = lengthText(fresh.config);
    $(body, '.js-pool').innerHTML = poolText(fresh.config);
  });
  body.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).dataset.len) sfx.click();
  });
  // whichever thumb is nearer the pointer goes on top, so both ends stay grabbable when they meet
  body.addEventListener('pointerdown', (e) => {
    const range = (e.target as Element).closest<HTMLElement>('.pc-range');
    if (!range) return;
    const r = range.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    const c = byId(openId)!.config;
    const span = MAX_LETTERS - MIN_LETTERS;
    const dMin = Math.abs(f - (c.minLen - MIN_LETTERS) / span);
    const dMax = Math.abs(f - (c.maxLen - MIN_LETTERS) / span);
    range.dataset.top = dMin < dMax || (dMin === dMax && f < 0.5) ? 'min' : 'max';
  });

  // ---------- actions ----------
  const createRecord = () => {
    const now = Date.now();
    const config = defaultConfig(store.get().difficulty);
    const rec: PracticeRecord = { id: newId(), name: autoName(config, effect), named: false, pinned: false, created: now, edited: now, plays: 0, image: '', config };
    saveRecords([...all(), rec]);
    sfx.confirm();
    const wasEmpty = el.classList.contains('is-empty');
    renderList(wasEmpty);
    const card = cardFor(rec.id);
    card?.classList.add('is-new');
    openRecord(rec.id);
  };

  const rename = () => {
    const r = byId(openId);
    if (!r) return;
    const nameEl = $(el, '.js-name');
    const input = h<HTMLInputElement>(`<input class="pc-name-input" maxlength="40" aria-label="Record name" />`);
    input.value = r.name;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      input.replaceWith(nameEl);
      if (keep && openId) {
        const n = update(
          openId,
          (x) => {
            x.named = !!v;
            if (v) x.name = v;
          },
          false,
        );
        sfx.confirm();
        renderHead(n);
        refreshCard(n);
      }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  };

  const togglePin = (id: string | null = openId) => {
    if (!id || !byId(id)) return;
    const r = update(id, (x) => (x.pinned = !x.pinned), false);
    sfx.click();
    if (id === openId) renderHead(r);
    renderList();
    const card = cardFor(r.id);
    // the card glides to its new place: a quick light across it shows where it went
    card?.classList.add('is-moved');
    requestAnimationFrame(() => card?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }));
    note(r.pinned ? `“${r.name}” is kept at the top.` : `“${r.name}” is no longer kept at the top.`);
  };

  const reset = () => {
    const r = byId(openId);
    if (!r || !snapshot) return;
    if (!isEdited(r)) {
      sfx.deny();
      shake($(el, '.pr-reset'));
      note('Nothing to undo since you opened this record.');
      return;
    }
    const back = structuredClone(snapshot);
    sfx.back();
    edit((c) => Object.assign(c, back));
    note('Back to how it was when you opened it.');
  };

  const remove = (id: string | null = openId) => {
    const r = byId(id);
    if (!r) return;
    sfx.panel();
    const m = h(`
      <div class="confirm" role="alertdialog" aria-label="Delete record">
        <span class="eyebrow">Delete record</span>
        <h2>Delete “${esc(r.name)}”?</h2>
        <p class="muted">Its setup and results are removed. This can’t be undone.</p>
        <div class="confirm-actions">
          <button class="btn btn--ghost js-no" data-sfx>Keep it</button>
          <button class="btn btn--danger js-yes" data-sfx>${icons.trash} Delete</button>
        </div>
      </div>`);
    const o = openOverlay(m, { className: 'overlay--center' });
    $(m, '.js-no').addEventListener('click', () => {
      sfx.back();
      o.close();
    });
    $(m, '.js-yes').addEventListener('click', () => {
      sfx.eliminate();
      o.close();
      const gone = r.id;
      const card = cardFor(gone);
      if (gone === openId) closeRecord();
      const finish = () => {
        saveRecords(all().filter((x) => x.id !== gone));
        renderList();
        settle(300);
      };
      // the card folds away before the list closes up
      if (card && !reducedMotion()) {
        card.classList.add('is-leaving');
        setTimeout(finish, 320);
      } else finish();
    });
    requestAnimationFrame(() => $<HTMLElement>(m, '.js-no').focus());
  };

  const start = () => {
    const r = byId(openId);
    if (!r) return;
    const race = effect === 'speed-duel' && r.config.ability.on;
    if (!race && !poolWords(r.config).length) {
      sfx.deny();
      shake($(el, '.pr-start'));
      note('No words match this setup yet. Widen the word length or add a word list.');
      return;
    }
    sfx.confirm();
    const b = $(el, '.pr-start');
    b.classList.remove('is-fire');
    void b.offsetWidth;
    b.classList.add('is-fire');
    // openId stays set, so this record is open again when the run is over
    setTimeout(() => go('game', { mode: 'practice', recordId: r.id }), reducedMotion() ? 0 : 200);
  };

  // Portrait → Character select (and back here afterwards)
  let leaving = false;
  const toCharacters = async () => {
    if (leaving) return;
    leaving = true;
    sfx.confirm();
    port.classList.add('is-launch');
    if (!reducedMotion()) await sleep(260);
    go('characters', { back: 'practice' });
  };

  const back = () => {
    sfx.back();
    openId = null;
    go('menu');
  };

  // ---------- small helpers ----------
  const shake = (n: Element) => {
    n.classList.remove('is-shake');
    void (n as HTMLElement).offsetWidth;
    n.classList.add('is-shake');
  };
  let noteTimer = 0;
  const note = (text: string) => {
    const n = $(el, '.pr-note');
    n.textContent = text;
    n.classList.remove('is-in');
    void n.offsetWidth;
    n.classList.add('is-in');
    clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => n.classList.remove('is-in'), 3200);
  };

  const actions: Record<string, () => void> = {
    back,
    character: toCharacters,
    new: createRecord,
    close: closeRecord,
    rename,
    pin: () => togglePin(),
    reset,
    delete: () => remove(),
    start,
  };

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    const quick = t.closest<HTMLElement>('[data-card-act]');
    if (quick) {
      const id = quick.closest<HTMLElement>('.rc')!.dataset.id!;
      if (quick.dataset.cardAct === 'pin') togglePin(id);
      else remove(id);
      return;
    }
    const card = t.closest<HTMLElement>('.rc');
    if (card) {
      openRecord(card.dataset.id!);
      return;
    }
    const act = t.closest<HTMLElement>('[data-act]');
    if (act) actions[act.dataset.act!]?.();
  });

  // portrait: gentle tilt toward the pointer, like the main menu
  port.addEventListener('pointerenter', () => {
    port.classList.remove('is-hover');
    void port.offsetWidth;
    port.classList.add('is-hover');
  });
  port.addEventListener('pointermove', (e) => {
    if (reducedMotion()) return;
    const r = port.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    port.style.setProperty('--ry', `${(nx * 6).toFixed(2)}deg`);
    port.style.setProperty('--rx', `${(-ny * 3).toFixed(2)}deg`);
    port.style.setProperty('--px', `${(-nx * 12).toFixed(1)}px`);
    port.style.setProperty('--py', `${(-ny * 8).toFixed(1)}px`);
  });
  port.addEventListener('pointerleave', () => {
    port.classList.remove('is-hover');
    ['--ry', '--rx', '--px', '--py'].forEach((v) => port.style.removeProperty(v));
  });

  const onKey = (e: KeyboardEvent) => {
    if (hasOverlay() || e.target instanceof HTMLInputElement) return;
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      if (el.classList.contains('is-open')) closeRecord();
      else back();
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      const cards = $$<HTMLElement>(scroll, '.rc');
      if (!cards.length) return;
      e.preventDefault();
      const cur = cards.findIndex((c) => c.dataset.id === openId || c === document.activeElement);
      const next = cards[Math.max(0, Math.min(cards.length - 1, cur < 0 ? 0 : cur + (k === 'ArrowDown' ? 1 : -1)))];
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      if (el.classList.contains('is-open') && next.dataset.id !== openId) openRecord(next.dataset.id!);
    } else if ((k === 'Enter' || k === ' ') && (e.target as Element).matches?.('.rc')) {
      e.preventDefault();
      openRecord((e.target as HTMLElement).dataset.id!);
    } else if (k === 'Enter' && el.classList.contains('is-open') && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      start();
    } else if (k.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey) {
      createRecord();
    } else if (k.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) {
      toCharacters();
    }
  };
  window.addEventListener('keydown', onKey);

  // ---------- music: the floor bars, the header waveform, and the beat on the open card ----------
  const stopFloor = mountStripVisualizer($<HTMLCanvasElement>(el, '.pr-floor'), {
    kind: 'floor',
    pitch: 9,
    fade: 'left',
    lean: 12,
    // the bars stop short of Reset and Start so the buttons stay clear
    stopAt: () => (el.classList.contains('is-open') ? $(el, '.pr-reset').getBoundingClientRect().left - 36 : null),
    onBeat: (b) => el.style.setProperty('--beat', b.toFixed(3)),
  });
  const stopWave = mountStripVisualizer($<HTMLCanvasElement>(el, '.pc-wave'), { kind: 'mirror', pitch: 5, fade: 'left' });

  ambience.setBand(null);
  ambience.setOpenLeft(() => port.getBoundingClientRect().right - 40);

  const onResize = () => settle(60);
  window.addEventListener('resize', onResize);

  // ---------- start ----------
  renderList(true);
  if (openId && byId(openId)) {
    const id = openId;
    openId = null;
    // coming back (e.g. from Character select): reopen the record once the screen has wiped in
    setTimeout(() => el.isConnected && openRecord(id), reducedMotion() ? 0 : 380);
  } else openId = null;
  settle(900);

  return () => {
    cancelAnimationFrame(slantRaf);
    cancelAnimationFrame(settleRaf);
    clearTimeout(noteTimer);
    stopFloor();
    stopWave();
    ambience.setOpenLeft(null);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
  };
}
