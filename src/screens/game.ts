import { go } from '../core/router';
import { ambience } from '../ui/ambience';
import { h, $, $$, esc, shuffle } from '../core/dom';
import { store } from '../core/store';
import { PLAYABLE, characterById } from '../data/characters';
import { DIFFICULTIES, TIER_IDS, difficultyById, timeFor, speedFactor, tierFor, tierIndex } from '../data/difficulties';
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
import { Race, type Racer } from '../game/race';
import { keyLabel } from './panels/settings';

type Mode = 'solo' | 'host' | 'guest';

interface Params {
  mode: Mode;
  room?: Room;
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
  /** Everyone in a room plays with the host's difficulty and progression settings. */
  const applyConfig = (c: MatchConfig | null | undefined) => {
    if (!c) return;
    S = { ...profile.settings, progressive: c.progressive, speedRamp: c.speedRamp, roundsPerTier: c.roundsPerTier, charg: c.charg, countdown: c.countdown };
    diff = difficultyById(c.difficulty);
  };
  if (net) applyConfig(net.config);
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
    return { ...base, alive: true, score: 0, lives, effect, power, readyRound: 1, fill: effect === 'reveal' ? 1 : 0, fillProgress: 0 };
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
  } else if (room) {
    seats = fromRoom(room);
  }
  const youSeat = () => seats.find((s) => s.kind === 'you')!;
  const seatById = (id: string | null | undefined) => seats.find((s) => s.id === id);
  const yourChar = characterById(profile.characterId);
  const yourEffect = yourChar.ability.effect;
  const yourPower = effectPower(yourChar.ability);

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
  const fatalFor = (s: Seat) => edged.has(s.id) || markedId === s.id;

  // ---------- DOM ----------
  const modeLabel = mode === 'solo' ? `Solo · <b>${diff.label}</b> Lv.${diff.level}` : `Room <b>${room?.code ?? ''}</b> · ${diff.label}`;

  const el = h(`
  <div class="game" data-phase="${mode === 'solo' ? 'play' : 'lobby'}">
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
  const tilesEl = $(el, '.js-tiles');
  const ghost = $<HTMLInputElement>(el, '.ghost-input');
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

  const renderLineup = (newIds: string[] = []) => {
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
    $(el, '.js-alive').textContent = `${seats.filter((s) => s.alive).length}/${seats.length}`;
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
    /** Mark typed letters that don't match the shown word (Speed typing). */
    target?: string;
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
        html += `<span class="tile tile--ghost">${esc(g)}</span>`;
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
  }
  let activeTimer: TimerCtl | null = null;
  /** In a room: the timer shown while someone else spells (their own game decides when it ends). */
  let otherTimer: TimerCtl | null = null;
  const startTimer = (seconds: number, onTimeout: () => void, onTick?: (fractionUsed: number) => void): TimerCtl => {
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
      const left = Math.max(0, seconds - elapsed);
      fill.style.transform = `scaleX(${left / seconds})`;
      num.textContent = frozenLeft > 0 ? `❄ ${frozenLeft.toFixed(1)}` : left > 0 ? left.toFixed(1) : '0.0';
      const whole = Math.ceil(left);
      if (left <= 3 && left > 0 && frozenLeft <= 0) {
        el.classList.add('is-danger');
        if (whole < lastWhole) sfx.tick();
      } else el.classList.remove('is-danger');
      lastWhole = whole;
      onTick?.(elapsed / seconds);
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
      left: () => Math.max(0, seconds - elapsed),
      fraction: () => elapsed / seconds,
      freeze(sec) {
        frozenLeft = sec;
        el.classList.add('is-frozen');
        el.classList.remove('is-danger');
      },
      frozen: () => frozenLeft > 0,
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
      status.textContent = 'Cosmetic character';
      key.textContent = '';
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
      kind.textContent = 'Passive ability';
      status.textContent = yourChar.ability.desc || fx.summary;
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
      status.textContent = `Recharging · ${freezeProgress}/${FREEZE_RECHARGE} correct words`;
      charge.style.setProperty('--p', String(freezeProgress / FREEZE_RECHARGE));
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
    store.updateStats((st) => (st.counters.freezes = (st.counters.freezes ?? 0) + 1));
    checkAchievements();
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
      ghost.focus({ preventScroll: true });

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
        if (revealed || filling || yourEffect !== 'reveal' || used < 0.5) return;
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
      const t = startTimer(seconds, () => !filling && finish('timeout'), onTick);
      submit = () => {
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
    if ((yourTurnActive || racing) && !hasOverlay()) setTimeout(() => ghost.focus({ preventScroll: true }), 0);
  });
  $(el, '.stage').addEventListener('pointerdown', () => (yourTurnActive || racing) && ghost.focus({ preventScroll: true }));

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
  const playRace = async (holder: Seat, alive: Seat[], words: string[], tiers: number[]): Promise<Seat | null> => {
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
    await banner(`${holder.name} · ${c.ability.name}`, 'Typing race', 'Type the paragraph. The eraser keeps speeding up, and surges if anyone pulls far ahead. Don’t get caught.', c.accent);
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
    });
    race = r;
    if (earlyRaceEnd) {
      // the host already called it while we were still showing the banner
      r.end(earlyRaceEnd.loser, earlyRaceEnd.why);
      earlyRaceEnd = null;
    }
    $(el, '.js-race').replaceChildren(r.el);
    if (racers.some((x) => x.kind === 'you')) ghost.focus({ preventScroll: true });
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
    const res = await r.run();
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
    bcast({ t: 'race-start', holder: holder.id, racers: alive.map((s) => s.id), words, tiers });
    const loser = await playRace(holder, alive, words, tiers);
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
        mode,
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
      if (s.effect === 'reveal' && !filled && s.fill === 0) {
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
          if (freezeProgress >= FREEZE_RECHARGE) {
            freezeCharges = 1;
            freezeProgress = 0;
            callout(s, `${yourChar.ability.name} ready`);
          }
        }
        recordWord(true, w, timeLeft);
      }
      renderTiles(attempt, { other: s.kind !== 'you' });
      tilesEl.classList.add('is-ok');
      if (filled) setStatus(s.kind === 'you' ? 'Completed' : `<b>${esc(s.name)}</b>`, s.kind === 'you' ? `+1 · ${yourChar.ability.name}` : 'was guided to the answer');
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

      const seconds = timeFor(diff, w.word, round, S);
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
            createRoom({ name: p.name, characterId: p.characterId }, configFrom(p))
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
    timerPaused = mode === 'solo';
    if (mode === 'solo') race?.setPaused(true);
    narrator.stop();
    const m = h(`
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
        if (yourTurnActive) ghost.focus({ preventScroll: true });
      },
    });
    m.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('.js-stay')) {
        sfx.back();
        o.close();
      } else if (t.closest('.js-leave')) {
        sfx.back();
        go('menu');
      }
    });
  };
  $(el, '.js-exit').addEventListener('click', confirmExit);

  // ---------- lobby (multiplayer) ----------
  const lobby = $(el, '.lobby');
  const renderLobby = () => {
    if (!room) return;
    const host = room.role === 'host';
    const canStart = host && room.players.length >= 2;
    const canAddBot = host && room.bots !== 'off' && room.players.length < room.maxPlayers;
    const bots = room.players.filter((p) => p.isBot).length;
    lobby.innerHTML = `
      <div class="lobby-card">
        <span class="eyebrow">${host ? 'Your room code' : 'Joined room'}</span>
        <div class="room-code">
          ${room.code
            .split('')
            .map((ch, i) => `<span style="--i:${i}">${ch}</span>`)
            .join('')}
          ${host ? `<button class="icon-btn icon-btn--sm js-copy" data-sfx aria-label="Copy code">${icons.copy}</button>` : ''}
        </div>
        <p class="lobby-status">
          <span class="dots">${host ? (room.players.length < 2 ? 'Waiting for players' : 'Ready when you are') : 'Waiting for the host to start'}</span>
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
                   ? `Players sit in the order they joined.${bots ? ' Click × on a bot to remove it.' : ''}`
                   : room.bots === 'off'
                     ? 'Start unlocks once at least one player joins.'
                     : 'Start unlocks once someone joins, or add a bot.'
               }</small>`
            : `<small class="lobby-note">You’ll sit in the order you joined. You’re playing on ${esc(diff.label)} (the host’s setting).</small>`
        }
        <small class="lobby-preview">${host ? 'Share the game link and this code. If you leave, the room closes.' : 'If the host leaves, the room closes.'}</small>
      </div>`;
    lobby.classList.toggle('can-start', canStart);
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
        const loser = await playRace(holder, alive, m.words, m.tiers);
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
        room.start(configFrom(store.get()));
      } else if (t.closest('.js-add-bot')) {
        sfx.click();
        room.addBot();
      } else if (t.closest('.js-copy')) {
        navigator.clipboard?.writeText(room.code).catch(() => {});
        sfx.click();
        const b = t.closest('.js-copy')!;
        b.innerHTML = icons.check;
        setTimeout(() => (b.innerHTML = icons.copy), 1200);
      }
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
        $(el, '.game-mode').innerHTML = `Room <b>${esc(room.code)}</b> · ${esc(diff.label)}`;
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
  } else {
    runMatch();
  }

  return () => {
    dead = true;
    activeTimer?.stop();
    timeouts.forEach(clearTimeout);
    window.removeEventListener('keydown', onKey);
    narrator.stop();
    room?.leave();
    music.duck(false);
  };
}
