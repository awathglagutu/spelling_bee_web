import { go } from '../core/router';
import { h, $, $$ } from '../core/dom';
import { store } from '../core/store';
import { CHARACTERS, characterById, type Character } from '../data/characters';
import { artHTML } from '../ui/art';
import { bindArtVideos, playArtVideo, pauseArtVideo } from '../ui/video';
import { fitNameHTML } from '../ui/fit';
import { EFFECTS } from '../game/abilities';
import { keyLabel } from './panels/settings';
import { themeTrack } from '../audio/presets';
import { applyAccent } from '../data/character-schema';
import { icons } from '../ui/icons';
import { music } from '../audio/music';
import { sfx } from '../audio/sfx';
import { ambience } from '../ui/ambience';

/** Character select: tall slanted cards in a scrolling rail. */
export function charactersScreen(root: HTMLElement, params: { back?: string } = {}) {
  /** Where Back and Esc go: the menu, or the screen that opened Character select (e.g. Practice). */
  const backTo = params.back === 'practice' || params.back === 'rooms' ? params.back : 'menu';
  const playable = CHARACTERS.filter((c) => !c.locked).length;
  const el = h(`
  <div class="chars">
    <header class="chars-head reveal-down">
      <button class="icon-btn js-back" data-sfx aria-label="${backTo === 'practice' ? 'Back to practice' : backTo === 'rooms' ? 'Back to rooms' : 'Back to menu'}">${icons.back}</button>
      <div><span class="eyebrow">Choose who stands at the podium</span><h1>Select character</h1></div>
      <span class="chars-count">${String(playable).padStart(2, '0')} <small>/ ${String(CHARACTERS.length).padStart(2, '0')}</small></span>
    </header>

    <div class="char-rail">
      <div class="char-track">
        ${CHARACTERS.map(
          (c, i) => `
          <button class="char-card ${c.locked ? 'is-locked' : ''}" data-id="${c.id}" data-sfx style="--i:${i}" aria-label="${c.locked ? 'Locked character' : c.name}">
            <span class="char-card-in">
              <span class="char-card-art">${artHTML(c, 'select', { video: c.videoOnSelect ? 'lazy' : false })}</span>
              <span class="char-card-num">${String(i + 1).padStart(2, '0')}</span>
              ${c.locked ? `<span class="char-card-lock">${icons.lock}</span>` : ''}
              <span class="char-card-label">
                <span class="char-card-sel">${icons.check} Selected</span>
                ${fitNameHTML(c.name, 'fit-name char-card-name')}
              </span>
            </span>
          </button>`,
        ).join('')}
      </div>
    </div>

    <div class="chars-foot">
      <div class="char-info reveal-up" style="--d:.2s">
        <div class="char-info-main">
          <span class="eyebrow js-title"></span>
          <h2 class="js-name"></h2>
        </div>
        <div class="char-info-cards">
          <div class="info-card">
            <small>Menu theme</small>
            <b><span class="eq eq--sm"><i></i><i></i><i></i><i></i></span><span class="js-theme"></span></b>
          </div>
          <div class="info-card info-card--ability">
            <small>Ability <span class="tag js-ability-kind"></span></small>
            <b class="js-ability"></b>
            <span class="js-ability-desc"></span>
          </div>
        </div>
      </div>
      <div class="rail-slider reveal-up" style="--d:.3s">
        <input type="range" min="0" max="1000" value="0" aria-label="Scroll characters" />
      </div>
    </div>
  </div>`);
  root.append(el);
  ambience.setScene('select');

  const rail = $(el, '.char-rail');
  const slider = $<HTMLInputElement>(el, '.rail-slider input');

  const showInfo = (c: Character) => {
    $(el, '.js-name').textContent = c.name;
    $(el, '.js-title').textContent = c.title;
    $(el, '.js-theme').textContent = c.locked ? '—' : c.theme.title;
    $(el, '.js-ability').textContent = c.ability.name;
    $(el, '.js-ability-desc').textContent = c.ability.desc;
    const fx = EFFECTS[c.ability.effect];
    const kind = $(el, '.js-ability-kind');
    kind.textContent = c.locked ? 'Coming soon' : c.ability.effect === 'none' ? 'Cosmetic' : fx.kind === 'active' ? `Active · ${keyLabel(store.get().settings.keys.ability)}` : 'Passive';
    kind.classList.toggle('tag--active', fx.kind === 'active' && !c.locked);
    el.classList.toggle('info-locked', !!c.locked);
  };

  // Animated cards (characters with "also play on Character select"): only the hovered card plays,
  // or the selected one when nothing is hovered
  bindArtVideos(el, 'manual');
  const syncCardVideos = () => {
    const on = $(el, '.char-card.is-focus') ?? $(el, '.char-card.is-selected');
    $$(el, '.char-card').forEach((card) => {
      const v = card.querySelector<HTMLVideoElement>('video.art-vid');
      if (v) card === on ? playArtVideo(v) : pauseArtVideo(v);
    });
  };

  const markSelected = () => {
    const id = store.get().characterId;
    $$(el, '.char-card').forEach((card) => card.classList.toggle('is-selected', card.dataset.id === id));
    syncCardVideos();
  };

  const selected = characterById(store.get().characterId);
  showInfo(selected);
  markSelected();

  // Hover/focus previews the info panel, and (after a short pause) the character's ambience behind everything
  let ambTimer = 0;
  const previewAmbience = (c: Character | null) => {
    clearTimeout(ambTimer);
    ambTimer = window.setTimeout(() => ambience.setPreview(c && !c.locked && c.id !== store.get().characterId ? c : null), c ? 160 : 260);
  };
  let focusId = '';
  const preview = (card: HTMLElement | null) => {
    if (!card || card.dataset.id === focusId) return;
    focusId = card.dataset.id!;
    $$(el, '.char-card').forEach((c) => c.classList.toggle('is-focus', c === card));
    syncCardVideos();
    const c = CHARACTERS.find((c) => c.id === card.dataset.id)!;
    showInfo(c);
    previewAmbience(c);
  };
  el.addEventListener('pointerover', (e) => preview((e.target as Element).closest('.char-card')));
  el.addEventListener('focusin', (e) => preview((e.target as Element).closest('.char-card')));
  rail.addEventListener('pointerleave', () => {
    focusId = '';
    $$(el, '.char-card').forEach((c) => c.classList.remove('is-focus'));
    syncCardVideos();
    showInfo(characterById(store.get().characterId));
    previewAmbience(null);
  });

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t.closest('.js-back')) {
      sfx.back();
      go(backTo);
      return;
    }
    const card = t.closest<HTMLElement>('.char-card');
    if (!card) return;
    const c = CHARACTERS.find((x) => x.id === card.dataset.id)!;
    if (c.locked) {
      sfx.deny();
      card.classList.remove('is-shake');
      void card.offsetWidth;
      card.classList.add('is-shake');
      return;
    }
    sfx.confirm();
    clearTimeout(ambTimer);
    ambience.setPreview(null);
    store.set({ characterId: c.id });
    music.play(c.id, themeTrack(c.theme)); // each character brings their own menu music
    applyAccent(c.accent);
    markSelected();
    card.classList.remove('is-picked');
    void card.offsetWidth;
    card.classList.add('is-picked');
  });

  // Slider <-> rail scroll sync
  const syncSlider = () => {
    const max = rail.scrollWidth - rail.clientWidth;
    slider.value = String(max > 0 ? (rail.scrollLeft / max) * 1000 : 0);
    el.classList.toggle('no-scroll', max <= 2);
  };
  rail.addEventListener('scroll', syncSlider, { passive: true });
  slider.addEventListener('input', () => {
    const max = rail.scrollWidth - rail.clientWidth;
    rail.scrollLeft = (Number(slider.value) / 1000) * max;
  });
  rail.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        rail.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false },
  );
  window.addEventListener('resize', syncSlider);
  setTimeout(() => {
    $(el, '.char-card.is-selected')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    syncSlider();
  }, 50);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      sfx.back();
      go(backTo);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const cards = $$<HTMLElement>(el, '.char-card');
      const cur = cards.indexOf(document.activeElement as HTMLElement);
      const next = cards[Math.max(0, Math.min(cards.length - 1, (cur < 0 ? 0 : cur) + (e.key === 'ArrowRight' ? 1 : -1)))];
      next.focus();
      next.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  };
  window.addEventListener('keydown', onKey);

  return () => {
    clearTimeout(ambTimer);
    ambience.setPreview(null);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', syncSlider);
  };
}
