import { h, $, $$ } from '../../core/dom';
import { store } from '../../core/store';
import { go } from '../../core/router';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';
import { createRoom, joinRoom, normalizeCode, configFrom, CODE_LENGTH } from '../../net/room';

/** "Host or Join?" window, then the one-time code entry for joining. */
export function openMultiplayerPanel() {
  sfx.panel();
  const el = h(`
  <div class="mp-modal" role="dialog" aria-label="Multiplayer">
    <header class="mp-head">
      <button class="icon-btn icon-btn--sm js-back" data-sfx aria-label="Back" hidden>${icons.back}</button>
      <div><span class="eyebrow">Multiplayer</span><h2 class="js-heading">Host or join a room</h2></div>
      <button class="icon-btn icon-btn--sm js-close" data-sfx aria-label="Close">${icons.x}</button>
    </header>

    <div class="mp-step mp-step--choose is-active">
      <button class="mp-choice" data-act="host" data-sfx style="--i:0">
        <span class="mp-choice-ico">${icons.host}</span>
        <b>Host</b>
        <small>Create a room and share its one-time code with friends.</small>
        <span class="mp-choice-go">${icons.chevron}</span>
      </button>
      <button class="mp-choice" data-act="join" data-sfx style="--i:1">
        <span class="mp-choice-ico">${icons.join}</span>
        <b>Join</b>
        <small>Enter the code a friend gave you.</small>
        <span class="mp-choice-go">${icons.chevron}</span>
      </button>
      <p class="mp-error mp-error--choose js-host-error" role="alert"></p>
    </div>

    <form class="mp-step mp-step--join" autocomplete="off">
      <p class="muted">Enter the ${CODE_LENGTH}-character room code</p>
      <div class="code-boxes">
        ${Array.from({ length: CODE_LENGTH }, (_, i) => `<input class="code-box" maxlength="1" inputmode="text" aria-label="Character ${i + 1}" />`).join('')}
      </div>
      <p class="mp-error js-error" role="alert"></p>
      <button type="submit" class="btn btn--primary btn--wide js-join" data-sfx disabled>
        <span class="js-join-label">Join room</span>
      </button>
    </form>
  </div>`);

  const modal = openOverlay(el, { className: 'overlay--center' });
  const boxes = $$<HTMLInputElement>(el, '.code-box');
  const joinBtn = $<HTMLButtonElement>(el, '.js-join');
  const err = $(el, '.js-error');
  let connecting = false;

  const setStep = (step: 'choose' | 'join') => {
    $$(el, '.mp-step').forEach((s) => s.classList.toggle('is-active', s.classList.contains(`mp-step--${step}`)));
    $(el, '.js-back').hidden = step === 'choose';
    $(el, '.js-heading').textContent = step === 'choose' ? 'Host or join a room' : 'Join a room';
    if (step === 'join') setTimeout(() => boxes[0].focus(), 250);
  };

  const code = () => boxes.map((b) => b.value).join('');
  const refreshJoin = () => {
    joinBtn.disabled = code().length !== CODE_LENGTH || connecting;
    boxes.forEach((b) => b.classList.toggle('is-filled', !!b.value));
  };

  const fill = (start: number, text: string) => {
    const chars = normalizeCode(text).split('');
    let i = start;
    for (const ch of chars) {
      if (i >= CODE_LENGTH) break;
      boxes[i++].value = ch;
    }
    boxes[Math.min(i, CODE_LENGTH - 1)].focus();
  };

  boxes.forEach((box, i) => {
    box.addEventListener('input', () => {
      const v = normalizeCode(box.value);
      box.value = '';
      if (v) {
        sfx.type();
        fill(i, v);
      }
      err.textContent = '';
      refreshJoin();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) {
        boxes[i - 1].value = '';
        boxes[i - 1].focus();
        sfx.erase();
        refreshJoin();
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < CODE_LENGTH - 1) boxes[i + 1].focus();
    });
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      fill(i, e.clipboardData?.getData('text') ?? '');
      refreshJoin();
    });
  });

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
      createRoom({ name: p.name, characterId: p.characterId }, configFrom(p))
        .then((room) => go('game', { mode: 'host', room }))
        .catch((ex: Error) => {
          sfx.deny();
          connecting = false;
          btn.classList.remove('is-connecting');
          $(btn, 'small').textContent = 'Create a room and share its one-time code with friends.';
          $(el, '.js-host-error').textContent = ex.message;
        });
    } else if (act === 'join') {
      sfx.click();
      setStep('join');
    } else if (t.closest('.js-back')) {
      sfx.back();
      setStep('choose');
    } else if (t.closest('.js-close')) {
      sfx.back();
      modal.close();
    }
  });

  $(el, 'form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (joinBtn.disabled) return;
    connecting = true;
    refreshJoin();
    el.classList.add('is-connecting');
    $(el, '.js-join-label').textContent = 'Connecting…';
    try {
      const p = store.get();
      const room = await joinRoom(code(), { name: p.name, characterId: p.characterId });
      sfx.join();
      go('game', { mode: 'guest', room });
    } catch (ex) {
      sfx.deny();
      err.textContent = (ex as Error).message || 'Could not join that room.';
      connecting = false;
      el.classList.remove('is-connecting');
      $(el, '.js-join-label').textContent = 'Join room';
      refreshJoin();
    }
  });
}
