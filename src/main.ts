import './styles/main.css';
import { register, go } from './core/router';
import { store } from './core/store';
import { characterById } from './data/characters';
import { characterArt } from './ui/portrait';
import { sfx } from './audio/sfx';
import { splashScreen } from './screens/splash';
import { menuScreen } from './screens/menu';
import { charactersScreen } from './screens/characters';
import { gameScreen } from './screens/game';

register('splash', splashScreen);
register('menu', menuScreen);
register('characters', charactersScreen);
register('game', gameScreen);

// Background art follows the selected character
const bgArt = document.querySelector<HTMLElement>('#bg .bg-art')!;
let shownChar = '';
function syncBackground() {
  const c = characterById(store.get().characterId);
  if (c.id === shownChar) return;
  shownChar = c.id;
  bgArt.classList.remove('is-in');
  setTimeout(() => {
    bgArt.innerHTML = characterArt(c, 'bg-portrait');
    requestAnimationFrame(() => bgArt.classList.add('is-in'));
  }, shownChar ? 200 : 0);
}
syncBackground();
store.subscribe(syncBackground);

// Hover tick on anything marked as interactive
let lastHover: Element | null = null;
document.addEventListener('pointerover', (e) => {
  const el = (e.target as Element).closest('[data-sfx]:not(:disabled)');
  if (el && el !== lastHover) sfx.hover();
  lastHover = el;
});

go('splash', {}, { wipe: false });
