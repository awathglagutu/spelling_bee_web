import { h } from '../core/dom';

/**
 * On-screen keyboard for touch screens (match and practice runs).
 *
 * Each key sends the same keydown a physical keyboard would, so the match handles it exactly like typing.
 * The phone's own keyboard is never opened: it would cover half the screen in landscape, and its
 * suggestion bar could show the right spelling.
 * Keys react on touch-down (no delay), never take focus, and Backspace repeats while held.
 */

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

const BACK = `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M8.5 5H20a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H8.5L3 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M11 9.5l5 5M16 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const ENTER = `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M19 6v5a3 3 0 0 1-3 3H6m0 0l4-4m-4 4l4 4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function touchKeysHTML() {
  const key = (k: string) => `<button type="button" class="tkb-k" data-k="${k}" tabindex="-1">${k}</button>`;
  return `
  <div class="tkb" aria-label="Keyboard">
    <div class="tkb-row">${[...ROWS[0]].map(key).join('')}</div>
    <div class="tkb-row tkb-row--2">${[...ROWS[1]].map(key).join('')}<button type="button" class="tkb-k tkb-k--wide tkb-back" data-k="Backspace" tabindex="-1" aria-label="Backspace">${BACK}</button></div>
    <div class="tkb-row tkb-row--3">${[...ROWS[2]].map(key).join('')}<button type="button" class="tkb-k tkb-k--space" data-k=" " tabindex="-1" aria-label="Space">space</button><button type="button" class="tkb-k tkb-k--wide tkb-enter" data-k="Enter" tabindex="-1" aria-label="Submit">${ENTER}<span>Enter</span></button></div>
  </div>`;
}

/** Make the keyboard inside `el` work. Returns a cleanup function. */
export function bindTouchKeys(el: HTMLElement) {
  let repeat = 0;
  let held: HTMLElement | null = null;

  const send = (key: string) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  };
  const release = () => {
    clearTimeout(repeat);
    held?.classList.remove('is-down');
    held = null;
  };

  const down = (e: PointerEvent) => {
    const k = (e.target as Element).closest<HTMLElement>('.tkb-k');
    if (!k) return;
    e.preventDefault(); // no focus change, no double-tap zoom, no text selection
    release();
    held = k;
    k.classList.add('is-down');
    const key = k.dataset.k!;
    send(key);
    if (key === 'Backspace') {
      const again = (delay: number) => {
        repeat = window.setTimeout(() => {
          send(key);
          again(70);
        }, delay);
      };
      again(380);
    }
  };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('pointerleave', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // keys are buttons only for accessibility: the work happens on pointerdown
  el.addEventListener('click', (e) => e.preventDefault());
  return () => {
    release();
    el.removeEventListener('pointerdown', down);
  };
}

/** Create a keyboard element, ready to put on the page. */
export function createTouchKeys() {
  const el = h(touchKeysHTML());
  const unbind = bindTouchKeys(el);
  return { el, destroy: unbind };
}
