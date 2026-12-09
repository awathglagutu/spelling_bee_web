import { sleep, reducedMotion } from './dom';
import { closeAllOverlays } from '../ui/overlay';
import { sfx } from '../audio/sfx';

/**
 * A screen mounts itself into `root` and may return a cleanup function
 * (stop timers, remove listeners) that runs when we leave the screen.
 */
export type Screen<P = any> = (root: HTMLElement, params: P) => void | (() => void);

const screens = new Map<string, Screen>();
let cleanup: void | (() => void);
let busy = false;
let current = '';

export function register(name: string, screen: Screen) {
  screens.set(name, screen);
}

export function currentScreen() {
  return current;
}

const wipe = () => document.getElementById('wipe')!;

async function wipeIn() {
  if (reducedMotion()) return;
  sfx.whoosh();
  wipe().className = 'in';
  await sleep(440);
}

async function wipeOut() {
  if (reducedMotion()) return;
  wipe().className = 'out';
  await sleep(520);
  wipe().className = '';
}

/** Switch to another screen with the diagonal wipe transition. */
export async function go(name: string, params: unknown = {}, opts: { wipe?: boolean } = {}) {
  if (busy) return;
  const screen = screens.get(name);
  if (!screen) throw new Error(`Unknown screen: ${name}`);
  busy = true;
  const useWipe = opts.wipe !== false;

  if (useWipe) await wipeIn();

  try {
    cleanup?.();
  } catch (e) {
    console.error(e);
  }
  cleanup = undefined;
  closeAllOverlays();

  const app = document.getElementById('app')!;
  app.innerHTML = '';
  const root = document.createElement('section');
  root.className = `screen screen--${name}`;
  app.append(root);
  current = name;
  document.body.dataset.screen = name;
  cleanup = screen(root, params);

  if (useWipe) await wipeOut();
  busy = false;
}
