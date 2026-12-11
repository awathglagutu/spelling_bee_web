import { store } from '../core/store';
import { reducedMotion } from '../core/dom';
import { device } from './device';

/**
 * Character videos (animated portraits).
 *
 * A video plays in the character's details window (tap the main-menu portrait) and, if the character
 * allows it, on their hovered card in Character select. Everywhere else shows the still image.
 * A video always sits on top of the character's still image, inside the same frame and with the same
 * framing. It stays invisible until it is actually playing, then fades in, so there's never a blank or
 * black frame; if it can't load it's removed and the still image simply stays.
 *
 * Videos only play when the "Animated portraits" setting is on, motion isn't reduced and it isn't a phone
 * (they stutter there), and they pause
 * while the browser tab is hidden.
 */

/** Whether character videos may play right now. */
export const artVideoAllowed = () => store.get().settings.artVideo && !reducedMotion() && !device.phone;

const live = new Set<HTMLVideoElement>();

/**
 * Prepare the character videos inside `scope` (call after putting artHTML(..., { video }) on the page).
 * 'auto' plays them as soon as allowed; 'manual' leaves it to playArtVideo / pauseArtVideo.
 */
export function bindArtVideos(scope: ParentNode, mode: 'auto' | 'manual' = 'auto') {
  scope.querySelectorAll<HTMLVideoElement>('video.art-vid:not([data-bound])').forEach((v) => {
    v.dataset.bound = '1';
    v.muted = true;
    v.defaultMuted = true;
    v.addEventListener('playing', () => v.classList.add('is-playing'));
    v.addEventListener('error', () => {
      live.delete(v);
      v.remove(); // the still image underneath stays
    });
    live.add(v);
    if (mode === 'auto') v.dataset.want = '1';
  });
  requestAnimationFrame(refresh);
}

/** Ask a video to play (it only does if allowed). */
export function playArtVideo(v: HTMLVideoElement) {
  v.dataset.want = '1';
  if (v.preload === 'none') v.preload = 'auto';
  refresh();
}

/** Stop a video and fade back to the still image. */
export function pauseArtVideo(v: HTMLVideoElement) {
  delete v.dataset.want;
  v.pause();
  v.classList.remove('is-playing');
}

function refresh() {
  const allowed = artVideoAllowed();
  for (const v of live) {
    if (!v.isConnected) {
      // left the page: let it go
      v.pause();
      live.delete(v);
      continue;
    }
    if (!v.dataset.want) continue;
    if (!allowed) {
      v.pause();
      v.classList.remove('is-playing');
    } else if (document.hidden) v.pause();
    else if (v.paused) v.play().catch(() => {});
  }
}

/**
 * Start downloading a video before it's needed (e.g. when the pointer moves onto the main-menu portrait),
 * so the details window can fade it in quickly. Once per video.
 */
const warmed = new Set<string>();
export function warmArtVideo(url: string) {
  if (!url || warmed.has(url) || !artVideoAllowed()) return;
  warmed.add(url);
  fetch(url, { priority: 'low' } as RequestInit).catch(() => warmed.delete(url));
}

document.addEventListener('visibilitychange', refresh);
store.subscribe(refresh);
