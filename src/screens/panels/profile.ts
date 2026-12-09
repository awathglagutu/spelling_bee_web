import { h, $, esc } from '../../core/dom';
import { store } from '../../core/store';
import { characterById, CHARACTERS } from '../../data/characters';
import { DIFFICULTIES } from '../../data/difficulties';
import { ACHIEVEMENTS } from '../../game/achievements';
import { openOverlay } from '../../ui/overlay';
import { artHTML } from '../../ui/art';
import { fitNameHTML } from '../../ui/fit';
import { icons } from '../../ui/icons';
import { sfx } from '../../audio/sfx';

const MAX_NAME = 16;

/** Player level grows with words spelled (each level needs a few more). */
export function playerLevel(words: number) {
  let lv = 1;
  let need = 10;
  let left = words;
  while (left >= need) {
    left -= need;
    lv++;
    need = Math.round(need * 1.25);
  }
  return { lv, into: left, need };
}

function fmtTime(sec: number) {
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const ring = (value: number, label: string) => {
  const v = Math.max(0, Math.min(1, value));
  const C = 2 * Math.PI * 22;
  return `<svg class="ring" viewBox="0 0 52 52" aria-hidden="true">
    <circle cx="26" cy="26" r="22" class="ring-bg"/>
    <circle cx="26" cy="26" r="22" class="ring-fg" style="stroke-dasharray:${C};--off:${C * (1 - v)};--full:${C}"/>
    <text x="26" y="30" text-anchor="middle">${label}</text></svg>`;
};

/** Player profile: level, stats, achievements, recent matches, and the name. */
export function openProfilePanel() {
  sfx.panel();
  const el = h(`<div class="profile" role="dialog" aria-label="Profile"></div>`);
  const modal = openOverlay(el, { className: 'overlay--center' });
  let editing = false;

  const render = () => {
    const p = store.get();
    const s = p.stats;
    const c = characterById(p.characterId);
    const lvl = playerLevel(s.wordsCorrect);
    const attempts = s.wordsCorrect + s.wordsMissed;
    const unlocked = ACHIEVEMENTS.filter((a) => s.achievements[a.id]).length;
    const bestMax = Math.max(1, ...DIFFICULTIES.map((d) => p.best[d.id] ?? 0));

    el.innerHTML = `
    <aside class="pf-card">
      <div class="pf-art">${artHTML(c, 'select')}</div>
      <div class="pf-card-body">
        <span class="pf-level"><b>LV ${lvl.lv}</b><span class="pf-xp"><i style="--p:${lvl.into / lvl.need}"></i></span><small>${lvl.into}/${lvl.need} words</small></span>
        ${
          editing
            ? `<form class="pf-name-form js-name-form" autocomplete="off">
                <input class="pf-name-input js-name-input" maxlength="${MAX_NAME}" value="${esc(p.name)}" spellcheck="false" aria-label="Name" />
                <div class="pf-name-actions">
                  <button type="submit" class="sq-btn sq-btn--ok" data-sfx aria-label="Save name">${icons.check}</button>
                  <button type="button" class="sq-btn sq-btn--cancel js-name-cancel" data-sfx aria-label="Cancel">${icons.x}</button>
                </div>
                <small class="pf-name-hint js-name-hint">Shown to other players in multiplayer.</small>
              </form>`
            : `<div class="pf-name">${fitNameHTML(p.name, 'fit-name pf-name-text')}
                <button class="pf-edit js-edit" data-sfx aria-label="Change name">${icons.edit} Edit</button></div>`
        }
        <span class="pf-playing">Playing as <b>${esc(c.name)}</b></span>
      </div>
    </aside>

    <div class="pf-main">
      <header class="pf-head">
        <div><span class="eyebrow">Profile</span><h2>Stats & achievements</h2></div>
        <button class="icon-btn icon-btn--sm js-close" data-sfx aria-label="Close">${icons.x}</button>
      </header>

      <div class="pf-tiles">
        <div class="pf-tile"><small>Matches</small><b>${s.matches}</b></div>
        <div class="pf-tile pf-tile--ring">${ring(s.matches ? s.wins / s.matches : 0, s.matches ? `${Math.round((s.wins / s.matches) * 100)}%` : '–')}<span><small>Win rate</small><b>${s.wins} <em>wins</em></b></span></div>
        <div class="pf-tile"><small>Words spelled</small><b>${s.wordsCorrect.toLocaleString()}</b></div>
        <div class="pf-tile pf-tile--ring">${ring(attempts ? s.wordsCorrect / attempts : 0, attempts ? `${Math.round((s.wordsCorrect / attempts) * 100)}%` : '–')}<span><small>Accuracy</small><b>${s.wordsMissed} <em>missed</em></b></span></div>
        <div class="pf-tile"><small>Best streak</small><b>${s.bestStreak}</b></div>
        <div class="pf-tile"><small>Time played</small><b>${fmtTime(s.playSeconds)}</b></div>
      </div>

      <section class="pf-section">
        <h3>Best solo run by difficulty <small>words spelled in one match</small></h3>
        <div class="pf-best">
          ${DIFFICULTIES.map((d, i) => {
            const v = p.best[d.id] ?? 0;
            return `<div class="pf-best-row"><span class="pf-best-label tier-${i}">${d.label}</span><span class="pf-best-track"><i class="tier-${i}" style="--w:${v / bestMax}"></i></span><b>${v || '–'}</b></div>`;
          }).join('')}
        </div>
        ${s.longestWord ? `<p class="pf-note">Longest word spelled: <b>${esc(s.longestWord)}</b> (${s.longestWord.length} letters)</p>` : ''}
      </section>

      <section class="pf-section">
        <h3>Achievements <small>${unlocked} of ${ACHIEVEMENTS.length} unlocked</small></h3>
        <div class="pf-ach">
          ${ACHIEVEMENTS.map((a) => {
            const got = s.achievements[a.id];
            const prog = a.goal && a.progress ? Math.min(1, a.progress(s) / a.goal) : got ? 1 : 0;
            return `<div class="ach ${got ? 'is-got' : ''}">
              <span class="ach-ico"><i></i></span>
              <span class="ach-text"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small>
                ${
                  got
                    ? `<em>Unlocked ${ago(got)}</em>`
                    : a.goal && a.goal > 1
                      ? `<span class="ach-prog"><i style="--p:${prog}"></i></span><em>${Math.min(a.goal, Math.floor(a.progress!(s)))} / ${a.goal}</em>`
                      : '<em>Locked</em>'
                }
              </span>
            </div>`;
          }).join('')}
        </div>
      </section>

      <section class="pf-section">
        <h3>Recent matches</h3>
        ${
          s.history.length
            ? `<div class="pf-history">${s.history
                .slice(0, 8)
                .map((m) => {
                  const ch = CHARACTERS.find((x) => x.id === m.characterId);
                  const d = DIFFICULTIES.find((x) => x.id === m.difficulty)!;
                  return `<div class="pf-match is-${m.result}">
                    <span class="pf-match-res">${m.result === 'win' ? 'WIN' : 'OUT'}</span>
                    <span class="pf-match-place">#${m.place}<em>/${m.players}</em></span>
                    <span class="pf-match-info"><b>${esc(ch?.name ?? m.characterId)}</b><small>${m.mode === 'solo' ? 'Solo' : 'Multiplayer'} · ${d.label}</small></span>
                    <span class="pf-match-words"><b>${m.words}</b><small>words</small></span>
                    <span class="pf-match-when">${ago(m.date)}</span>
                  </div>`;
                })
                .join('')}</div>`
            : `<p class="pf-empty">No matches yet. Your results will show up here.</p>`
        }
      </section>
    </div>`;

    if (editing) {
      const inp = $<HTMLInputElement>(el, '.js-name-input');
      requestAnimationFrame(() => {
        inp.focus();
        inp.select();
      });
    }
  };
  render();

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t.closest('.js-close')) {
      sfx.back();
      modal.close();
    } else if (t.closest('.js-edit')) {
      sfx.click();
      editing = true;
      render();
    } else if (t.closest('.js-name-cancel')) {
      sfx.back();
      editing = false;
      render();
    }
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $<HTMLInputElement>(el, '.js-name-input');
    const name = inp.value.trim().replace(/\s+/g, ' ');
    if (!name) {
      sfx.deny();
      const form = $(el, '.js-name-form');
      form.classList.remove('has-error');
      void form.offsetWidth;
      form.classList.add('has-error');
      $(el, '.js-name-hint').textContent = 'Name can’t be empty.';
      return;
    }
    store.set({ name });
    sfx.confirm();
    editing = false;
    render();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editing) {
      e.stopPropagation();
      editing = false;
      render();
    }
  });
}
