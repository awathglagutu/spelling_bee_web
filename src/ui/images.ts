import light from 'virtual:char-images';

/**
 * Which file to load for a character image.
 * In the built game each original has two light WebP copies (see vite.config.ts → characterImages):
 *   lg: up to 1600 px tall, for the big menu portrait and the dossier
 *   sm: up to 720 px tall, for cards, seats, avatars and the blurred background
 * While developing there are no copies, so the original is used.
 */
export type ImageSize = 'lg' | 'sm';
const map = light as Record<string, Partial<Record<ImageSize, string>>>;

export function imageSrc(original: string, size: ImageSize): string {
  return map[original]?.[size] ?? original;
}

/** Load every character's small image (and the current one's large) in the background, once. */
const kept: HTMLImageElement[] = [];
let preloaded = false;
export function preloadCharacterImages(originals: string[], current?: string) {
  if (preloaded) return;
  preloaded = true;
  const go = () => {
    const urls = new Set(originals.filter(Boolean).map((o) => imageSrc(o, 'sm')));
    if (current) urls.add(imageSrc(current, 'lg'));
    for (const u of urls) {
      const img = new Image();
      img.decoding = 'async';
      img.src = u;
      kept.push(img); // keep a reference so the browser keeps them handy
    }
  };
  if ('requestIdleCallback' in window) (window as Window).requestIdleCallback(go, { timeout: 2500 });
  else setTimeout(go, 800);
}
