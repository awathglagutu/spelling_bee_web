import { h, $ } from '../../core/dom';
import { store } from '../../core/store';
import { go } from '../../core/router';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';
import { createRoom, configFrom } from '../../net/room';

/**
 * "Host or Join?" window.
 *  - Host opens a room straight away and takes you to it (public or private, as you last chose;
 *    you can switch it in the room).
 *  - Join opens Browse rooms: the public rooms on this server, and a search box that also takes a code.
 */
export function openMultiplayerPanel() {
  sfx.panel();
  const el = h(`
  <div class="mp-modal" role="dialog" aria-label="Multiplayer">
    <header class="mp-head">
      <div><span class="eyebrow">Multiplayer</span><h2>Host or join a room</h2></div>
      <button class="icon-btn icon-btn--sm js-close" data-sfx aria-label="Close">${icons.x}</button>
    </header>

    <div class="mp-step mp-step--choose is-active">
      <button class="mp-choice" data-act="host" data-sfx style="--i:0">
        <span class="mp-choice-ico">${icons.host}</span>
        <b>Host</b>
        <small>Open a room. Make it public or private, and pick the difficulty while you wait.</small>
        <span class="mp-choice-go">${icons.chevron}</span>
      </button>
      <button class="mp-choice" data-act="join" data-sfx style="--i:1">
        <span class="mp-choice-ico">${icons.join}</span>
        <b>Join</b>
        <small>Browse open rooms and jump in, or type a friend’s room code.</small>
        <span class="mp-choice-go">${icons.chevron}</span>
      </button>
      <p class="mp-error mp-error--choose js-host-error" role="alert"></p>
    </div>
  </div>`);

  const modal = openOverlay(el, { className: 'overlay--center' });
  let connecting = false;
  const hostText = 'Open a room. Make it public or private, and pick the difficulty while you wait.';

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'host') {
      if (connecting) return;
      sfx.confirm();
      connecting = true;
      const btn = t.closest<HTMLElement>('[data-act]')!;
      btn.classList.add('is-connecting');
      $(btn, 'small').textContent = 'Opening a room…';
      $(el, '.js-host-error').textContent = '';
      const p = store.get();
      createRoom({ name: p.name, characterId: p.characterId }, configFrom(p), { isPublic: p.mp.isPublic })
        .then((room) => go('game', { mode: 'host', room }))
        .catch((ex: Error) => {
          sfx.deny();
          connecting = false;
          btn.classList.remove('is-connecting');
          $(btn, 'small').textContent = hostText;
          $(el, '.js-host-error').textContent = ex.message;
        });
    } else if (act === 'join') {
      if (connecting) return;
      sfx.confirm();
      go('rooms');
    } else if (t.closest('.js-close')) {
      sfx.back();
      modal.close();
    }
  });
}
