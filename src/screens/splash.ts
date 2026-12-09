import { go } from '../core/router';
import { h } from '../core/dom';
import { store } from '../core/store';
import { unlock, setLevels } from '../audio/engine';
import { music } from '../audio/music';
import { sfx } from '../audio/sfx';
import { characterById } from '../data/characters';
import { themeTrack } from '../audio/presets';
import { ambience } from '../ui/ambience';

/** Title screen. The first tap also unlocks audio (a browser requirement). */
export function splashScreen(root: HTMLElement) {
  ambience.setScene('quiet');
  root.append(
    h(`
    <div class="splash">
      <div class="splash-title reveal" style="--d:.1s">
        <span class="splash-kicker">A game of letters</span>
        <h1 class="splash-logo"><span>SPELLING</span><b>BEE</b></h1>
        <span class="splash-bar"></span>
      </div>
      <p class="splash-cta reveal" style="--d:.5s">Click or press any key to start</p>
      <p class="splash-foot reveal" style="--d:.7s">v0.1 · interface preview</p>
    </div>`),
  );

  let started = false;
  const start = async () => {
    if (started) return;
    started = true;
    await unlock();
    sfx.confirm();
    const p = store.get();
    setLevels(p.settings.volume);
    music.setVolume(p.settings.volume.music);
    music.setMatchLevel(p.settings.volume.match);
    music.setEnabled(p.musicOn);
    const c = characterById(p.characterId);
    music.play(c.id, themeTrack(c.theme));
    go('menu');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') return;
    start();
  };
  root.addEventListener('pointerdown', start);
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
