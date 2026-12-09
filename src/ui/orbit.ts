import type { RingStyle } from '../data/character-schema';

/**
 * The slowly turning ring around the Play button, plus four spokes.
 * Each character picks a ring style (characters.json → ambience.ring).
 * Layers rotate independently in CSS (menu.css → .orbit).
 */

const R = 170; // outer ring radius (px)
const RI = 146; // inner ring radius
const f = (n: number) => n.toFixed(2);
const pt = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)] as const;
};
const line = (deg: number, r1: number, r2: number, attrs = '') => {
  const [x1, y1] = pt(deg, r1);
  const [x2, y2] = pt(deg, r2);
  return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" ${attrs}/>`;
};
const arc = (from: number, to: number, r: number, attrs = '') => {
  const [x1, y1] = pt(from, r);
  const [x2, y2] = pt(to, r);
  const large = to - from > 180 ? 1 : 0;
  return `<path d="M${f(x1)} ${f(y1)} A${r} ${r} 0 ${large} 1 ${f(x2)} ${f(y2)}" fill="none" ${attrs}/>`;
};
const diamond = (deg: number, r: number, s: number) => {
  const [x, y] = pt(deg, r);
  return `<path class="o-mark" d="M${f(x)} ${f(y - s)} L${f(x + s * 0.75)} ${f(y)} L${f(x)} ${f(y + s)} L${f(x - s * 0.75)} ${f(y)}Z" transform="rotate(${deg} ${f(x)} ${f(y)})"/>`;
};
const heart = (deg: number, r: number, s: number) => {
  const [x, y] = pt(deg, r);
  const k = s / 24;
  return `<path class="o-mark" transform="translate(${f(x)} ${f(y)}) rotate(${deg}) scale(${k}) translate(-12 -12)" d="M12 21 C5 16 1 12 2.5 7.5 C4 3 10 3 12 7.5 C14 3 20 3 21.5 7.5 C23 12 19 16 12 21Z"/>`;
};
const svg = (body: string) => `<svg viewBox="-300 -300 600 600" aria-hidden="true">${body}</svg>`;

function outer(style: RingStyle): string {
  let s = '';
  switch (style) {
    case 'ticks':
      s += `<circle r="${R}" class="o-line"/>`;
      for (let i = 0; i < 72; i++) s += line(i * 5, R + 4, i % 6 ? R + 9 : R + 16, `class="o-tick${i % 6 ? '' : ' is-major'}"`);
      s += arc(-22, 24, R, 'class="o-hi"');
      s += [30, 150, 270].map((d) => diamond(d, R, 6)).join('');
      break;
    case 'digital':
      s += `<circle r="${R}" class="o-line o-line--faint"/>`;
      for (let i = 0; i < 64; i++) {
        const deg = i * 5.625;
        if ((deg > 80 && deg < 100) || (deg > 200 && deg < 226)) continue; // breaks between segments
        s += line(deg, R + 5, R + 13, `class="o-seg flk" style="--dl:${(-Math.random() * 3).toFixed(2)}s"`);
      }
      s += arc(100, 200, R - 8, 'class="o-hi o-hi--thin"');
      s += [90, 213].map((d) => diamond(d, R + 9, 5)).join('');
      break;
    case 'hearts':
      s += `<circle r="${R}" class="o-line"/>`;
      for (let i = 0; i < 48; i++) {
        if (i === 0 || i === 16 || i === 32) continue;
        const [x, y] = pt(i * 7.5, R + 8);
        s += `<circle cx="${f(x)}" cy="${f(y)}" r="1.3" class="o-dot"/>`;
      }
      s += heart(0, R, 16);
      s += [120, 240].map((d) => diamond(d, R, 5)).join('');
      break;
    case 'clock':
      s += `<circle r="${R}" class="o-line"/>`;
      for (let i = 0; i < 60; i++) s += line(i * 6, i % 5 ? R + 4 : R + 2, i % 5 ? R + 9 : R + 18, `class="o-tick${i % 5 ? '' : ' is-major'}"`);
      s += [0, 90, 180, 270].map((d) => diamond(d, R - 10, 3.5)).join('');
      break;
    case 'notched':
      for (let i = 0; i < 3; i++) {
        const a = i * 120 + 30;
        s += arc(a + 9, a + 111, R, 'class="o-line o-line--blade"');
        s += line(a + 9, R - 7, R + 7, 'class="o-notch"');
        s += line(a + 111, R - 7, R + 7, 'class="o-notch"');
        const [x, y] = pt(a, R + 12);
        s += `<path class="o-mark" d="M0 -7 L5 4 L-5 4Z" transform="translate(${f(x)} ${f(y)}) rotate(${a + 180})"/>`;
      }
      for (let i = 0; i < 36; i++) if (i % 4) s += line(i * 10 + 30, R + 4, R + 8, 'class="o-tick"');
      break;
  }
  return svg(s);
}

function inner(style: RingStyle): string {
  let s = '';
  switch (style) {
    case 'ticks':
      s += `<circle r="${RI}" class="o-line o-dash"/>`;
      s += [90, 270].map((d) => {
        const [x, y] = pt(d, RI);
        return `<circle cx="${f(x)}" cy="${f(y)}" r="2.4" class="o-mark"/>`;
      }).join('');
      break;
    case 'digital':
      s += `<circle r="${RI}" class="o-line o-dash o-dash--code"/>`;
      break;
    case 'hearts':
      s += `<circle r="${RI}" class="o-line o-dots"/>`;
      break;
    case 'clock':
      s += `<circle r="${RI}" class="o-line o-dash o-dash--fine"/>`;
      for (let i = 0; i < 12; i++) {
        const [x, y] = pt(i * 30, RI - 10);
        s += `<circle cx="${f(x)}" cy="${f(y)}" r="${i % 3 ? 1.1 : 2}" class="o-dot"/>`;
      }
      break;
    case 'notched':
      s += `<circle r="${RI}" class="o-line o-line--faint"/>`;
      for (let i = 0; i < 6; i++) s += line(i * 60, RI - 6, RI + 6, 'class="o-notch"');
      break;
  }
  return svg(s);
}

function spokes(): string {
  const grad = `<defs><radialGradient id="o-spoke" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="300">
      <stop offset="0.6" stop-color="currentColor" stop-opacity="0"/>
      <stop offset="0.7" stop-color="currentColor" stop-opacity=".75"/>
      <stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>`;
  return svg(grad + [0, 90, 180, 270].map((d) => line(d, 184, 300, 'class="o-spoke"') + diamond(d, 196, 3)).join(''));
}

function hand(): string {
  return svg(`${line(0, R - 18, R + 20, 'class="o-hand"')}<path class="o-mark" d="M0 ${-(R + 26)} L5 ${-(R + 16)} L-5 ${-(R + 16)}Z"/>`);
}

/** Markup for the ring around Play. Empty for 'none'. */
export function orbitHTML(style: RingStyle): string {
  if (style === 'none') return '';
  return `
    <span class="orbit-l orbit-spokes">${spokes()}</span>
    <span class="orbit-l orbit-outer">${outer(style)}</span>
    <span class="orbit-l orbit-inner">${inner(style)}</span>
    ${style === 'clock' ? `<span class="orbit-l orbit-hand">${hand()}</span>` : ''}`;
}
