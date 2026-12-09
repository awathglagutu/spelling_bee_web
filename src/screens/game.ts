import { go } from '../core/router';
import { h, $, $$, esc, shuffle, reducedMotion } from '../core/dom';
import { store } from '../core/store';
import { PLAYABLE, characterById } from '../data/characters';
import { difficultyById, timeFor } from '../data/difficulties';
import { WordDeck, type Word } from '../data/words';
import { characterArt } from '../ui/portrait';
import { icons } from '../ui/icons';
import { openOverlay, hasOverlay, type OverlayHandle } from '../ui/overlay';
import { music } from '../audio/music';
import { narrator } from '../audio/narrator';
import { sfx } from '../audio/sfx';
import { botAttempt, botTiming } from '../game/bot';
import { createRoom, type Room } from '../net/room';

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
}

const SEATS = 5;

export function gameScreen(root: HTMLElement, params: Params) {
  const mode: Mode = params.mode ?? 'solo';
  const room = params.room;
  const profile = store.get();
  const diff = difficultyById(profile.difficulty);
  const deck = new WordDeck(diff);

  let dead = false;
  const timeouts: number[] = [];
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      timeouts.push(window.setTimeout(resolve, reducedMotion() ? Math.min(ms, 300) : ms));
    });

  music.duck(true);

  // ---------- seats ----------
  let seats: Seat[] = [];
  const fromRoom = (r: Room): Seat[] =>
    r.players.map((p) => ({
      id: p.id,
      name: p.name,
      characterId: p.characterId,
      kind: p.isYou ? 'you' : 'remote',
      host: p.isHost,
      alive: true,
      score: 0,
    }));

  if (mode === 'solo') {
    const others = shuffle(PLAYABLE.filter((c) => c.id !== profile.characterId));
    const bots: Seat[] = others.slice(0, SEATS - 1).map((c, i) => ({
      id: `bot${i}`,
      name: c.name,
      characterId: c.id,
      kind: 'bot',
      alive: true,
      score: 0,
    }));
    const you: Seat = { id: 'me', name: profile.name, characterId: profile.characterId, kind: 'you', alive: true, score: 0 };
    // You sit in the middle, as in the sketch; order never changes during the match.
    seats = [...bots.slice(0, 2), you, ...bots.slice(2)];
  } else if (room) {
    seats = fromRoom(room);
  }

  // ---------- DOM ----------
  const modeLabel =
    mode === 'solo' ? `Solo · <b>${diff.label}</b> Lv.${diff.level}` : `Room <b>${room?.code ?? ''}</b> · ${diff.label}`;

  const el = h(`
  <div class="game" data-phase="${mode === 'solo' ? 'play' : 'lobby'}">
    <header class="game-top reveal-down">
      <button class="icon-btn js-exit" data-sfx aria-label="Leave match">${icons.exit}</button>
      <div class="game-mode">${modeLabel}</div>
      <div class="game-round">Round <b class="js-round">–</b></div>
    </header>

    <div class="lineup"></div>

    <div class="stage">
      <div class="stage-status">
        <span class="stage-who js-who"></span>
        <span class="stage-what js-what"></span>
      </div>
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
    </div>

    <div class="lobby"></div>

    <footer class="game-bottom reveal-up" style="--d:.2s">
      <div class="hint-card">
        <div class="hint-head"><small>${icons.bulb} Definition</small><button class="link-btn js-reveal" data-sfx hidden>Reveal <kbd>?</kbd></button></div>
        <p class="js-hint">—</p>
      </div>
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
  const seatHTML = (s: Seat, isNew = false) => {
    const c = characterById(s.characterId);
    const tag = s.kind === 'you' ? 'You' : s.kind === 'bot' ? 'Bot' : s.host ? 'Host' : 'Player';
    return `
    <div class="seat ${s.kind === 'you' ? 'is-you' : ''} ${isNew ? 'is-new' : ''}" data-id="${s.id}">
      <div class="seat-in">
        <div class="seat-art">${characterArt(c, 'seat-portrait')}</div>
        <span class="seat-turn">${icons.bolt} Spelling</span>
        <svg class="seat-x" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="12" y1="10" x2="88" y2="90" pathLength="100"/><line x1="88" y1="10" x2="12" y2="90" pathLength="100"/>
        </svg>
        <div class="seat-plate">
          <span class="seat-name"><b>${esc(s.name)}</b><small>${s.host ? icons.crown : ''}${tag}</small></span>
          <span class="seat-score">0</span>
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
  const updateStats = () => {
    const you = seats.find((s) => s.kind === 'you');
    $(el, '.js-score').textContent = String(you?.score ?? 0);
    $(el, '.js-streak').textContent = String(streak);
    $(el, '.js-alive').textContent = `${seats.filter((s) => s.alive).length}/${seats.length}`;
    seats.forEach((s) => {
      const sc = seatEl(s)?.querySelector('.seat-score');
      if (sc) sc.textContent = String(s.score);
    });
  };

  // ---------- word tiles ----------
  let typed = '';
  const renderTiles = (text: string, opts: { slots?: number; other?: boolean; caret?: boolean } = {}) => {
    const len = Math.max(text.length, opts.slots ?? 0, 1);
    tilesEl.style.setProperty('--len', String(len));
    tilesEl.classList.toggle('is-other', !!opts.other);
    tilesEl.classList.remove('is-ok', 'is-bad');
    let html = '';
    for (let i = 0; i < Math.max(text.length, opts.slots ?? 0); i++) {
      const ch = text[i];
      html += ch ? `<span class="tile">${esc(ch)}</span>` : `<span class="tile tile--slot"></span>`;
    }
    if (opts.caret) html += `<span class="caret"></span>`;
    if (!text && !opts.slots && !opts.caret) html = `<span class="tiles-empty">· · ·</span>`;
    tilesEl.innerHTML = html;
  };
  const lastTilePop = () => tilesEl.querySelectorAll('.tile:not(.tile--slot)')[typed.length - 1]?.classList.add('pop');

  // ---------- timer ----------
  let timerPaused = false;
  const startTimer = (seconds: number, onTimeout: () => void) => {
    let elapsed = 0;
    let last = performance.now();
    let lastWhole = Math.ceil(seconds);
    let raf = 0;
    let stopped = false;
    el.classList.remove('is-danger');
    const frame = (now: number) => {
      if (stopped || dead) return;
      if (!timerPaused) elapsed += (now - last) / 1000;
      last = now;
      const left = Math.max(0, seconds - elapsed);
      fill.style.transform = `scaleX(${left / seconds})`;
      const whole = Math.ceil(left);
      num.textContent = left > 0 ? left.toFixed(1) : '0.0';
      if (left <= 3 && left > 0) {
        el.classList.add('is-danger');
        if (whole < lastWhole) sfx.tick();
      }
      lastWhole = whole;
      if (left <= 0) {
        stopped = true;
        onTimeout();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return {
      stop() {
        stopped = true;
        cancelAnimationFrame(raf);
        el.classList.remove('is-danger');
      },
    };
  };
  const resetTimer = () => {
    fill.style.transform = 'scaleX(1)';
    num.textContent = '';
  };

  // ---------- status / hint ----------
  const setStatus = (who: string, what: string) => {
    $(el, '.js-who').innerHTML = who;
    $(el, '.js-what').textContent = what;
  };
  let hintRevealed = false;
  const setHint = (w: Word | null, yourTurn: boolean) => {
    const hint = $(el, '.js-hint');
    const reveal = $(el, '.js-reveal');
    reveal.hidden = true;
    if (!w) {
      hint.textContent = '—';
      return;
    }
    if (!yourTurn || diff.hint === 'full' || diff.hint === 'definition') {
      hint.textContent = w.definition;
    } else if (diff.hint === 'on-request') {
      hint.textContent = hintRevealed ? w.definition : 'Hidden on this difficulty. Revealing it resets your streak.';
      reveal.hidden = hintRevealed;
    } else {
      hint.textContent = 'No hints on this difficulty.';
    }
  };

  // ---------- your turn ----------
  let streak = 0;
  let bestStreak = 0;
  let yourTurnActive = false;
  let submit: (() => void) | null = null;
  let replaysLeft = 0;
  let currentWord: Word | null = null;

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

  const yourTurn = (w: Word) =>
    new Promise<string>((resolve) => {
      typed = '';
      hintRevealed = false;
      yourTurnActive = true;
      replaysLeft = diff.replays;
      el.classList.add('is-your-turn');
      const slots = diff.hint === 'full' ? w.word.length : 0;
      renderTiles('', { slots, caret: true });
      setStatus('Your turn', diff.hint === 'full' ? `Spell the word · ${w.word.length} letters` : 'Listen and spell the word');
      setHint(w, true);
      updateReplay();
      narrator.sayWord(w);
      ghost.value = '';
      ghost.focus({ preventScroll: true });

      const t = startTimer(timeFor(diff, w.word), () => finish());
      const finish = () => {
        t.stop();
        yourTurnActive = false;
        submit = null;
        el.classList.remove('is-your-turn');
        updateReplay();
        resolve(typed);
      };
      submit = () => {
        if (!typed) {
          sfx.deny();
          tilesEl.classList.remove('is-nudge');
          void tilesEl.offsetWidth;
          tilesEl.classList.add('is-nudge');
          return;
        }
        finish();
      };
    });

  const typeChars = (chars: string) => {
    if (!yourTurnActive) return;
    const clean = chars.toLowerCase().replace(/[^a-z'-]/g, '');
    for (const ch of clean) {
      if (typed.length >= 24) break;
      typed += ch;
      sfx.type();
    }
    renderTiles(typed, { slots: diff.hint === 'full' && currentWord ? currentWord.word.length : 0, caret: true });
    lastTilePop();
  };

  ghost.addEventListener('input', () => {
    typeChars(ghost.value);
    ghost.value = '';
  });
  ghost.addEventListener('blur', () => {
    if (yourTurnActive && !hasOverlay()) setTimeout(() => ghost.focus({ preventScroll: true }), 0);
  });
  $(el, '.stage').addEventListener('pointerdown', () => yourTurnActive && ghost.focus({ preventScroll: true }));

  const onKey = (e: KeyboardEvent) => {
    if (hasOverlay()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      confirmExit();
      return;
    }
    if (!yourTurnActive) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      submit?.();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      if (typed) {
        typed = typed.slice(0, -1);
        sfx.erase();
        renderTiles(typed, { slots: diff.hint === 'full' && currentWord ? currentWord.word.length : 0, caret: true });
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      replay();
    } else if (e.key === '?') {
      e.preventDefault();
      revealHint();
    } else if (document.activeElement !== ghost && e.key.length === 1) {
      typeChars(e.key);
    }
  };
  window.addEventListener('keydown', onKey);
  $(el, '.js-replay').addEventListener('click', replay);
  updateReplay();
  $(el, '.js-reveal').addEventListener('click', revealHint);

  // ---------- other players' turns ----------
  const otherTurn = async (s: Seat, w: Word): Promise<string> => {
    renderTiles('', { other: true });
    setStatus(`<b>${esc(s.name)}</b>`, 'is spelling…');
    setHint(w, false);
    narrator.sayWord(w);
    let timedOut = false;
    const t = startTimer(timeFor(diff, w.word), () => (timedOut = true));
    const attempt = botAttempt(w.word, diff.botMiss);
    await wait(botTiming.think());
    let shown = '';
    for (const ch of attempt) {
      if (dead || timedOut) break;
      shown += ch;
      renderTiles(shown, { other: true });
      tilesEl.lastElementChild?.classList.add('pop');
      sfx.type();
      await wait(botTiming.letter());
    }
    await wait(250);
    t.stop();
    return timedOut ? shown : attempt;
  };

  // ---------- resolve ----------
  const showCorrection = (w: Word, attempt: string) => {
    $(el, '.js-correction').innerHTML = `Correct spelling: <b>${esc(w.word)}</b>${attempt ? `<span>typed “${esc(attempt)}”</span>` : '<span>time ran out</span>'}`;
    $(el, '.js-correction').classList.add('is-in');
  };
  const clearCorrection = () => $(el, '.js-correction').classList.remove('is-in');

  const eliminate = async (s: Seat) => {
    s.alive = false;
    setActive(null);
    const se = seatEl(s);
    se?.classList.add('is-out');
    sfx.eliminate();
    updateStats();
    await wait(1100);
  };

  // ---------- countdown ----------
  const countdown = async () => {
    const cd = $(el, '.js-countdown');
    resetTimer();
    renderTiles('');
    setStatus('Get ready', 'The match is about to begin');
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

  const runMatch = async () => {
    el.dataset.phase = 'play';
    updateStats();
    await countdown();
    let turn = 0;
    let round = 1;
    $(el, '.js-round').textContent = String(round);

    while (!dead) {
      const s = seats[turn];
      setActive(s);
      clearCorrection();
      const w = deck.next();
      currentWord = w;
      await wait(450);
      if (dead) return;

      const attempt = s.kind === 'you' ? await yourTurn(w) : await otherTurn(s, w);
      if (dead) return;
      const correct = attempt === w.word;

      if (correct) {
        s.score++;
        if (s.kind === 'you') {
          streak++;
          bestStreak = Math.max(bestStreak, streak);
        }
        tilesEl.classList.add('is-ok');
        setStatus(s.kind === 'you' ? 'Correct' : `<b>${esc(s.name)}</b>`, s.kind === 'you' ? `+1 · streak ${streak}` : 'spelled it correctly');
        sfx.correct();
        updateStats();
        seatEl(s)?.classList.add('is-scored');
        setTimeout(() => seatEl(s)?.classList.remove('is-scored'), 700);
        await wait(1000);
      } else {
        tilesEl.classList.add('is-bad');
        sfx.wrong();
        if (!attempt) renderTiles('', { other: s.kind !== 'you' });
        showCorrection(w, attempt);
        setStatus(s.kind === 'you' ? 'Wrong' : `<b>${esc(s.name)}</b>`, s.kind === 'you' ? 'You are out' : 'misspelled the word');
        await wait(900);
        await eliminate(s);
        if (s.kind === 'you') {
          streak = 0;
          lastMiss = { word: w, attempt };
          yourPlace = seats.filter((x) => x.alive).length + 1;
          if (mode === 'solo') {
            showResult('lose');
            return;
          }
          const choice = await showResult('lose');
          if (choice !== 'watch') return;
        }
      }
      if (dead) return;

      const alive = seats.filter((x) => x.alive);
      if (alive.length <= 1) {
        setActive(null);
        const winner = alive[0];
        if (winner?.kind === 'you') {
          yourPlace = 1;
          showResult('win');
        } else {
          showResult('final', winner);
        }
        return;
      }

      // Next alive seat, left to right, wrapping around
      let next = turn;
      do {
        next = (next + 1) % seats.length;
      } while (!seats[next].alive);
      if (next <= turn) {
        round++;
        $(el, '.js-round').textContent = String(round);
      }
      turn = next;
    }
  };

  // ---------- results ----------
  let resultOverlay: OverlayHandle | null = null;
  const rankFor = (place: number) => (place === 1 ? 'S' : place === 2 ? 'A' : place === 3 ? 'B' : 'C');

  const showResult = (kind: 'win' | 'lose' | 'final', winner?: Seat) =>
    new Promise<'watch' | 'done'>((resolve) => {
      const you = seats.find((s) => s.kind === 'you')!;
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
          ? 'Last one standing.'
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
          <span class="result-kicker">${mode === 'solo' ? 'Solo' : `Room ${room?.code}`} · ${diff.label} Lv.${diff.level}</span>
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
            go('game', { mode: 'host', room: createRoom({ name: p.name, characterId: p.characterId }) });
          }
        } else if (t.closest('.js-watch')) {
          sfx.click();
          el.classList.remove('is-over');
          resultOverlay?.close();
          resultOverlay = null;
          resolve('watch');
        }
      });
    });

  // ---------- exit ----------
  const confirmExit = () => {
    if (hasOverlay()) return;
    sfx.click();
    timerPaused = mode === 'solo';
    narrator.stop();
    const m = h(`
    <div class="confirm">
      <span class="eyebrow">${el.dataset.phase === 'lobby' ? 'Leave room' : 'Leave match'}</span>
      <h2>Leave ${el.dataset.phase === 'lobby' ? 'this room' : 'the match'}?</h2>
      <p class="muted">${el.dataset.phase === 'lobby' ? 'Other players will see you leave.' : 'This match won’t count towards your record.'}</p>
      <div class="confirm-actions">
        <button class="btn btn--ghost js-stay" data-sfx>Stay</button>
        <button class="btn btn--danger js-leave" data-sfx>${icons.exit} Leave</button>
      </div>
    </div>`);
    const o = openOverlay(m, {
      className: 'overlay--center',
      onClose: () => {
        timerPaused = false;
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
    const canStart = room.role === 'host' && room.players.length >= 2;
    lobby.innerHTML = `
      <div class="lobby-card">
        <span class="eyebrow">${room.role === 'host' ? 'Your room code' : 'Joined room'}</span>
        <div class="room-code">
          ${room.code
            .split('')
            .map((ch, i) => `<span style="--i:${i}">${ch}</span>`)
            .join('')}
          ${room.role === 'host' ? `<button class="icon-btn icon-btn--sm js-copy" data-sfx aria-label="Copy code">${icons.copy}</button>` : ''}
        </div>
        <p class="lobby-status">
          <span class="dots">${room.role === 'host' ? (room.players.length < 2 ? 'Waiting for players' : 'Ready when you are') : 'Waiting for the host to start'}</span>
          <b>${room.players.length}/${room.maxPlayers}</b>
        </p>
        ${
          room.role === 'host'
            ? `<button class="btn btn--primary btn--start js-start" data-sfx ${canStart ? '' : 'disabled'}>${icons.play} Start match</button>
               <small class="lobby-note">${canStart ? 'Players sit in the order they joined.' : 'Start unlocks once at least one player joins.'}</small>`
            : `<small class="lobby-note">You’ll sit in the order you joined.</small>`
        }
        <small class="lobby-preview">Preview mode · players are simulated until the server is built</small>
      </div>`;
    lobby.classList.toggle('can-start', canStart);
  };

  if (mode !== 'solo' && room) {
    setStatus('', '');
    renderLobby();
    lobby.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('.js-start')) {
        sfx.confirm();
        room.start();
      } else if (t.closest('.js-copy')) {
        navigator.clipboard?.writeText(room.code).catch(() => {});
        sfx.click();
        const b = t.closest('.js-copy')!;
        b.innerHTML = icons.check;
        setTimeout(() => (b.innerHTML = icons.copy), 1200);
      }
    });
    room.on('players', () => {
      const before = new Set(seats.map((s) => s.id));
      seats = fromRoom(room);
      renderLineup(seats.filter((s) => !before.has(s.id)).map((s) => s.id));
      sfx.join();
      renderLobby();
    });
    room.on('start', () => {
      seats = fromRoom(room);
      el.dataset.phase = 'play';
      renderLineup();
      runMatch();
    });
  } else {
    runMatch();
  }

  return () => {
    dead = true;
    timeouts.forEach(clearTimeout);
    window.removeEventListener('keydown', onKey);
    narrator.stop();
    room?.leave();
    music.duck(false);
  };
}
