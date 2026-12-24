import { h, $, $$, esc } from '../../core/dom';
import { DIFFICULTIES } from '../../data/difficulties';
import { BANK, looksLikeList, parseWordList, searchWords, type BankWord, type WordFilter } from '../../game/word-search';
import { openOverlay } from '../../ui/overlay';
import { icons } from '../../ui/icons';
import { device } from '../../ui/device';
import { sfx } from '../../audio/sfx';

/**
 * Word picker: choose exactly which words a practice record uses.
 *
 *   search + filters + every word (or: paste a list)  |  my words → Done
 *
 * Picks are kept here while it's open and handed over once, when it closes (Done, ×, Esc or the backdrop),
 * so tapping through hundreds of words never saves or redraws the Practice screen behind it.
 */

const LENGTHS: Array<[label: string, range: [number, number] | null]> = [
  ['Any', null],
  ['3–6', [3, 6]],
  ['7–9', [7, 9]],
  ['10–13', [10, 13]],
  ['14–19', [14, 19]],
  ['20+', [20, 99]],
];

const BY_WORD = new Map(BANK.map((b) => [b.word, b]));
const count = (n: number) => `${n} word${n === 1 ? '' : 's'}`;

interface Options {
  picked: string[];
  /** Called once, as the picker closes, with the words picked (in the order they were added). */
  onDone: (words: string[]) => void;
}

export function openWordPicker({ picked: start, onDone }: Options) {
  sfx.panel();
  let picked = new Set(start.filter((w) => BY_WORD.has(w)));
  const filter: WordFilter = { tiers: [], len: null };
  let shown: BankWord[] = BANK;
  /** The picks before the last change to many words at once (Undo goes back to them). */
  let before: Set<string> | null = null;

  const rowHTML = (b: BankWord) => `
    <button class="wp-w tier-${b.tier}" type="button" tabindex="-1" aria-pressed="false" data-word="${b.word}">
      <i></i>
      <span class="wp-w-text"><b>${b.word}</b><small>${b.definition ? esc(b.definition) : 'No definition saved'}</small></span>
      <kbd>Enter</kbd>
      <em><b>${DIFFICULTIES[b.tier].label}</b>${b.word.length}<span class="sr-only"> letters</span></em>
      <span class="wp-w-box">${icons.check}</span>
    </button>`;

  const el = h(`
  <section class="wp" role="dialog" aria-modal="true" aria-label="Choose words">
    <div class="wp-in">
      <div class="wp-main">
        <header class="wp-head">
          <span class="eyebrow">Practice words</span>
          <h2>Choose your words</h2>
        </header>
        <div class="wp-bar">
          <label class="wp-search">
            ${icons.search}
            <span class="sr-only">Search words</span>
            <input class="js-q" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Search by spelling or meaning" />
            <button class="wp-q-x" type="button" data-act="clear-search" aria-label="Clear search" hidden>${icons.x}</button>
          </label>
          <button class="wp-paste-btn" type="button" data-act="paste" aria-pressed="false" data-sfx>${icons.copy}<span>Paste a list</span></button>
        </div>

        <div class="wp-view js-list-view">
          <div class="wp-filters">
            <div class="wp-chips-row" role="group" aria-label="Word lists">
              <button class="wp-f" type="button" data-tier="-1" data-sfx><b>All</b></button>
              ${DIFFICULTIES.map((d, i) => `<button class="wp-f wp-f--tier tier-${i}" type="button" data-tier="${i}" data-sfx><i></i><b>${d.label}</b></button>`).join('')}
            </div>
            <div class="wp-chips-row" role="group" aria-label="Letters in the word">
              <small>Letters</small>
              ${LENGTHS.map(([l], i) => `<button class="wp-f" type="button" data-len="${i}" data-sfx><b>${l}</b></button>`).join('')}
            </div>
          </div>
          <div class="wp-count"><span class="js-shown" role="status"></span><button class="link-btn" type="button" data-act="all" data-sfx></button></div>
          <div class="wp-list" role="group" aria-label="Words">${BANK.map(rowHTML).join('')}</div>
          <div class="wp-none" hidden></div>
        </div>

        <div class="wp-view js-paste-view" hidden>
          <p class="wp-paste-tip">One word per line, or separated by commas or spaces. British and American spellings both work.</p>
          <textarea class="wp-paste-box" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Your list of words" placeholder="nuisance, abolish, agnostic"></textarea>
          <div class="wp-paste-res" role="status"></div>
          <div class="wp-paste-acts">
            <button class="btn btn--ghost" type="button" data-act="list" data-sfx>${icons.back} All words</button>
            <button class="btn btn--primary" type="button" data-act="add-pasted" data-sfx disabled></button>
          </div>
        </div>
      </div>

      <aside class="wp-tray" aria-label="My words">
        <header class="wp-tray-head"><b>My words</b><span class="wp-n js-n"></span><button class="link-btn" type="button" data-act="clear" data-sfx>Clear</button></header>
        <div class="wp-picks"></div>
        <p class="wp-empty">${icons.target}<span>Tap words to add them here, or paste a list.</span></p>
        <div class="wp-note" role="status" hidden><span></span><button class="link-btn" type="button" data-act="undo" data-sfx>${icons.undo} Undo</button></div>
        <button class="btn btn--primary btn--wide" type="button" data-act="done" data-sfx>${icons.check} Done</button>
      </aside>
    </div>
    <button class="icon-btn icon-btn--sm wp-x" type="button" data-act="done" data-sfx aria-label="Close" title="Close (Esc)">${icons.x}</button>
  </section>`);

  const input = $<HTMLInputElement>(el, '.js-q');
  const list = $(el, '.wp-list');
  const none = $(el, '.wp-none');
  const picks = $(el, '.wp-picks');
  const box = $<HTMLTextAreaElement>(el, '.wp-paste-box');
  const addPasted = $<HTMLButtonElement>(el, '[data-act="add-pasted"]');
  /** One row per word, made once and then only shown, hidden and reordered. */
  const rows = new Map($$<HTMLElement>(list, '.wp-w').map((r) => [r.dataset.word!, r]));

  // ---------- my words ----------
  const chipHTML = (word: string) =>
    `<button class="wp-chip tier-${BY_WORD.get(word)!.tier}" type="button" data-drop="${word}" aria-label="Remove ${word}" title="Remove"><i></i><b>${word}</b>${icons.x}</button>`;

  const markRow = (word: string) => {
    const on = picked.has(word);
    const r = rows.get(word)!;
    r.classList.toggle('is-on', on);
    r.setAttribute('aria-pressed', String(on));
  };

  const syncCounts = () => {
    const n = picked.size;
    $(el, '.js-n').textContent = String(n);
    $(el, '.wp-empty').hidden = n > 0;
    picks.hidden = !n;
    $(el, '[data-act="clear"]').hidden = !n;
    const left = shown.filter((b) => !picked.has(b.word)).length;
    const all = $(el, '[data-act="all"]');
    all.hidden = !shown.length;
    all.innerHTML = left ? `${icons.plus} Add ${left === shown.length ? `all ${left}` : `the other ${left}`}` : `${icons.x} Remove ${shown.length === 1 ? 'it' : `these ${shown.length}`}`;
  };

  const say = (text: string, undo = false) => {
    const n = $(el, '.wp-note');
    n.hidden = !text;
    $(n, 'span').textContent = text;
    $(n, 'button').hidden = !undo;
  };

  /** Add or remove one word. */
  const toggle = (word: string) => {
    const on = !picked.has(word);
    if (on) {
      sfx.click();
      picked.add(word);
      const chip = h(chipHTML(word));
      chip.classList.add('is-new');
      picks.prepend(chip); // the newest is always in view
      picks.scrollTop = 0;
    } else {
      sfx.back();
      picked.delete(word);
      $(picks, `[data-drop="${word}"]`)?.remove();
    }
    before = null;
    say('');
    markRow(word);
    syncCounts();
  };

  /** Replace all the picks at once. */
  const setPicked = (next: Set<string>) => {
    const changed = [...new Set([...picked, ...next])].filter((w) => picked.has(w) !== next.has(w));
    picked = next;
    changed.forEach(markRow);
    picks.innerHTML = [...picked].reverse().map(chipHTML).join('');
    picks.scrollTop = 0;
    syncCounts();
  };
  const change = (next: Set<string>, text: string) => {
    before = picked;
    setPicked(next);
    say(text, true);
  };

  // ---------- search + filters ----------
  const filtered = () => filter.tiers.length > 0 || !!filter.len;

  const render = () => {
    const q = input.value;
    shown = searchWords(q, filter);
    list.replaceChildren(...shown.map((b) => rows.get(b.word)!));
    list.scrollTop = 0;
    list.hidden = !shown.length;
    rows.forEach((r) => {
      r.tabIndex = -1;
      r.classList.remove('is-top');
    });
    const top = shown.length ? rows.get(shown[0].word)! : null;
    if (top) {
      top.tabIndex = 0;
      top.classList.toggle('is-top', !!q.trim());
    }
    $(el, '.wp-q-x').hidden = !q;
    $(el, '.js-shown').innerHTML = shown.length === BANK.length ? `<b>${BANK.length}</b> words` : `<b>${shown.length}</b> of ${BANK.length} words`;
    none.hidden = shown.length > 0;
    if (!shown.length) {
      const elsewhere = filtered() ? searchWords(q, { tiers: [], len: null }).length : 0;
      none.innerHTML = elsewhere && q.trim()
        ? `<b>Nothing here with these filters</b><p>${count(elsewhere)} ${elsewhere === 1 ? 'matches' : 'match'} in the other lists and lengths.</p><button class="btn" type="button" data-act="unfilter" data-sfx>Search all words</button>`
        : q.trim()
          ? `<b>No word matches “${esc(q.trim().slice(0, 40))}”</b><p>Only words from the game’s own lists can be practiced.</p>`
          : `<b>No words here</b><p>No word in ${filter.tiers.length === 1 ? 'this list has' : 'these lists has'} that many letters.</p><button class="btn" type="button" data-act="unfilter" data-sfx>Show all words</button>`;
    }
    $$<HTMLElement>(el, '[data-tier]').forEach((b) => {
      const t = Number(b.dataset.tier);
      const on = t < 0 ? !filter.tiers.length : filter.tiers.includes(t);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $$<HTMLElement>(el, '[data-len]').forEach((b) => {
      const on = LENGTHS[Number(b.dataset.len)][1] === filter.len;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    syncCounts();
  };

  // ---------- paste a list ----------
  const readPasted = () => {
    const { found, missing } = parseWordList(box.value);
    return { found, missing, fresh: found.filter((w) => !picked.has(w)) };
  };
  const syncPaste = () => {
    const { found, missing, fresh } = readPasted();
    const had = found.length - fresh.length;
    const more = missing.length - 12;
    $(el, '.wp-paste-res').innerHTML = [
      found.length ? `<span class="is-ok">${icons.check}<span><b>${count(found.length)}</b> found${had ? `, ${had === found.length ? 'already in your words' : `${had} already in your words`}` : ''}</span></span>` : '',
      missing.length
        ? `<span class="is-missing">${icons.info}<span><b>${missing.length}</b> not in the game’s lists: ${missing
            .slice(0, 12)
            .map((w) => esc(w.length > 40 ? `${w.slice(0, 40)}…` : w))
            .join(', ')}${more > 0 ? `, and ${more} more` : ''}</span></span>`
        : '',
    ].join('');
    addPasted.disabled = !fresh.length;
    addPasted.innerHTML = `${icons.plus} ${fresh.length ? `Add ${count(fresh.length)}` : 'Add words'}`;
  };
  const showPaste = (on: boolean, text?: string) => {
    $(el, '.js-paste-view').hidden = !on;
    $(el, '.js-list-view').hidden = on;
    const b = $(el, '[data-act="paste"]');
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
    if (!on) return;
    if (text !== undefined) box.value = text;
    syncPaste();
    // a list that came in ready to add: Enter adds it
    if (text !== undefined && !addPasted.disabled) addPasted.focus();
    else box.focus();
  };

  // ---------- actions ----------
  const actions: Record<string, () => void> = {
    done: () => {
      sfx.confirm();
      panel.close();
    },
    paste: () => {
      sfx.click();
      showPaste($(el, '.js-paste-view').hidden);
    },
    list: () => {
      sfx.back();
      showPaste(false);
    },
    'add-pasted': () => {
      const { fresh } = readPasted();
      if (!fresh.length) return;
      sfx.confirm();
      change(new Set([...picked, ...fresh]), `Added ${count(fresh.length)}.`);
      box.value = '';
      showPaste(false);
    },
    'clear-search': () => {
      sfx.back();
      input.value = '';
      render();
      input.focus();
    },
    unfilter: () => {
      sfx.click();
      filter.tiers = [];
      filter.len = null;
      render();
    },
    all: () => {
      const words = shown.map((b) => b.word);
      const fresh = words.filter((w) => !picked.has(w));
      if (fresh.length) {
        sfx.confirm();
        change(new Set([...picked, ...fresh]), `Added ${count(fresh.length)}.`);
      } else {
        sfx.back();
        change(new Set([...picked].filter((w) => !words.includes(w))), `Removed ${count(words.length)}.`);
      }
    },
    clear: () => {
      sfx.back();
      change(new Set(), `Removed ${count(picked.size)}.`);
    },
    undo: () => {
      if (!before) return;
      sfx.click();
      setPicked(before);
      before = null;
      say('');
    },
  };

  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    const act = t.closest<HTMLElement>('[data-act]');
    if (act) {
      e.preventDefault(); // the clear button sits inside the search box's label
      actions[act.dataset.act!]();
      return;
    }
    const row = t.closest<HTMLElement>('.wp-w');
    if (row) {
      toggle(row.dataset.word!);
      return;
    }
    const drop = t.closest<HTMLElement>('[data-drop]');
    if (drop) {
      const next = (drop.nextElementSibling ?? drop.previousElementSibling) as HTMLElement | null;
      const keyboard = drop.matches(':focus-visible');
      toggle(drop.dataset.drop!);
      if (keyboard) (next ?? input).focus();
      return;
    }
    const tier = t.closest<HTMLElement>('[data-tier]');
    if (tier) {
      sfx.click();
      const i = Number(tier.dataset.tier);
      filter.tiers = i < 0 ? [] : filter.tiers.includes(i) ? filter.tiers.filter((x) => x !== i) : [...filter.tiers, i];
      if (filter.tiers.length === DIFFICULTIES.length) filter.tiers = [];
      render();
      return;
    }
    const len = t.closest<HTMLElement>('[data-len]');
    if (len) {
      sfx.click();
      filter.len = LENGTHS[Number(len.dataset.len)][1];
      render();
    }
  });

  input.addEventListener('input', () => {
    if ($(el, '.js-list-view').hidden) showPaste(false);
    render();
  });
  // the "Enter" tag on the best match only shows while Enter would add it
  input.addEventListener('focus', () => list.classList.add('is-typing'));
  input.addEventListener('blur', () => list.classList.remove('is-typing'));
  box.addEventListener('input', syncPaste);

  /** Enter in the search box adds the best match, ready for the next word to be typed over it. */
  const addTop = () => {
    const q = input.value;
    if (!q.trim()) return;
    if (looksLikeList(q)) {
      input.value = '';
      render();
      showPaste(true, q);
      return;
    }
    const top = shown[0]?.word;
    if (!top || picked.has(top)) {
      sfx.deny();
      if (top) say(`“${top}” is already in your words.`);
    } else toggle(top);
    input.select();
  };

  /** Arrow keys move through the grid of words. */
  const moveFocus = (from: HTMLElement, key: string) => {
    const cols = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[key];
    if (!step) return false;
    const i = shown.findIndex((b) => b.word === from.dataset.word) + step;
    if (i < 0) input.focus();
    else if (i < shown.length) {
      const next = rows.get(shown[i].word)!;
      from.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    }
    return true;
  };

  el.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (e.key === 'Escape') {
      // step back first: out of the pasted list, then out of the search; the next Esc closes
      const pasting = !$(el, '.js-paste-view').hidden;
      if (!pasting && !(t === input && input.value)) return;
      e.preventDefault();
      e.stopPropagation();
      actions[pasting ? 'list' : 'clear-search']();
      if (pasting && !device.touch) input.focus();
    } else if (t === input) {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        addTop();
      } else if (e.key === 'ArrowDown' && shown.length) {
        e.preventDefault();
        rows.get(shown[0].word)!.focus();
      }
    } else if (t === box) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        actions['add-pasted']();
      }
    } else if (t.matches('.wp-w') && moveFocus(t, e.key)) {
      e.preventDefault();
    } else if (/^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !$(el, '.js-list-view').hidden) {
      input.focus(); // typing anywhere goes to the search box
    }
  });

  /** Pasting a list anywhere in the picker opens it as a list; a single word just goes in the search box. */
  const onPaste = (e: ClipboardEvent) => {
    if (e.target === box) return;
    const text = e.clipboardData?.getData('text') ?? '';
    if (!text.trim()) return;
    if (looksLikeList(text)) {
      e.preventDefault();
      showPaste(true, text);
    } else if (e.target !== input) {
      e.preventDefault();
      showPaste(false);
      input.value = text.trim();
      render();
      input.focus();
    }
  };
  document.addEventListener('paste', onPaste);

  setPicked(picked);
  picked.forEach(markRow);
  render();
  const panel = openOverlay(el, {
    className: 'overlay--center',
    onClosing: () => {
      document.removeEventListener('paste', onPaste);
      onDone([...picked]);
    },
  });
  // on a touch screen, focusing the search would bring up the phone's keyboard over the list
  requestAnimationFrame(() => (device.touch ? $<HTMLElement>(el, '[data-act="done"]') : input).focus());
}
