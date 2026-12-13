import './styles/main.css';
import { register, go } from './core/router';
import { store } from './core/store';
import { characterById } from './data/characters';
import { artHTML } from './ui/art';
import { applyAccent } from './data/character-schema';
import { sfx } from './audio/sfx';
import { setLevels } from './audio/engine';
import { music } from './audio/music';
import { splashScreen } from './screens/splash';
import { menuScreen } from './screens/menu';
import { charactersScreen } from './screens/characters';
import { gameScreen } from './screens/game';
import { practiceScreen } from './screens/practice';
import { roomsScreen } from './screens/rooms';
import { ambience } from './ui/ambience';
import { initDevice } from './ui/device';

// Phones and tablets: sets the touch / compact classes before any screen is drawn
initDevice();

register('splash', splashScreen);
register('menu', menuScreen);
register('characters', charactersScreen);
register('game', gameScreen);
register('practice', practiceScreen);
register('rooms', roomsScreen);

// Background art and ambience follow the selected character
const bgArt = document.querySelector<HTMLElement>('#bg .bg-art')!;
let shownChar = '';
ambience.mount();
function syncBackground() {
  const c = characterById(store.get().characterId);
  applyAccent(c.accent);
  ambience.setCharacter(c);
  if (c.id === shownChar) return;
  shownChar = c.id;
  bgArt.classList.remove('is-in');
  setTimeout(() => {
    bgArt.innerHTML = artHTML(c, 'menu', { size: 'sm' }); // heavily blurred: the small copy is plenty
    requestAnimationFrame(() => bgArt.classList.add('is-in'));
  }, shownChar ? 200 : 0);
}
syncBackground();
store.subscribe(syncBackground);

// Apply settings: volumes, motion, background art, key hints
function applySettings() {
  const s = store.get().settings;
  setLevels(s.volume);
  music.setVolume(s.volume.music);
  music.setMatchLevel(s.volume.match);
  const html = document.documentElement;
  html.dataset.motion = s.reduceMotion === 'on' ? 'reduce' : s.reduceMotion === 'off' ? 'full' : 'system';
  html.classList.toggle('no-bg-art', !s.bgArt);
  html.classList.toggle('no-key-hints', !s.keyHints);
}
applySettings();
store.subscribe(applySettings);

// Hover tick on anything marked as interactive
let lastHover: Element | null = null;
document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return; // a tap isn't a hover
  const el = (e.target as Element).closest('[data-sfx]:not(:disabled)');
  if (el && el !== lastHover) sfx.hover();
  lastHover = el;
});

go('splash', {}, { wipe: false });
