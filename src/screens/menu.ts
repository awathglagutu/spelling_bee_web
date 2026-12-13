import { go } from '../core/router';
import { h, $, esc, reducedMotion } from '../core/dom';
import { store } from '../core/store';
import { characterById } from '../data/characters';
import { difficultyById } from '../data/difficulties';
import { artHTML } from '../ui/art';
import { warmArtVideo } from '../ui/video';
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
import { abilityIcon } from '../ui/icons';
import { openDossier } from './panels/dossier';
import { ambience } from '../ui/ambience';
import { orbitHTML } from '../ui/orbit';
import { CHARACTERS } from '../data/characters';
import { preloadCharacterImages } from '../ui/images';

export function menuScreen(root: HTMLElement) {
  music.duck(false);
  ambience.setScene('menu');
  // warm up every character's image so Select character opens instantly
  preloadCharacterImages(CHARACTERS.map((c) => c.image), characterById(store.get().characterId).image);
  const el = h(`
  <div class="menu">
    <canvas class="menu-viz reveal" style="--d:.6s" aria-hidden="true"></canvas>
    <span class="signal-port reveal" style="--d:.6s" aria-hidden="true"><i></i></span>
    <div class="menu-port reveal-left" style="--d:.05s" data-act="dossier" role="button" tabindex="0" aria-label="View ability">
      <div class="menu-art"></div>
      <span class="menu-rim"></span>
      <span class="menu-hud" aria-hidden="true">
        <i class="hud-bracket hud-bracket--t"></i><i class="hud-bracket hud-bracket--b"></i>
        <i class="hud-rail"></i>
        <b class="hud-index js-index"></b>
      </span>
      <span class="menu-port-hint"><span class="mph-ico js-ab-ico"></span><span><small>Ability</small><b class="js-ab-name"></b></span><kbd>A</kbd></span>
    </div>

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
        <span class="orbit reveal" style="--d:.5s" aria-hidden="true"></span>
        <button class="mp-btn reveal-pop" style="--d:.35s" data-act="multi" data-sfx aria-label="Multiplayer">
          <span class="diamond-inner">${icons.multi}</span>
          <span class="mp-label">Multiplayer</span>
        </button>
        <button class="mp-btn mp-btn--practice reveal-pop" style="--d:.4s" data-act="practice" data-sfx aria-label="Practice">
          <span class="pr-ticks" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="diamond-inner">${icons.target}</span>
          <span class="mp-label">Practice</span>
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
          <span class="diff-meter" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</span>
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
      <span><small class="np-k">Now playing</small><b class="js-track"></b><small class="js-track-by"></small></span>
    </div>

    <div class="menu-keys reveal" style="--d:.7s">
      <span><kbd>Enter</kbd> Play</span><span><kbd>A</kbd> Ability</span><span><kbd>M</kbd> Multiplayer</span><span><kbd>P</kbd> Practice</span><span><kbd>D</kbd> Difficulty</span><span><kbd>C</kbd> Character</span>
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
      $(el, '.menu-art').innerHTML = artHTML(c, 'menu') + '<span class="menu-sheen"></span>';
      $(el, '.badge-avatar').innerHTML = artHTML(c, 'avatar');
      $(el, '.js-ab-ico').innerHTML = `<i></i>${abilityIcon(c.ability.effect)}`;
      $(el, '.js-ab-name').textContent = c.ability.name;
      const orbit = $(el, '.orbit');
      orbit.innerHTML = orbitHTML(c.ambience.ring);
      orbit.dataset.ring = c.ambience.ring;
      const n = CHARACTERS.indexOf(c) + 1;
      $(el, '.js-index').textContent = `No.${String(n).padStart(2, '0')} · ${c.title}`;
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
    practice: () => {
      sfx.confirm();
      go('practice');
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
    dossier: () => {
      sfx.click();
      openDossier($(el, '.menu-port'));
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
    else if (k === 'p') actions.practice();
    else if (k === 'd') actions.difficulty();
    else if (k === 'c') actions.characters();
    else if (k === 'a') actions.dossier();
  };
  window.addEventListener('keydown', onKey);

  // ---------- portrait: hover tilt + parallax ----------
  const port = $(el, '.menu-port');
  // the animation lives in the details window: start loading it as soon as the pointer (or focus) arrives
  const warm = () => warmArtVideo(characterById(store.get().characterId).video);
  port.addEventListener('focus', warm);
  port.addEventListener('pointerenter', () => {
    warm();
    port.classList.remove('is-hover');
    void port.offsetWidth;
    port.classList.add('is-hover');
  });
  port.addEventListener('pointermove', (e) => {
    if (reducedMotion()) return;
    const r = port.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    port.style.setProperty('--ry', `${(nx * 7).toFixed(2)}deg`);
    port.style.setProperty('--rx', `${(-ny * 4).toFixed(2)}deg`);
    port.style.setProperty('--px', `${(-nx * 14).toFixed(1)}px`);
    port.style.setProperty('--py', `${(-ny * 10).toFixed(1)}px`);
  });
  port.addEventListener('pointerleave', () => {
    port.classList.remove('is-hover');
    ['--ry', '--rx', '--px', '--py'].forEach((v) => port.style.removeProperty(v));
  });
  port.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      actions.dossier();
    }
  });

  // ---------- signal: from the portrait's edge, through the play button ----------
  const TILT = 0; // the line runs level through the button row
  const SKEW = (8 * Math.PI) / 180; // matches --skew-soft on the portrait
  const canvas = $<HTMLCanvasElement>(el, '.menu-viz');
  const portDot = $(el, '.signal-port');
  const layoutSignal = () => {
    const pb = $(el, '.play-btn').getBoundingClientRect();
    const dcx = pb.left + pb.width / 2;
    const dcy = pb.top + pb.height / 2;
    const R0 = port.offsetLeft + port.offsetWidth; // portrait's right edge at mid-height
    const yc = el.clientHeight / 2;
    const a = Math.tan(TILT) * Math.tan(SKEW);
    const x = (R0 + (yc - dcy) * Math.tan(SKEW) - dcx * a) / (1 - a);
    const y = dcy + (dcx - x) * Math.tan(TILT);
    const L = Math.max(200, (dcx - x) / Math.cos(TILT));
    // bar height follows Play's size, so the bars stay in proportion when the row is scaled
    const H = Math.round(Math.max(150, pb.height * 1.05));
    Object.assign(canvas.style, { left: `${dcx - L}px`, top: `${dcy - H / 2}px`, width: `${2 * L}px`, height: `${H}px` });
    portDot.style.transform = `translate(${x}px, ${y}px)`;
  };
  layoutSignal();
  const relayout = () => requestAnimationFrame(layoutSignal);
  window.addEventListener('resize', relayout);
  const layoutTimers = [400, 1000, 1600].map((t) => window.setTimeout(layoutSignal, t));

  // Music visualizer + beat pulse on the play button, the EQ in "now playing" and the difficulty meter
  const eqBars = Array.from(el.querySelectorAll<HTMLElement>('.now-playing .eq i'));
  const labels = [...el.querySelectorAll<HTMLElement>('.mp-label'), $(el, '.play-label')];
  const stopViz = mountVisualizer(canvas, {
    style: () => store.get().settings.visualizer,
    rotation: 0,
    // bars start past the side buttons' outer tips; the row itself stays clear
    centerGap: () => {
      const pb = $(el, '.play-btn').getBoundingClientRect();
      const pr = $(el, '.mp-btn--practice').getBoundingClientRect();
      return pr.right - (pb.left + pb.width / 2) + 8;
    },
    masks: () => labels.map((l) => l.getBoundingClientRect()),
    onBeat: (bass, bands) => {
      el.style.setProperty('--beat', bass.toFixed(3));
      el.style.setProperty('--lvl', Math.min(1, bass * 0.55 + (bands[1] + bands[2]) * 0.3).toFixed(3));
      eqBars.forEach((b, i) => (b.style.height = `${Math.round(18 + Math.min(1, bands[i] * 1.8) * 82)}%`));
    },
  });

  // particles soften where they cross the visualizer line so it stays clean
  ambience.setBand(() => {
    const pb = $(el, '.play-btn').getBoundingClientRect();
    return { x: pb.left + pb.width / 2, y: pb.top + pb.height / 2, angle: 0 };
  });

  ambience.setOpenLeft(() => port.getBoundingClientRect().right - 40);

  return () => {
    ambience.setBand(null);
    ambience.setOpenLeft(null);
    stopViz();
    window.removeEventListener('resize', relayout);
    layoutTimers.forEach(clearTimeout);
    unsub();
    window.removeEventListener('keydown', onKey);
  };
}
