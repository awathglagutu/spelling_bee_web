import { h, $, $$ } from '../../core/dom';
import { store } from '../../core/store';
import { DIFFICULTIES, HINT_TEXT, difficultyById, type DifficultyId } from '../../data/difficulties';
import { TIERS } from '../../data/words';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';

/** Slide-in panel from the left with the five difficulty bars. */
export function openDifficultyPanel() {
  sfx.panel();
  const el = h(`
  <aside class="diff-panel" role="dialog" aria-label="Difficulty">
    <div class="diff-panel-skew"></div>
    <div class="diff-body">
      <div class="diff-list" role="listbox">
        ${DIFFICULTIES.map(
          (d, i) => `
          <button class="diff-bar" role="option" data-id="${d.id}" data-sfx style="--i:${i}">
            <span class="diff-bar-label">${d.label}</span>
            <span class="diff-bar-name">${d.name}</span>
            <span class="diff-bar-lv">${d.level}</span>
          </button>`,
        ).join('')}
      </div>
      <span class="diff-vertical" aria-hidden="true">Difficulty</span>
      <div class="diff-detail">
        <span class="eyebrow">Selected</span>
        <h2 class="diff-detail-title js-title"></h2>
        <div class="stat-grid">
          <div class="stat"><small>Timer</small><b class="js-time"></b></div>
          <div class="stat"><small>Starting word list</small><b class="js-len"></b></div>
          <div class="stat"><small>Hints</small><b class="js-hint"></b></div>
          <div class="stat"><small>Replays</small><b class="js-replay"></b></div>
        </div>
        <div class="time-preview"><span class="js-bar"></span></div>
        <button class="btn btn--primary js-done" data-sfx>${icons.check} Done</button>
      </div>
    </div>
  </aside>`);

  const show = (id: DifficultyId) => {
    const d = difficultyById(id);
    $$(el, '.diff-bar').forEach((b) => b.classList.toggle('is-selected', b.dataset.id === id));
    $(el, '.js-title').innerHTML = `<b>${d.label}</b> ${d.name} <em>Lv.${d.level}</em>`;
    $(el, '.js-time').textContent = `${d.base}s + ${d.perLetter}s/letter`;
    $(el, '.js-len').textContent = `${TIERS[d.id].length} words`;
    $(el, '.js-hint').textContent = HINT_TEXT[d.hint];
    $(el, '.js-replay').textContent = d.replays === Infinity ? 'Unlimited' : d.replays === 0 ? 'None' : `${d.replays}×`;
    const bar = $(el, '.js-bar');
    bar.style.setProperty('--w', `${(d.base / 8) * 100}%`);
    bar.classList.remove('is-anim');
    void bar.offsetWidth;
    bar.classList.add('is-anim');
  };
  show(store.get().difficulty);

  const panel = openOverlay(el, { className: 'overlay--left' });

  el.addEventListener('click', (e) => {
    const bar = (e.target as Element).closest<HTMLElement>('.diff-bar');
    if (bar) {
      sfx.click();
      store.set({ difficulty: bar.dataset.id as DifficultyId });
      show(bar.dataset.id as DifficultyId);
    }
    if ((e.target as Element).closest('.js-done')) {
      sfx.confirm();
      panel.close();
    }
  });

  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = DIFFICULTIES.findIndex((d) => d.id === store.get().difficulty);
    const n = DIFFICULTIES[(i + (e.key === 'ArrowDown' ? 1 : -1) + DIFFICULTIES.length) % DIFFICULTIES.length];
    sfx.click();
    store.set({ difficulty: n.id });
    show(n.id);
    $<HTMLElement>(el, `.diff-bar[data-id="${n.id}"]`).focus();
  });

  requestAnimationFrame(() => $<HTMLElement>(el, '.diff-bar.is-selected')?.focus());
}
