/**
 * Placeholder character portraits, drawn as monochrome ink-style SVG busts so
 * the UI has something that matches the sketches until the real art is ready.
 * Replace by setting `art` on a character in data/characters.ts.
 */

export interface PortraitSpec {
  hair: 'long' | 'short' | 'medium' | 'hood' | 'spiky';
  /** How far the fringe falls over the face, in px (viewBox units). */
  bangs: number;
  /** Where the side locks end (y). */
  side: number;
  eyes: 'hidden' | 'open' | 'glasses';
  braid?: boolean;
  ahoge?: boolean;
  ponytail?: boolean;
  scarf?: boolean;
}

const JITTER = [0.72, 1, 0.82, 1.12, 0.62, 0.98, 0.78, 1.05, 0.66];

export function portraitSVG(spec: PortraitSpec, opts: { locked?: boolean; className?: string } = {}) {
  const ink = opts.locked ? '#34343c' : '#0b0b0e';
  const paper = opts.locked ? '#1d1d22' : '#ececf0';
  const p = (d: string, fill = paper, sw = 2.2) =>
    `<path d="${d}" fill="${fill}" stroke="${ink}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const line = (d: string, sw = 1.6, color = ink) =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>`;

  const out: string[] = [];

  // Hair behind the head
  if (spec.hair === 'long' || spec.hair === 'medium') {
    const end = spec.hair === 'long' ? 300 : spec.side + 12;
    out.push(p(`M62 110 C44 170 40 ${end - 60} 34 ${end} L166 ${end} C160 ${end - 60} 156 170 138 110 Z`));
    for (let i = 0; i < 6; i++) {
      const x = 46 + i * 22;
      out.push(line(`M${x + 6} 150 C${x} 200 ${x + 2} ${end - 40} ${x - 2} ${end - 6}`, 1.1));
    }
  }
  if (spec.ponytail) {
    out.push(p('M132 92 C178 96 186 168 162 228 C160 182 152 136 126 116 Z'));
    out.push(line('M146 120 C160 150 162 180 160 214', 1.1));
  }
  if (spec.hair === 'hood') {
    out.push(p('M40 300 L42 176 C36 92 68 46 100 46 C132 46 164 92 158 176 L160 300 Z'));
    out.push(p('M62 186 C56 112 76 74 100 74 C124 74 144 112 138 186 Z', '#151519'));
  }

  // Body, neck, collar
  out.push(p('M8 300 C16 256 50 232 80 222 L120 222 C150 232 184 256 192 300 Z'));
  out.push(line('M80 222 L100 260 L120 222'));
  out.push(line('M100 260 L100 300', 1.4));
  out.push(line('M58 250 C64 268 66 284 64 300', 1.2));
  out.push(line('M142 250 C136 268 134 284 136 300', 1.2));
  out.push(p('M88 184 L88 218 C96 224 104 224 112 218 L112 184 Z'));

  if (spec.scarf) {
    out.push(p('M70 204 C88 222 112 222 130 204 L136 232 C114 250 86 250 64 232 Z'));
    out.push(p('M118 236 L138 296 L122 300 L108 244 Z'));
    out.push(line('M76 226 C92 236 108 236 124 226', 1.1));
  }

  // Face
  out.push(p('M66 122 C66 84 134 84 134 122 C134 160 116 192 100 198 C84 192 66 160 66 122 Z'));

  // Eyes
  if (spec.eyes !== 'hidden') {
    out.push(p('M77 143 Q86 134 95 143 Q86 147 77 143 Z', ink, 1.4));
    out.push(p('M105 143 Q114 134 123 143 Q114 147 105 143 Z', ink, 1.4));
    out.push(`<circle cx="88" cy="141" r="1.6" fill="${paper}"/><circle cx="116" cy="141" r="1.6" fill="${paper}"/>`);
    out.push(line('M96 177 L104 177', 1.6));
  } else {
    out.push(line('M95 179 L105 178', 1.4));
  }
  if (spec.eyes === 'glasses') {
    out.push(`<rect x="72" y="132" width="26" height="17" rx="3" fill="none" stroke="${ink}" stroke-width="3"/>`);
    out.push(`<rect x="102" y="132" width="26" height="17" rx="3" fill="none" stroke="${ink}" stroke-width="3"/>`);
    out.push(line('M98 139 L102 139', 2.6));
  }

  // Spiky crown sits behind the fringe
  if (spec.hair === 'spiky') {
    const pts: string[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * (1.05 + (i / 12) * 0.9);
      const r = i % 2 ? 62 : 46;
      pts.push(`${(100 + Math.cos(a) * r).toFixed(1)} ${(118 + Math.sin(a) * r).toFixed(1)}`);
    }
    out.push(p(`M${pts.join(' L')} Z`));
  }

  // Cap + fringe (drawn over the top of the face): curved strands that sweep slightly
  {
    const N = 7;
    const left = 62;
    const right = 138;
    const step = (right - left) / N;
    const yv = 100 + spec.bangs * 0.18;
    let d = `M${left} 138 C50 62 150 62 ${right} 138 L${right} ${yv.toFixed(1)}`;
    const tips: Array<[number, number]> = [];
    for (let k = 0; k < N; k++) {
      const xt = right - (k + 0.55) * step;
      const yt = 98 + spec.bangs * JITTER[k % JITTER.length];
      const xv = right - (k + 1) * step;
      const depth = yt - yv;
      d += ` Q${(xt + step * 0.55).toFixed(1)} ${(yv + depth * 0.55).toFixed(1)} ${xt.toFixed(1)} ${yt.toFixed(1)}`;
      d += ` Q${(xt + step * 0.05).toFixed(1)} ${(yv + depth * 0.45).toFixed(1)} ${xv.toFixed(1)} ${yv.toFixed(1)}`;
      tips.push([xt, yt]);
    }
    d += ' Z';
    out.push(p(d));
    tips.forEach(([xt, yt], k) => {
      if (k < 2 || k > 4) return;
      out.push(line(`M${(xt + 3).toFixed(1)} ${(yt - 8).toFixed(1)} Q${(xt + 8).toFixed(1)} ${((yt + 92) / 2).toFixed(1)} ${(xt + 10).toFixed(1)} 94`, 1));
    });
  }

  // Side locks
  if (spec.hair !== 'hood') {
    const s = spec.side;
    out.push(p(`M66 110 L56 150 L50 ${s} L62 ${s - 26} L66 ${s - 6} L72 150 Z`));
    out.push(p(`M134 110 L144 150 L150 ${s} L138 ${s - 26} L134 ${s - 6} L128 150 Z`));
  } else {
    out.push(line('M60 190 C70 240 88 270 100 300', 1.2));
    out.push(line('M140 190 C130 240 112 270 100 300', 1.2));
  }

  if (spec.braid) {
    for (let i = 0; i < 6; i++) {
      out.push(`<ellipse cx="${58 - i}" cy="${158 + i * 17}" rx="9" ry="11" fill="${paper}" stroke="${ink}" stroke-width="2"/>`);
    }
  }
  if (spec.ahoge) out.push(p('M100 66 C90 42 112 38 120 26 C114 46 108 52 106 66 Z'));
  if (spec.ponytail) out.push(p('M126 90 L140 80 L138 98 L152 104 L134 106 Z', ink, 1.4));

  return `<svg class="${opts.className ?? 'portrait'}" viewBox="0 0 200 300" preserveAspectRatio="xMidYMin slice" aria-hidden="true">${out.join('')}</svg>`;
}

/** Character art: the real image if one is set, otherwise the placeholder portrait. */
export function characterArt(c: { art?: string; portrait: PortraitSpec; locked?: boolean }, className = 'portrait') {
  if (c.art) return `<img class="${className}" src="${c.art}" alt="" draggable="false">`;
  return portraitSVG(c.portrait, { locked: c.locked, className });
}
