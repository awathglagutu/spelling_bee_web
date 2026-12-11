/**
 * Phones and tablets.
 *
 * Two classes on <html> switch on everything made for touch screens; a desktop with a mouse never gets
 * either, so the desktop interface is exactly as designed.
 *  - `touch`   : a touch screen is the main pointer (phone or tablet). The match shows an on-screen
 *                keyboard instead of the phone's own keyboard, hover-only extras are off, and turns get
 *                a little extra time (tapping letters is slower than typing).
 *  - `compact` : a phone held sideways (a short landscape screen). Every screen switches to its compact
 *                layout (smaller type and spacing, fewer extras). Phone-only savings also apply:
 *                no animated portraits, lighter background effects.
 * Two more show a full-screen message instead of the game:
 *  - `portrait-block` : a phone held upright (the game is landscape only).
 *  - `too-small`      : a screen too small to play on, even sideways (under 600 × 300).
 *
 * For checking the layouts on a computer, add ?touch=1 and/or ?compact=1 to the address
 * (?touch=0 turns touch mode off on a touch screen).
 */

const params = new URLSearchParams(location.search);
const force = (name: string): boolean | null => (params.has(name) ? params.get(name) !== '0' : null);
const forceTouch = force('touch');
const forceCompact = force('compact');

/** Smallest screen the game can be played on (landscape, CSS pixels). */
export const MIN_W = 600;
export const MIN_H = 300;
/** Shorter than this (sideways) gets the compact layout. */
const COMPACT_H = 540;
/** Compact windows are laid out this tall, then scaled to the screen. */
const VIRTUAL_H = 560;
/** A screen whose short side is under this is a phone. */
const PHONE_SIDE = 600;

const coarse = matchMedia('(hover: none) and (pointer: coarse)');

export const device = {
  touch: false,
  compact: false,
  phone: false,
  portrait: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();
/** Called whenever touch/compact/phone changes (rotation, resizing). */
export function onDeviceChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function measure() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const touch = forceTouch ?? coarse.matches;
  const phone = touch && Math.min(w, h) < PHONE_SIDE;
  const portrait = phone && h > w;
  const compact = forceCompact ?? (touch && !portrait && h <= COMPACT_H);
  const changed = touch !== device.touch || compact !== device.compact || phone !== device.phone || portrait !== device.portrait;
  Object.assign(device, { touch, compact, phone, portrait });
  const html = document.documentElement;
  html.classList.toggle('touch', touch);
  html.classList.toggle('compact', compact);
  html.classList.toggle('phone', phone || forceCompact === true);
  html.classList.toggle('portrait-block', portrait);
  html.classList.toggle('too-small', (touch || compact) && !portrait && (w < MIN_W || h < MIN_H));
  // the real visible height (the browser's bars come and go on phones)
  if (touch || compact) html.style.setProperty('--app-h', `${h}px`);
  // compact: windows and dense screens are laid out at a desktop-like height, then scaled down to fit
  html.style.setProperty('--ov-s', String(Math.min(1, h / VIRTUAL_H)));
  if (changed) listeners.forEach((fn) => fn());
}

let raf = 0;
const schedule = () => {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(measure);
};

export function initDevice() {
  measure();
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', () => setTimeout(measure, 250));
  coarse.addEventListener?.('change', schedule);

  // The message shown when the phone is upright or the screen is too small
  const gate = document.createElement('div');
  gate.className = 'device-gate';
  gate.setAttribute('role', 'alert');
  gate.innerHTML = `
    <div class="device-gate-in">
      <i class="device-gate-phone"><b></b></i>
      <p class="device-gate-rotate"><b>Turn your phone sideways</b><span>Spelling Bee is played in landscape.</span></p>
      <p class="device-gate-small"><b>Screen too small</b><span>Make the window larger, or turn the device sideways.</span></p>
    </div>`;
  document.body.append(gate);
}

/**
 * On a phone, the first tap goes full screen and keeps the screen sideways where the browser allows it
 * (Android browsers do; iPhones don't, and simply keep the browser's bars).
 */
export function enterGameScreen() {
  if (!device.phone) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    const p = el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.();
    Promise.resolve(p)
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape'))
      .catch(() => {});
  } catch {
    /* not allowed here: keep going in the browser */
  }
}
