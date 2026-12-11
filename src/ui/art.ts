import { portraitSVG } from './portrait';
import { imageSrc, type ImageSize } from './images';
import type { Character, FrameName } from '../data/character-schema';
import { device } from './device';

/**
 * Draws a character's image inside one of the four frames (menu, select,
 * match, avatar) using that frame's x / y / scale from characters.json.
 * The game and the character studio both use this, so what you line up in
 * the studio is exactly what the game shows.
 *
 * With `video`, the character's looping video (if they have one) is added on
 * top of the image with the same framing. It stays hidden until it's playing
 * (see ui/video.ts → bindArtVideos), so the still image is always the fallback.
 * `video: 'lazy'` doesn't download it until it's asked to play.
 */
export function artHTML(
  c: Pick<Character, 'image' | 'frames' | 'placeholder' | 'locked'> & { video?: string },
  frame: FrameName,
  opts: { cacheBust?: string; size?: ImageSize; video?: boolean | 'lazy'; videoBust?: string } = {},
) {
  const f = c.frames[frame];
  const style = `--x:${f.x};--y:${f.y};--scale:${f.scale}`;
  // the big menu portrait (and dossier) gets the large copy; cards, seats and avatars the small one
  const size: ImageSize = opts.size ?? (frame === 'menu' ? 'lg' : 'sm');
  const src = c.image ? (opts.cacheBust ? `${c.image}?v=${opts.cacheBust}` : imageSrc(c.image, size)) : '';
  const inner = src
    ? `<img class="art-img" src="${src.replace(/"/g, '&quot;')}" alt="" draggable="false">`
    : portraitSVG(c.placeholder, { locked: c.locked, className: 'art-img' });
  // phones never get the looping videos (they stutter there, and cost data): the still image shows
  const vsrc = opts.video && c.video && !c.locked && !device.phone ? (opts.videoBust ? `${c.video}?v=${opts.videoBust}` : c.video) : '';
  const vid = vsrc
    ? `<video class="art-img art-vid" src="${vsrc.replace(/"/g, '&quot;')}" muted loop playsinline disablepictureinpicture preload="${opts.video === 'lazy' ? 'none' : 'auto'}" aria-hidden="true" tabindex="-1"></video>`
    : '';
  return `<span class="art art--${frame}${c.locked ? ' art--locked' : ''}" style="${style}">${inner}${vid}</span>`;
}
