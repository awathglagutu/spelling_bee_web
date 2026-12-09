import { h, esc, sleep } from '../core/dom';
import { sfx } from '../audio/sfx';

/** Achievement popup that slides down from the top. Several queue up. */
const queue: Array<{ name: string; desc: string }> = [];
let showing = false;

export function showAchievement(name: string, desc: string) {
  queue.push({ name, desc });
  if (!showing) run();
}

async function run() {
  showing = true;
  while (queue.length) {
    const a = queue.shift()!;
    const el = h(`
      <div class="ach-toast" role="status">
        <span class="ach-toast-ico"><i></i></span>
        <span class="ach-toast-text"><small>Achievement unlocked</small><b>${esc(a.name)}</b><em>${esc(a.desc)}</em></span>
      </div>`);
    document.body.append(el);
    sfx.achievement();
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    await sleep(3200);
    el.classList.remove('is-in');
    await sleep(400);
    el.remove();
  }
  showing = false;
}
