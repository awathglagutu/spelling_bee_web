import { h, esc } from '../core/dom';
import { sfx } from '../audio/sfx';

/**
 * Typing Race (Miku's "Alternate Gameplay").
 *
 * The last players type one running paragraph, MonkeyType style. Words start
 * easy and get harder the further you go. Behind everyone, an eraser wipes
 * the paragraph away; it starts slow and keeps speeding up. On top of that it
 * surges when the leading racer gets far ahead of it, so nobody can coast.
 * Whoever the eraser catches is out.
 *
 * Rules for the player:
 *  - type letters; wrong letters show red. Space moves on only once the word is right
 *  - a "fatal" racer (under Fatal edge) is out on their first wrong letter
 */

export interface Racer {
  id: string;
  name: string;
  color: string;
  /** you = typed here; bot = simulated here; remote = moved by network updates (multiplayer). */
  kind: 'you' | 'bot' | 'remote';
  /** Typing speed for bots. */
  wpm: number;
  /** A wrong letter is instant elimination (Fatal edge). */
  fatal: boolean;
}

export interface RaceHooks {
  /** Word for paragraph position i (gets harder as i grows). */
  nextWord(i: number): string;
  tierOf(i: number): number;
  /**
   * A racer was caught or made a fatal typo. Return true if they survive (extra life).
   * In multiplayer a player's own game returns 'pending' and waits for the host's decision.
   */
  onHit(r: Racer, why: 'caught' | 'fatal', progress: number): boolean | 'pending';
  onWord?(r: Racer): void;
}

export const ERASER = {
  startWpm: 26,
  /** wpm gained per second */
  accel: 2.2,
  /** top speed from time alone (the surge can push it past this) */
  maxWpm: 180,
  /** seconds before the eraser starts moving */
  grace: 2.5,
  /** Surge: once the leading racer is more than this many letters ahead of the eraser… */
  surgeFrom: 35,
  /** …it gains this many wpm for every extra letter of lead… */
  surgePerLetter: 1,
  /** …up to this much on top of its normal speed. */
  surgeMax: 120,
  /** How quickly the surge follows the lead (higher = snappier). */
  surgeEase: 1.5,
};

/**
 * The eraser when a racer plays on a touch screen (on-screen keyboard): it starts slower and
 * speeds up more gently, since tapping letters is slower than typing.
 */
export function touchTune(t: typeof ERASER): typeof ERASER {
  return { ...t, startWpm: Math.round(t.startWpm * 0.8), accel: t.accel * 0.75, maxWpm: t.maxWpm * 0.85 };
}

interface RacerState {
  r: Racer;
  progress: number; // correct characters from the start of the paragraph
  wi: number; // current word index
  input: string; // what the player has typed in the current word
  out: boolean;
  pauseLeft: number;
  correctChars: number;
  /** Waiting for the host to decide a hit (multiplayer). */
  pending: boolean;
}

const cps = (wpm: number) => (wpm * 5) / 60;

export class Race {
  readonly el: HTMLElement;
  private text: HTMLElement;
  private view: HTMLElement;
  private caret: HTMLElement;
  private front: HTMLElement;
  private words: string[] = [];
  private offsets: number[] = [];
  private wordEls: HTMLElement[] = [];
  private letters: Array<{ el: HTMLElement; at: number }> = [];
  private goneIdx = 0;
  private racers: RacerState[];
  private you: RacerState | null;
  private eraser = -6;
  /** Extra wpm from the leader being far ahead (smoothed). */
  private surge = 0;
  private elapsed = 0;
  private frozenLeft = 0;
  private running = false;
  private raf = 0;
  private last = 0;
  private lineH = 0;
  private shownLine = -1;
  private tickTimer = 0;
  private finish: ((res: { loser: Racer; why: 'caught' | 'fatal' }) => void) | null = null;
  private ghosts = new Map<string, HTMLElement>();
  private marks = new Map<string, HTMLElement>();
  private startedAt = 0;
  private paused = false;
  private endReq: { id: string; why: 'caught' | 'fatal' } | null = null;

  /** `tune` changes the eraser for this race only (Practice: gentler or fiercer start, no surge). */
  constructor(
    racers: Racer[],
    private hooks: RaceHooks,
    private tune: typeof ERASER = ERASER,
  ) {
    this.racers = racers.map((r) => ({ r, progress: 0, wi: 0, input: '', out: false, pauseLeft: 0, correctChars: 0, pending: false }));
    this.you = this.racers.find((s) => s.r.kind === 'you') ?? null;
    const others = this.racers.filter((s) => s !== this.you);
    this.el = h(`
      <div class="race ${this.you ? '' : 'is-spectating'}">
        <div class="race-hud">
          <div class="race-count"><b class="js-count">0</b><small>words</small></div>
          <div class="race-track">
            <span class="rt-line"></span>
            <span class="rt-eraser"></span>
            ${others.map((o) => `<span class="rt-mark rt-opp" data-id="${o.r.id}" style="--c:${o.r.color}"></span>`).join('')}
            ${this.you ? `<span class="rt-mark rt-you" data-id="${this.you.r.id}" style="--c:${this.you.r.color}"></span>` : ''}
            <span class="rt-gap js-gap"></span>
          </div>
          <div class="race-stat"><small>Eraser</small><b class="js-erase">${this.tune.startWpm}</b><em>wpm</em><i class="race-surge js-surge"></i></div>
          ${this.you ? `<div class="race-stat race-stat--you"><small>You</small><b class="js-wpm">0</b><em>wpm</em></div>` : ''}
        </div>
        <div class="race-view">
          <div class="race-text"></div>
          ${others.map((o) => `<span class="race-ghost" data-id="${o.r.id}" style="--c:${o.r.color}"></span>`).join('')}
          ${this.you ? `<span class="race-caret" style="--c:${this.you.r.color}"></span>` : ''}
          <span class="race-front"><i></i></span>
          <div class="race-count-in"></div>
        </div>
        <p class="race-tip">${this.you ? 'Type the words. <kbd>Space</kbd> moves on once a word is right. Stay ahead of the eraser.' : 'Watching the race.'}</p>
      </div>`);
    this.text = this.el.querySelector('.race-text')!;
    this.view = this.el.querySelector('.race-view')!;
    this.caret = this.el.querySelector('.race-caret') ?? h('<span></span>');
    this.front = this.el.querySelector('.race-front')!;
    this.el.querySelectorAll<HTMLElement>('.race-ghost').forEach((g) => this.ghosts.set(g.dataset.id!, g));
    this.el.querySelectorAll<HTMLElement>('.rt-mark').forEach((g) => this.marks.set(g.dataset.id!, g));
    this.ensureWords(60);
  }

  // ---------- paragraph ----------
  private ensureWords(n: number) {
    while (this.words.length < n) {
      const i = this.words.length;
      const w = this.hooks.nextWord(i).toLowerCase();
      const at = i === 0 ? 0 : this.offsets[i - 1] + this.words[i - 1].length + 1;
      this.words.push(w);
      this.offsets.push(at);
      const span = h(`<span class="rw tier-${this.hooks.tierOf(i)}">${w
        .split('')
        .map((ch) => `<span class="rl">${esc(ch)}</span>`)
        .join('')}</span>`);
      this.text.append(span);
      this.wordEls.push(span);
      span.querySelectorAll<HTMLElement>('.rl').forEach((el, li) => this.letters.push({ el, at: at + li }));
    }
  }

  private wordAt(progress: number) {
    let lo = 0;
    let hi = this.offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.offsets[mid] <= progress) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // ---------- run ----------
  async run(): Promise<{ loser: Racer; why: 'caught' | 'fatal' }> {
    this.measure();
    this.layout();
    const cd = this.el.querySelector<HTMLElement>('.race-count-in')!;
    for (const n of ['3', '2', '1', 'Go']) {
      cd.innerHTML = `<span>${n}</span>`;
      n === 'Go' ? sfx.go() : sfx.count();
      await new Promise((r) => setTimeout(r, n === 'Go' ? 450 : 650));
    }
    cd.innerHTML = '';
    this.el.classList.add('is-live');
    this.running = true;
    this.startedAt = performance.now();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    return new Promise((res) => {
      this.finish = res;
      if (this.endReq) this.end(this.endReq.id, this.endReq.why);
    });
  }

  /** Time freeze: the eraser stops for a few seconds. */
  freeze(seconds: number) {
    this.frozenLeft = seconds;
    this.el.classList.add('is-frozen');
  }

  isFrozen() {
    return this.frozenLeft > 0;
  }

  isRacer(id: string) {
    return this.racers.some((s) => s.r.id === id && !s.out);
  }

  /** Pause (e.g. while the "Leave match?" dialog is open in solo). */
  setPaused(p: boolean) {
    this.paused = p;
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // ---------- multiplayer ----------
  /** Everyone's position: id -> [correct characters, word index]. */
  positions(): Record<string, [number, number]> {
    const out: Record<string, [number, number]> = {};
    for (const s of this.racers) if (!s.out) out[s.r.id] = [Math.round(s.progress * 10) / 10, s.wi];
    return out;
  }
  /** This player's own position (to send to the host). */
  ownPosition(): [number, number] | null {
    return this.you && !this.you.out ? [this.you.progress, this.you.wi] : null;
  }
  /** Move a racer who types on another computer. */
  setRemote(id: string, progress: number, wi: number) {
    const s = this.racers.find((x) => x.r.id === id);
    if (!s || s.out || s === this.you || s.r.kind !== 'remote') return;
    s.progress = progress;
    if (wi !== s.wi) {
      s.wi = wi;
      this.ensureWords(wi + 40);
    }
  }
  /** Host: a player on another computer reports they were caught or slipped. Returns true when the race is over. */
  remoteHit(id: string, why: 'caught' | 'fatal') {
    const s = this.racers.find((x) => x.r.id === id);
    if (!s || s.out || !this.running) return false;
    return this.hit(s, why);
  }
  /** Player: the host's answer to our 'pending' hit. */
  resolveHit(id: string, survives: boolean, progress: number) {
    const s = this.racers.find((x) => x.r.id === id);
    if (!s) return;
    s.pending = false;
    if (survives) this.knockback(progress);
  }
  /** Someone survived a hit: the eraser is knocked back behind them (same on every screen). */
  knockback(progress: number) {
    this.eraser = Math.min(this.eraser, progress - 22);
    this.flash('is-saved');
  }
  /** End the race with this loser (host's decision, or a player who left). */
  end(id: string, why: 'caught' | 'fatal') {
    const s = this.racers.find((x) => x.r.id === id);
    if (!s) return;
    if (!this.finish) {
      // the race hasn't started yet (still counting down): end it as soon as it does
      this.endReq = { id, why };
      return;
    }
    s.out = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.flash(s === this.you ? 'is-caught' : 'is-win');
    this.render();
    sfx.slash();
    const done = this.finish;
    this.finish = null;
    setTimeout(() => done({ loser: s.r, why }), 900);
  }

  eraserWpm() {
    return Math.min(this.tune.maxWpm, this.tune.startWpm + this.tune.accel * Math.max(0, this.elapsed - this.tune.grace)) + this.surge;
  }

  /** The further the leader is ahead of the eraser, the harder it pushes. */
  private updateSurge(dt: number) {
    let lead = 0;
    for (const s of this.racers) if (!s.out) lead = Math.max(lead, s.progress - this.eraser);
    const target = Math.min(this.tune.surgeMax, Math.max(0, (lead - this.tune.surgeFrom) * this.tune.surgePerLetter));
    this.surge += (target - this.surge) * Math.min(1, dt * this.tune.surgeEase);
  }

  private frame = (now: number) => {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.paused) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }

    // Eraser
    if (this.frozenLeft > 0) {
      this.frozenLeft -= dt;
      if (this.frozenLeft <= 0) this.el.classList.remove('is-frozen');
    } else {
      this.elapsed += dt;
      if (this.elapsed > this.tune.grace) {
        this.updateSurge(dt);
        this.eraser += cps(this.eraserWpm()) * dt;
      }
    }

    // Simulated racers (bots)
    for (const s of this.racers) {
      if (s.out || s.r.kind !== 'bot') continue;
      if (s.pauseLeft > 0) {
        s.pauseLeft -= dt;
        continue;
      }
      const tier = this.hooks.tierOf(s.wi);
      const speed = cps(s.r.wpm) * (1 - 0.06 * tier) * (0.85 + Math.random() * 0.3);
      s.progress += speed * dt;
      const wi = this.wordAt(s.progress);
      if (wi !== s.wi) {
        s.wi = wi;
        this.hooks.onWord?.(s.r);
        // the occasional hesitation, and for a fatal racer the occasional fatal slip
        if (Math.random() < 0.12) s.pauseLeft = 0.25 + Math.random() * 0.4;
        if (s.r.fatal && Math.random() < 0.015 * (tier + 1)) {
          if (this.hit(s, 'fatal')) return;
        }
      }
      this.ensureWords(s.wi + 40);
    }

    // Caught? (players on other computers report this themselves)
    for (const s of this.racers) {
      if (!s.out && !s.pending && s.r.kind !== 'remote' && this.eraser >= s.progress) {
        if (this.hit(s, 'caught')) return;
      }
    }

    this.render();
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Returns true when the race is over. */
  private hit(s: RacerState, why: 'caught' | 'fatal') {
    if (s.pending) return false;
    const survived = this.hooks.onHit(s.r, why, s.progress);
    if (survived === 'pending') {
      s.pending = true;
      return false;
    }
    if (survived) {
      // Extra life: knock the eraser back a little
      this.eraser = Math.min(this.eraser, s.progress - 22);
      this.flash('is-saved');
      return false;
    }
    s.out = true;
    this.running = false;
    this.flash(s === this.you ? 'is-caught' : 'is-win');
    this.render();
    sfx.slash();
    const done = this.finish;
    this.finish = null;
    setTimeout(() => done?.({ loser: s.r, why }), 900);
    return true;
  }

  private flash(cls: string) {
    this.el.classList.remove(cls);
    void this.el.offsetWidth;
    this.el.classList.add(cls);
  }

  // ---------- player input ----------
  /** Handle a key while racing. Returns true if it was used. */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.you || !this.running || this.you.out) return false;
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (this.you.input) {
        this.you.input = this.you.input.slice(0, -1);
        sfx.erase();
        this.updateYou();
      }
      return true;
    }
    if (e.key === ' ') {
      e.preventDefault();
      this.space();
      return true;
    }
    if (e.key.length === 1 && /[a-z'-]/i.test(e.key)) {
      e.preventDefault();
      this.typeChar(e.key.toLowerCase());
      return true;
    }
    return false;
  }

  /** Text from the hidden input on touch devices. */
  typeText(t: string) {
    for (const ch of t.toLowerCase()) {
      if (ch === ' ') this.space();
      else if (/[a-z'-]/.test(ch)) this.typeChar(ch);
    }
  }

  private typeChar(ch: string) {
    const s = this.you!;
    const word = this.words[s.wi];
    if (s.input.length >= word.length + 6) return;
    s.input += ch;
    sfx.type();
    if (!word.startsWith(s.input)) {
      if (s.r.fatal) {
        this.updateYou();
        this.hit(s, 'fatal');
        return;
      }
    } else s.correctChars++;
    this.updateYou();
  }

  private space() {
    const s = this.you!;
    const word = this.words[s.wi];
    if (s.input !== word) {
      sfx.deny();
      const el = this.wordEls[s.wi];
      el.classList.remove('is-nudge');
      void el.offsetWidth;
      el.classList.add('is-nudge');
      return;
    }
    this.wordEls[s.wi].classList.add('is-done');
    s.wi++;
    s.input = '';
    s.correctChars++;
    this.ensureWords(s.wi + 40);
    this.hooks.onWord?.(s.r);
    this.updateYou();
  }

  private updateYou() {
    const s = this.you!;
    const word = this.words[s.wi];
    let ok = 0;
    while (ok < s.input.length && s.input[ok] === word[ok]) ok++;
    s.progress = this.offsets[s.wi] + ok;
    const el = this.wordEls[s.wi];
    el.querySelectorAll('.rl.extra').forEach((x) => x.remove());
    const ls = el.querySelectorAll<HTMLElement>('.rl');
    ls.forEach((l, i) => {
      l.classList.toggle('ok', i < s.input.length && s.input[i] === word[i]);
      l.classList.toggle('bad', i < s.input.length && s.input[i] !== word[i]);
    });
    for (let i = word.length; i < s.input.length; i++) {
      el.append(h(`<span class="rl extra">${esc(s.input[i])}</span>`));
    }
    el.classList.add('is-current');
    if (s.wi > 0) this.wordEls[s.wi - 1].classList.remove('is-current');
    this.el.querySelector('.js-count')!.textContent = String(s.wi);
    this.layout();
  }

  // ---------- drawing ----------
  private measure() {
    const first = this.wordEls[0];
    const second = this.wordEls.find((w) => w.offsetTop > first.offsetTop);
    this.lineH = second ? second.offsetTop - first.offsetTop : first.offsetHeight * 1.5;
  }

  /** Keep the player's line as the 2nd visible line (the eraser shows on the line above). */
  private layout() {
    const lead = this.you ?? this.racers.filter((s) => !s.out).sort((a, b) => b.progress - a.progress)[0];
    if (!lead || !this.lineH) return;
    const el = this.wordEls[lead.wi];
    const line = Math.round(el.offsetTop / this.lineH);
    if (line !== this.shownLine) {
      this.shownLine = line;
      this.text.style.transform = `translateY(${-Math.max(0, line - 1) * this.lineH}px)`;
    }
  }

  private posOf(el: Element) {
    const v = this.view.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left - v.left, y: r.top - v.top, w: r.width, h: r.height };
  }

  private render() {
    // Erase letters behind the eraser
    while (this.goneIdx < this.letters.length && this.letters[this.goneIdx].at < this.eraser) {
      this.letters[this.goneIdx].el.classList.add('gone');
      this.goneIdx++;
    }
    const nextLetter = this.letters[this.goneIdx];
    if (nextLetter && this.eraser > 0) {
      const p = this.posOf(nextLetter.el);
      this.front.style.transform = `translate(${p.x}px, ${p.y}px)`;
      this.front.style.height = `${p.h}px`;
      this.front.classList.add('is-on');
    }

    // Player caret
    if (this.you) {
      const s = this.you;
      const el = this.wordEls[s.wi];
      const ls = el.querySelectorAll('.rl');
      const target = ls[Math.min(s.input.length, ls.length - 1)];
      if (target) {
        const p = this.posOf(target);
        const x = s.input.length >= ls.length ? p.x + p.w : p.x;
        this.caret.style.transform = `translate(${x}px, ${p.y}px)`;
        this.caret.style.height = `${p.h}px`;
      }
      const minutes = (performance.now() - this.startedAt) / 60000;
      this.el.querySelector('.js-wpm')!.textContent = String(Math.round(s.correctChars / 5 / Math.max(minutes, 1 / 60)));
    }

    // Other racers: a soft glow under the word they're on (kept vague on purpose)
    for (const s of this.racers) {
      if (s === this.you) continue;
      const g = this.ghosts.get(s.r.id)!;
      if (s.out) {
        g.classList.add('is-out');
        continue;
      }
      const p = this.posOf(this.wordEls[s.wi]);
      g.style.transform = `translate(${p.x}px, ${p.y + p.h - 2}px)`;
      g.style.width = `${p.w}px`;
    }

    // HUD: eraser speed, track, gap
    this.el.querySelector('.js-erase')!.textContent = String(Math.round(this.eraserWpm()));
    const surging = this.surge >= 6 && this.frozenLeft <= 0;
    this.el.classList.toggle('is-surging', surging);
    if (surging) this.el.querySelector('.js-surge')!.textContent = `+${Math.round(this.surge)}`;
    const alive = this.racers.filter((s) => !s.out);
    const top = Math.max(...alive.map((s) => s.progress), this.eraser + 1);
    const range = Math.max(40, top - this.eraser + 12);
    for (const s of this.racers) {
      const m = this.marks.get(s.r.id);
      if (m) m.style.left = `${Math.max(0, Math.min(1, (s.progress - this.eraser) / range)) * 100}%`;
      m?.classList.toggle('is-out', s.out);
    }
    if (this.you) {
      const gap = Math.max(0, this.you.progress - this.eraser);
      this.el.querySelector('.js-gap')!.textContent = `${Math.floor(gap)} letters ahead`;
      const danger = gap < 14;
      this.el.classList.toggle('is-danger', danger);
      const now = performance.now();
      if (gap < 8 && now - this.tickTimer > 420) {
        this.tickTimer = now;
        sfx.tick();
      }
    }
  }
}
