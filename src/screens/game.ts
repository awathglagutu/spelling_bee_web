import { go } from '../core/router';
import { ambience } from '../ui/ambience';
import { h, $, $$, esc, shuffle } from '../core/dom';
import { store } from '../core/store';
import { PLAYABLE, characterById } from '../data/characters';
import { DIFFICULTIES, TIER_IDS, HINT_TEXT, difficultyById, timeFor, touchBonus, speedFactor, tierFor, tierIndex, type DifficultyId } from '../data/difficulties';
import { WordDeck, isCorrect, isPrefix, definitionFor, type Word } from '../data/words';
import { artHTML } from '../ui/art';
import { fitNameHTML } from '../ui/fit';
import { icons, abilityIcon } from '../ui/icons';
import { openOverlay, hasOverlay, type OverlayHandle } from '../ui/overlay';
import { music } from '../audio/music';
import { narrator } from '../audio/narrator';
import { sfx } from '../audio/sfx';
import { botAttempt, botTiming } from '../game/bot';
import { EFFECTS, FREEZE_RECHARGE, FILL_RECHARGE, effectPower, type EffectId } from '../game/abilities';
import { checkAchievements } from '../game/achievements';
import { createRoom, configFrom, type Room, type MatchConfig } from '../net/room';
import type { HostMsg, PlayerMsg } from '../net/protocol';
import { Race, ERASER, touchTune, type Racer } from '../game/race';
import { PracticeDeck, secondsFor, tierOfWord, estimateLevel, newId, type PracticeRecord, type PracticeResult } from '../game/practice';
import { keyLabel } from './panels/settings';
import { reopenPractice } from './practice';
import { device } from '../ui/device';
import { createTouchKeys } from '../ui/touch-keys';

type Mode = 'solo' | 'host' | 'guest' | 'practice';

interface Params {
  mode: Mode;
  room?: Room;
  /** Practice: the record whose setup this run uses. */
  recordId?: string;
}

interface Seat {
  id: string;
  name: string;
  characterId: string;
  kind: 'you' | 'bot' | 'remote';
  host?: boolean;
  alive: boolean;
  score: number;
  /** Misspellings this seat can still survive (Extra lives ability). */
  lives: number;
  effect: EffectId;
  power: number;
  /** Plays on a touch screen (on-screen keyboard): gets a little extra time per word. */
  touch?: boolean;
  /** Akame: round when Fatal edge is ready again. */
  readyRound: number;
  /** Mahiru: word completions ready (0 or 1), and correct words towards the next one. */
  fill: number;
  fillProgress: number;
  /** Multiplayer: this player disconnected. */
  left?: boolean;
}

type Outcome = { attempt: string; reason: 'submit' | 'timeout' | 'fatal'; left?: number };

const SEATS = 5;

export function gameScreen(root: HTMLElement, params: Params) {
  ambience.setScene('match');
  const mode: Mode = params.mode ?? 'solo';
  const room = params.room;
  /** In a room the host's game runs the match; everyone else's follows it. */
  const net = mode !== 'solo' && room ? room : null;
  const isHost = mode === 'host' && !!net;
  const isGuest = mode === 'guest' && !!net;
  const profile = store.get();
  let S = profile.settings;
  let diff = difficultyById(profile.difficulty);

  // ---------- practice: just you, with the record's own words, timer and assists ----------
  const prec: PracticeRecord | null = mode === 'practice' ? (profile.practice.records.find((r) => r.id === params.recordId) ?? null) : null;
  const P = prec?.config ?? null;
  if (mode === 'practice' && !P) {
    // the record is gone (deleted elsewhere): back to the list
    setTimeout(() => go('practice'), 1000);
    return;
  }
  if (P) {
    const top = Math.max(...P.tiers.map((t) => tierIndex(t)));
    diff = { ...DIFFICULTIES[top], hint: P.hint, replays: P.replays < 0 ? Infinity : P.replays };
  }
  /** Everyone in a room plays with the host's difficulty and progression settings. */
  const applyConfig = (c: MatchConfig | null | undefined) => {
    if (!c) return;
    S = { ...profile.settings, progressive: c.progressive, speedRamp: c.speedRamp, roundsPerTier: c.roundsPerTier, charg: c.charg, countdown: c.countdown };
    diff = difficultyById(c.difficulty);
  };
  if (net) applyConfig(net.config);
  /** The top bar in a room: its name and difficulty (the code is in the room panel). */
  function roomLabel() {
    return `${esc(room?.name || `Room ${room?.code ?? ''}`)} · <b>${diff.label}</b>`;
  }
  const deck = new WordDeck(S.charg);
  const keys = S.keys;
  const bcast = (m: HostMsg) => {
    if (isHost) net!.send(m);
  };
  const toHost = (m: PlayerMsg) => {
    if (isGuest) net!.send(m);
  };

  let dead = false;
  const timeouts: number[] = [];
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      timeouts.push(window.setTimeout(resolve, ms));
    });

  music.duck(true);

  // ---------- seats ----------
  const makeSeat = (base: Pick<Seat, 'id' | 'name' | 'characterId' | 'kind' | 'host'>): Seat => {
    const c = characterById(base.characterId);
    const effect = c.ability.effect;
    const power = effectPower(c.ability);
    // Extra lives: can't be eliminated in solo; otherwise `power` extra lives
    const lives = effect === 'extra-life' ? (mode === 'solo' && base.kind === 'you' ? Infinity : Math.max(0, Math.round(power))) : 0;
    return { ...base, touch: base.kind === 'you' && device.touch, alive: true, score: 0, lives, effect, power, readyRound: 1, fill: effect === 'reveal' ? 1 : 0, fillProgress: 0 };
  };

  let seats: Seat[] = [];
  const fromRoom = (r: Room): Seat[] =>
    r.players.map((p) => makeSeat({ id: p.id, name: p.name, characterId: p.characterId, kind: p.isYou ? 'you' : p.isBot ? 'bot' : 'remote', host: p.isHost }));

  if (mode === 'solo') {
    const others = shuffle(PLAYABLE.filter((c) => c.id !== profile.characterId));
    const bots = others.slice(0, SEATS - 1).map((c, i) => makeSeat({ id: `bot${i}`, name: c.name, characterId: c.id, kind: 'bot' }));
    const you = makeSeat({ id: 'me', name: profile.name, characterId: profile.characterId, kind: 'you' });
    // You sit in the middle; the order never changes during the match.
    seats = [...bots.slice(0, 2), you, ...bots.slice(2)];
  } else if (P) {
    seats = [makeSeat({ id: 'me', name: profile.name, characterId: profile.characterId, kind: 'you' })];
  } else if (room) {
    seats = fromRoom(room);
  }
  const youSeat = () => seats.find((s) => s.kind === 'you')!;
  const seatById = (id: string | null | undefined) => seats.find((s) => s.id === id);
  const yourChar = characterById(profile.characterId);
  /** In practice the ability is off unless the record turns it on, and then uses the record's settings. */
  const yourEffect: EffectId = P && !P.ability.on ? 'none' : yourChar.ability.effect;
  const yourPower = P && yourEffect === 'time-freeze' ? P.ability.freezeSec : P && yourEffect === 'reveal' ? P.ability.revealShare : effectPower(yourChar.ability);
  const freezeRecharge = P ? Math.max(1, P.ability.freezeEvery) : FREEZE_RECHARGE;
  /** Mahiru: share of the timer that passes before letters appear, and whether the ability key completes words. */
  const revealAt = P ? P.ability.revealAt : 0.5;
  const canComplete = !P || P.ability.complete;
  if (P) {
    const me = youSeat();
    me.effect = yourEffect;
    me.lives = 0; // practice has its own lives (see plives)
    me.fill = yourEffect === 'reveal' && canComplete ? 1 : 0;
  }
  const pdeck = P ? new PracticeDeck(P) : null;
  /** Every word of the run so far. */
  const plog: Array<{ w: Word; ok: boolean; again: boolean; attempt: string; secs: number; guided?: boolean }> = [];
  /** Words spelled without help (guided words don't count toward accuracy). */
  const cleanOk = () => plog.filter((x) => x.ok && !x.guided).length;
  /** Misses left before the run ends (Infinity: keep going). */
  let plives = P?.onMiss === 'lives' ? P.lives : P?.onMiss === 'sudden' ? 1 : Infinity;
  /** Akame's edge drill: this word fails on one wrong letter. Nene: this word's letters have been shown. */
  let edgeWord = false;
  let guidedWord = false;
  const guiding = !!P && yourEffect === 'extra-life';
  let inWord = false;

  /** Is an alive opponent of `s` holding this effect? */
  // ---------- Fatal edge (Akame) ----------
  // Only when it's used: once the mark lands, the rival is under it until their turn ends, and
  // the blade cuts back, so the holder is under it too until the end of their own next turn.
  let markedId: string | null = null;
  let markedBy: Seat | null = null;
  /** Holders under their own blade. true = it landed during their turn, so it lasts through one more turn end. */
  const edged = new Map<string, boolean>();
  /** Whose turn it is right now (null between turns). */
  let turnSeatId: string | null = null;
  const fatalFor = (s: Seat) => edged.has(s.id) || markedId === s.id || (edgeWord && s.kind === 'you');

  // ---------- DOM ----------
  const modeLabel = P
    ? `<span class="mode-tag">${icons.target}Practice</span><b class="mode-name">${esc(prec!.name)}</b>`
    : mode === 'solo'
      ? `Solo · <b>${diff.label}</b> Lv.${diff.level}`
      : roomLabel();

  const el = h(`
  <div class="game ${P ? 'game--practice' : ''}" data-phase="${mode === 'solo' || P ? 'play' : 'lobby'}">
    <header class="game-top reveal-down">
      <div class="game-top-left">
        <button class="icon-btn js-exit" data-sfx aria-label="Leave match">${icons.exit}</button>
        <button class="icon-btn icon-btn--sm js-match-music" data-sfx aria-label="Music during the match" title="Music during the match"></button>
      </div>
      <div class="game-mode">${modeLabel}</div>
      <div class="game-meta">
        <span class="meta-chip js-tier" title="Current word list"></span>
        <span class="meta-chip js-speed" title="Timer length compared to round 1"></span>
        <span class="game-round">Round <b class="js-round">–</b></span>
      </div>
    </header>

    <div class="lineup"></div>

    <div class="stage">
      <div class="stage-status">
        <span class="stage-who js-who"></span>
        <span class="stage-what js-what"></span>
      </div>
      <div class="effects js-effects"></div>
      <div class="word-row">
        <button class="replay-btn js-replay" data-sfx aria-label="Hear the word again">
          ${icons.speaker}<span class="replay-count js-replays"></span>
        </button>
        <div class="tiles js-tiles" aria-live="polite"></div>
        <span class="enter-hint js-enter"><kbd>Enter</kbd></span>
      </div>
      <div class="correction js-correction"></div>
      <div class="timer">
        <div class="timer-track"><div class="timer-fill js-fill"></div></div>
        <span class="timer-num js-num"></span>
      </div>
      <div class="countdown js-countdown"></div>
      <div class="banner js-banner"></div>
      <div class="slash js-slash"><i></i></div>
      <div class="race-slot js-race"></div>
    </div>

    <div class="lobby"></div>

    <footer class="game-bottom reveal-up" style="--d:.2s">
      <div class="hint-card">
        <div class="hint-head"><small>${icons.bulb} Definition</small><button class="link-btn js-reveal" data-sfx hidden>Reveal <kbd>${esc(keyLabel(keys.hint))}</kbd></button></div>
        <p class="js-hint">—</p>
      </div>
      <button class="ability-card js-ability" data-effect="${yourEffect}" style="--c:${yourChar.accent}" data-sfx>
        <span class="ability-ico"><i></i>${abilityIcon(yourEffect)}</span>
        <span class="ability-text">
          <small class="js-ab-kind"></small>
          <b>${esc(yourChar.ability.name)}</b>
          <em class="js-ab-status"></em>
        </span>
        <span class="ability-key js-ab-key"></span>
        <span class="ability-charge js-ab-charge"></span>
      </button>
      <div class="chips">
        <div class="stat-chip"><small>Score</small><b class="js-score">0</b></div>
        <div class="stat-chip"><small>Streak</small><b class="js-streak">0</b></div>
        <div class="stat-chip"><small>Alive</small><b class="js-alive">–</b></div>
      </div>
    </footer>

    <input class="ghost-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Type your spelling" />
  </div>`);
  root.append(el);

  const lineup = $(el, '.lineup');
  if (P) {
    // practice names its counters differently: words instead of rounds, accuracy instead of players alive
    $(el, '.game-round').innerHTML = `Word <b class="js-round">–</b><em class="js-rtotal"></em>`;
    const smalls = $$(el, '.stat-chip small');
    smalls[0].textContent = 'Correct';
    smalls[2].textContent = 'Accuracy';
  }
  const tilesEl = $(el, '.js-tiles');
  const ghost = $<HTMLInputElement>(el, '.ghost-input');
  // Touch screens: an on-screen keyboard instead of the phone's own (which would cover the match)
  const touchKeys = device.touch ? createTouchKeys() : null;
  if (touchKeys) {
    $(el, '.game-bottom').insertBefore(touchKeys.el, $(el, '.js-ability'));
    ghost.readOnly = true;
    ghost.inputMode = 'none';
  }
  /** Typing goes through the hidden input with a physical keyboard; never on touch (no phone keyboard). */
  const focusGhost = () => {
    if (!touchKeys) ghost.focus({ preventScroll: true });
  };
  const fill = $(el, '.js-fill');
  const num = $(el, '.js-num');

  // ---------- lineup ----------
  const livesHTML = (s: Seat) =>
    s.lives === Infinity ? `<span class="seat-lives is-inf" title="Can't be eliminated">${icons.heart}∞</span>` : s.lives > 0 ? `<span class="seat-lives" title="Extra lives">${icons.heart.repeat(s.lives)}</span>` : '';

  const seatHTML = (s: Seat, isNew = false) => {
    const c = characterById(s.characterId);
    const tag = s.kind === 'you' ? 'You' : s.kind === 'bot' ? 'Bot' : s.host ? 'Host' : 'Player';
    return `
    <div class="seat ${s.kind === 'you' ? 'is-you' : ''} ${isNew ? 'is-new' : ''} ${s.alive ? '' : 'is-out'}" data-id="${s.id}" style="--c:${c.accent}">
      <div class="seat-in">
        <div class="seat-art">${artHTML(c, 'match')}</div>
        <span class="seat-turn">${icons.bolt} Spelling</span>
        <span class="seat-callout"></span>
        <span class="seat-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><b>${icons.sword} <span class="sm-marked">Marked</span><span class="sm-edged">Double-edged</span></b></span>
        ${isHost && s.kind === 'bot' && el?.dataset.phase === 'lobby' ? `<button class="seat-kick js-kick" data-id="${s.id}" data-sfx aria-label="Remove bot">${icons.x}</button>` : ''}
        <svg class="seat-x" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="12" y1="10" x2="88" y2="90" pathLength="100"/><line x1="88" y1="10" x2="12" y2="90" pathLength="100"/>
        </svg>
        <div class="seat-plate">
          <span class="seat-name">
            ${fitNameHTML(s.name, 'fit-name seat-name-text')}
            <small>${s.host ? icons.crown : ''}${tag}<span class="seat-lives-wrap">${livesHTML(s)}</span></small>
          </span>
          <span class="seat-score">${s.score}</span>
        </div>
      </div>
    </div>`;
  };

  /** The rules of this run, as small chips on the board. */
  const ruleChips = () => {
    if (!P) return '';
    const out: string[] = [];
    if (yourEffect === 'speed-duel') {
      const a = P.ability;
      out.push(`${icons.bolt} Typing race`, `Words: ${a.raceTier < 0 ? 'climb' : DIFFICULTIES[a.raceTier].label}`, `${a.raceStart} eraser`, a.raceSurge ? 'Surge on' : 'No surge');
    } else {
      out.push(P.timer === 'off' ? 'No timer' : P.timer === 'fixed' ? `${P.fixed}s per word` : `${P.base}s + ${P.perLetter}s/letter`);
      if (P.speedUp && P.timer !== 'off') out.push('Speeding up');
      out.push(`Hints: ${{ full: 'full', definition: 'definition', 'on-request': 'on request', none: 'none' }[P.hint]}`);
      if (P.requeue) out.push('Missed words return');
      if (guiding) out.push(`${icons.heart} Guided letters on Enter`);
      else if (yourEffect !== 'none') out.push(`${abilityIcon(yourEffect)} ${esc(yourChar.ability.name)}`);
    }
    return out.map((t) => `<span>${t}</span>`).join('');
  };
  const boardHTML = () => `
    <div class="pboard">
      <span class="pboard-bg" aria-hidden="true"></span>
      <div class="pboard-head">
        <span class="pboard-tag">${icons.target}<b>Practice</b></span>
        <b class="pboard-name">${esc(prec!.name)}</b>
        <span class="pboard-lv">≈ Lv.${estimateLevel(P!, yourChar.ability.effect)}</span>
      </div>
      <div class="pboard-main">
        <div class="pboard-count"><small class="js-pcount-k">Word</small><b><span class="js-pnum">0</span><em class="js-ptotal"></em></b></div>
        <div class="pboard-acc"><small class="js-pacc-k">Accuracy</small><b class="js-pacc">–</b><i class="pboard-acc-bar"><i class="js-paccbar"></i></i></div>
        <div class="pboard-lives js-plives"></div>
      </div>
      <div class="ptrack js-ptrack" aria-label="Words in this run"></div>
      <div class="pboard-rules">${ruleChips()}</div>
    </div>`;

  let boardLogged = 0;
  /** Words done, the current one, and what's left: one slanted marker each. */
  const updateBoard = () => {
    if (!P || !pdeck) return;
    const board = lineup.querySelector('.pboard');
    if (!board) return;
    const you = youSeat();
    if (yourEffect === 'speed-duel') {
      // the race: words typed now, against this record's best
      const best = prec?.best?.correct ?? 0;
      $(board, '.js-pcount-k').textContent = 'Words typed';
      $(board, '.js-pnum').textContent = String(you.score);
      $(board, '.js-ptotal').textContent = '';
      $(board, '.js-pacc-k').textContent = 'Best run';
      $(board, '.js-pacc').textContent = best ? `${best} words` : '–';
      $(board, '.js-paccbar').style.width = best ? `${Math.min(100, (you.score / best) * 100)}%` : '0%';
      $(board, '.js-ptrack').innerHTML = '';
      return;
    }
    const done = plog.length;
    const ok = cleanOk();
    const rem = pdeck.remaining();
    const planned = done + (inWord ? 1 : 0) + rem;
    $(board, '.js-pnum').textContent = String(Math.max(pdeck.dealt, 0));
    $(board, '.js-ptotal').textContent = planned === Infinity ? ' / ∞' : ` / ${planned}`;
    $(el, '.js-rtotal').textContent = planned === Infinity ? '' : `/${planned}`;
    const acc = done ? Math.round((ok / done) * 100) : null;
    $(board, '.js-pacc').textContent = acc === null ? '–' : `${acc}%`;
    $(board, '.js-paccbar').style.width = `${acc ?? 0}%`;
    // lives
    const lv = $(board, '.js-plives');
    if (P.onMiss === 'lives') lv.innerHTML = `<small>Lives</small><span>${Array.from({ length: P.lives }, (_, i) => `<i class="${i < plives ? '' : 'is-lost'}">${icons.heart}</i>`).join('')}</span>`;
    else if (P.onMiss === 'sudden') lv.innerHTML = `<small>Sudden death</small><span class="pboard-sd">One miss ends it</span>`;
    else lv.innerHTML = `<small>Misses</small><b>${plog.filter((x) => !x.ok).length}</b>`;
    // the track: endless runs show the latest words
    const fresh = plog.length !== boardLogged;
    boardLogged = plog.length;
    // finished words stand as tall as they are long, so the track reads like a waveform of the run
    const tall = (w: Word) => Math.min(1, 0.32 + w.word.length / 22);
    const marks = plog.map(
      (x, i) =>
        `<i class="pt ${x.guided && x.ok ? 'is-guided' : x.ok ? 'is-ok' : 'is-miss'} ${x.again ? 'is-again' : ''} ${fresh && i === plog.length - 1 ? 'is-last' : ''}" style="--h:${tall(x.w).toFixed(2)}" title="${esc(x.w.word)}"></i>`,
    );
    if (inWord) marks.push(`<i class="pt is-now"></i>`);
    if (rem !== Infinity) for (let i = 0; i < rem; i++) marks.push(`<i class="pt"></i>`);
    const shown = planned === Infinity ? marks.slice(-48) : marks;
    const track = $(board, '.js-ptrack');
    track.style.setProperty('--n', String(Math.max(shown.length, 10)));
    track.innerHTML = shown.join('');
  };

  const renderLineup = (newIds: string[] = []) => {
    if (P) {
      lineup.classList.add('lineup--practice');
      lineup.innerHTML = seatHTML(youSeat(), true) + boardHTML();
      updateBoard();
      return;
    }
    const inLobby = el.dataset.phase === 'lobby';
    const empty = inLobby ? Math.max(0, (room?.maxPlayers ?? SEATS) - seats.length) : 0;
    lineup.innerHTML =
      seats.map((s) => seatHTML(s, newIds.includes(s.id))).join('') +
      Array.from({ length: empty }, () => `<div class="seat seat--empty"><div class="seat-in"><span>Open seat</span></div></div>`).join('');
    lineup.style.setProperty('--n', String(seats.length + empty));
  };
  renderLineup(seats.map((s) => s.id));

  const seatEl = (s: Seat) => $(lineup, `.seat[data-id="${s.id}"]`);
  const setActive = (s: Seat | null) => {
    $$(lineup, '.seat').forEach((e) => e.classList.toggle('is-active', !!s && e.dataset.id === s.id));
  };
  const updateLives = (s: Seat) => {
    const w = seatEl(s)?.querySelector('.seat-lives-wrap');
    if (w) w.innerHTML = livesHTML(s);
  };
  const updateStats = () => {
    const you = youSeat();
    $(el, '.js-score').textContent = String(you?.score ?? 0);
    $(el, '.js-streak').textContent = String(streak);
    if (P) {
      const ok = cleanOk();
      $(el, '.js-alive').textContent = plog.length ? `${Math.round((ok / plog.length) * 100)}%` : '–';
      updateBoard();
    } else $(el, '.js-alive').textContent = `${seats.filter((s) => s.alive).length}/${seats.length}`;
    seats.forEach((s) => {
      const sc = seatEl(s)?.querySelector('.seat-score');
      if (sc) sc.textContent = String(s.score);
    });
  };

  /** Ability name pops up on a seat (e.g. "Fatal Edge"). */
  const callout = (s: Seat, text: string) => {
    const c = seatEl(s)?.querySelector<HTMLElement>('.seat-callout');
    if (!c) return;
    c.textContent = text;
    c.classList.remove('is-in');
    void c.offsetWidth;
    c.classList.add('is-in');
  };

  /** Big centre banner for ability triggers and word-list changes. */
  const banner = async (kicker: string, title: string, sub: string, color?: string) => {
    const b = $(el, '.js-banner');
    b.style.setProperty('--c', color ?? 'var(--accent)');
    b.innerHTML = `<div class="banner-in"><small>${esc(kicker)}</small><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
    b.classList.remove('is-in');
    void b.offsetWidth;
    b.classList.add('is-in');
    await wait(1700);
  };

  // ---------- progression (timer speed + word list) ----------
  let round = 1;
  let tier = tierIndex(diff.id);
  let highestTier = tier;
  const updateMeta = () => {
    const d = DIFFICULTIES[tier];
    const tierChip = $(el, '.js-tier');
    tierChip.innerHTML = `Words <b class="tier-text-${tier}">${d.label}</b>`;
    if (P) {
      const sp = $(el, '.js-speed');
      const n = Math.max(1, pdeck?.dealt ?? 1);
      if (yourEffect === 'speed-duel') {
        tierChip.innerHTML = '';
        sp.innerHTML = `<b>Typing race</b>`;
        return;
      }
      sp.innerHTML = racing
        ? `<b>Typing race</b>`
        : P.timer === 'off'
          ? `Timer <b>Off</b>`
          : P.speedUp
            ? `Timer <b>${Math.round(Math.max(0.5, 1 - 0.02 * (n - 1)) * 100)}%</b>`
            : `Timer <b>${P.timer === 'fixed' ? `${P.fixed}s` : `${P.base}s+`}</b>`;
      sp.classList.toggle('is-hot', P.speedUp && n > 10);
      return;
    }
    const f = racing ? null : speedFactor(round, S);
    $(el, '.js-speed').innerHTML = f === null ? `<b>Typing race</b>` : `Timer <b>${Math.round(f * 100)}%</b>`;
    $(el, '.js-speed').classList.toggle('is-hot', f !== null && f < 0.8);
  };

  // ---------- word tiles ----------
  let typed = '';
  interface TileOpts {
    slots?: number;
    other?: boolean;
    caret?: boolean;
    /** Letters shown faintly in empty slots (Speed typing word, revealed letters). */
    ghosts?: Map<number, string>;
    /** Mark typed letters that don't match the shown word (Speed typing, guided letters). */
    target?: string;
    /** Nene's guided letters: the ghosts are the whole word, shown faintly. */
    guide?: boolean;
  }
  const renderTiles = (text: string, opts: TileOpts = {}) => {
    const len = Math.max(text.length, opts.slots ?? 0, 1);
    tilesEl.style.setProperty('--len', String(len));
    tilesEl.classList.toggle('is-other', !!opts.other);
    tilesEl.classList.remove('is-ok', 'is-bad');
    let html = '';
    for (let i = 0; i < Math.max(text.length, opts.slots ?? 0); i++) {
      const ch = text[i];
      const g = opts.ghosts?.get(i);
      if (ch) {
        const wrong = opts.target && opts.target[i] !== ch;
        html += `<span class="tile ${wrong ? 'tile--wrong' : ''}">${esc(ch)}</span>`;
      } else if (g) {
        html += `<span class="tile tile--ghost ${opts.guide ? `tile--guide ${i === text.length ? 'is-next' : ''}` : ''}" style="--i:${i}">${esc(g)}</span>`;
      } else {
        html += `<span class="tile tile--slot"></span>`;
      }
    }
    if (opts.caret) html += `<span class="caret"></span>`;
    if (!text && !opts.slots && !opts.caret) html = `<span class="tiles-empty">· · ·</span>`;
    tilesEl.innerHTML = html;
  };

  // ---------- timer (with pause and freeze) ----------
  let timerPaused = false;
  interface TimerCtl {
    stop(): void;
    left(): number;
    fraction(): number;
    freeze(seconds: number): void;
    frozen(): boolean;
    /** Back to full time (Nene's guided letters). */
    refill(): void;
  }
  let activeTimer: TimerCtl | null = null;
  /** In a room: the timer shown while someone else spells (their own game decides when it ends). */
  let otherTimer: TimerCtl | null = null;
  /**
   * `seconds` may be Infinity (practice without a timer): the bar stays full and never runs out;
   * `ref` is then the length used for time-based effects (letters revealing).
   */
  const startTimer = (seconds: number, onTimeout: () => void, onTick?: (fractionUsed: number) => void, ref?: number): TimerCtl => {
    const untimed = !Number.isFinite(seconds);
    const base = untimed ? (ref ?? 10) : seconds;
    el.classList.toggle('is-untimed', untimed);
    let elapsed = 0;
    let frozenLeft = 0;
    let last = performance.now();
    let lastWhole = Math.ceil(seconds);
    let raf = 0;
    let stopped = false;
    el.classList.remove('is-danger', 'is-frozen');
    const frame = (now: number) => {
      if (stopped || dead) return;
      const dt = (now - last) / 1000;
      last = now;
      if (frozenLeft > 0) {
        frozenLeft -= dt;
        if (frozenLeft <= 0) {
          el.classList.remove('is-frozen');
          sfx.unfreeze();
        }
      } else if (!timerPaused) {
        elapsed += dt;
      }
      const left = untimed ? Infinity : Math.max(0, seconds - elapsed);
      fill.style.transform = untimed ? 'scaleX(1)' : `scaleX(${left / seconds})`;
      num.textContent = frozenLeft > 0 ? `❄ ${frozenLeft.toFixed(1)}` : untimed ? '∞' : left > 0 ? left.toFixed(1) : '0.0';
      const whole = untimed ? 0 : Math.ceil(left);
      if (!untimed && left <= 3 && left > 0 && frozenLeft <= 0) {
        el.classList.add('is-danger');
        if (whole < lastWhole) sfx.tick();
      } else el.classList.remove('is-danger');
      lastWhole = whole;
      onTick?.(elapsed / base);
      if (left <= 0) {
        stopped = true;
        el.classList.remove('is-danger');
        onTimeout();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const ctl: TimerCtl = {
      stop() {
        stopped = true;
        cancelAnimationFrame(raf);
        el.classList.remove('is-danger', 'is-frozen');
        if (activeTimer === ctl) activeTimer = null;
      },
      left: () => (untimed ? Infinity : Math.max(0, seconds - elapsed)),
      fraction: () => elapsed / base,
      freeze(sec) {
        frozenLeft = sec;
        el.classList.add('is-frozen');
        el.classList.remove('is-danger');
      },
      frozen: () => frozenLeft > 0,
      refill() {
        elapsed = 0;
        lastWhole = Math.ceil(seconds);
        el.classList.remove('is-danger');
        fill.classList.remove('is-refill');
        void fill.offsetWidth;
        fill.classList.add('is-refill');
      },
    };
    activeTimer = ctl;
    return ctl;
  };
  const resetTimer = () => {
    fill.style.transform = 'scaleX(1)';
    num.textContent = '';
  };

  // ---------- status / hint / effects ----------
  const setStatus = (who: string, what: string) => {
    $(el, '.js-who').innerHTML = who;
    $(el, '.js-what').textContent = what;
  };

  let hintRevealed = false;
  let hintFor: Word | null = null;
  const setHint = async (w: Word | null, yourTurn: boolean) => {
    const hint = $(el, '.js-hint');
    const reveal = $(el, '.js-reveal');
    reveal.hidden = true;
    hintFor = w;
    if (!w) {
      hint.textContent = '—';
      return;
    }
    if (racing) {
      hint.textContent = 'Typing race: words get harder as you go, and the eraser keeps speeding up. It surges when someone pulls far ahead. Don’t get caught.';
      return;
    }
    const hidden = yourTurn && (diff.hint === 'none' || (diff.hint === 'on-request' && !hintRevealed));
    if (hidden) {
      hint.textContent = diff.hint === 'none' ? 'No hints on this difficulty.' : 'Hidden on this difficulty. Revealing it resets your streak.';
      reveal.hidden = diff.hint !== 'on-request';
      return;
    }
    if (!w.definition) hint.textContent = 'Looking up the definition…';
    const def = await definitionFor(w);
    if (hintFor !== w) return;
    hint.textContent = def || 'No definition available for this word.';
  };

  /** Chips above the word showing what's affecting you right now. */
  const renderEffects = (show: boolean) => {
    const box = $(el, '.js-effects');
    if (!show) {
      box.innerHTML = '';
      return;
    }
    const you = youSeat();
    const chips: string[] = [];
    if (P) {
      if (edgeWord) chips.push(`<span class="fx fx--danger fx--marked">${icons.sword} Edge drill: one wrong letter fails this word</span>`);
      if (P.onMiss === 'sudden') chips.push(`<span class="fx fx--danger">${icons.bolt} Sudden death: one miss ends the run</span>`);
      else if (P.onMiss === 'lives') chips.push(`<span class="fx">${icons.heart} ${plives} ${plives === 1 ? 'life' : 'lives'} left</span>`);
      if (guiding) chips.push(`<span class="fx">${icons.heart} ${guidedWord ? 'Follow the letters' : 'Stuck? Press Enter to see the letters'}</span>`);
      if (yourEffect === 'reveal') chips.push(`<span class="fx">${icons.eye} Letters reveal at ${Math.round(revealAt * 100)}% ${P.timer === 'off' ? 'of a usual timer' : 'of the timer'}</span>`);
      box.innerHTML = chips.join('');
      return;
    }
    if (markedId === you.id && markedBy)
      chips.push(`<span class="fx fx--danger fx--marked">${icons.sword} Marked by ${esc(markedBy.name)}: one wrong letter and you’re out</span>`);
    else if (edged.has(you.id))
      chips.push(`<span class="fx fx--danger fx--marked">${icons.sword} Double-edged: one wrong letter and you’re out${edged.get(you.id) ? ' until your next turn ends' : ''}</span>`);
    if (you.lives === Infinity) chips.push(`<span class="fx">${icons.heart} Can’t be eliminated</span>`);
    else if (you.lives > 0) chips.push(`<span class="fx">${icons.heart} ${you.lives} extra ${you.lives === 1 ? 'life' : 'lives'}</span>`);
    if (yourEffect === 'reveal') chips.push(`<span class="fx">${icons.eye} Letters reveal at half time</span>`);
    box.innerHTML = chips.join('');
  };

  // ---------- your ability (HUD) ----------
  let freezeCharges = yourEffect === 'time-freeze' ? 1 : 0;
  let freezeProgress = 0;
  let abilityUses = 0;
  const renderAbility = () => {
    const card = $(el, '.js-ability');
    const fx = EFFECTS[yourEffect];
    const kind = $(el, '.js-ab-kind');
    const status = $(el, '.js-ab-status');
    const key = $(el, '.js-ab-key');
    const charge = $(el, '.js-ab-charge');
    card.classList.remove('is-ready', 'is-active', 'is-passive', 'is-none', 'is-cooldown');
    charge.style.removeProperty('--p');
    if (yourEffect === 'none') {
      card.classList.add('is-none');
      kind.textContent = 'Ability';
      status.textContent = P && yourChar.ability.effect !== 'none' ? 'Off in this practice' : 'Cosmetic character';
      key.textContent = '';
      return;
    }
    if (yourEffect === 'reveal' && !canComplete) {
      card.classList.add('is-passive');
      kind.textContent = 'Practice · passive';
      status.textContent = `Letters appear at ${Math.round(revealAt * 100)}% of the timer`;
      key.textContent = '';
      return;
    }
    if (P && yourEffect === 'fatal-edge') {
      card.classList.add(edgeWord ? 'is-active' : 'is-passive');
      kind.textContent = 'Practice · edge drill';
      status.textContent = edgeWord ? 'This word is on the edge: no slips' : P.ability.edgeEvery > 1 ? `Every ${P.ability.edgeEvery}rd word is on the edge` : 'Every word is on the edge';
      key.textContent = '';
      return;
    }
    if (guiding) {
      card.classList.add(guidedWord ? 'is-active' : yourTurnActive ? 'is-ready' : 'is-passive');
      kind.textContent = 'Practice · guided letters';
      status.textContent = guidedWord ? 'Showing this word’s letters' : 'Stuck? Enter shows the letters';
      key.innerHTML = '<kbd>Enter</kbd>';
      return;
    }
    if (yourEffect === 'reveal') {
      // Little Heart's Voices: letters reveal by themselves, and Tab completes the word
      const me = youSeat();
      kind.textContent = 'Active ability';
      key.innerHTML = `<kbd>${esc(keyLabel(keys.ability))}</kbd>`;
      if (racing) {
        card.classList.add('is-cooldown');
        status.textContent = 'Not used in the typing race';
      } else if (filling && yourTurnActive) {
        card.classList.add('is-active');
        status.textContent = 'Completing the word…';
      } else if (me.fill > 0) {
        card.classList.add('is-ready');
        status.textContent = yourTurnActive ? 'Ready · complete this word' : 'Ready · completes a word on your turn';
      } else {
        card.classList.add('is-cooldown');
        status.textContent = `Recharging · ${me.fillProgress}/${FILL_RECHARGE} words spelled yourself`;
        charge.style.setProperty('--p', String(me.fillProgress / FILL_RECHARGE));
      }
      return;
    }
    if (fx.kind === 'passive') {
      card.classList.add('is-passive');
      kind.textContent = P ? 'Practice · typing race' : 'Passive ability';
      status.textContent = P ? 'A race on your own: stay ahead of the eraser' : yourChar.ability.desc || fx.summary;
      key.textContent = '';
      return;
    }
    kind.textContent = 'Active ability';
    key.innerHTML = `<kbd>${esc(keyLabel(keys.ability))}</kbd>`;
    const you = youSeat();
    if (yourEffect === 'fatal-edge') {
      const left = you.readyRound - round;
      if (racing) {
        card.classList.add('is-cooldown');
        status.textContent = 'Not used in the typing race';
      } else if (marking && markedBy === null) {
        card.classList.add('is-active');
        status.textContent = 'Choosing a target…';
      } else if (markedBy === you && markedId) {
        card.classList.add('is-active');
        status.textContent = `Marked: ${seats.find((x) => x.id === markedId)?.name ?? ''}`;
      } else if (edged.has(you.id)) {
        card.classList.add('is-active');
        status.textContent = 'Double-edged · no slips on your turn';
      } else if (left <= 0) {
        card.classList.add('is-ready');
        status.textContent = 'Ready · mark a random rival';
      } else {
        card.classList.add('is-cooldown');
        status.textContent = `Recharging · ${left} ${left === 1 ? 'round' : 'rounds'}`;
        charge.style.setProperty('--p', String(1 - left / Math.max(1, Math.round(you.power))));
      }
      return;
    }
    // Time freeze
    if (activeTimer?.frozen() || race?.isFrozen()) {
      card.classList.add('is-active');
      status.textContent = racing ? 'The eraser is frozen' : 'Time is frozen';
    } else if (freezeCharges > 0) {
      card.classList.add('is-ready');
      status.textContent = racing ? `Ready · freezes the eraser ${yourPower}s` : yourTurnActive ? `Ready · freezes the timer ${yourPower}s` : 'Ready · use it on your turn';
    } else {
      card.classList.add('is-cooldown');
      status.textContent = `Recharging · ${freezeProgress}/${freezeRecharge} correct words`;
      charge.style.setProperty('--p', String(freezeProgress / freezeRecharge));
    }
  };

  const nudgeAbility = () => {
    sfx.deny();
    const card = $(el, '.js-ability');
    card.classList.remove('is-nudge');
    void card.offsetWidth;
    card.classList.add('is-nudge');
  };

  let askedMarkAt = -1e9;
  const useAbility = () => {
    const you = youSeat();
    if (!you?.alive || el.dataset.phase !== 'play') return nudgeAbility();
    if (P && yourEffect === 'fatal-edge') return nudgeAbility();
    if (yourEffect === 'fatal-edge') {
      if (racing || marking || round < you.readyRound || !matchLive) return nudgeAbility();
      abilityUses++;
      if (isGuest) {
        // the host rolls the roulette so everyone sees the same target
        if (performance.now() - askedMarkAt < 3000) return nudgeAbility();
        askedMarkAt = performance.now();
        toHost({ t: 'p-ability' });
      } else markRival(you);
      renderAbility();
      return;
    }
    if (yourEffect === 'reveal') {
      if (racing || filling || !autoFill || you.fill <= 0) return nudgeAbility();
      autoFill();
      return;
    }
    if (yourEffect !== 'time-freeze' || freezeCharges <= 0) return nudgeAbility();
    if (racing && race && race.isRacer(you.id)) {
      if (race.isFrozen()) return nudgeAbility();
      race.freeze(yourPower);
    } else if (yourTurnActive && activeTimer && !activeTimer.frozen()) {
      activeTimer.freeze(yourPower);
    } else return nudgeAbility();
    freezeCharges--;
    freezeProgress = 0;
    abilityUses++;
    if (isHost) bcast({ t: 'freeze', seat: you.id, seconds: yourPower });
    else toHost({ t: 'p-ability' });
    sfx.freeze();
    ambience.burstAt(yourChar, seatEl(you), true);
    callout(you, yourChar.ability.name);
    if (!P) {
      store.updateStats((st) => (st.counters.freezes = (st.counters.freezes ?? 0) + 1));
      checkAchievements();
    }
    renderAbility();
    setTimeout(renderAbility, yourPower * 1000 + 50);
  };
  $(el, '.js-ability').addEventListener('click', useAbility);

  // ---------- your turn ----------
  let streak = 0;
  let bestStreak = 0;
  let yourTurnActive = false;
  let submit: (() => void) | null = null;
  /** Mahiru: complete the current word (set while it's your turn). */
  let autoFill: (() => void) | null = null;
  let replaysLeft = 0;
  let currentWord: Word | null = null;
  let tileState: TileOpts = {};
  let missesThisMatch = 0;

  const updateReplay = () => {
    const btn = $<HTMLButtonElement>(el, '.js-replay');
    const show = yourTurnActive;
    btn.classList.toggle('is-hidden', !show);
    btn.disabled = !show || replaysLeft <= 0;
    $(el, '.js-replays').textContent = replaysLeft === Infinity ? '' : String(replaysLeft);
  };

  const replay = () => {
    if (!yourTurnActive || !currentWord || replaysLeft <= 0) return;
    replaysLeft--;
    sfx.click();
    narrator.sayWord(currentWord, { intro: false });
    updateReplay();
  };

  const revealHint = () => {
    if (!yourTurnActive || diff.hint !== 'on-request' || hintRevealed || !currentWord) return;
    hintRevealed = true;
    streak = 0;
    sfx.click();
    setHint(currentWord, true);
    updateStats();
  };

  let fatalFinish: (() => void) | null = null;

  /** Tell the room what you've typed (they see your letters appear). */
  const shareTyped = () => {
    if (isHost) bcast({ t: 'typed', seat: youSeat().id, text: typed });
    else toHost({ t: 'p-typed', text: typed });
  };
  // ---------- Little Heart's Voices: completing the word (Mahiru) ----------
  /** The seat whose current word was completed by the ability (it scores, but isn't "spelled"). */
  let filledSeat: string | null = null;
  let filling = false;
  /**
   * The rest of the word writes itself in her colour: wrong letters dissolve, the missing ones
   * float down one by one, then a light sweeps across the finished word. `emit` shares each step.
   */
  const playFill = async (s: Seat, from: string, word: string, opts: TileOpts, emit: (text: string) => void) => {
    filling = true;
    s.fill = 0;
    s.fillProgress = 0;
    filledSeat = s.id;
    const c = characterById(s.characterId);
    let ok = 0;
    while (ok < from.length && ok < word.length && from[ok] === word[ok]) ok++;
    const look: TileOpts = { ...opts, slots: word.length, caret: false, ghosts: undefined };
    const grace = (upTo: number) => {
      const tiles = tilesEl.querySelectorAll<HTMLElement>('.tile');
      for (let j = ok; j < upTo; j++) tiles[j]?.classList.add('tile--grace');
      return tiles;
    };
    tilesEl.style.setProperty('--gc', c.accent);
    tilesEl.classList.add('is-gracing');
    callout(s, c.ability.name);
    if (s.kind === 'you') {
      if (isHost) bcast({ t: 'callout', seat: s.id, text: c.ability.name, burst: true });
      else toHost({ t: 'p-fx', text: c.ability.name });
    } else if (isHost) bcast({ t: 'callout', seat: s.id, text: c.ability.name, burst: true });
    sfx.ability();
    ambience.burstAt(c, tilesEl, s.kind === 'you');
    renderAbility();
    // wrong letters dissolve first
    if (from.length > ok) {
      renderTiles(from, look);
      tilesEl.querySelectorAll<HTMLElement>('.tile').forEach((t, j) => j >= ok && t.classList.add('tile--fade'));
      await wait(240);
    }
    let text = word.slice(0, ok);
    renderTiles(text, look);
    emit(text);
    const step = Math.max(55, Math.min(95, 560 / Math.max(1, word.length - ok)));
    for (let i = ok; i < word.length && !dead; i++) {
      await wait(step);
      text = word.slice(0, i + 1);
      renderTiles(text, look);
      grace(text.length)[i]?.classList.add('is-landing');
      sfx.grace(i - ok);
      emit(text);
    }
    // the finished word glows and a light sweeps across it
    grace(text.length);
    tilesEl.classList.add('is-graced');
    sfx.reveal();
    await wait(620);
    tilesEl.classList.remove('is-gracing', 'is-graced');
    filling = false;
    return text;
  };

  /** In a room the host can end your turn (e.g. you were too slow to answer): finish without reporting. */
  let endTurnQuietly: (() => void) | null = null;

  const yourTurn = (w: Word, hostSeconds?: number) =>
    new Promise<Outcome>((resolve) => {
      typed = '';
      hintRevealed = false;
      yourTurnActive = true;
      guidedWord = false;
      tilesEl.classList.remove('is-guided', 'is-guide-in');
      replaysLeft = diff.replays;
      el.classList.add('is-your-turn');
      const target = w.word;
      let revealed = false;
      tileState = { slots: diff.hint === 'full' ? target.length : 0, caret: true };
      renderTiles('', tileState);
      setStatus(
        'Your turn',
        diff.hint === 'full' ? `Spell the word · ${target.length} letters` : 'Listen and spell the word',
      );
      setHint(w, true);
      renderEffects(true);
      updateReplay();
      narrator.sayWord(w);
      ghost.value = '';
      focusGhost();

      const seconds = hostSeconds ?? timeFor(diff, target, round, S);
      const finish = (reason: Outcome['reason']) => {
        const left = t.left();
        t.stop();
        yourTurnActive = false;
        submit = null;
        autoFill = null;
        fatalFinish = null;
        endTurnQuietly = null;
        el.classList.remove('is-your-turn');
        updateReplay();
        renderAbility();
        resolve({ attempt: typed, reason, left });
      };
      // Reveal letters (Mahiru): at half time, show some letters not typed yet
      const onTick = (used: number) => {
        if (revealed || filling || yourEffect !== 'reveal' || used < revealAt) return;
        revealed = true;
        const remaining = Array.from({ length: target.length }, (_, i) => i).filter((i) => i >= typed.length);
        const count = Math.max(1, Math.ceil(remaining.length * Math.min(1, Math.max(0.05, yourPower))));
        const pick = shuffle(remaining).slice(0, count);
        tileState = { ...tileState, slots: target.length, ghosts: new Map(pick.map((i) => [i, target[i]])) };
        renderTiles(typed, tileState);
        sfx.reveal();
        ambience.burstAt(yourChar, tilesEl, true);
        callout(youSeat(), yourChar.ability.name);
        if (isHost) bcast({ t: 'callout', seat: youSeat().id, text: yourChar.ability.name, burst: true });
        else toHost({ t: 'p-fx', text: yourChar.ability.name });
        abilityUses++;
      };
      // (a word being completed by Little Heart's Voices can't run out of time)
      const t = startTimer(seconds, () => !filling && finish('timeout'), onTick, 6 + target.length * 0.5);
      /**
       * Nene's guided letters (practice): the letters you got right stay, wrong ones dissolve, and the
       * rest of the word drifts into its slots faintly in her colour. Type over them. Once per word.
       */
      const guide = () => {
        guidedWord = true;
        let ok = 0;
        while (ok < typed.length && ok < target.length && typed[ok] === target[ok]) ok++;
        const wrong = typed.length > ok;
        typed = typed.slice(0, ok);
        shareTyped();
        const ghosts = new Map<number, string>();
        for (let i = ok; i < target.length; i++) ghosts.set(i, target[i]);
        tileState = { ...tileState, slots: target.length, ghosts, target, guide: true, caret: true };
        tilesEl.style.setProperty('--gc', yourChar.accent);
        tilesEl.classList.toggle('is-guide-clear', P?.ability.guide === 'clear');
        tilesEl.classList.add('is-guided', 'is-guide-in');
        setTimeout(() => tilesEl.classList.remove('is-guide-in'), 1200);
        renderTiles(typed, tileState);
        t.refill();
        sfx.reveal();
        if (wrong) sfx.erase();
        callout(youSeat(), yourChar.ability.name);
        ambience.burstAt(yourChar, tilesEl, true);
        setStatus('Guided', ok ? `The first ${ok} ${ok === 1 ? 'letter was' : 'letters were'} right · follow the rest` : 'Follow the letters');
        renderEffects(true);
        renderAbility();
      };
      submit = () => {
        if (guiding && !guidedWord && !isCorrect(w, typed)) {
          guide();
          return;
        }
        if (!typed) {
          sfx.deny();
          tilesEl.classList.remove('is-nudge');
          void tilesEl.offsetWidth;
          tilesEl.classList.add('is-nudge');
          return;
        }
        finish('submit');
      };
      fatalFinish = () => finish('fatal');
      autoFill = async () => {
        submit = null;
        fatalFinish = null;
        abilityUses++;
        await playFill(youSeat(), typed, target, tileState, (x) => {
          typed = x;
          shareTyped();
        });
        if (dead || !yourTurnActive) return;
        finish('submit');
      };
      endTurnQuietly = () => {
        t.stop();
        yourTurnActive = false;
        submit = null;
        autoFill = null;
        fatalFinish = null;
        endTurnQuietly = null;
        el.classList.remove('is-your-turn');
        updateReplay();
        renderAbility();
      };
      renderAbility();
    });

  const typeChars = (chars: string) => {
    if (!yourTurnActive || !currentWord || filling) return;
    const clean = chars.toLowerCase().replace(/[^a-z'-]/g, '');
    for (const ch of clean) {
      if (typed.length >= 60) break;
      typed += ch;
      sfx.type();
      // Fatal edge: you were marked, or your own blade cut back, so a wrong letter ends your turn now
      if (fatalFor(youSeat()) && !isPrefix(currentWord, typed)) {
        renderTiles(typed, tileState);
        shareTyped();
        fatalFinish?.();
        return;
      }
    }
    renderTiles(typed, tileState);
    shareTyped();
    tilesEl.querySelectorAll('.tile:not(.tile--slot):not(.tile--ghost)')[typed.length - 1]?.classList.add('pop');
  };

  ghost.addEventListener('input', () => {
    if (racing) race?.typeText(ghost.value);
    else typeChars(ghost.value);
    ghost.value = '';
  });
  ghost.addEventListener('blur', () => {
    if ((yourTurnActive || racing) && !hasOverlay()) setTimeout(focusGhost, 0);
  });
  $(el, '.stage').addEventListener('pointerdown', () => (yourTurnActive || racing) && focusGhost());

  const onKey = (e: KeyboardEvent) => {
    if (hasOverlay()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      confirmExit();
      return;
    }
    if (e.key === keys.ability) {
      e.preventDefault();
      useAbility();
      return;
    }
    if (racing) {
      race?.handleKey(e);
      return;
    }
    if (!yourTurnActive || filling) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      submit?.();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      if (typed) {
        typed = typed.slice(0, -1);
        sfx.erase();
        renderTiles(typed, tileState);
        shareTyped();
      }
    } else if (e.key === keys.replay) {
      e.preventDefault();
      replay();
    } else if (e.key === keys.hint) {
      e.preventDefault();
      revealHint();
    } else if (document.activeElement !== ghost && e.key.length === 1) {
      typeChars(e.key);
    }
  };
  window.addEventListener('keydown', onKey);
  $(el, '.js-replay').addEventListener('click', replay);
  $(el, '.js-reveal').addEventListener('click', revealHint);
  updateReplay();

  // ---------- other players' turns ----------
  const otherTurn = async (s: Seat, w: Word): Promise<Outcome> => {
    const target = w.word;
    const opts: TileOpts = { other: true };
    renderTiles('', opts);
    setStatus(`<b>${esc(s.name)}</b>`, 'is spelling…');
    setHint(w, false);
    renderEffects(false);
    narrator.sayWord(w);
    let timedOut = false;
    const t = startTimer(timeFor(diff, target, round, S), () => (timedOut = true));
    const attempt = botAttempt(target, diff.botMiss);
    // A bot holding Little Heart's Voices usually saves a word it's about to miss
    const useFill = s.effect === 'reveal' && s.fill > 0 && !isCorrect(w, attempt) && Math.random() < 0.75;
    let upTo = attempt.length;
    if (useFill) {
      upTo = 0;
      while (upTo < attempt.length && attempt[upTo] === target[upTo]) upTo++;
    }
    await wait(botTiming.think());
    let shown = '';
    for (const ch of attempt.slice(0, upTo)) {
      if (dead || timedOut) break;
      shown += ch;
      renderTiles(shown, opts);
      tilesEl.querySelectorAll('.tile:not(.tile--slot):not(.tile--ghost)')[shown.length - 1]?.classList.add('pop');
      sfx.type();
      bcast({ t: 'typed', seat: s.id, text: shown });
      if (fatalFor(s) && !isPrefix(w, shown)) {
        t.stop();
        return { attempt: shown, reason: 'fatal' };
      }
      await wait(botTiming.letter());
    }
    if (useFill && !dead && !timedOut) {
      await wait(350);
      await playFill(s, shown, target, opts, (x) => bcast({ t: 'typed', seat: s.id, text: x }));
      t.stop();
      return { attempt: target, reason: 'submit' };
    }
    await wait(250);
    t.stop();
    return timedOut ? { attempt: shown, reason: 'timeout' } : { attempt, reason: 'submit' };
  };

  /** Someone else's letters appear (bot, remote player, or relayed by the host). */
  const showOtherTyped = (text: string) => {
    renderTiles(text, { other: true });
    tilesEl.querySelectorAll('.tile:not(.tile--slot):not(.tile--ghost)')[text.length - 1]?.classList.add('pop');
    sfx.type();
  };
  /** The look of someone else's turn starting. */
  const startOtherTurn = (s: Seat, w: Word, seconds: number) => {
    renderTiles('', { other: true });
    setStatus(`<b>${esc(s.name)}</b>`, 'is spelling…');
    setHint(w, false);
    renderEffects(false);
    narrator.sayWord(w);
    otherTimer = startTimer(seconds, () => {});
    return otherTimer;
  };

  /** Host: a player on another computer is spelling. Their game decides; we wait (with a safety margin). */
  let pending: { seat: string; typed(text: string): void; done(o: Outcome): void; freeze(sec: number): void; left(): void } | null = null;
  const remoteTurn = (s: Seat, w: Word, seconds: number) =>
    new Promise<Outcome>((resolve) => {
      const t = startOtherTurn(s, w, seconds);
      let shown = '';
      let extra = 0;
      const started = performance.now();
      const finish = (o: Outcome) => {
        if (!pending) return;
        pending = null;
        clearInterval(check);
        t.stop();
        resolve(o);
      };
      const check = window.setInterval(() => {
        if (dead) return clearInterval(check);
        if ((performance.now() - started) / 1000 > seconds + extra + 5) finish({ attempt: shown, reason: 'timeout' });
      }, 250);
      pending = {
        seat: s.id,
        typed: (text) => {
          shown = text.toLowerCase().replace(/[^a-z'-]/g, '').slice(0, 60);
          showOtherTyped(shown);
          bcast({ t: 'typed', seat: s.id, text: shown });
        },
        done: (o) => finish(o),
        freeze: (sec) => {
          extra += sec;
          t.freeze(sec);
        },
        left: () => finish({ attempt: shown, reason: 'timeout' }),
      };
    });

  // ---------- resolve ----------
  const showCorrection = (w: Word, attempt: string) => {
    const alt = w.accept.length > 1 ? ` <span>also accepted: ${w.accept.slice(1).map(esc).join(', ')}</span>` : '';
    $(el, '.js-correction').innerHTML = `Correct spelling: <b>${esc(w.word)}</b>${alt}${attempt ? `<span>typed “${esc(attempt)}”</span>` : '<span>time ran out</span>'}`;
    $(el, '.js-correction').classList.add('is-in');
  };
  const clearCorrection = () => $(el, '.js-correction').classList.remove('is-in');

  const slash = async () => {
    const sl = $(el, '.js-slash');
    sl.classList.remove('is-in');
    void sl.offsetWidth;
    sl.classList.add('is-in');
    sfx.slash();
    await wait(450);
  };

  const eliminate = async (s: Seat) => {
    s.alive = false;
    if (markedId === s.id) clearMark();
    endEdge(s, true);
    setActive(null);
    seatEl(s)?.classList.add('is-out');
    sfx.eliminate();
    updateStats();
    await wait(1100);
  };

  // ---------- Fatal edge: marking a rival ----------
  let marking = false;
  let matchLive = false;
  const clearMark = () => {
    if (markedId) $(lineup, `.seat[data-id="${markedId}"]`)?.classList.remove('is-marked');
    markedId = null;
    markedBy = null;
    if (yourTurnActive) renderEffects(true);
  };
  /** A turn ended (or the seat is gone): the holder's own blade wears off after their next turn. */
  const endEdge = (s: Seat, now = false) => {
    if (!edged.has(s.id)) return;
    if (edged.get(s.id) && !now) {
      edged.set(s.id, false);
      return;
    }
    edged.delete(s.id);
    seatEl(s)?.classList.remove('is-edged');
    if (s.kind === 'you') {
      if (yourTurnActive) renderEffects(true);
      renderAbility();
    }
  };
  const clearEdges = () => seats.forEach((s) => endEdge(s, true));
  /** Solo/host: roll the roulette over the holder's rivals and tell the room where it lands. */
  const markRival = async (holder: Seat) => {
    const pool = seats.filter((x) => x.alive && x !== holder);
    if (!pool.length || marking) return;
    const target = pool[Math.floor(Math.random() * pool.length)];
    const steps = 8 + pool.length;
    const start = Math.floor(Math.random() * pool.length);
    bcast({ t: 'mark', holder: holder.id, pool: pool.map((p) => p.id), start, steps, target: target.id });
    await playMark(holder, pool, start, steps, target);
  };
  /** The roulette itself (everyone plays the same one). */
  const playMark = async (holder: Seat, pool: Seat[], start: number, steps: number, target: Seat) => {
    marking = true;
    holder.readyRound = round + Math.max(1, Math.round(holder.power));
    clearMark();
    const c = characterById(holder.characterId);
    callout(holder, c.ability.name);
    sfx.ability();
    el.classList.add('is-marking');
    renderAbility();
    let idx = start;
    for (let i = 0; i < steps; i++) {
      const cur = i === steps - 1 ? target : pool[idx++ % pool.length];
      pool.forEach((p) => seatEl(p)?.classList.toggle('is-roulette', p === cur));
      sfx.tick();
      // quick hops that brake into the target (about half as long as it used to be)
      await wait(45 + i * i * 2);
      if (dead) return;
    }
    pool.forEach((p) => seatEl(p)?.classList.remove('is-roulette'));
    el.classList.remove('is-marking');
    if (!target.alive) {
      marking = false;
      renderAbility();
      return;
    }
    markedId = target.id;
    markedBy = holder;
    seatEl(target)?.classList.add('is-marked');
    // double-edged: the holder is now under it too, until the end of their next turn
    edged.set(holder.id, turnSeatId === holder.id);
    seatEl(holder)?.classList.add('is-edged');
    sfx.mark();
    ambience.burstAt(c, seatEl(target), holder.kind === 'you');
    marking = false;
    if (yourTurnActive) renderEffects(true);
    renderAbility();
  };

  // ---------- Typing race (Alternate Gameplay) ----------
  let racing = false;
  let race: Race | null = null;
  let raceLoss: 'caught' | 'fatal' | null = null;
  let raceWon = false;
  const RACE_WORDS_PER_TIER = 10;
  const BOT_WPM: Record<string, number> = { ez: 40, norm: 52, hard: 64, ext: 76, mast: 88 };

  const raceHolder = () => {
    const alive = seats.filter((x) => x.alive);
    return alive.length >= 2 ? alive.find((x) => x.effect === 'speed-duel' && alive.length <= Math.max(2, x.power)) : undefined;
  };

  /** An extra life absorbs a hit (Nene & Silky8). Shared by turns and races. */
  const shieldHit = (s: Seat) => {
    if (s.lives !== Infinity) s.lives--;
    updateLives(s);
    callout(s, characterById(s.characterId).ability.name);
    seatEl(s)?.classList.add('is-shielded');
    setTimeout(() => seatEl(s)?.classList.remove('is-shielded'), 900);
    sfx.shield();
    ambience.burstAt(characterById(s.characterId), seatEl(s), s.kind === 'you');
    if (s.kind === 'you') checkAchievements(['survivor']);
  };

  const raceScores = () => Object.fromEntries(seats.map((s) => [s.id, s.score]));
  /** Host: how far each remote racer has got (their score goes up per word). */
  const raceWi = new Map<string, number>();

  /**
   * Plays a typing race between `alive`. Solo and the host decide every hit; in a room,
   * other players type their own part and wait for the host's call. Resolves with the loser.
   */
  let raceStartedAt = 0;
  let raceEndedAt = 0;
  const playRace = async (holder: Seat, alive: Seat[], words: string[], tiers: number[], tune = ERASER): Promise<Seat | null> => {
    racing = true;
    raceWi.clear();
    clearMark();
    clearEdges();
    setActive(null);
    narrator.stop();
    activeTimer?.stop();
    otherTimer?.stop();
    resetTimer();
    clearCorrection();
    el.classList.add('is-racing');
    alive.forEach((s) => seatEl(s)?.classList.add('is-racing'));
    const c = characterById(holder.characterId);
    callout(holder, c.ability.name);
    sfx.ability();
    ambience.burstAt(c, seatEl(holder), holder.kind === 'you');
    ambience.setScene('race');
    updateMeta();
    setHint(currentWord, false);
    renderAbility();
    renderEffects(false);
    setStatus('<b>Typing race</b>', `${alive.map((s) => s.name).join(' vs ')}`);
    await banner(P ? `Practice · ${c.ability.name}` : `${holder.name} · ${c.ability.name}`, 'Typing race', 'Type the paragraph. The eraser keeps speeding up, and surges if anyone pulls far ahead. Don’t get caught.', c.accent);
    if (dead) return null;

    const racers: Racer[] = alive.map((s) => ({
      id: s.id,
      name: s.name,
      color: characterById(s.characterId).accent,
      // in a room, only the host simulates bots; everyone else moves by network updates
      kind: s.kind === 'you' ? 'you' : s.kind === 'remote' || isGuest ? 'remote' : 'bot',
      wpm: BOT_WPM[diff.id] * (0.9 + Math.random() * 0.2),
      fatal: fatalFor(s),
    }));
    const r = new Race(racers, {
      nextWord: (i) => words[i % words.length],
      tierOf: (i) => tiers[i % tiers.length],
      onHit: (rc, why, progress) => {
        const s = seatById(rc.id)!;
        if (isGuest) {
          toHost({ t: 'p-race-hit', why });
          return 'pending';
        }
        const survives = s.lives > 0;
        if (survives) shieldHit(s);
        else callout(s, why === 'fatal' ? 'Cut down' : 'Caught');
        bcast({ t: 'race-hit', seat: s.id, survives, progress });
        if (!survives) bcast({ t: 'race-end', loser: s.id, why, scores: raceScores() });
        return survives;
      },
      onWord: (rc) => {
        const s = seatById(rc.id)!;
        s.score++;
        updateStats();
      },
    }, tune);
    race = r;
    if (earlyRaceEnd) {
      // the host already called it while we were still showing the banner
      r.end(earlyRaceEnd.loser, earlyRaceEnd.why);
      earlyRaceEnd = null;
    }
    $(el, '.js-race').replaceChildren(r.el);
    if (racers.some((x) => x.kind === 'you')) focusGhost();
    // positions: the host shares everyone's, a player shares their own
    const sync = net
      ? window.setInterval(() => {
          if (isHost) bcast({ t: 'race-pos', pos: r.positions() });
          else {
            const pos = r.ownPosition();
            if (pos) toHost({ t: 'p-race-pos', progress: pos[0], wi: pos[1] });
          }
        }, 100)
      : 0;
    raceStartedAt = performance.now();
    const res = await r.run();
    raceEndedAt = performance.now();
    clearInterval(sync);
    if (dead) return null;
    r.destroy();
    race = null;
    const loser = seatById(res.loser.id)!;
    const youRaced = racers.some((x) => x.kind === 'you');
    if (youRaced && loser.kind !== 'you') {
      raceWon = true;
      checkAchievements(['speed-duel']);
    }
    if (loser.kind === 'you') {
      raceLoss = res.why;
      lastMiss = null;
    }
    await wait(400);
    racing = false;
    ambience.setScene('match');
    el.classList.remove('is-racing');
    seats.forEach((s) => seatEl(s)?.classList.remove('is-racing'));
    $(el, '.js-race').innerHTML = '';
    updateMeta();
    renderAbility();
    return loser;
  };

  /** Solo and host: runs a race between everyone still alive. Returns true if the match loop should stop. */
  const typingRace = async (): Promise<boolean> => {
    const holder = raceHolder()!;
    const alive = seats.filter((x) => x.alive);
    const raceDeck = new WordDeck(false);
    const tierOf = (i: number) => Math.min(TIER_IDS.length - 1, Math.floor(i / RACE_WORDS_PER_TIER));
    const words = Array.from({ length: 900 }, (_, i) => raceDeck.next(tierOf(i)).word);
    const tiers = words.map((_, i) => tierOf(i));
    // a racer on a touch screen gets a gentler eraser (for everyone in the race, so it stays one race)
    const soft = alive.some((s) => s.touch);
    bcast({ t: 'race-start', holder: holder.id, racers: alive.map((s) => s.id), words, tiers, soft });
    const loser = await playRace(holder, alive, words, tiers, soft ? touchTune(ERASER) : ERASER);
    if (!loser || dead) return true;
    await eliminate(loser);
    if (await youOut(loser)) return true;
    return checkEnd();
  };

  /** After someone is eliminated: if it's you, show the result. Returns true if the loop should stop. */
  const youOut = async (s: Seat): Promise<boolean> => {
    if (s.kind !== 'you') return false;
    yourPlace = seats.filter((x) => x.alive).length + 1;
    recordMatch('lose', yourPlace);
    showResult('lose');
    // solo ends here; in a room the match goes on for everyone else (the host keeps running it)
    return mode === 'solo';
  };

  /** One player left: show the result. Returns true when the match is over. */
  const checkEnd = (): boolean => {
    const alive = seats.filter((x) => x.alive);
    if (alive.length > 1) return false;
    setActive(null);
    const winner = alive[0];
    bcast({ t: 'end', winner: winner?.id ?? null });
    showEnd(winner);
    return true;
  };
  /** The match is over: you won, or here's who did. */
  const showEnd = (winner: Seat | undefined) => {
    matchOver = true;
    setActive(null);
    // already out and still looking at your result: keep it, and say who won
    if (winner?.kind !== 'you' && resultOverlay && resultKind === 'lose') {
      const panel = $(document.body, '.result');
      panel.querySelector('.js-watch')?.remove();
      panel.querySelector('.result-note')?.remove();
      panel.querySelector('.result-actions')?.insertAdjacentHTML('afterend', `<p class="result-note">${winner ? `<b>${esc(winner.name)}</b> won the match.` : 'Match over.'}</p>`);
      return;
    }
    if (winner?.kind === 'you') {
      yourPlace = 1;
      recordMatch('win', 1);
      showResult('win');
    } else {
      showResult('final', winner);
    }
    return true;
  };

  // ---------- stats ----------
  const startedAt = Date.now();
  const recordWord = (correct: boolean, w: Word, timeLeft: number) => {
    if (P) {
      // practice counts toward your level, but sets no records and unlocks no match achievements
      store.updateStats((st) => {
        if (correct) st.wordsCorrect++;
        else st.wordsMissed++;
        st.counters.practiceWords = (st.counters.practiceWords ?? 0) + 1;
      });
      checkAchievements();
      return;
    }
    const events: string[] = [];
    store.updateStats((st) => {
      if (correct) {
        st.wordsCorrect++;
        if (streak > st.bestStreak) st.bestStreak = streak;
        if (w.word.length > st.longestWord.length) st.longestWord = w.word;
        if (timeLeft < 1) events.push('close-call');
        if (w.charg) events.push('lake');
      } else st.wordsMissed++;
      if (highestTier > st.highestTier) st.highestTier = highestTier;
    });
    checkAchievements(events);
  };

  let matchRecorded = false;
  const recordMatch = (result: 'win' | 'lose', place: number) => {
    if (matchRecorded) return;
    matchRecorded = true;
    const you = youSeat();
    const events: string[] = [];
    store.updateStats((st) => {
      st.matches++;
      if (result === 'win') st.wins++;
      st.playSeconds += (Date.now() - startedAt) / 1000;
      const bd = (st.byDifficulty[diff.id] ??= { matches: 0, wins: 0 });
      bd.matches++;
      if (result === 'win') bd.wins++;
      const bc = (st.byCharacter[profile.characterId] ??= { matches: 0, wins: 0 });
      bc.matches++;
      if (result === 'win') bc.wins++;
      if (mode !== 'solo') st.counters.mpMatches = (st.counters.mpMatches ?? 0) + 1;
      st.history.unshift({
        date: Date.now(),
        mode: mode === 'practice' ? 'solo' : mode,
        difficulty: diff.id,
        characterId: profile.characterId,
        result,
        place,
        players: seats.length,
        words: you.score,
        streak: bestStreak,
      });
      st.history = st.history.slice(0, 20);
    });
    if (result === 'win' && missesThisMatch === 0) events.push('flawless');
    checkAchievements(events);
  };

  // ---------- countdown ----------
  const countdown = async () => {
    const cd = $(el, '.js-countdown');
    resetTimer();
    renderTiles('');
    setStatus('Get ready', 'The match is about to begin');
    if (!S.countdown) {
      await wait(600);
      return;
    }
    el.classList.add('is-counting');
    for (const n of ['3', '2', '1', 'Spell!']) {
      if (dead) return;
      cd.innerHTML = `<span class="cd-num">${n}</span>`;
      n === 'Spell!' ? sfx.go() : sfx.count();
      await wait(n === 'Spell!' ? 700 : 750);
    }
    cd.innerHTML = '';
    el.classList.remove('is-counting');
  };

  // ---------- match loop ----------
  let yourPlace = 0;
  let lastMiss: { word: Word; attempt: string } | null = null;

  /**
   * Shows how a turn went and applies it: score, extra life, or elimination.
   * Used by solo, the host and the other players alike so everyone sees the same thing.
   */
  const applyOutcome = async (s: Seat, w: Word, attempt: string, reason: Outcome['reason'], correct: boolean, timeLeft: number): Promise<'ok' | 'saved' | 'out'> => {
    const filled = filledSeat === s.id;
    filledSeat = null;
    if (correct) {
      s.score++;
      // Little Heart's Voices recharges on words spelled without it
      if (s.effect === 'reveal' && !filled && s.fill === 0 && canComplete) {
        s.fillProgress++;
        if (s.fillProgress >= FILL_RECHARGE) {
          s.fill = 1;
          s.fillProgress = 0;
          if (s.kind === 'you') callout(s, `${yourChar.ability.name} ready`);
        }
      }
      if (s.kind === 'you' && !filled) {
        streak++;
        bestStreak = Math.max(bestStreak, streak);
        if (yourEffect === 'time-freeze' && freezeCharges === 0) {
          freezeProgress++;
          if (freezeProgress >= freezeRecharge) {
            freezeCharges = 1;
            freezeProgress = 0;
            callout(s, `${yourChar.ability.name} ready`);
          }
        }
        recordWord(true, w, timeLeft);
      }
      renderTiles(attempt, { other: s.kind !== 'you' });
      tilesEl.classList.add('is-ok');
      if (filled && guiding) setStatus('Guided', '+1 · you followed the letters');
      else if (filled) setStatus(s.kind === 'you' ? 'Completed' : `<b>${esc(s.name)}</b>`, s.kind === 'you' ? `+1 · ${yourChar.ability.name}` : 'was guided to the answer');
      else setStatus(s.kind === 'you' ? 'Correct' : `<b>${esc(s.name)}</b>`, s.kind === 'you' ? `+1 · streak ${streak}` : 'spelled it correctly');
      sfx.correct();
      updateStats();
      renderAbility();
      seatEl(s)?.classList.add('is-scored');
      setTimeout(() => seatEl(s)?.classList.remove('is-scored'), 700);
      await wait(1000);
      return 'ok';
    }
    if (reason === 'fatal') {
      if (markedId === s.id && markedBy) callout(markedBy, characterById(markedBy.characterId).ability.name);
      else callout(s, 'Double-edged');
      await slash();
    }
    renderTiles(attempt, { other: s.kind !== 'you' });
    tilesEl.classList.add('is-bad');
    sfx.wrong();
    if (!attempt) renderTiles('', { other: s.kind !== 'you' });
    showCorrection(w, attempt);
    if (s.kind === 'you') {
      streak = 0;
      missesThisMatch++;
      recordWord(false, w, 0);
    }
    if (s.lives > 0 && !s.left) {
      // Extra life (Nene & Silky8): the miss is absorbed
      shieldHit(s);
      const c = characterById(s.characterId);
      setStatus(s.kind === 'you' ? 'Saved' : `<b>${esc(s.name)}</b>`, s.lives === Infinity ? `${c.ability.name}: you can’t be eliminated` : `${c.ability.name}: survived the miss`);
      updateStats();
      await wait(1500);
      return 'saved';
    }
    setStatus(
      s.kind === 'you' ? (reason === 'fatal' ? 'Cut down' : 'Wrong') : `<b>${esc(s.name)}</b>`,
      s.left ? 'left the match' : s.kind === 'you' ? 'You are out' : reason === 'fatal' ? 'was cut down by a wrong letter' : 'misspelled the word',
    );
    await wait(900);
    if (s.kind === 'you') lastMiss = { word: w, attempt };
    await eliminate(s);
    return 'out';
  };

  /** A new round: maybe a harder word list (with a banner). */
  const applyRound = async (r: number, t: number) => {
    round = r;
    $(el, '.js-round').textContent = String(round);
    updateMeta();
    if (t > tier) {
      tier = t;
      highestTier = Math.max(highestTier, tier);
      updateMeta();
      sfx.tierUp();
      await banner('Words level up', DIFFICULTIES[tier].name, `Round ${round} · timer ${Math.round(speedFactor(round, S) * 100)}%`);
      store.updateStats((st) => {
        if (highestTier > st.highestTier) st.highestTier = highestTier;
      });
      checkAchievements();
    }
    renderAbility();
  };

  /** Solo and host: the match itself. */
  const runMatch = async () => {
    el.dataset.phase = 'play';
    updateStats();
    updateMeta();
    renderAbility();
    bcast({ t: 'countdown' });
    await countdown();
    matchLive = true;
    let turn = 0;
    $(el, '.js-round').textContent = String(round);

    while (!dead) {
      if (raceHolder()) {
        if (await typingRace()) return;
        continue;
      }
      while (!seats[turn].alive) turn = (turn + 1) % seats.length;
      const s = seats[turn];
      setActive(s);
      turnSeatId = s.id;
      filledSeat = null;
      clearCorrection();
      const w = deck.next(tier);
      currentWord = w;
      await wait(450);
      if (dead) return;

      const seconds = timeFor(diff, w.word, round, S) + (s.touch ? touchBonus(w.word, round, S) : 0);
      bcast({ t: 'turn', seat: s.id, word: w, round, tier, seconds });
      const out = s.kind === 'you' ? await yourTurn(w, seconds) : s.kind === 'bot' ? await otherTurn(s, w) : await remoteTurn(s, w, seconds);
      if (dead) return;
      const correct = out.reason !== 'fatal' && isCorrect(w, out.attempt);
      bcast({ t: 'outcome', seat: s.id, word: w, attempt: out.attempt, reason: out.reason, correct });
      const res = await applyOutcome(s, w, out.attempt, out.reason, correct, out.left ?? 99);
      if (res === 'out' && (await youOut(s))) return;
      // A mark lasts until the marked player's turn ends
      turnSeatId = null;
      if (markedId === s.id) {
        clearMark();
        bcast({ t: 'mark-clear' });
      }
      endEdge(s);
      if (dead) return;
      if (checkEnd()) return;

      // Next alive seat, left to right, wrapping around
      let next = turn;
      do {
        next = (next + 1) % seats.length;
      } while (!seats[next].alive);
      if (next <= turn) {
        const nt = Math.max(tier, tierFor(diff.id, round + 1, S));
        bcast({ t: 'round', round: round + 1, tier: nt });
        await applyRound(round + 1, nt);
        // Bots holding Fatal edge mark someone when it's ready
        for (const b of seats) {
          if (b.alive && b.kind === 'bot' && b.effect === 'fatal-edge' && round >= b.readyRound && !raceHolder() && Math.random() < 0.65) {
            await markRival(b);
            await wait(300);
          }
        }
      }
      turn = next;
    }
  };

  // ---------- practice run ----------
  /** A missed word in practice. Returns true when it ends the run (lives or sudden death). */
  const practiceMiss = async (s: Seat, w: Word, attempt: string, reason: Outcome['reason']): Promise<boolean> => {
    filledSeat = null;
    if (reason === 'fatal') {
      callout(s, 'Edge drill');
      await slash();
    }
    renderTiles(attempt, {});
    tilesEl.classList.add('is-bad');
    sfx.wrong();
    if (!attempt) renderTiles('', {});
    if (P!.showAnswer) showCorrection(w, attempt);
    streak = 0;
    missesThisMatch++;
    recordWord(false, w, 0);
    pdeck!.missed(w);
    if (P!.onMiss !== 'continue') plives--;
    const over = plives <= 0;
    updateStats();
    renderEffects(true);
    if (P!.onMiss === 'lives' && !over) callout(s, `${plives} ${plives === 1 ? 'life' : 'lives'} left`);
    setStatus(
      over ? (P!.onMiss === 'sudden' ? 'Sudden death' : 'Out of lives') : reason === 'fatal' ? 'Cut' : reason === 'timeout' ? 'Time' : 'Wrong',
      over ? 'The run ends here' : !P!.showAnswer ? 'The answer stays hidden' : P!.requeue ? 'It comes back later in the run' : 'On to the next word',
    );
    await wait(P!.showAnswer ? 1900 : 1100);
    if (over && !dead) {
      seatEl(s)?.classList.add('is-out');
      sfx.eliminate();
      await wait(1000);
    }
    return over;
  };

  /** Practice: words one after another from the record's deck, until the run is done. */
  const runPractice = async () => {
    el.dataset.phase = 'play';
    const you = youSeat();
    updateStats();
    updateMeta();
    renderAbility();
    if (yourEffect === 'speed-duel') return practiceRace();
    await countdown();
    if (dead) return;
    matchLive = true;
    setActive(you);
    turnSeatId = you.id;
    let ended: 'clear' | 'out' = 'clear';
    while (!dead) {
      const d = pdeck!.next();
      if (!d) break;
      const n = pdeck!.dealt;
      const w = d.word;
      currentWord = w;
      inWord = true;
      tier = tierOfWord(w);
      highestTier = Math.max(highestTier, tier);
      edgeWord = yourEffect === 'fatal-edge' && (n - 1) % Math.max(1, P!.ability.edgeEvery) === 0;
      seatEl(you)?.classList.toggle('is-edged', edgeWord);
      $(el, '.js-round').textContent = String(n);
      clearCorrection();
      updateMeta();
      updateBoard();
      renderAbility();
      if (d.again) callout(you, 'Again');
      await wait(450);
      if (dead) return;
      const t0 = performance.now();
      const base = secondsFor(P!, w.word.length, n);
      const out = await yourTurn(w, base === null ? Infinity : base + (device.touch ? touchBonus(w.word, 1, S) : 0));
      if (dead) return;
      const correct = out.reason !== 'fatal' && isCorrect(w, out.attempt);
      const guided = guidedWord;
      inWord = false;
      plog.push({ w, ok: correct, again: d.again, attempt: out.attempt, secs: (performance.now() - t0) / 1000, guided });
      // a guided word scores, like a completed one, but isn't a clean spelling (no streak, no level)
      if (correct && guided) filledSeat = you.id;
      if (correct) await applyOutcome(you, w, out.attempt, out.reason, true, out.left ?? 99);
      else if (await practiceMiss(you, w, out.attempt, out.reason)) {
        ended = 'out';
        break;
      }
      updateBoard();
    }
    if (!dead) finishPractice(ended);
  };

  /** Miku's practice: a typing race on your own, with the record's word list and eraser. */
  const practiceRace = async () => {
    el.dataset.race = '';
    const a = P!.ability;
    const tierOf = (i: number) => (a.raceTier >= 0 ? a.raceTier : Math.min(TIER_IDS.length - 1, Math.floor(i / RACE_WORDS_PER_TIER)));
    const raceDeck = new WordDeck(false);
    const words = Array.from({ length: 900 }, (_, i) => raceDeck.next(tierOf(i)).word);
    const tiers = words.map((_, i) => tierOf(i));
    const tune = { ...ERASER, startWpm: { gentle: 18, normal: 26, fierce: 40 }[a.raceStart], surgeMax: a.raceSurge ? ERASER.surgeMax : 0 };
    matchLive = true;
    const loser = await playRace(youSeat(), [youSeat()], words, tiers, device.touch ? touchTune(tune) : tune);
    if (!loser || dead) return;
    raceWords = words;
    finishPractice('out');
  };
  let raceWords: string[] = [];

  let practiceDone = false;
  /** The run is over (finished, out of lives, or ended early): save it to the record and show how it went. */
  const finishPractice = (kind: 'clear' | 'out' | 'quit') => {
    if (practiceDone || !P || !prec) return;
    practiceDone = true;
    matchLive = false;
    activeTimer?.stop();
    race?.setPaused(true);
    narrator.stop();
    setActive(null);
    const isRace = yourEffect === 'speed-duel';
    const you = youSeat();
    const total = isRace ? you.score : plog.length;
    // the record keeps clean spellings (words spelled with guided letters don't count)
    const correct = isRace ? you.score : cleanOk();
    let best = false;
    if (total > 0) {
      const res: PracticeResult = { date: Date.now(), correct, total };
      const rate = (r: PracticeResult) => (isRace ? r.correct : r.correct / Math.max(1, r.total) + r.correct / 1e4);
      store.set({
        practice: {
          ...store.get().practice,
          records: store.get().practice.records.map((r) => {
            if (r.id !== prec.id) return r;
            best = !r.best || rate(res) > rate(r.best);
            return { ...r, plays: r.plays + 1, last: res, best: best ? res : r.best };
          }),
        },
      });
      store.updateStats((st) => {
        st.counters.practiceRuns = (st.counters.practiceRuns ?? 0) + 1;
        st.playSeconds += (Date.now() - startedAt) / 1000;
      });
    }
    if (kind === 'quit' && total === 0) {
      reopenPractice(prec.id);
      go('practice');
      return;
    }
    showPracticeResult(kind, { total, correct, best, isRace, guided: plog.filter((x) => x.guided && x.ok).length });
  };

  const showPracticeResult = (kind: 'clear' | 'out' | 'quit', r: { total: number; correct: number; best: boolean; isRace: boolean; guided: number }) => {
    el.classList.add('is-over');
    const acc = r.total ? Math.round((r.correct / r.total) * 100) : 0;
    const perfect = kind === 'clear' && r.total > 0 && r.correct === r.total;
    perfect || (kind === 'clear' && acc >= 70) ? sfx.win() : sfx.lose();
    // words missed at least once (and whether they were got right later)
    // (guided words are listed too: they're the ones worth drilling)
    const missed = new Map<string, { w: Word; attempt: string; later: boolean; guided: boolean }>();
    for (const x of plog) {
      const m = missed.get(x.w.word);
      if (!x.ok || x.guided) missed.set(x.w.word, { w: x.w, attempt: x.attempt, later: false, guided: !!x.guided && x.ok });
      else if (m) m.later = true;
    }
    const misses = [...missed.values()];
    const avg = plog.length ? plog.reduce((s2, x) => s2 + x.secs, 0) / plog.length : 0;
    let title = perfect ? 'PERFECT' : kind === 'clear' ? 'CLEAR' : kind === 'out' ? 'OVER' : 'ENDED';
    let sub = perfect
      ? 'Every word spelled right.'
      : kind === 'clear'
        ? `<b>${r.correct}</b> of ${r.total} spelled right${r.guided ? `, ${r.guided} more with guided letters` : ''}.`
        : kind === 'out'
          ? `${P!.onMiss === 'sudden' ? 'Sudden death' : 'Out of lives'} after <b>${r.total}</b> ${r.total === 1 ? 'word' : 'words'}.`
          : `Ended after <b>${r.total}</b> ${r.total === 1 ? 'word' : 'words'}.`;
    let stats = `
      <div><small>Correct</small><b>${r.correct}<em>/${r.total}</em></b></div>
      <div><small>Accuracy</small><b>${acc}<em>%</em></b></div>
      <div><small>Best streak</small><b>${bestStreak}</b></div>
      ${guiding ? `<div><small>Guided</small><b>${r.guided}<em> ${r.guided === 1 ? 'word' : 'words'}</em></b></div>` : `<div><small>Avg. time</small><b>${avg ? avg.toFixed(1) : '–'}<em>s</em></b></div>`}`;
    if (r.isRace) {
      const chars = raceWords.slice(0, r.correct).reduce((s2, w) => s2 + w.length + 1, 0);
      const mins = Math.max(0.05, (raceEndedAt - raceStartedAt - 2400) / 60000);
      title = 'CAUGHT';
      sub = `The eraser caught you after <b>${r.correct}</b> ${r.correct === 1 ? 'word' : 'words'}.`;
      stats = `
      <div><small>Words</small><b>${r.correct}</b></div>
      <div><small>Speed</small><b>${Math.round(chars / 5 / mins)}<em> wpm</em></b></div>
      <div><small>Eraser start</small><b>${{ gentle: 18, normal: 26, fierce: 40 }[P!.ability.raceStart]}<em> wpm</em></b></div>
      <div><small>Word list</small><b>${P!.ability.raceTier < 0 ? 'Climb' : DIFFICULTIES[P!.ability.raceTier].label}</b></div>`;
    }
    const panel = h(`
      <div class="result result--practice result--${perfect ? 'perfect' : kind}">
        <div class="result-panel">
          <span class="result-kicker"><span class="mode-tag">${icons.target}Practice</span>${esc(prec!.name)} · ≈ Lv.${estimateLevel(P!, yourChar.ability.effect)}</span>
          <h2 class="result-title">${title}</h2>
          <p class="result-sub">${sub}${r.best && prec!.plays > 0 ? ' <i class="result-best">New best for this record</i>' : ''}</p>
          <div class="result-stats">${stats}</div>
          ${
            misses.length
              ? `<div class="result-missed">
                  <small>${guiding ? 'To practice' : 'Missed'} · ${misses.length}</small>
                  <ul>${misses
                    .map(
                      (m) =>
                        `<li class="${m.later ? 'is-later' : ''} ${m.guided ? 'is-guided' : ''}"><b>${esc(m.w.word)}</b><span>${m.guided ? 'spelled with guided letters' : m.attempt ? `typed “${esc(m.attempt)}”` : 'time ran out'}</span>${m.later ? `<em>${icons.check} got it later</em>` : ''}</li>`,
                    )
                    .join('')}</ul>
                </div>`
              : ''
          }
          <div class="result-actions">
            <button class="btn btn--ghost js-back" data-sfx>${icons.back} Practice</button>
            ${misses.length ? `<button class="btn btn--ghost js-drill" data-sfx>${icons.target} Drill ${misses.length === 1 ? 'this word' : `these ${misses.length}`}</button>` : ''}
          </div>
          <button class="retry-diamond js-retry" data-sfx aria-label="Run it again"><span>${icons.retry}</span></button>
        </div>
      </div>`);
    resultOverlay = openOverlay(panel, { className: 'overlay--result', dismissable: false, backdrop: false });
    panel.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('.js-back')) {
        sfx.back();
        reopenPractice(prec!.id);
        go('practice');
      } else if (t.closest('.js-retry')) {
        sfx.confirm();
        go('game', { mode: 'practice', recordId: prec!.id });
      } else if (t.closest('.js-drill')) {
        sfx.confirm();
        // a new record with just these words, each once (missed ones come back until they stick)
        const now = Date.now();
        const d = new Date(now);
        const rec: PracticeRecord = {
          id: newId(),
          name: `Missed words · ${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}`,
          named: true,
          pinned: false,
          created: now,
          edited: now,
          plays: 0,
          image: '',
          config: { ...structuredClone(P!), words: misses.map((m) => m.w.word), batch: -1, order: 'shuffle', requeue: true, ability: { ...P!.ability, on: P!.ability.on && yourEffect !== 'speed-duel' } },
        };
        store.set({ practice: { ...store.get().practice, records: [...store.get().practice.records, rec] } });
        reopenPractice(rec.id);
        go('practice');
      }
    });
  };

  // ---------- results ----------
  let resultOverlay: OverlayHandle | null = null;
  let resultKind: 'win' | 'lose' | 'final' | null = null;
  const rankFor = (place: number) => (place === 1 ? 'S' : place === 2 ? 'A' : place === 3 ? 'B' : 'C');

  const showResult = (kind: 'win' | 'lose' | 'final', winner?: Seat) =>
    new Promise<'watch' | 'done'>((resolve) => {
      // in a room, a "you're out" screen gives way to the final result
      resultOverlay?.close();
      resultOverlay = null;
      resultKind = kind;
      const you = youSeat();
      const place = kind === 'win' ? 1 : yourPlace || seats.filter((s) => s.alive).length + 1;
      if (mode === 'solo' && kind !== 'final') {
        const best = store.get().best[diff.id] ?? 0;
        if (you.score > best) store.set({ best: { ...store.get().best, [diff.id]: you.score } });
      }
      el.classList.add('is-over');
      narrator.stop();
      kind === 'win' ? sfx.win() : sfx.lose();

      const title = kind === 'win' ? 'WIN' : kind === 'lose' ? 'OUT' : 'GAME';
      const sub =
        kind === 'win'
          ? raceWon
            ? 'Outran the eraser in the typing race.'
            : 'Last one standing.'
          : kind === 'lose' && raceLoss && !lastMiss
            ? raceLoss === 'fatal'
              ? 'Cut down by a wrong letter in the typing race.'
              : 'Caught by the eraser in the typing race.'
          : kind === 'lose' && lastMiss
            ? `Correct spelling: <b>${esc(lastMiss.word.word)}</b>${lastMiss.attempt ? ` <span>you typed “${esc(lastMiss.attempt)}”</span>` : ' <span>time ran out</span>'}`
            : winner
              ? `<b>${esc(winner.name)}</b> wins the match.`
              : 'Match over.';
      const canWatch = kind === 'lose' && mode !== 'solo' && seats.filter((s) => s.alive).length > 1;
      const canRetry = mode !== 'guest';

      const panel = h(`
      <div class="result result--${kind}">
        <div class="result-panel">
          <span class="result-kicker">${mode === 'solo' ? 'Solo' : `Room ${room?.code}`} · ${diff.label} Lv.${diff.level} · reached ${DIFFICULTIES[highestTier].label} words</span>
          <h2 class="result-title">${title}</h2>
          <p class="result-sub">${sub}</p>
          <div class="result-stats">
            <div><small>Words</small><b>${you.score}</b></div>
            <div><small>Best streak</small><b>${bestStreak}</b></div>
            <div><small>Place</small><b>#${place}<em>/${seats.length}</em></b></div>
            <div class="result-rank"><small>Rank</small><b>${rankFor(place)}</b></div>
          </div>
          <div class="result-actions">
            <button class="btn btn--ghost js-menu" data-sfx>${icons.back} Menu</button>
            ${canWatch ? `<button class="btn btn--ghost js-watch" data-sfx>Keep watching</button>` : ''}
          </div>
          ${canWatch && isHost ? `<p class="result-note">You’re hosting: leaving ends the match for everyone.</p>` : ''}
          ${canRetry ? `<button class="retry-diamond js-retry" data-sfx aria-label="${mode === 'solo' ? 'Play again' : 'New room'}"><span>${icons.retry}</span></button>` : ''}
        </div>
      </div>`);
      resultOverlay = openOverlay(panel, { className: 'overlay--result', dismissable: false, backdrop: false });

      panel.addEventListener('click', (e) => {
        const t = e.target as Element;
        if (t.closest('.js-menu')) {
          sfx.back();
          resolve('done');
          go('menu');
        } else if (t.closest('.js-retry')) {
          sfx.confirm();
          resolve('done');
          if (mode === 'solo') go('game', { mode: 'solo' });
          else {
            const p = store.get();
            const keep = isHost && room?.config ? { difficulty: room.config.difficulty, progressive: room.config.progressive } : {};
            createRoom({ name: p.name, characterId: p.characterId }, { ...configFrom(p), ...keep }, { isPublic: p.mp.isPublic })
              .then((r) => go('game', { mode: 'host', room: r }))
              .catch(() => go('menu'));
          }
        } else if (t.closest('.js-watch')) {
          sfx.click();
          el.classList.remove('is-over');
          resultOverlay?.close();
          resultOverlay = null;
          resultKind = null;
          resolve('watch');
        }
      });
    });

  // ---------- in-match music toggle ----------
  let lastMatchLevel = S.volume.match || 0.35;
  const renderMusicBtn = () => {
    const on = store.get().settings.volume.match > 0 && store.get().musicOn;
    const b = $(el, '.js-match-music');
    b.innerHTML = on ? icons.note : icons.noteOff;
    b.classList.toggle('is-off', !on);
  };
  renderMusicBtn();
  $(el, '.js-match-music').addEventListener('click', () => {
    const v = store.get().settings.volume;
    if (v.match > 0 && store.get().musicOn) {
      lastMatchLevel = v.match;
      store.setSettings({ volume: { ...v, match: 0 } });
    } else {
      if (!store.get().musicOn) {
        store.set({ musicOn: true });
        music.setEnabled(true);
      }
      store.setSettings({ volume: { ...store.get().settings.volume, match: lastMatchLevel || 0.35 } });
    }
    sfx.click();
    renderMusicBtn();
  });

  // ---------- exit ----------
  const confirmExit = () => {
    if (hasOverlay()) return;
    sfx.click();
    timerPaused = mode === 'solo' || !!P;
    if (mode === 'solo' || P) race?.setPaused(true);
    narrator.stop();
    const m = P
      ? h(`
    <div class="confirm">
      <span class="eyebrow">Practice</span>
      <h2>End this run?</h2>
      <p class="muted">${plog.length ? 'You’ll see how it went, and the record keeps the result.' : 'Nothing has been spelled yet, so nothing is saved.'}</p>
      <div class="confirm-actions">
        <button class="btn btn--ghost js-stay" data-sfx>Keep going</button>
        <button class="btn btn--danger js-leave" data-sfx>${icons.exit} End run</button>
      </div>
    </div>`)
      : h(`
    <div class="confirm">
      <span class="eyebrow">${el.dataset.phase === 'lobby' ? 'Leave room' : 'Leave match'}</span>
      <h2>Leave ${el.dataset.phase === 'lobby' ? 'this room' : 'the match'}?</h2>
      <p class="muted">${el.dataset.phase === 'lobby' ? 'Other players will see you leave.' : 'Words you spelled still count; the match itself won’t.'}</p>
      <div class="confirm-actions">
        <button class="btn btn--ghost js-stay" data-sfx>Stay</button>
        <button class="btn btn--danger js-leave" data-sfx>${icons.exit} Leave</button>
      </div>
    </div>`);
    const o = openOverlay(m, {
      className: 'overlay--center',
      onClose: () => {
        timerPaused = false;
        race?.setPaused(false);
        if (yourTurnActive) focusGhost();
      },
    });
    m.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('.js-stay')) {
        sfx.back();
        o.close();
      } else if (t.closest('.js-leave')) {
        sfx.back();
        if (P) {
          o.close();
          finishPractice('quit');
        } else go('menu');
      }
    });
  };
  $(el, '.js-exit').addEventListener('click', confirmExit);

  // ---------- lobby (multiplayer) ----------
  const lobby = $(el, '.lobby');
  /** The address friends open (temporary link or your own domain), from the launcher's game server. */
  let publicLink = '';
  let askedLink = false;
  const askPublicLink = () => {
    if (askedLink) return;
    askedLink = true;
    fetch('/api/info', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j: { publicUrl?: string }) => {
        if (!j.publicUrl) return;
        publicLink = j.publicUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
        if (el.isConnected) renderLobby();
      })
      .catch(() => {});
  };
  /** The match settings the room will start with (the host can change them while waiting). */
  const roomConfig = (): MatchConfig => room?.config ?? configFrom(store.get());
  /** A short line under the room panel's settings ("Host switched to HARD"), shown for a few seconds. */
  let lobbyFlash = '';
  let lobbyFlashTimer = 0;
  const flashLobby = (text: string) => {
    lobbyFlash = text;
    clearTimeout(lobbyFlashTimer);
    lobbyFlashTimer = window.setTimeout(() => {
      lobbyFlash = '';
      if (el.isConnected && el.dataset.phase === 'lobby') renderLobby();
    }, 3600);
  };
  /** Room settings changed (by you as host, or the host's change arriving): follow them everywhere. */
  const settingsChanged = () => {
    applyConfig(room?.config);
    tier = tierIndex(diff.id);
    highestTier = tier;
    $(el, '.game-mode').innerHTML = roomLabel();
    updateMeta();
    renderLobby();
  };
  const diffFacts = (id: DifficultyId) => {
    const d = difficultyById(id);
    const replays = d.replays === Infinity ? 'Unlimited replays' : d.replays === 0 ? 'No replays' : `${d.replays} replay${d.replays > 1 ? 's' : ''}`;
    return [`Hints: ${HINT_TEXT[d.hint]}`, replays, `${d.base}s + ${d.perLetter}s/letter`];
  };
  const renderLobby = () => {
    if (!room) return;
    const host = room.role === 'host';
    const canStart = host && room.players.length >= 2;
    const canAddBot = host && room.bots !== 'off' && room.players.length < room.maxPlayers;
    const bots = room.players.filter((p) => p.isBot).length;
    const cfg = roomConfig();
    const dis = host ? '' : 'disabled';
    if (host) askPublicLink();
    // keep what the host is typing in the name box
    const typing = document.activeElement?.matches?.('.js-room-name') ? (document.activeElement as HTMLInputElement) : null;
    const typed = typing?.value;
    lobby.innerHTML = `
      <div class="lobby-card lobby-card--room ${host ? 'is-host' : 'is-guest'}">
        <div class="lc-main">
          <span class="eyebrow">${host ? 'Your room code' : 'Room code'}</span>
          <div class="room-code">
            ${room.code
              .split('')
              .map((ch, i) => `<span style="--i:${i}">${ch}</span>`)
              .join('')}
            ${host ? `<button class="icon-btn icon-btn--sm js-copy" data-sfx aria-label="Copy code">${icons.copy}</button>` : ''}
          </div>
          <p class="lobby-status">
            <span class="dots">${host ? (room.players.length < 2 ? 'Waiting for players' : 'Ready when you are') : 'Waiting for the host'}</span>
            <b>${room.players.length}/${room.maxPlayers}</b>
          </p>
          ${
            host
              ? `<div class="lobby-actions">
                   <button class="btn btn--primary btn--start js-start" data-sfx ${canStart ? '' : 'disabled'}>${icons.play} Start match</button>
                   ${room.bots !== 'off' ? `<button class="btn btn--ghost js-add-bot" data-sfx ${canAddBot ? '' : 'disabled'}>${icons.plus} Bot</button>` : ''}
                 </div>
                 <small class="lobby-note">${
                   canStart
                     ? `Players sit in the order they joined.${bots ? ' Tap × on a bot to remove it.' : ''}`
                     : room.bots === 'off'
                       ? 'Start unlocks once at least one player joins.'
                       : 'Start unlocks once someone joins, or add a bot.'
                 }</small>`
              : `<small class="lobby-note">You’ll sit in the order you joined. The host picks the difficulty.</small>`
          }
          <small class="lobby-preview">${
          host
            ? publicLink
              ? `Friends open <b class="lobby-link">${esc(publicLink)}</b>${room.isPublic ? ' and find your room in Join, or enter this code.' : ' and enter this code.'} If you leave, the room closes.`
              : `${room.isPublic ? 'Players on this server can find your room in Join, or enter this code.' : 'Share the game link and this code.'} If you leave, the room closes.`
            : 'If the host leaves, the room closes.'
        }</small>
        </div>

        <div class="lc-set" aria-label="Room settings">
          <header class="lc-head">
            <b>Room settings</b><i class="pr-hatch"></i>
            <small>${host ? 'Only you can change these' : 'Set by the host'}</small>
          </header>

          <label class="lc-row lc-row--name">
            <span class="lc-label">Name</span>
            ${
              host
                ? `<input class="lc-name js-room-name" type="text" maxlength="28" value="${esc(typed ?? room.name)}" placeholder="${esc(store.get().name)}’s room" spellcheck="false" autocomplete="off">`
                : `<span class="lc-name lc-name--read">${esc(room.name)}</span>`
            }
          </label>

          <div class="lc-row">
            <span class="lc-label">Visibility</span>
            <div class="lc-vis" role="radiogroup" aria-label="Who can find this room">
              <button class="lc-vis-opt ${room.isPublic ? 'is-on' : ''}" data-vis="public" role="radio" aria-checked="${room.isPublic}" data-sfx ${dis}>${icons.globe}<span>Public</span></button>
              <button class="lc-vis-opt ${room.isPublic ? '' : 'is-on'}" data-vis="private" role="radio" aria-checked="${!room.isPublic}" data-sfx ${dis}>${icons.lock}<span>Private</span></button>
            </div>
            <small class="lc-help">${
              room.isPublic ? 'Listed in Browse rooms: anyone on this server can join.' : 'Hidden from Browse rooms: friends join with the code.'
            }</small>
          </div>

          <div class="lc-row lc-row--diff">
            <span class="lc-label">Difficulty</span>
            <div class="lc-tiers">
              ${DIFFICULTIES.map(
                (d, i) =>
                  `<button class="rb-chip tier-${i} ${cfg.difficulty === d.id ? 'is-on' : ''}" data-diff="${d.id}" aria-pressed="${cfg.difficulty === d.id}" data-sfx ${dis}><i></i><b>${d.label}</b></button>`,
              ).join('')}
            </div>
            <small class="lc-help lc-facts">${diffFacts(cfg.difficulty)
              .map((f) => `<span>${esc(f)}</span>`)
              .join('')}</small>
          </div>

          <div class="lc-row lc-row--prog">
            <span class="lc-label">Progressive</span>
            <span class="lc-help">Words get harder and faster as rounds go on.</span>
            <button class="switch js-prog ${cfg.progressive ? 'is-on' : ''}" role="switch" aria-checked="${cfg.progressive}" aria-label="Progressive" data-sfx ${dis}><span></span></button>
          </div>
          <p class="lc-flash ${lobbyFlash ? 'is-in' : ''}" role="status" aria-live="polite">${esc(lobbyFlash)}</p>
        </div>


      </div>`;
    lobby.classList.toggle('can-start', canStart);
    if (typing) {
      const input = $<HTMLInputElement>(lobby, '.js-room-name');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  /** The room closed (host left, server stopped, connection lost): say so and head back. */
  const roomGone = (reason: string) => {
    if (dead || matchOver) return;
    narrator.stop();
    activeTimer?.stop();
    race?.destroy();
    const text: Record<string, [string, string]> = {
      'host-left': ['The host left', 'The room closed because the host left.'],
      'server-stopped': ['Server stopped', 'The game server was stopped from the launcher.'],
      'connection-lost': ['Connection lost', 'Lost the connection to the game server.'],
      empty: ['Room closed', 'Everyone else left.'],
    };
    const [title, sub] = text[reason] ?? ['Room closed', 'This room is no longer available.'];
    resultOverlay?.close();
    const m = h(`
    <div class="confirm">
      <span class="eyebrow">Room ${esc(room?.code ?? '')}</span>
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(sub)}</p>
      <div class="confirm-actions"><button class="btn btn--primary js-menu" data-sfx>${icons.back} Menu</button></div>
    </div>`);
    openOverlay(m, { className: 'overlay--center', dismissable: false });
    sfx.lose();
    m.querySelector('.js-menu')!.addEventListener('click', () => {
      sfx.back();
      go('menu');
    });
  };

  // ---------- host: what the other players do ----------
  const onPlayerMsg = (m: PlayerMsg, from: string) => {
    const s = seatById(from);
    if (!s || !s.alive) return;
    switch (m.t) {
      case 'p-typed':
        if (pending?.seat === from) pending.typed(m.text);
        break;
      case 'p-done':
        if (pending?.seat === from) pending.done({ attempt: String(m.attempt).toLowerCase().slice(0, 60), reason: m.reason, left: m.left });
        break;
      case 'p-fx':
        callout(s, m.text);
        ambience.burstAt(characterById(s.characterId), seatEl(s), false);
        bcast({ t: 'callout', seat: s.id, text: m.text, burst: true });
        break;
      case 'p-ability':
        if (s.effect === 'time-freeze') {
          if (racing && race?.isRacer(s.id)) race.freeze(s.power);
          else if (pending?.seat === from) pending.freeze(s.power);
          else break;
          callout(s, characterById(s.characterId).ability.name);
          ambience.burstAt(characterById(s.characterId), seatEl(s), false);
          bcast({ t: 'freeze', seat: s.id, seconds: s.power });
        } else if (s.effect === 'fatal-edge' && !racing && !marking && matchLive && round >= s.readyRound) {
          markRival(s);
        }
        break;
      case 'p-race-pos':
        if (!race) break;
        race.setRemote(from, Number(m.progress) || 0, Number(m.wi) || 0);
        {
          const prev = raceWi.get(from) ?? 0;
          if (m.wi > prev) {
            s.score += m.wi - prev;
            raceWi.set(from, m.wi);
            updateStats();
          }
        }
        break;
      case 'p-touch':
        s.touch = true;
        break;
      case 'p-race-hit':
        race?.remoteHit(from, m.why);
        break;
    }
  };

  /** Host: a player disconnected mid-match. */
  const playerLeft = (id: string) => {
    const s = seatById(id);
    if (!s || !s.alive || s.left) return;
    s.left = true;
    s.lives = 0;
    bcast({ t: 'left', seat: id });
    callout(s, 'Left');
    if (pending?.seat === id) pending.left();
    else if (racing && race?.isRacer(id)) {
      bcast({ t: 'race-end', loser: id, why: 'caught', scores: raceScores() });
      race.end(id, 'caught');
    } else {
      s.alive = false;
      seatEl(s)?.classList.add('is-out');
      updateStats();
    }
  };

  // ---------- other players: follow the host ----------
  let matchOver = false;
  let lastLeft = 0;
  const queue: HostMsg[] = [];
  let draining = false;
  const onHostMsg = (m: HostMsg) => {
    const me = youSeat().id;
    // these happen right away (they're live updates during a turn or race)
    switch (m.t) {
      case 'typed':
        if (m.seat !== me && otherTimer && seatById(m.seat)?.id === activeSeat) showOtherTyped(m.text);
        return;
      case 'race-pos':
        for (const [id, [p, wi]] of Object.entries(m.pos)) if (id !== me) race?.setRemote(id, p, wi);
        return;
      case 'freeze': {
        if (m.seat === me) return;
        const s = seatById(m.seat);
        if (racing) race?.freeze(m.seconds);
        else otherTimer?.freeze(m.seconds);
        if (s) {
          callout(s, characterById(s.characterId).ability.name);
          ambience.burstAt(characterById(s.characterId), seatEl(s), false);
        }
        return;
      }
      case 'callout': {
        const s = seatById(m.seat);
        if (!s || m.seat === me) return;
        callout(s, m.text);
        if (m.burst) ambience.burstAt(characterById(s.characterId), seatEl(s), false);
        return;
      }
      case 'race-hit': {
        const s = seatById(m.seat);
        if (!s) return;
        if (m.seat === me) race?.resolveHit(me, m.survives, m.progress);
        else if (m.survives) race?.knockback(m.progress);
        if (m.survives) shieldHit(s);
        else callout(s, 'Caught');
        return;
      }
      case 'race-end':
        for (const [id, sc] of Object.entries(m.scores)) {
          const s = seatById(id);
          if (s && s.kind !== 'you') s.score = sc;
        }
        updateStats();
        race?.end(m.loser, m.why);
        if (!race) earlyRaceEnd = m;
        return;
    }
    queue.push(m);
    if (!draining) drain();
  };
  let activeSeat: string | null = null;
  let earlyRaceEnd: Extract<HostMsg, { t: 'race-end' }> | null = null;
  const drain = async () => {
    draining = true;
    while (queue.length && !dead) await follow(queue.shift()!);
    draining = false;
  };
  /** Plays one step of the host's match, in order. */
  const follow = async (m: HostMsg) => {
    switch (m.t) {
      case 'countdown':
        el.dataset.phase = 'play';
        if (device.touch) toHost({ t: 'p-touch' }); // the host gives touch players a little more time
        updateStats();
        updateMeta();
        renderAbility();
        await countdown();
        matchLive = true;
        $(el, '.js-round').textContent = String(round);
        return;
      case 'turn': {
        const s = seatById(m.seat);
        if (!s) return;
        if (m.round !== round || m.tier !== tier) {
          round = m.round;
          tier = m.tier;
          highestTier = Math.max(highestTier, tier);
          $(el, '.js-round').textContent = String(round);
          updateMeta();
        }
        setActive(s);
        clearCorrection();
        currentWord = m.word;
        activeSeat = s.id;
        turnSeatId = s.id;
        filledSeat = null;
        if (s.kind === 'you') {
          // your turn: your game times it and tells the host how it went
          yourTurn(m.word, m.seconds).then((o) => {
            lastLeft = o.left ?? 0;
            toHost({ t: 'p-done', attempt: o.attempt, reason: o.reason, left: lastLeft });
          });
        } else startOtherTurn(s, m.word, m.seconds);
        return;
      }
      case 'outcome': {
        const s = seatById(m.seat);
        if (!s) return;
        activeSeat = null;
        turnSeatId = null;
        otherTimer?.stop();
        otherTimer = null;
        if (s.kind === 'you' && yourTurnActive) endTurnQuietly?.();
        const res = await applyOutcome(s, m.word, m.attempt, m.reason, m.correct, s.kind === 'you' ? lastLeft : 99);
        if (res === 'out') await youOut(s);
        if (markedId === s.id) clearMark();
        endEdge(s);
        return;
      }
      case 'round':
        await applyRound(m.round, m.tier);
        return;
      case 'mark': {
        const holder = seatById(m.holder);
        const target = seatById(m.target);
        const pool = m.pool.map(seatById).filter((x): x is Seat => !!x);
        if (holder && target && pool.length) await playMark(holder, pool, m.start, m.steps, target);
        return;
      }
      case 'mark-clear':
        clearMark();
        return;
      case 'race-start': {
        const holder = seatById(m.holder);
        const alive = m.racers.map(seatById).filter((x): x is Seat => !!x);
        if (!holder || alive.length < 2) return;
        const loser = await playRace(holder, alive, m.words, m.tiers, m.soft ? touchTune(ERASER) : ERASER);
        if (!loser || dead) return;
        await eliminate(loser);
        await youOut(loser);
        return;
      }
      case 'left': {
        const s = seatById(m.seat);
        if (!s || s.left) return;
        s.left = true;
        s.lives = 0;
        callout(s, 'Left');
        // if it was their turn (or race), the host's next message finishes it
        if (activeSeat !== s.id && !(racing && race?.isRacer(s.id))) {
          s.alive = false;
          seatEl(s)?.classList.add('is-out');
          updateStats();
        }
        return;
      }
      case 'end':
        matchOver = true;
        showEnd(seatById(m.winner) ?? undefined);
        return;
    }
  };

  if (net && room) {
    setStatus('', '');
    updateMeta();
    renderAbility();
    renderLobby();
    lobby.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('.js-start')) {
        sfx.confirm();
        room.start(roomConfig());
      } else if (t.closest('.js-add-bot')) {
        sfx.click();
        room.addBot();
      } else if (t.closest('.js-copy')) {
        navigator.clipboard?.writeText(room.code).catch(() => {});
        sfx.click();
        const b = t.closest('.js-copy')!;
        b.innerHTML = icons.check;
        setTimeout(() => (b.innerHTML = icons.copy), 1200);
      } else if (isHost) {
        // room settings (host only; guests see them disabled)
        const vis = t.closest<HTMLElement>('[data-vis]');
        const d = t.closest<HTMLElement>('[data-diff]');
        if (vis) {
          const isPublic = vis.dataset.vis === 'public';
          if (isPublic === room.isPublic) return;
          sfx.click();
          room.update({ isPublic });
          store.set({ mp: { ...store.get().mp, isPublic } });
          renderLobby();
        } else if (d) {
          if (d.dataset.diff === roomConfig().difficulty) return;
          sfx.click();
          room.update({ config: { ...roomConfig(), difficulty: d.dataset.diff as DifficultyId } });
          settingsChanged();
        } else if (t.closest('.js-prog')) {
          sfx.click();
          room.update({ config: { ...roomConfig(), progressive: !roomConfig().progressive } });
          settingsChanged();
        }
      }
    });
    // room name: sent when the host finishes typing (Enter, or leaving the box)
    lobby.addEventListener('change', (e) => {
      const input = (e.target as Element).closest<HTMLInputElement>('.js-room-name');
      if (!input || !isHost) return;
      const name = input.value.trim().slice(0, 28) || `${store.get().name}’s room`;
      room.update({ name });
      input.value = name;
      $(el, '.game-mode').innerHTML = roomLabel();
    });
    lobby.addEventListener('keydown', (e) => {
      const input = (e.target as Element).closest<HTMLInputElement>('.js-room-name');
      if (!input) return;
      e.stopPropagation(); // typing a name isn't playing (no shortcuts)
      if (e.key === 'Enter' || e.key === 'Escape') input.blur();
    });
    room.on('settings', () => {
      if (el.dataset.phase !== 'lobby') return;
      const before = diff.id;
      const wasPublic = lobby.querySelector('.lc-vis-opt.is-on')?.getAttribute('data-vis') === 'public';
      applyConfig(room.config);
      if (isGuest) {
        if (diff.id !== before) {
          flashLobby(`Host switched to ${diff.label}`);
          sfx.click();
        } else if (room.isPublic !== wasPublic) flashLobby(room.isPublic ? 'The room is now public' : 'The room is now private');
      }
      settingsChanged();
    });
    lineup.addEventListener('click', (e) => {
      const kick = (e.target as Element).closest<HTMLElement>('.js-kick');
      if (kick && isHost && el.dataset.phase === 'lobby') {
        sfx.back();
        room.removeBot(kick.dataset.id!);
      }
    });
    room.on('players', () => {
      if (el.dataset.phase !== 'lobby') return; // mid-match departures come as 'left'
      const before = new Set(seats.map((s) => s.id));
      const grew = room.players.length > seats.length;
      seats = fromRoom(room);
      renderLineup(seats.filter((s) => !before.has(s.id)).map((s) => s.id));
      grew ? sfx.join() : sfx.back();
      renderLobby();
    });
    room.on('bots', renderLobby);
    room.on('start', () => {
      seats = fromRoom(room);
      if (isGuest) {
        applyConfig(room.config);
        $(el, '.game-mode').innerHTML = roomLabel();
        tier = tierIndex(diff.id);
        highestTier = tier;
      }
      el.dataset.phase = 'play';
      renderLineup();
      if (isHost) runMatch();
      else setStatus('Get ready', 'Waiting for the host…');
    });
    room.on('game', (m, from) => {
      if (dead) return;
      if (isHost) onPlayerMsg(m as PlayerMsg, from);
      else onHostMsg(m as HostMsg);
    });
    room.on('left', (id) => isHost && playerLeft(id));
    room.on('closed', (reason) => roomGone(reason));
  } else if (P) {
    runPractice();
  } else {
    runMatch();
  }

  return () => {
    dead = true;
    activeTimer?.stop();
    timeouts.forEach(clearTimeout);
    window.removeEventListener('keydown', onKey);
    touchKeys?.destroy();
    narrator.stop();
    room?.leave();
    music.duck(false);
  };
}
