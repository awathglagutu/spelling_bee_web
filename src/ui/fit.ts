import { esc } from '../core/dom';

/**
 * Long names (e.g. "Nene & Silky8") are split into at most two balanced lines.
 * The CSS then sizes the text to the card's width using --ch (longest line
 * length in characters) and container query units, so the name always fits,
 * including while a card is widening.
 */
export function nameLines(name: string, maxLines = 2): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1 || maxLines === 1) return [name.trim()];
  let best = [name.trim()];
  let bestLen = name.length;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const len = Math.max(a.length, b.length);
    if (len < bestLen) {
      best = [a, b];
      bestLen = len;
    }
  }
  return best;
}

/** HTML for a fitted name: <span class="fit-name" style="--ch:N"><span>line</span>…</span> */
export function fitNameHTML(name: string, className = 'fit-name', maxLines = 2) {
  const lines = nameLines(name, maxLines);
  const ch = Math.max(4, ...lines.map((l) => l.length));
  return `<span class="${className}" style="--ch:${ch};--lines:${lines.length}">${lines.map((l) => `<span>${esc(l)}</span>`).join('')}</span>`;
}
