import { h, $, esc, sleep, reducedMotion } from '../../core/dom';
import { store } from '../../core/store';
import { go } from '../../core/router';
import { characterById, type Character } from '../../data/characters';
import { EFFECTS, FREEZE_RECHARGE, FILL_RECHARGE, effectPower } from '../../game/abilities';
import { ERASER } from '../../game/race';
import { openOverlay } from '../../ui/overlay';
import { artHTML } from '../../ui/art';
import { bindArtVideos, playArtVideo, pauseArtVideo } from '../../ui/video';
import { fitNameHTML } from '../../ui/fit';
import { icons, abilityIcon } from '../../ui/icons';
import { sfx } from '../../audio/sfx';
import { keyLabel } from './settings';

const SKEW = (8 * Math.PI) / 180; // same slant as the portrait panel

/** Plain-language facts about what the ability does, from its real settings. */
function abilityFacts(c: Character): string[] {
  const p = effectPower(c.ability);
  const key = keyLabel(store.get().settings.keys.ability);
  const n = esc(c.name);
  switch (c.ability.effect) {
    case 'speed-duel':
      return [
        `Triggers when ${p} players are left and ${n} is one of them`,
        `Everyone types one running paragraph; words start easy and get harder every 10 words`,
        `An eraser wipes it from behind, starting at ${ERASER.startWpm} wpm and gaining ${ERASER.accel} wpm every second. Get caught and you’re out`,
        `The further the leader gets ahead, the harder it surges (up to +${ERASER.surgeMax} wpm)`,
      ];
    case 'extra-life':
      return [
        'Solo: can never be eliminated',
        `Multiplayer: ${p} extra ${p === 1 ? 'life' : 'lives'}. A miss costs a life instead`,
        'Practice: stuck on a word? Press <kbd>Enter</kbd> and its letters appear faintly, ready to type over',
      ];
    case 'time-freeze':
      return [
        `Press <kbd>${esc(key)}</kbd> on your turn`,
        `Freezes the timer for ${p} seconds (or the eraser in a typing race)`,
        `Recharges after ${FREEZE_RECHARGE} correct words`,
      ];
    case 'reveal':
      return [
        `Passive: at half time, about ${Math.round(p * 100)}% of the letters you haven’t typed yet appear in their places`,
        `Press <kbd>${esc(key)}</kbd> on your turn: the rest of the word writes itself in`,
        `A completed word scores, but doesn’t add to your streak`,
        `Recharges after ${FILL_RECHARGE} words spelled without it`,
      ];
    case 'fatal-edge':
      return [
        `Press <kbd>${esc(key)}</kbd> to mark a random rival`,
        'Until their turn ends, one wrong letter knocks them out instantly',
        `Double-edged: once it lands, ${n} is under it too until their next turn ends`,
        `Recharges every ${p} ${p === 1 ? 'round' : 'rounds'}`,
      ];
    default:
      return ['Cosmetic: no effect in matches'];
  }
}

/** A tiny looping illustration of each ability. */
function demoHTML(effect: string) {
  switch (effect) {
    case 'time-freeze':
      return `<div class="demo demo--freeze"><span class="dm-bar"><i></i></span><span class="dm-snow">${icons.snow}</span></div>`;
    case 'fatal-edge':
      return `<div class="demo demo--mark">${'<span class="dm-card"></span>'.repeat(4)}<span class="dm-lock"><i></i><i></i><i></i><i></i></span></div>`;
    case 'speed-duel':
      return `<div class="demo demo--race"><span class="dm-words">${[5, 3, 6, 4, 7, 3, 5, 6].map((w) => `<i style="--w:${w}"></i>`).join('')}</span><span class="dm-eraser"></span><span class="dm-caret"></span></div>`;
    case 'reveal':
      return `<div class="demo demo--reveal">${'SPELLING'
        .split('')
        .map((ch, i) => `<span class="dm-slot ${i < 2 ? 'is-typed' : [3, 5, 6].includes(i) ? 'is-ghost' : ''}" style="--i:${i}">${ch}</span>`)
        .join('')}<span class="dm-clock"><i></i></span></div>`;
    case 'extra-life':
      return `<div class="demo demo--life"><span class="dm-heart">${icons.heart}</span><span class="dm-x">${icons.x}</span><span class="dm-ring"></span></div>`;
    default:
      return '';
  }
}

/**
 * Character dossier: opens from the main-menu portrait. The portrait stays lit
 * in place and a slanted panel unfolds from its glowing edge.
 */
export function openDossier(portEl: HTMLElement) {
  const p = store.get();
  const c = characterById(p.characterId);
  const fx = EFFECTS[c.ability.effect];
  const rec = p.stats.byCharacter[c.id];
  const vh = window.innerHeight;
  const s = (vh / 2) * Math.tan(SKEW);
  const portLeft = portEl.offsetLeft;
  const portW = portEl.offsetWidth;
  // The panel's slanted edge meets the portrait's edge; on narrow windows it takes the right side instead
  let panelLeft = portLeft + portW - s;
  if (window.innerWidth - panelLeft < 440) panelLeft = Math.max(0, window.innerWidth - 560);
  const panelW = Math.min(640, window.innerWidth - panelLeft - 24);
  const key = keyLabel(p.settings.keys.ability);

  sfx.panel();
  const el = h(`
  <div class="dossier" style="--c:${c.accent};--s:${s}px" role="dialog" aria-label="${esc(c.name)} — ability">
    <div class="menu-port dossier-port" style="left:${portLeft}px;width:${portW}px">
      <div class="menu-art">${artHTML(c, 'menu', { video: true })}</div>
      <span class="menu-rim"></span>
    </div>
    <div class="dossier-panel" style="left:${panelLeft}px;width:${panelW}px">
      <div class="ds-in">
        <header class="ds-head">
          <span class="eyebrow">Character dossier</span>
          <button class="icon-btn icon-btn--sm js-close" data-sfx aria-label="Close">${icons.x}</button>
        </header>
        <div class="ds-name">
          ${fitNameHTML(c.name, 'fit-name ds-name-text')}
          <em>${esc(c.title)}</em>
        </div>

        <section class="ds-ability">
          <div class="ds-ab-head">
            <span class="ds-ab-ico"><i></i>${abilityIcon(c.ability.effect)}</span>
            <span class="ds-ab-title">
              <small>Ability · ${c.ability.effect === 'none' ? 'Cosmetic' : fx.kind === 'active' ? 'Active' : 'Passive'}</small>
              <b>${esc(c.ability.name)}</b>
            </span>
            ${fx.kind === 'active' && c.ability.effect !== 'none' ? `<span class="keycap ds-key"><span>${esc(key)}</span></span>` : ''}
          </div>
          ${c.ability.desc ? `<p class="ds-desc">${esc(c.ability.desc)}</p>` : ''}
          ${demoHTML(c.ability.effect)}
          <ul class="ds-facts">${abilityFacts(c)
            .map((f) => `<li>${f}</li>`)
            .join('')}</ul>
        </section>

        <div class="ds-grid">
          <div class="ds-card">
            <small>Theme</small>
            <b><span class="eq eq--sm"><i></i><i></i><i></i><i></i></span>${esc(c.theme.title)}</b>
          </div>
          <div class="ds-card">
            <small>Your record as ${esc(c.name)}</small>
            <b>${rec ? `${rec.matches} ${rec.matches === 1 ? 'match' : 'matches'} · ${rec.wins} ${rec.wins === 1 ? 'win' : 'wins'}` : 'Not played yet'}</b>
          </div>
        </div>

        <footer class="ds-foot">
          <button class="btn btn--primary js-change" data-sfx>${icons.users} Change character</button>
          <button class="btn btn--ghost js-close" data-sfx>Close</button>
        </footer>
      </div>
    </div>
  </div>`);

  // closing is ours (not the overlay's), so it can play the opening in reverse
  const o = openOverlay(el, {
    className: 'overlay--dossier',
    dismissable: false,
    // also when something else closes it (e.g. changing screens)
    onClose: () => window.removeEventListener('keydown', onEsc, true),
  });
  // The still portrait comes to life: once the panel has unfolded and the video can play, it starts from
  // its first frame and crossfades in over the still (see .dossier-port .art-vid)
  const vid = el.querySelector<HTMLVideoElement>('video.art-vid');
  let leaving = false;
  if (vid) {
    bindArtVideos(el, 'manual');
    let ready = vid.readyState >= 3;
    let opened = false;
    const start = () => ready && opened && !leaving && vid.isConnected && playArtVideo(vid);
    if (!ready) vid.addEventListener('canplay', () => ((ready = true), start()), { once: true });
    setTimeout(() => ((opened = true), start()), 450);
  }

  /**
   * Close in reverse: the animation slips back out of focus and dissolves into the still image
   * while the panel folds back into the portrait's edge; then the window goes.
   */
  const leave = async (then?: () => void) => {
    if (leaving) return;
    leaving = true;
    window.removeEventListener('keydown', onEsc, true);
    const wasPlaying = !!vid?.classList.contains('is-playing');
    el.classList.add('is-leaving');
    if (vid) pauseArtVideo(vid);
    if (!reducedMotion()) await sleep(wasPlaying ? 560 : 340);
    then?.();
    await o.close();
  };
  const onEsc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    sfx.back();
    leave();
  };
  window.addEventListener('keydown', onEsc, true);
  o.el.parentElement?.querySelector('.overlay-backdrop')?.addEventListener('click', () => {
    sfx.back();
    leave();
  });

  // Clicking the open space (not the panel) closes it
  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t.closest('.js-change')) {
      sfx.click();
      leave(() => go('characters'));
    } else if (t.closest('.js-close') || t === el || t.closest('.dossier-port')) {
      sfx.back();
      leave();
    }
  });
  requestAnimationFrame(() => $<HTMLElement>(el, '.js-change').focus({ preventScroll: true }));
}
