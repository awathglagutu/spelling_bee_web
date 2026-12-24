import { sleep, reducedMotion } from '../core/dom';

export interface OverlayHandle {
  el: HTMLElement;
  close: () => Promise<void>;
}

interface OverlayOptions {
  /** Extra class on the wrapper, e.g. "overlay--left" for side panels. */
  className?: string;
  /** Close when the backdrop is clicked or Esc is pressed. Default true. */
  dismissable?: boolean;
  /** Show a dimmed backdrop. Default true. */
  backdrop?: boolean;
  /** Runs as soon as it starts closing, however it's closed (button, backdrop or Esc). */
  onClosing?: () => void;
  /** Runs once it's gone (after the exit animation). */
  onClose?: () => void;
}

const stack: OverlayHandle[] = [];

/** Put a panel or modal on top of the current screen, with enter/exit animation. */
export function openOverlay(content: HTMLElement, opts: OverlayOptions = {}): OverlayHandle {
  const root = document.getElementById('overlay-root')!;
  const wrap = document.createElement('div');
  wrap.className = `overlay ${opts.className ?? ''}`;
  if (opts.backdrop !== false) {
    const bd = document.createElement('div');
    bd.className = 'overlay-backdrop';
    if (opts.dismissable !== false) bd.addEventListener('click', () => handle.close());
    wrap.append(bd);
  }
  wrap.append(content);
  root.append(wrap);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('is-open')));

  let closed = false;
  const handle: OverlayHandle = {
    el: content,
    async close() {
      if (closed) return;
      closed = true;
      const i = stack.indexOf(handle);
      if (i >= 0) stack.splice(i, 1);
      opts.onClosing?.();
      wrap.classList.remove('is-open');
      wrap.classList.add('is-closing');
      if (!reducedMotion()) await sleep(320);
      wrap.remove();
      opts.onClose?.();
    },
  };
  (handle as any).dismissable = opts.dismissable !== false;
  stack.push(handle);
  return handle;
}

export function closeAllOverlays() {
  [...stack].forEach((o) => o.close());
}

export function hasOverlay() {
  return stack.length > 0;
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !stack.length) return;
  const top = stack[stack.length - 1] as OverlayHandle & { dismissable: boolean };
  if (top.dismissable) {
    e.preventDefault();
    e.stopImmediatePropagation();
    top.close();
  }
});
