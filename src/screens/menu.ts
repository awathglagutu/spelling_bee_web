import { go } from '../core/router';
import { h, $, esc } from '../core/dom';
import { store } from '../core/store';
import { characterById } from '../data/characters';
import { difficultyById } from '../data/difficulties';
import { artHTML } from '../ui/art';
import { icons } from '../ui/icons';
import { hasOverlay } from '../ui/overlay';
import { music } from '../audio/music';
import { sfx } from '../audio/sfx';
import { openDifficultyPanel } from './panels/difficulty';
import { openSettingsPanel } from './panels/settings';
import { openMultiplayerPanel } from './panels/multiplayer';
import { openProfilePanel, playerLevel } from './panels/profile';
import { mountVisualizer } from '../ui/visualizer';
import { ACHIEVEMENTS } from '../game/achievements';

export function menuScreen(root: HTMLElement) {
  music.duck(false);
  const el = h(`
  <div class="menu">
    <canvas class="menu-viz reveal" style="--d:.6s" aria-hidden="true"></canvas>
    <div class="menu-art reveal-left" style="--d:.05s"></div>

    <header class="topbar">
      <button class="player-badge reveal-down" style="--d:.15s" data-act="profile" data-sfx title="Profile, stats and achievements">
        <span class="badge-avatar"></span>
        <span class="badge-text"><b class="js-name"></b><small class="js-best"></small></span>
        <span class="badge-meta">
          <span class="badge-lv js-lv-badge"></span>
          <span class="badge-ach" title="Achievements"><i></i><b class="js-ach"></b></span>
        </span>
      </button>
      <div class="topbar-right reveal-down" style="--d:.2s">
        <button class="icon-btn js-music" data-act="music" data-sfx aria-label="Toggle music"></button>
        <button class="icon-btn icon-btn--gear" data-act="settings" data-sfx aria-label="Settings">${icons.gear}</button>
      </div>
    </header>

    <div class="menu-center">
      <div class="play-cluster">
        <button class="mp-btn reveal-pop" style="--d:.35s" data-act="multi" data-sfx aria-label="Multiplayer">
          <span class="diamond-inner">${icons.multi}</span>
          <span class="mp-label">Multiplayer</span>
        </button>
        <button class="play-btn reveal-pop" style="--d:.25s" data-act="play" data-sfx aria-label="Play solo">
          <span class="play-beat"></span>
          <span class="play-ring"></span>
          <span class="diamond-inner">${icons.play}</span>
        </button>
        <span class="play-label reveal" style="--d:.45s">Solo</span>
        <button class="diff-chip reveal-right" style="--d:.5s" data-act="difficulty" data-sfx>
          <span class="diff-chip-k">Difficulty</span>
          <b class="js-diff"></b>
          <span class="diff-chip-lv js-lv"></span>
          ${icons.chevron}
        </button>
      </div>
    </div>

    <button class="char-tag reveal-up" style="--d:.4s" data-act="characters" data-sfx>
      <small>Character selected</small>
      <span class="char-tag-name"><b class="js-char"></b><em class="js-title"></em></span>
      <span class="char-tag-go">Change ${icons.chevron}</span>
    </button>

    <div class="now-playing reveal-up" style="--d:.55s">
      <span class="eq"><i></i><i></i><i></i><i></i></span>
      <span><b class="js-track"></b><small class="js-track-by"></small></span>
    </div>

    <div class="menu-keys reveal" style="--d:.7s">
      <span><kbd>Enter</kbd> Play</span><span><kbd>M</kbd> Multiplayer</span><span><kbd>D</kbd> Difficulty</span><span><kbd>C</kbd> Character</span>
    </div>
  </div>`);
  root.append(el);

  let artFor = '';
  const refresh = () => {
    const p = store.get();
    const c = characterById(p.characterId);
    const d = difficultyById(p.difficulty);
    if (artFor !== c.id) {
      artFor = c.id;
      $(el, '.menu-art').innerHTML = artHTML(c, 'menu');
      $(el, '.badge-avatar').innerHTML = artHTML(c, 'avatar');
    }
    $(el, '.js-name').innerHTML = esc(p.name);
    const best = p.best[p.difficulty];
    $(el, '.js-best').textContent = best ? `Best ${best} · ${d.label}` : `No record on ${d.label} yet`;
    $(el, '.js-lv-badge').textContent = `LV ${playerLevel(p.stats.wordsCorrect).lv}`;
    $(el, '.js-ach').textContent = `${Object.keys(p.stats.achievements).length}/${ACHIEVEMENTS.length}`;
    $(el, '.js-diff').textContent = d.label;
    $(el, '.js-lv').textContent = `Lv.${d.level}`;
    $(el, '.js-char').textContent = c.name;
    $(el, '.js-title').textContent = c.title;
    $(el, '.js-track').textContent = c.theme.title;
    $(el, '.js-track-by').textContent = `${c.name}'s theme`;
    $(el, '.js-music').innerHTML = p.musicOn ? icons.note : icons.noteOff;
    el.classList.toggle('is-muted', !p.musicOn);
  };
  refresh();
  const unsub = store.subscribe(refresh);

  const actions: Record<string, () => void> = {
    play: () => {
      sfx.confirm();
      go('game', { mode: 'solo' });
    },
    multi: () => {
      sfx.click();
      openMultiplayerPanel();
    },
    difficulty: () => {
      sfx.click();
      openDifficultyPanel();
    },
    settings: () => {
      sfx.click();
      openSettingsPanel();
    },
    profile: () => {
      sfx.click();
      openProfilePanel();
    },
    characters: () => {
      sfx.click();
      go('characters');
    },
    music: () => {
      const on = !store.get().musicOn;
      store.set({ musicOn: on });
      music.setEnabled(on);
      sfx.click();
    },
  };

  el.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLElement>('[data-act]');
    if (btn) actions[btn.dataset.act!]?.();
  });

  const onKey = (e: KeyboardEvent) => {
    if (hasOverlay() || e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (k === 'enter') actions.play();
    else if (k === 'm') actions.multi();
    else if (k === 'd') actions.difficulty();
    else if (k === 'c') actions.characters();
  };
  window.addEventListener('keydown', onKey);

  // Music visualizer + beat pulse on the play button and the EQ in "now playing"
  const eqBars = Array.from(el.querySelectorAll<HTMLElement>('.now-playing .eq i'));
  const stopViz = mountVisualizer($<HTMLCanvasElement>(el, '.menu-viz'), {
    style: () => store.get().settings.visualizer,
    centerGap: () => $(el, '.play-btn').getBoundingClientRect().width * 0.42,
    onBeat: (bass, bands) => {
      el.style.setProperty('--beat', bass.toFixed(3));
      eqBars.forEach((b, i) => (b.style.height = `${Math.round(18 + Math.min(1, bands[i] * 1.8) * 82)}%`));
    },
  });

  return () => {
    stopViz();
    unsub();
    window.removeEventListener('keydown', onKey);
  };
}
