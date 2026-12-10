import { portraitSVG } from './portrait';
import { imageSrc, type ImageSize } from './images';
import type { Character, FrameName } from '../data/character-schema';

/**
 * Draws a character's image inside one of the four frames (menu, select,
 * match, avatar) using that frame's x / y / scale from characters.json.
 * The game and the character studio both use this, so what you line up in
 * the studio is exactly what the game shows.
 */
export function artHTML(
  c: Pick<Character, 'image' | 'frames' | 'placeholder' | 'locked'>,
  frame: FrameName,
  opts: { cacheBust?: string; size?: ImageSize } = {},
) {
  const f = c.frames[frame];
  const style = `--x:${f.x};--y:${f.y};--scale:${f.scale}`;
  // the big menu portrait (and dossier) gets the large copy; cards, seats and avatars the small one
  const size: ImageSize = opts.size ?? (frame === 'menu' ? 'lg' : 'sm');
  const src = c.image ? (opts.cacheBust ? `${c.image}?v=${opts.cacheBust}` : imageSrc(c.image, size)) : '';
  const inner = src
    ? `<img class="art-img" src="${src.replace(/"/g, '&quot;')}" alt="" draggable="false">`
    : portraitSVG(c.placeholder, { locked: c.locked, className: 'art-img' });
  return `<span class="art art--${frame}${c.locked ? ' art--locked' : ''}" style="${style}">${inner}</span>`;
}
