import { device } from '../../ui/device';
import { h, $, $$, esc } from '../../core/dom';
import { store, DEFAULT_SETTINGS, type Settings } from '../../core/store';
import { DIFFICULTIES, speedFactor, tierFor } from '../../data/difficulties';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';
import { music } from '../../audio/music';
import { narrator, englishVoices } from '../../audio/narrator';

type Tab = 'audio' | 'gameplay' | 'controls' | 'display';
const TABS: Array<[Tab, string]> = [
  ['audio', 'Audio'],
  ['gameplay', 'Gameplay'],
  ['controls', 'Controls'],
  ['display', 'Display'],
];

let lastTab: Tab = 'audio';

/** Readable name for a key, e.g. ' ' -> Space. */
export function keyLabel(k: string) {
  if (k === ' ') return 'Space';
  if (k.length === 1) return k.toUpperCase();
  return k.replace(/^Arrow/, '').replace('Control', 'Ctrl');
}

const RESERVED = ['Enter', 'Escape', 'Backspace'];

/** Settings: a wide slide-in panel from the right with four sections. */
export function openSettingsPanel() {
  sfx.panel();
  const el = h(`
  <aside class="settings-panel" role="dialog" aria-label="Settings">
    <span class="shard shard--a"></span><span class="shard shard--b"></span>
    <header class="set-head">
      <div><span class="eyebrow">Options</span><h2>Settings</h2></div>
      <button class="icon-btn icon-btn--sm js-close" data-sfx aria-label="Close">${icons.x}</button>
    </header>
    <nav class="set-tabs" role="tablist">
      ${TABS.map(([id, label]) => `<button class="set-tab" role="tab" data-tab="${id}" data-sfx>${label}</button>`).join('')}
      <span class="set-tab-ink"></span>
    </nav>
    <div class="set-body js-body"></div>
    <footer class="set-foot">
      <button class="link-btn js-reset">Reset this section</button>
      <span class="set-saved js-saved">${icons.check} Saved automatically</span>
    </footer>
  </aside>`);

  const panel = openOverlay(el, { className: 'overlay--right' });
  const body = $(el, '.js-body');
  let tab: Tab = lastTab;
  let cleanupTab: (() => void) | null = null;

  const S = () => store.get().settings;
  const set = (patch: Partial<Settings>) => {
    store.setSettings(patch);
    const saved = $(el, '.js-saved');
    saved.classList.remove('is-flash');
    void saved.offsetWidth;
    saved.classList.add('is-flash');
  };

  // ---------- reusable controls ----------
  const row = (label: string, desc: string, control: string, extra = '') =>
    `<div class="set-row ${extra}"><div class="set-label"><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="set-control">${control}</div></div>`;

  const toggle = (key: string, on: boolean) =>
    `<button class="switch ${on ? 'is-on' : ''}" role="switch" aria-checked="${on}" data-toggle="${key}" data-sfx><span></span></button>`;

  const segmented = (key: string, value: string, options: Array<[string, string]>) =>
    `<div class="seg" data-seg="${key}">${options
      .map(([v, l]) => `<button class="seg-opt ${v === value ? 'is-on' : ''}" data-v="${v}" data-sfx>${l}</button>`)
      .join('')}</div>`;

  const volume = (key: keyof Settings['volume'], value: number) => `
    <div class="vol" data-vol="${key}" style="--v:${value}">
      <div class="vol-bars">${Array.from({ length: 20 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
      <input type="range" min="0" max="100" value="${Math.round(value * 100)}" aria-label="${key} volume" />
      <span class="vol-num">${key === 'match' && value === 0 ? 'Off' : Math.round(value * 100)}</span>
    </div>`;

  // ---------- sections ----------
  const renderAudio = () => {
    const s = S();
    const voices = englishVoices();
    body.innerHTML = `
      <section class="set-group">
        <h3>Volume</h3>
        ${row('Master', 'Everything at once.', volume('master', s.volume.master))}
        ${row('Music', 'Character themes on the menu.', volume('music', s.volume.music))}
        ${row('Music on menu', 'Same as the ♪ button on the main page.', toggle('musicOn', store.get().musicOn))}
        ${row('Music during matches', 'How loud the music stays while you play, compared to the menu. All the way down turns it off.', volume('match', s.volume.match), 'set-row--match')}
        ${row('Sound effects', 'Clicks, typing, eliminations.', volume('sfx', s.volume.sfx))}
        ${row('Narrator', 'The voice reading each word.', volume('voice', s.volume.voice))}
      </section>
      <section class="set-group">
        <h3>Narrator</h3>
        ${row(
          'Voice',
          voices.length ? `${voices.length} English voices on this device.` : 'Your browser has no text-to-speech voices.',
          `<select class="set-select js-voice">
            <option value="">Automatic</option>
            ${voices.map((v) => `<option value="${esc(v.name)}" ${v.name === s.voiceName ? 'selected' : ''}>${esc(v.name)} · ${esc(v.lang)}</option>`).join('')}
          </select>`,
        )}
        ${row('Speed', 'How fast words are read.', segmented('voiceRate', String(s.voiceRate), [['0.75', '0.75×'], ['0.92', '0.9×'], ['1', '1×'], ['1.15', '1.15×']]))}
        <div class="set-test">
          <button class="btn btn--ghost js-test">${icons.speaker} Test voice</button>
          <span class="muted">“Spell: avalanche.”</span>
        </div>
      </section>`;
  };

  const progressionPreview = () => {
    const s = S();
    const start = store.get().difficulty;
    const rounds = 15;
    return `
      <div class="prog ${s.progressive ? '' : 'is-off'}">
        <div class="prog-head"><span>Round</span><span>Timer length & word list, starting from <b>${DIFFICULTIES.find((d) => d.id === start)!.label}</b></span></div>
        <div class="prog-bars">
          ${Array.from({ length: rounds }, (_, i) => {
            const r = i + 1;
            const f = speedFactor(r, s);
            const t = tierFor(start, r, s);
            return `<div class="prog-col" title="Round ${r}: ${Math.round(f * 100)}% time, ${DIFFICULTIES[t].label} words">
              <i class="prog-bar tier-${t}" style="--h:${f}"></i><small>${r}</small></div>`;
          }).join('')}
        </div>
        <div class="prog-legend">${DIFFICULTIES.map((d, i) => `<span><i class="tier-${i}"></i>${d.label}</span>`).join('')}</div>
      </div>`;
  };

  const renderGameplay = () => {
    const s = S();
    body.innerHTML = `
      <section class="set-group">
        <h3>Progression</h3>
        ${row('Progressive difficulty', 'The timer speeds up each round and words climb to harder lists.', toggle('progressive', s.progressive))}
        ${row('Timer speed-up', 'How quickly the timer gets shorter.', segmented('speedRamp', s.speedRamp, [['gentle', 'Gentle'], ['normal', 'Normal'], ['steep', 'Steep']]), s.progressive ? '' : 'is-disabled')}
        ${row(
          'Rounds per word list',
          'Rounds before words move up a difficulty.',
          `<div class="stepper" data-step="roundsPerTier"><button data-d="-1" data-sfx aria-label="Fewer">−</button><b>${s.roundsPerTier}</b><button data-d="1" data-sfx aria-label="More">+</button></div>`,
          s.progressive ? '' : 'is-disabled',
        )}
        ${progressionPreview()}
      </section>
      <section class="set-group">
        <h3>Match</h3>
        ${row('Countdown', 'Show 3-2-1 before a match starts.', toggle('countdown', s.countdown))}
        ${row('Charg mode', 'The 45-letter lake word can appear in any difficulty.', toggle('charg', s.charg), 'set-row--warn')}
      </section>`;
  };

  const renderControls = () => {
    const k = S().keys;
    const bind = (id: keyof Settings['keys'], label: string, desc: string) =>
      row(label, desc, `<button class="keycap js-bind" data-key="${id}" data-sfx><span>${esc(keyLabel(k[id]))}</span></button>`);
    const fixed = (label: string, desc: string, key: string) => row(label, desc, `<span class="keycap is-fixed"><span>${key}</span></span>`);
    body.innerHTML = `
      <section class="set-group">
        <h3>In a match</h3>
        ${bind('ability', 'Use ability', 'Activates your character’s ability (e.g. Time freeze).')}
        ${bind('replay', 'Hear the word again', 'Replays the narrator.')}
        ${bind('hint', 'Reveal definition', 'On Hard, shows the hidden definition.')}
        ${fixed('Submit spelling', 'Locked.', 'Enter')}
        ${fixed('Delete letter', 'Locked.', 'Backspace')}
        ${fixed('Leave match', 'Locked.', 'Esc')}
      </section>
      <p class="set-note js-bind-note">Click a key, then press the new key. Letters can’t be used because they’re for spelling.</p>`;
  };

  const renderDisplay = () => {
    const s = S();
    body.innerHTML = `
      <section class="set-group">
        <h3>Main menu</h3>
        <div class="set-row set-row--stack">
          <div class="set-label"><b>Music visualizer</b><small>Reacts to the menu music. With music off it rests as a flat line.</small></div>
          <div class="viz-pick" data-seg="visualizer">
            ${(
              [
                ['bars', 'Bars', '<svg viewBox="0 0 80 32"><g fill="currentColor">' + [6, 12, 20, 14, 26, 18, 10, 22, 16, 8, 12, 5].map((v, i) => `<rect x="${4 + i * 6}" y="${16 - v / 2}" width="3" height="${v}"/>`).join('') + '</g></svg>'],
                ['wave', 'Wave', '<svg viewBox="0 0 80 32"><path d="M2 16 C10 4 14 28 22 16 S34 6 40 16 S52 26 58 16 S70 8 78 16" fill="none" stroke="currentColor" stroke-width="2"/></svg>'],
                ['off', 'Off', '<svg viewBox="0 0 80 32"><path d="M4 16 H76" stroke="currentColor" stroke-width="2"/></svg>'],
              ] as const
            )
              .map(([v, l, svg]) => `<button class="viz-opt ${s.visualizer === v ? 'is-on' : ''}" data-v="${v}" data-sfx>${svg}<span>${l}</span></button>`)
              .join('')}
          </div>
        </div>
        ${row('Background art', 'Blurred character art behind every screen.', toggle('bgArt', s.bgArt))}
        ${device.phone
          ? row('Animated portraits', 'Off on phones, so the game stays smooth. The still image shows instead.', toggle('artVideo', false).replace('<button', '<button disabled'))
          : row('Animated portraits', 'Characters with a video come to life in their details window (and on Character select if set). Off shows the still image.', toggle('artVideo', s.artVideo))}
      </section>
      <section class="set-group">
        <h3>Effects</h3>
        ${row('Ambient effects', 'Each character’s particles, god rays and rare moments. “Off” keeps only the still colour and light.', segmented('ambience', s.ambience, [['full', 'Full'], ['reduced', 'Reduced'], ['off', 'Off']]))}
        ${row('Ability bursts', 'A short burst of particles when an ability fires in a match.', segmented('bursts', s.bursts, [['none', 'None'], ['mine', 'Mine'], ['all', 'Everyone']]))}
      </section>
      <section class="set-group">
        <h3>Accessibility</h3>
        ${row('Reduce motion', 'Turns off most animation. "System" follows your device.', segmented('reduceMotion', s.reduceMotion, [['system', 'System'], ['on', 'On'], ['off', 'Off']]))}
        ${row('Key hints', 'Show keyboard shortcuts on screen.', toggle('keyHints', s.keyHints))}
      </section>`;
  };

  const RENDER: Record<Tab, () => void> = { audio: renderAudio, gameplay: renderGameplay, controls: renderControls, display: renderDisplay };

  const showTab = (t: Tab, animate = true) => {
    cleanupTab?.();
    cleanupTab = null;
    tab = t;
    lastTab = t;
    $$(el, '.set-tab').forEach((b) => b.classList.toggle('is-on', b.dataset.tab === t));
    const on = $(el, `.set-tab[data-tab="${t}"]`);
    const ink = $(el, '.set-tab-ink');
    ink.style.width = `${on.offsetWidth}px`;
    ink.style.transform = `translateX(${on.offsetLeft}px) skewX(var(--skew))`;
    RENDER[t]();
    if (animate) {
      body.classList.remove('is-in');
      void body.offsetWidth;
      body.classList.add('is-in');
    }
  };

  // ---------- events ----------
  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    const tabBtn = t.closest<HTMLElement>('.set-tab');
    if (tabBtn) {
      sfx.click();
      showTab(tabBtn.dataset.tab as Tab);
      return;
    }
    if (t.closest('.js-close')) {
      sfx.back();
      panel.close();
      return;
    }
    if (t.closest('.js-reset')) {
      sfx.back();
      const d = DEFAULT_SETTINGS;
      const resets: Record<Tab, Partial<Settings>> = {
        audio: { volume: { ...d.volume }, voiceName: d.voiceName, voiceRate: d.voiceRate },
        gameplay: { progressive: d.progressive, speedRamp: d.speedRamp, roundsPerTier: d.roundsPerTier, countdown: d.countdown, charg: d.charg },
        controls: { keys: { ...d.keys } },
        display: { visualizer: d.visualizer, bgArt: d.bgArt, artVideo: d.artVideo, ambience: d.ambience, bursts: d.bursts, reduceMotion: d.reduceMotion, keyHints: d.keyHints },
      };
      set(resets[tab]);
      showTab(tab, false);
      return;
    }
    const sw = t.closest<HTMLElement>('[data-toggle]');
    if (sw) {
      const key = sw.dataset.toggle!;
      if (key === 'musicOn') {
        const on = !store.get().musicOn;
        store.set({ musicOn: on });
        music.setEnabled(on);
      } else {
        set({ [key]: !(S() as any)[key] } as Partial<Settings>);
      }
      sfx.click();
      showTab(tab, false);
      return;
    }
    const opt = t.closest<HTMLElement>('[data-seg] [data-v]');
    if (opt) {
      const key = opt.closest<HTMLElement>('[data-seg]')!.dataset.seg!;
      const v = opt.dataset.v!;
      set({ [key]: key === 'voiceRate' ? Number(v) : v } as Partial<Settings>);
      sfx.click();
      showTab(tab, false);
      return;
    }
    const step = t.closest<HTMLElement>('[data-step] [data-d]');
    if (step) {
      const n = Math.max(1, Math.min(8, S().roundsPerTier + Number(step.dataset.d)));
      set({ roundsPerTier: n });
      sfx.click();
      showTab(tab, false);
      return;
    }
    if (t.closest('.js-test')) {
      narrator.say('Spell: avalanche.');
      return;
    }
    const bindBtn = t.closest<HTMLElement>('.js-bind');
    if (bindBtn) startBinding(bindBtn);
  });

  el.addEventListener('input', (e) => {
    const inp = e.target as HTMLInputElement;
    const vol = inp.closest<HTMLElement>('[data-vol]');
    if (vol) {
      const v = Number(inp.value) / 100;
      vol.style.setProperty('--v', String(v));
      $(vol, '.vol-num').textContent = vol.dataset.vol === 'match' && inp.value === '0' ? 'Off' : inp.value;
      set({ volume: { ...S().volume, [vol.dataset.vol!]: v } });
    }
  });
  el.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.matches('.vol input')) sfx.click();
    if (t.matches('.js-voice')) {
      set({ voiceName: (t as HTMLSelectElement).value });
      narrator.say('Spell: avalanche.');
    }
  });

  // Key binding capture
  const startBinding = (btn: HTMLElement) => {
    $$(el, '.js-bind.is-listening').forEach((b) => b.classList.remove('is-listening'));
    btn.classList.add('is-listening');
    btn.querySelector('span')!.textContent = 'Press a key…';
    const note = $(el, '.js-bind-note');
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      window.removeEventListener('keydown', onKey, true);
      btn.classList.remove('is-listening');
      const id = btn.dataset.key as keyof Settings['keys'];
      if (e.key === 'Escape') {
        showTab('controls', false);
        return;
      }
      if (/^[a-z]$/i.test(e.key) || RESERVED.includes(e.key)) {
        sfx.deny();
        note.textContent = `“${keyLabel(e.key)}” can’t be used: ${/^[a-z]$/i.test(e.key) ? 'letters are for spelling' : 'it’s already used'}.`;
        note.classList.add('is-bad');
        btn.querySelector('span')!.textContent = keyLabel(S().keys[id]);
        return;
      }
      const keys = { ...S().keys };
      // Swap if another action already uses this key
      const clash = (Object.keys(keys) as Array<keyof Settings['keys']>).find((k) => k !== id && keys[k] === e.key);
      if (clash) keys[clash] = keys[id];
      keys[id] = e.key;
      set({ keys });
      sfx.confirm();
      showTab('controls', false);
      if (clash) {
        const n = $(el, '.js-bind-note');
        n.textContent = `Swapped with “${clash}”.`;
      }
    };
    window.addEventListener('keydown', onKey, true);
    cleanupTab = () => window.removeEventListener('keydown', onKey, true);
  };

  // Voices can load after the panel opens
  window.speechSynthesis?.addEventListener?.('voiceschanged', () => {
    if (tab === 'audio' && el.isConnected) showTab('audio', false);
  });

  requestAnimationFrame(() => showTab(tab));
}
