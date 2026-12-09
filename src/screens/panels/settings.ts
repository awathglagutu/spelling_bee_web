import { h, $ } from '../../core/dom';
import { store } from '../../core/store';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';

const MAX_NAME = 16;

/** Settings panel from the right. Only the player name for now. */
export function openSettingsPanel() {
  sfx.panel();
  const el = h(`
  <aside class="settings-panel" role="dialog" aria-label="Settings">
    <span class="shard shard--a"></span><span class="shard shard--b"></span><span class="shard shard--c"></span>
    <header class="settings-head">
      <span class="eyebrow">Settings</span>
      <h2>Profile</h2>
    </header>
    <form class="settings-form" autocomplete="off">
      <label class="field">
        <span class="field-label">Name</span>
        <span class="field-box">
          <input class="js-name" maxlength="${MAX_NAME}" spellcheck="false" />
          <span class="field-count js-count"></span>
        </span>
        <span class="field-hint js-err">Shown to other players in multiplayer.</span>
      </label>
      <div class="settings-actions">
        <button type="submit" class="sq-btn sq-btn--ok" data-sfx aria-label="Save">${icons.check}</button>
        <button type="button" class="sq-btn sq-btn--cancel js-cancel" data-sfx aria-label="Cancel">${icons.x}</button>
      </div>
    </form>
    <p class="settings-more">More settings (sound, volume, controls) will live here.</p>
  </aside>`);

  const input = $<HTMLInputElement>(el, '.js-name');
  const count = $(el, '.js-count');
  const err = $(el, '.js-err');
  input.value = store.get().name;
  const upd = () => {
    count.textContent = `${input.value.length}/${MAX_NAME}`;
    el.classList.remove('has-error');
    err.textContent = 'Shown to other players in multiplayer.';
  };
  upd();
  input.addEventListener('input', () => {
    sfx.type();
    upd();
  });

  const panel = openOverlay(el, { className: 'overlay--right' });

  $(el, 'form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim().replace(/\s+/g, ' ');
    if (!name) {
      sfx.deny();
      el.classList.remove('has-error');
      void el.offsetWidth;
      el.classList.add('has-error');
      err.textContent = 'Name can’t be empty.';
      input.focus();
      return;
    }
    store.set({ name });
    sfx.confirm();
    panel.close();
  });
  $(el, '.js-cancel').addEventListener('click', () => {
    sfx.back();
    panel.close();
  });

  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}
