/**
 * Character studio — a development tool for lining up character images and
 * editing each character's theme. Open /studio.html while `npm run dev` runs.
 *
 * The previews use the same drawing code (ui/art.ts) and the same framing
 * maths as the game, so what you see here is what the game shows.
 */
import '../styles/tokens.css';
import '../styles/components.css';
import '../styles/ambience.css';
import './studio.css';
import { h, $, $$, esc } from '../core/dom';
import { artHTML } from '../ui/art';
import { bindArtVideos } from '../ui/video';
import { icons } from '../ui/icons';
import {
  normalizeCharacter,
  applyAccent,
  DEFAULT_FRAMES,
  FRAME_NAMES,
  FRAME_LABELS,
  PARTICLE_LABELS,
  LIGHT_LABELS,
  RING_LABELS,
  MOMENT_LABELS,
  type Ambience,
  type Character,
  type FrameName,
  type Framing,
} from '../data/character-schema';
import { PRESET_NAMES, themeTrack } from '../audio/presets';
import { EFFECTS, EFFECT_IDS, effectPower, type EffectId } from '../game/abilities';
import { unlock } from '../audio/engine';
import { music } from '../audio/music';
import { AmbienceEngine } from '../ui/ambience';
import { orbitHTML } from '../ui/orbit';

// ---------- ambience controls ----------
type AmbNumber = 'density' | 'glow' | 'rays' | 'tint';
function ambRange(k: AmbNumber, label: string, min: number, max: number) {
  return `<label class="st-range"><span>${label}</span><input type="range" class="js-amb" data-k="${k}" min="${min}" max="${max}" step="0.05" /><b class="js-amb-v" data-k="${k}"></b></label>`;
}

// ---------- preview frames (same proportions and slant as in the game) ----------
interface PreviewDef {
  w: number;
  h: number;
  skew: number;
  inset: string;
  label: string;
  state?: 'dim' | 'bright' | 'active';
  plate?: boolean;
}
const PREVIEWS: Record<FrameName, PreviewDef[]> = {
  menu: [{ w: 214, h: 376, skew: -8, inset: '-12%', label: 'Main menu · hover to see the details-window animation' }],
  select: [
    { w: 132, h: 330, skew: -8, inset: '-20%', label: 'Normal', state: 'dim', plate: true },
    { w: 198, h: 330, skew: -8, inset: '-20%', label: 'Hovered / selected', state: 'bright', plate: true },
  ],
  match: [
    { w: 146, h: 194, skew: -8, inset: '-18%', label: 'Waiting', state: 'dim', plate: true },
    { w: 228, h: 194, skew: -8, inset: '-18%', label: 'Their turn', state: 'active', plate: true },
  ],
  avatar: [{ w: 96, h: 96, skew: -12, inset: '-25%', label: 'Top-left of the main menu' }],
};

const LIMITS = {
  x: { min: -150, max: 150, step: 0.1 },
  y: { min: -250, max: 150, step: 0.1 },
  scale: { min: 0.1, max: 8, step: 0.01 },
};

// ---------- state ----------
let chars: Character[] = [];
let savedJSON = '';
let cur = 0;
let frame: FrameName = 'menu';
let files: { images: string[]; audio: string[]; videos: string[] } = { images: [], audio: [], videos: [] };
/** Keep the main-menu preview's animation playing (otherwise it plays while you hover it, like the game's details window). */
let pvVideo = false;
const bust: Record<string, string> = {};
const history: string[] = [];
let lastEdit = 0;

const char = () => chars[cur];
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const snapshotJSON = () => JSON.stringify({ characters: chars }, null, 2);

/** Remember the state before an edit so Ctrl+Z can bring it back. */
function beginEdit() {
  const now = performance.now();
  if (now - lastEdit > 600) {
    const s = JSON.stringify(chars);
    if (history[history.length - 1] !== s) history.push(s);
    if (history.length > 80) history.shift();
  }
  lastEdit = now;
}
function undo() {
  const prev = history.pop();
  if (!prev) return toast('Nothing to undo');
  chars = JSON.parse(prev);
  cur = Math.min(cur, chars.length - 1);
  renderAll();
  toast('Undone');
}

// ---------- layout ----------
const app = document.getElementById('studio')!;
app.append(
  h(`
<div class="st">
  <header class="st-top">
    <div class="st-brand">
      <span class="st-logo"></span>
      <div><b>Character Studio</b><small>Saves to src/data/characters.json · files go in public/characters/&lt;id&gt;/</small></div>
    </div>
    <div class="st-top-right">
      <span class="st-status js-status"></span>
      <a class="btn btn--ghost" href="/" target="_blank" rel="noopener">Open game</a>
      <button class="btn btn--primary js-save">Save <kbd>Ctrl S</kbd></button>
    </div>
  </header>

  <aside class="st-list">
    <span class="eyebrow">Characters</span>
    <div class="st-items js-list"></div>
    <form class="st-new js-new" autocomplete="off">
      <input class="st-input" placeholder="new character id" maxlength="32" />
      <button class="btn btn--ghost" type="submit">Add</button>
    </form>
    <p class="st-hint js-new-err">Lowercase letters, numbers and dashes. Becomes the folder name.</p>
  </aside>

  <main class="st-main">
    <section class="st-card st-framing">
      <div class="st-card-head">
        <div><span class="eyebrow">Framing</span><h2 class="js-char-name"></h2></div>
        <p class="st-hint">Drag to move · Scroll to zoom · Arrow keys nudge (Shift = bigger) · <kbd>+</kbd>/<kbd>−</kbd> zoom · <kbd>Ctrl Z</kbd> undo</p>
      </div>
      <div class="st-previews js-previews"></div>
      <div class="st-controls">
        <div class="st-tabs js-tabs">
          ${FRAME_NAMES.map((f) => `<button class="st-tab" data-frame="${f}">${FRAME_LABELS[f]}</button>`).join('')}
        </div>
        ${(['x', 'y', 'scale'] as const)
          .map(
            (k) => `
          <label class="st-slider">
            <span>${k === 'x' ? 'Left / right' : k === 'y' ? 'Up / down' : 'Size'}</span>
            <input type="range" data-k="${k}" min="${LIMITS[k].min}" max="${LIMITS[k].max}" step="${LIMITS[k].step}" />
            <input class="st-input st-num" type="number" data-k="${k}" step="${LIMITS[k].step}" />
          </label>`,
          )
          .join('')}
        <div class="st-row">
          <button class="btn btn--ghost js-fit">Fit to frame height</button>
          <button class="btn btn--ghost js-reset">Reset to default</button>
          <label class="st-copy">Copy framing from
            <select class="st-input js-copy"><option value="">choose…</option>${FRAME_NAMES.map((f) => `<option value="${f}">${FRAME_LABELS[f]}</option>`).join('')}</select>
          </label>
        </div>
      </div>
    </section>

    <div class="st-grid">
      <section class="st-card">
        <span class="eyebrow">Image</span>
        <label class="st-field"><span>Image file</span><select class="st-input js-image"></select></label>
        <div class="st-drop js-drop-image" tabindex="0">
          ${icons.join}<b>Drop an image here</b><small>or click to choose · PNG with a transparent background works best</small>
        </div>
        <p class="st-hint js-image-info"></p>

        <div class="st-video">
          <span class="eyebrow">Video <small class="st-opt">optional</small></span>
          <label class="st-field"><span>Video file</span><select class="st-input js-video"></select></label>
          <div class="st-drop js-drop-video" tabindex="0">
            ${icons.join}<b>Drop a looping video here</b><small>MP4 or WebM · plays in the character's details window (tap the main-menu portrait) · export it on the same canvas as the image so it lines up</small>
          </div>
          <p class="st-hint js-video-info"></p>
          <label class="st-check"><input type="checkbox" class="js-video-select" /> <span>Also play on the hovered card in Character select</span></label>
          <div class="st-row js-video-tools">
            <button class="btn btn--ghost js-video-pause">Keep playing</button>
            <button class="btn btn--ghost js-video-loop" title="Jumps to just before the end so you can watch it loop back">Check the loop</button>
          </div>
        </div>
      </section>

      <section class="st-card">
        <span class="eyebrow">Theme</span>
        <label class="st-field"><span>Accent colour</span>
          <span class="st-color"><input type="color" class="js-accent" /><input class="st-input js-accent-hex" maxlength="7" /></span>
        </label>
        <label class="st-field"><span>Song title (shown in the menu)</span><input class="st-input js-song" /></label>
        <label class="st-field"><span>Music file</span><select class="st-input js-music"></select></label>
        <label class="st-field js-gen-wrap"><span>Generated tune (used when there is no music file)</span><select class="st-input js-gen">${PRESET_NAMES.map((p) => `<option>${p}</option>`).join('')}</select></label>
        <div class="st-drop st-drop--small js-drop-music" tabindex="0">${icons.note}<b>Drop a music file</b><small>MP3 / OGG · it will loop</small></div>
        <div class="st-row"><button class="btn btn--ghost js-play">${icons.play} Preview</button><button class="btn btn--ghost js-stop">Stop</button></div>
      </section>

      <section class="st-card">
        <span class="eyebrow">Details</span>
        <label class="st-field"><span>Name</span><input class="st-input js-name" maxlength="24" /></label>
        <label class="st-field"><span>Title</span><input class="st-input js-title" maxlength="40" /></label>
        <label class="st-field"><span>Ability name</span><input class="st-input js-ability" maxlength="40" /></label>
        <label class="st-field"><span>Ability description (shown to players)</span><textarea class="st-input js-ability-desc" rows="2" maxlength="160"></textarea></label>
        <label class="st-field"><span>What the ability does in a match</span>
          <select class="st-input js-effect">${EFFECT_IDS.map((id) => `<option value="${id}">${EFFECTS[id].label} · ${EFFECTS[id].kind}</option>`).join('')}</select>
        </label>
        <p class="st-hint js-effect-sum"></p>
        <label class="st-field js-power-wrap"><span class="js-power-label"></span><input class="st-input js-power" type="number" step="0.05" min="0" /></label>
        <label class="st-check"><input type="checkbox" class="js-locked" /> Locked (shown as a black silhouette, can't be picked)</label>
        <div class="st-row st-row--end"><button class="btn btn--ghost st-danger js-remove">Remove character</button></div>
      </section>
    </div>

    <section class="st-card st-amb">
      <div class="st-card-head">
        <div><span class="eyebrow">Ambience</span><h2>Main menu atmosphere</h2></div>
        <p class="st-hint">Light, colour, particles and the ring around Play. Character select previews it at lower strength; matches keep only a trace.</p>
      </div>
      <div class="st-amb-body">
        <div class="amb-pv-wrap">
          <div class="amb-pv js-amb-pv">
            <div class="amb-pv-bg amb-root"><div class="bg-tint"></div><div class="bg-light"><i></i></div><div class="amb-pv-vig"></div><canvas class="bg-fx"></canvas></div>
            <div class="amb-pv-port"><div class="pv-box" style="width:196px;height:324px;--pv-skew:-8deg"><div class="pv-layer js-amb-art" style="inset:0 -12%"></div><div class="pv-shade"></div></div></div>
            <div class="amb-pv-play"><span class="amb-pv-orbit js-amb-orbit"></span><span class="amb-pv-diamond">${icons.play}</span></div>
            <canvas class="amb-front"></canvas>
          </div>
          <div class="st-row">
            <button class="btn btn--ghost js-amb-moment">Play rare moment</button>
            <button class="btn btn--ghost js-amb-burst">Ability burst</button>
            <span class="st-hint">The preview always runs at full strength.</span>
          </div>
        </div>
        <div class="st-amb-controls">
          <label class="st-field"><span>Particles</span>
            <select class="st-input js-amb" data-k="particles">${Object.entries(PARTICLE_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
          </label>
          ${ambRange('density', 'Amount', 0.25, 2)}
          <label class="st-field"><span>Light comes from</span>
            <select class="st-input js-amb" data-k="light">${Object.entries(LIGHT_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
          </label>
          ${ambRange('glow', 'Light strength', 0, 1)}
          ${ambRange('rays', 'God rays', 0, 1)}
          ${ambRange('tint', 'Colour wash', 0, 1)}
          <div class="st-field"><span>Effect colour (light, rays, particles)</span>
            <span class="st-color">
              <input type="color" class="js-amb-color" />
              <input class="st-input js-amb-color-hex" maxlength="7" placeholder="accent" />
              <label class="st-check"><input type="checkbox" class="js-amb-accent" /> Same as accent</label>
            </span>
          </div>
          <label class="st-field"><span>Ring around Play</span>
            <select class="st-input js-amb" data-k="ring">${Object.entries(RING_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
          </label>
          <label class="st-check js-amb-moments-wrap"><input type="checkbox" class="js-amb-moments" /> <span class="js-amb-moments-label"></span></label>
        </div>
      </div>
    </section>
  </main>
  <input type="file" class="js-file" accept="image/*,audio/*,video/mp4,video/webm" hidden />
  <div class="st-toast js-toast"></div>
</div>`),
);

const root = app.firstElementChild as HTMLElement;
let toastTimer = 0;
function toast(msg: string, bad = false) {
  const t = $(root, '.js-toast');
  t.textContent = msg;
  t.classList.toggle('is-bad', bad);
  t.classList.add('is-in');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('is-in'), 2200);
}

// ---------- rendering ----------
function renderList() {
  $(root, '.js-list').innerHTML = chars
    .map(
      (c, i) => `
    <div class="st-item ${i === cur ? 'is-current' : ''}" data-i="${i}">
      <button class="st-item-main" data-act="pick">
        <span class="st-thumb">${artHTML(c, 'avatar', { cacheBust: bust[c.image] })}</span>
        <span class="st-item-text"><b>${esc(c.name)}</b><small>${esc(c.id)}${c.locked ? ' · locked' : ''}${c.image ? '' : ' · placeholder'}${c.video ? ' · video' : ''}</small></span>
      </button>
      <span class="st-item-move">
        <button data-act="up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button data-act="down" aria-label="Move down" ${i === chars.length - 1 ? 'disabled' : ''}>▼</button>
      </span>
    </div>`,
    )
    .join('');
}

function renderPreviews() {
  const c = char();
  $(root, '.js-char-name').textContent = `${c.name} · ${c.title}`;
  $(root, '.js-previews').innerHTML = FRAME_NAMES.map(
    (f) => `
    <div class="st-group ${f === frame ? 'is-current' : ''}" data-frame="${f}">
      <div class="st-group-row">
        ${PREVIEWS[f]
          .map(
            (p) => `
          <figure class="pv pv--${f} ${p.state ? `pv--${p.state}` : ''}" data-frame="${f}">
            <div class="pv-box" style="width:${p.w}px;height:${p.h}px;--pv-skew:${p.skew}deg">
              <div class="pv-layer" style="inset:0 ${p.inset}">${artHTML(c, f, { cacheBust: bust[c.image], video: f === 'menu' || (f === 'select' && c.videoOnSelect && p.state === 'bright'), videoBust: bust[c.video] })}</div>
              ${f === 'menu' || p.plate ? '<div class="pv-shade"></div>' : ''}
              ${p.plate ? `<div class="pv-plate"><b>${esc(c.name)}</b>${f === 'match' ? '<span>3</span>' : ''}</div>` : ''}
            </div>
            ${p.label ? `<figcaption>${p.label}</figcaption>` : ''}
          </figure>`,
          )
          .join('')}
      </div>
      <span class="st-group-label">${FRAME_LABELS[f]}</span>
    </div>`,
  ).join('');

  const img = $(root, '.js-previews img.art-img') as HTMLImageElement | null;
  const info = $(root, '.js-image-info');
  if (!c.image) info.textContent = 'Using the generated placeholder drawing.';
  else if (img) {
    const show = () => (info.textContent = img.naturalWidth ? `${c.image} · ${img.naturalWidth} × ${img.naturalHeight}px` : `${c.image} · could not load`);
    img.complete ? show() : img.addEventListener('load', show, { once: true });
    img.addEventListener('error', () => (info.textContent = `${c.image} · file not found`), { once: true });
  }
  startPreviewVideos($(root, '.js-previews'));
  renderVideoInfo();
}

// ---------- video ----------
/**
 * Previews ignore the game's "Animated portraits" setting. The hovered-card preview always plays; the
 * main-menu preview stays still (like the menu) and crossfades into the animation while you hover it,
 * the way the details window does, or all the time with "Keep playing".
 */
const setPreviewVideo = (v: HTMLVideoElement, on: boolean) => {
  if (on) v.play().catch(() => {});
  else {
    v.pause();
    v.classList.remove('is-playing');
  }
};
function startPreviewVideos(scope: ParentNode) {
  bindArtVideos(scope, 'manual');
  scope.querySelectorAll<HTMLVideoElement>('video.art-vid').forEach((v) => {
    const menu = v.closest('.pv--menu');
    setPreviewVideo(v, !menu || pvVideo);
    if (menu && !menu.hasAttribute('data-hover-bound')) {
      menu.setAttribute('data-hover-bound', '');
      menu.addEventListener('pointerenter', () => setPreviewVideo(menu.querySelector('video.art-vid')!, true));
      menu.addEventListener('pointerleave', () => !pvVideo && setPreviewVideo(menu.querySelector('video.art-vid')!, false));
    }
  });
}
const ratioText = (w: number, h: number) => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  const [a, b] = [w / d, h / d];
  return a <= 32 && b <= 32 ? `${a}:${b}` : (w / h).toFixed(2);
};
let videoInfoFor = '';
function renderVideoInfo() {
  const c = char();
  const info = $(root, '.js-video-info');
  $(root, '.js-video-tools').hidden = !c.video;
  $<HTMLInputElement>(root, '.js-video-select').checked = c.videoOnSelect;
  $(root, '.js-video-select').closest('.st-check')!.classList.toggle('is-muted', !c.video);
  if (!c.video) {
    info.textContent = 'No video: the still image is used everywhere.';
    info.classList.remove('is-bad');
    return;
  }
  const v = $<HTMLVideoElement>(root, '.pv--menu video.art-vid');
  const img = $<HTMLImageElement>(root, '.pv--menu img.art-img');
  const key = `${c.id}|${c.video}|${bust[c.video] ?? ''}`;
  videoInfoFor = key;
  const show = async () => {
    if (videoInfoFor !== key) return;
    if (!v || !v.videoWidth) {
      info.textContent = `${c.video} · could not load (export as MP4 / H.264 or WebM)`;
      info.classList.add('is-bad');
      return;
    }
    let size = '';
    try {
      const r = await fetch(c.video, { method: 'HEAD' });
      const n = Number(r.headers.get('content-length'));
      if (n) size = ` · ${(n / 1024 / 1024).toFixed(1)} MB`;
    } catch {
      /* size is just a nice-to-have */
    }
    if (videoInfoFor !== key) return;
    let text = `${c.video.split('/').pop()} · ${v.videoWidth} × ${v.videoHeight}px · ${v.duration.toFixed(1)} s loop${size}`;
    let warn = false;
    if (img?.naturalWidth) {
      const ri = img.naturalWidth / img.naturalHeight;
      const rv = v.videoWidth / v.videoHeight;
      if (Math.abs(ri - rv) / ri > 0.02) {
        warn = true;
        text += ` · ⚠ not the same shape as the image (${ratioText(v.videoWidth, v.videoHeight)} vs ${ratioText(img.naturalWidth, img.naturalHeight)}), so it won't sit exactly where the still does`;
      }
    }
    if (size && parseFloat(size.slice(3)) > 25) {
      warn = true;
      text += ' · heavy for a menu loop: a few seconds at 1080p is usually under 10 MB';
    }
    info.textContent = text;
    info.classList.toggle('is-bad', warn);
  };
  info.textContent = `${c.video} · loading…`;
  info.classList.remove('is-bad');
  if (!v) return;
  if (v.readyState >= 1) show();
  else {
    v.addEventListener('loadedmetadata', show, { once: true });
    v.addEventListener('error', show, { once: true });
  }
}

/** Fast path while dragging: only update the numbers on the existing previews. */
function updateFrame(f: FrameName) {
  const v = char().frames[f];
  $$(root, f === 'menu' ? '.pv--menu .art, .js-amb-art .art' : `.pv--${f} .art`).forEach((a) => {
    a.style.setProperty('--x', String(v.x));
    a.style.setProperty('--y', String(v.y));
    a.style.setProperty('--scale', String(v.scale));
  });
  if (f === 'avatar') {
    const t = $(root, `.st-item[data-i="${cur}"] .st-thumb .art`);
    t?.style.setProperty('--x', String(v.x));
    t?.style.setProperty('--y', String(v.y));
    t?.style.setProperty('--scale', String(v.scale));
  }
  if (f === frame) renderControls();
  updateStatus();
}

function renderControls() {
  const v = char().frames[frame];
  $$(root, '.st-tab').forEach((t) => t.classList.toggle('is-current', t.dataset.frame === frame));
  $$(root, '.st-group').forEach((g) => g.classList.toggle('is-current', g.dataset.frame === frame));
  $$<HTMLInputElement>(root, '.st-controls input[data-k]').forEach((inp) => {
    if (document.activeElement === inp && inp.type === 'number') return;
    const k = inp.dataset.k as keyof Framing;
    inp.value = String(k === 'scale' ? round(v[k], 3) : round(v[k], 1));
  });
}

function optionList(paths: string[], current: string, emptyLabel: string) {
  const all = current && !paths.includes(current) ? [current, ...paths] : paths;
  return [`<option value="">${emptyLabel}</option>`, ...all.map((p) => `<option value="${esc(p)}" ${p === current ? 'selected' : ''}>${esc(p.split('/').pop()!)}</option>`)].join('');
}

function renderDetails() {
  const c = char();
  $<HTMLSelectElement>(root, '.js-image').innerHTML = optionList(files.images, c.image, 'Placeholder drawing');
  $<HTMLSelectElement>(root, '.js-video').innerHTML = optionList(files.videos ?? [], c.video, 'No video (still image)');
  $<HTMLSelectElement>(root, '.js-music').innerHTML = optionList(files.audio, c.theme.music, 'Generated tune');
  $<HTMLSelectElement>(root, '.js-gen').value = c.theme.generated;
  $(root, '.js-gen-wrap').classList.toggle('is-muted', !!c.theme.music);
  $<HTMLInputElement>(root, '.js-accent').value = c.accent;
  $<HTMLInputElement>(root, '.js-accent-hex').value = c.accent;
  $<HTMLInputElement>(root, '.js-song').value = c.theme.title;
  $<HTMLInputElement>(root, '.js-name').value = c.name;
  $<HTMLInputElement>(root, '.js-title').value = c.title;
  $<HTMLInputElement>(root, '.js-ability').value = c.ability.name;
  $<HTMLTextAreaElement>(root, '.js-ability-desc').value = c.ability.desc;
  $<HTMLInputElement>(root, '.js-locked').checked = c.locked;
  renderEffect();
  applyAccent(c.accent);
  renderAmbience(true);
}

// ---------- ambience (live preview uses the game's own engine) ----------
const ambPv = $(root, '.js-amb-pv');
const ambEngine = new AmbienceEngine();
ambEngine.mount({
  root: $<HTMLElement>(ambPv, '.amb-root'),
  front: $<HTMLCanvasElement>(ambPv, '.amb-front'),
  box: ambPv,
  scale: 0.45,
  ignoreSettings: true,
});
ambEngine.setScene('menu');
ambEngine.setOpenLeft(() => {
  const p = $(ambPv, '.amb-pv-port').getBoundingClientRect();
  return p.right - ambPv.getBoundingClientRect().left - 20;
});
let ambRing = '';
let ambArtFor = '';

function renderAmbience(full = false) {
  const c = char();
  const a = c.ambience;
  $$<HTMLSelectElement | HTMLInputElement>(root, '.js-amb').forEach((inp) => {
    const k = inp.dataset.k as keyof Ambience;
    if (document.activeElement !== inp || full) inp.value = String(a[k]);
  });
  $$(root, '.js-amb-v').forEach((b) => (b.textContent = (a[b.dataset.k as AmbNumber] as number).toFixed(2)));
  const col = a.color || c.accent;
  $<HTMLInputElement>(root, '.js-amb-color').value = col;
  const hex = $<HTMLInputElement>(root, '.js-amb-color-hex');
  if (document.activeElement !== hex || full) hex.value = a.color;
  $<HTMLInputElement>(root, '.js-amb-accent').checked = !a.color;
  const moment = MOMENT_LABELS[a.particles];
  $(root, '.js-amb-moments-wrap').hidden = !moment;
  $(root, '.js-amb-moments-label').textContent = `Rare moment: ${moment ?? ''}`;
  $<HTMLInputElement>(root, '.js-amb-moments').checked = a.moments;
  $<HTMLButtonElement>(root, '.js-amb-moment').disabled = !moment;
  $(root, '.st-amb').classList.toggle('no-rays', a.light === 'none');
  if (ambRing !== a.ring || full) {
    ambRing = a.ring;
    $(root, '.js-amb-orbit').innerHTML = `<span class="orbit" data-ring="${a.ring}">${orbitHTML(a.ring)}</span>`;
  }
  const artKey = `${c.id}|${c.image}|${bust[c.image] ?? ''}`;
  if (ambArtFor !== artKey || full) {
    ambArtFor = artKey;
    $(root, '.js-amb-art').innerHTML = artHTML(c, 'menu', { cacheBust: bust[c.image] });
  }
  ambEngine.setCharacter(c);
}

function setAmb(patch: Partial<Ambience>) {
  beginEdit();
  Object.assign(char().ambience, patch);
  renderAmbience();
  updateStatus();
}

function renderEffect() {
  const c = char();
  const fx = EFFECTS[c.ability.effect];
  $<HTMLSelectElement>(root, '.js-effect').value = c.ability.effect;
  $(root, '.js-effect-sum').textContent = fx.summary;
  $(root, '.js-power-wrap').hidden = !fx.powerLabel;
  $(root, '.js-power-label').textContent = fx.powerLabel;
  $<HTMLInputElement>(root, '.js-power').value = String(effectPower(c.ability));
}

function updateStatus() {
  const dirty = snapshotJSON() !== savedJSON;
  const s = $(root, '.js-status');
  s.textContent = dirty ? '● Unsaved changes' : 'All changes saved';
  s.classList.toggle('is-dirty', dirty);
}

async function loadFiles() {
  try {
    const r = await fetch(`/__studio/files?id=${encodeURIComponent(char().id)}`);
    files = r.ok ? await r.json() : { images: [], audio: [], videos: [] };
  } catch {
    files = { images: [], audio: [], videos: [] };
  }
  files.videos ??= [];
}

async function renderAll() {
  renderList();
  renderPreviews();
  renderControls();
  await loadFiles();
  renderDetails();
  updateStatus();
}

// ---------- framing interactions ----------
function setFraming(f: FrameName, v: Partial<Framing>) {
  const fr = char().frames[f];
  if (v.x !== undefined) fr.x = round(Math.min(LIMITS.x.max, Math.max(LIMITS.x.min, v.x)), 2);
  if (v.y !== undefined) fr.y = round(Math.min(LIMITS.y.max, Math.max(LIMITS.y.min, v.y)), 2);
  if (v.scale !== undefined) fr.scale = round(Math.min(LIMITS.scale.max, Math.max(LIMITS.scale.min, v.scale)), 4);
  updateFrame(f);
}

function selectFrame(f: FrameName) {
  frame = f;
  renderControls();
}

const previews = $(root, '.js-previews');
let drag: { f: FrameName; x: number; y: number; hgt: number } | null = null;

previews.addEventListener('pointerdown', (e) => {
  const pv = (e.target as Element).closest<HTMLElement>('.pv');
  if (!pv) return;
  const f = pv.dataset.frame as FrameName;
  selectFrame(f);
  const layer = $(pv, '.pv-layer');
  beginEdit();
  drag = { f, x: e.clientX, y: e.clientY, hgt: layer.getBoundingClientRect().height };
  pv.setPointerCapture(e.pointerId);
  pv.classList.add('is-dragging');
  e.preventDefault();
});
previews.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const fr = char().frames[drag.f];
  const dx = ((e.clientX - drag.x) / drag.hgt) * 100;
  const dy = ((e.clientY - drag.y) / drag.hgt) * 100;
  drag.x = e.clientX;
  drag.y = e.clientY;
  setFraming(drag.f, { x: fr.x + dx, y: fr.y + dy });
});
const endDrag = () => {
  drag = null;
  $$(root, '.pv.is-dragging').forEach((p) => p.classList.remove('is-dragging'));
};
previews.addEventListener('pointerup', endDrag);
previews.addEventListener('pointercancel', endDrag);

/** Zoom keeping the point under the cursor in place. */
function zoomAt(f: FrameName, factor: number, layer: HTMLElement, clientX?: number, clientY?: number) {
  const r = layer.getBoundingClientRect();
  const H = r.height;
  const half = (r.width / 2 / H) * 100;
  const fr = char().frames[f];
  const px = clientX === undefined ? half : ((clientX - r.left) / H) * 100;
  const py = clientY === undefined ? 50 : ((clientY - r.top) / H) * 100;
  const s2 = Math.min(LIMITS.scale.max, Math.max(LIMITS.scale.min, fr.scale * factor));
  const k = s2 / fr.scale;
  const cx = half + fr.x;
  setFraming(f, { scale: s2, x: px - (px - cx) * k - half, y: py - (py - fr.y) * k });
}

previews.addEventListener(
  'wheel',
  (e) => {
    const pv = (e.target as Element).closest<HTMLElement>('.pv');
    if (!pv) return;
    e.preventDefault();
    const f = pv.dataset.frame as FrameName;
    if (f !== frame) selectFrame(f);
    beginEdit();
    zoomAt(f, Math.exp(-e.deltaY * 0.0015), $(pv, '.pv-layer'), e.clientX, e.clientY);
  },
  { passive: false },
);

$(root, '.js-tabs').addEventListener('click', (e) => {
  const t = (e.target as Element).closest<HTMLElement>('.st-tab');
  if (t) selectFrame(t.dataset.frame as FrameName);
});

$$<HTMLInputElement>(root, '.st-controls input[data-k]').forEach((inp) =>
  inp.addEventListener('input', () => {
    const n = parseFloat(inp.value);
    if (!Number.isFinite(n)) return;
    beginEdit();
    setFraming(frame, { [inp.dataset.k!]: n } as Partial<Framing>);
  }),
);
$(root, '.js-fit').addEventListener('click', () => {
  beginEdit();
  setFraming(frame, { x: 0, y: 0, scale: 1 });
});
$(root, '.js-reset').addEventListener('click', () => {
  beginEdit();
  setFraming(frame, { ...DEFAULT_FRAMES[frame] });
});
$<HTMLSelectElement>(root, '.js-copy').addEventListener('change', (e) => {
  const sel = e.target as HTMLSelectElement;
  const from = sel.value as FrameName;
  sel.value = '';
  if (!from || from === frame) return;
  beginEdit();
  setFraming(frame, { ...char().frames[from] });
  toast(`Copied framing from ${FRAME_LABELS[from]}`);
});

// ---------- character list ----------
$(root, '.js-list').addEventListener('click', async (e) => {
  const btn = (e.target as Element).closest<HTMLElement>('[data-act]');
  const item = (e.target as Element).closest<HTMLElement>('.st-item');
  if (!btn || !item) return;
  const i = Number(item.dataset.i);
  if (btn.dataset.act === 'pick') {
    cur = i;
    music.stop();
  } else {
    const j = btn.dataset.act === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= chars.length) return;
    beginEdit();
    [chars[i], chars[j]] = [chars[j], chars[i]];
    if (cur === i) cur = j;
    else if (cur === j) cur = i;
  }
  await renderAll();
});

$(root, '.js-new').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = $<HTMLInputElement>(root, '.js-new input');
  const id = inp.value.trim().toLowerCase();
  const err = $(root, '.js-new-err');
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) {
    err.textContent = 'Use lowercase letters, numbers and dashes (e.g. "mika" or "mika-2").';
    err.classList.add('is-bad');
    return;
  }
  if (chars.some((c) => c.id === id)) {
    err.textContent = `"${id}" already exists.`;
    err.classList.add('is-bad');
    return;
  }
  beginEdit();
  const name = id.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  chars.push(normalizeCharacter({ id, name, title: 'New character', theme: { title: `${name}'s theme`, music: '', generated: 'lanterns' } }));
  cur = chars.length - 1;
  inp.value = '';
  err.textContent = 'Lowercase letters, numbers and dashes. Becomes the folder name.';
  err.classList.remove('is-bad');
  await renderAll();
  toast(`Added ${name}. Drop an image for them, then Save.`);
});

$(root, '.js-remove').addEventListener('click', async () => {
  const c = char();
  if (chars.length <= 1) return toast('Keep at least one character', true);
  if (!confirm(`Remove ${c.name} from the game?\n\nTheir files in public/characters/${c.id}/ are kept. You can undo before saving.`)) return;
  beginEdit();
  chars.splice(cur, 1);
  cur = Math.max(0, cur - 1);
  await renderAll();
});

// ---------- details + theme fields ----------
function bindText(sel: string, set: (c: Character, v: string) => void, rerender = false) {
  $<HTMLInputElement>(root, sel).addEventListener('input', (e) => {
    beginEdit();
    set(char(), (e.target as HTMLInputElement).value);
    if (rerender) {
      renderList();
      renderPreviews();
    }
    updateStatus();
  });
}
bindText('.js-name', (c, v) => (c.name = v), true);
bindText('.js-title', (c, v) => (c.title = v), true);
bindText('.js-ability', (c, v) => (c.ability.name = v));
bindText('.js-ability-desc', (c, v) => (c.ability.desc = v));
bindText('.js-song', (c, v) => (c.theme.title = v));

$<HTMLSelectElement>(root, '.js-effect').addEventListener('change', (e) => {
  beginEdit();
  const a = char().ability;
  a.effect = (e.target as HTMLSelectElement).value as EffectId;
  a.power = EFFECTS[a.effect].defaultPower;
  if (!EFFECTS[a.effect].powerLabel) delete a.power;
  renderEffect();
  updateStatus();
});
$<HTMLInputElement>(root, '.js-power').addEventListener('input', (e) => {
  const n = parseFloat((e.target as HTMLInputElement).value);
  if (!Number.isFinite(n)) return;
  beginEdit();
  char().ability.power = n;
  updateStatus();
});

$<HTMLInputElement>(root, '.js-locked').addEventListener('change', (e) => {
  beginEdit();
  char().locked = (e.target as HTMLInputElement).checked;
  renderList();
  renderPreviews();
  updateStatus();
});

const setAccent = (v: string) => {
  if (!/^#[0-9a-f]{6}$/i.test(v)) return;
  beginEdit();
  char().accent = v.toLowerCase();
  $<HTMLInputElement>(root, '.js-accent').value = v;
  $<HTMLInputElement>(root, '.js-accent-hex').value = v;
  applyAccent(v);
  renderAmbience();
  updateStatus();
};
$<HTMLInputElement>(root, '.js-accent').addEventListener('input', (e) => setAccent((e.target as HTMLInputElement).value));
$<HTMLInputElement>(root, '.js-accent-hex').addEventListener('input', (e) => setAccent((e.target as HTMLInputElement).value.trim()));

$(root, '.st-amb').addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.matches('.js-amb')) {
    const k = t.dataset.k as keyof Ambience;
    setAmb({ [k]: t.type === 'range' ? Math.round(Number(t.value) * 100) / 100 : t.value } as Partial<Ambience>);
  } else if (t.matches('.js-amb-color')) setAmb({ color: t.value.toLowerCase() });
  else if (t.matches('.js-amb-color-hex')) {
    const v = t.value.trim();
    if (v === '') setAmb({ color: '' });
    else if (/^#[0-9a-f]{6}$/i.test(v)) setAmb({ color: v.toLowerCase() });
  }
});
$(root, '.st-amb').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.matches('.js-amb-accent')) setAmb({ color: t.checked ? '' : char().accent });
  else if (t.matches('.js-amb-moments')) setAmb({ moments: t.checked });
});
$(root, '.js-amb-moment').addEventListener('click', () => ambEngine.playMoment());
$(root, '.js-amb-burst').addEventListener('click', () => {
  const r = $(ambPv, '.amb-pv-diamond').getBoundingClientRect();
  const b = ambPv.getBoundingClientRect();
  ambEngine.burst(char(), r.left - b.left + r.width / 2, r.top - b.top + r.height / 2, true);
});

$<HTMLSelectElement>(root, '.js-image').addEventListener('change', (e) => {
  beginEdit();
  char().image = (e.target as HTMLSelectElement).value;
  renderList();
  renderPreviews();
  renderAmbience();
  updateStatus();
});
$<HTMLSelectElement>(root, '.js-video').addEventListener('change', (e) => {
  beginEdit();
  char().video = (e.target as HTMLSelectElement).value;
  renderList();
  renderPreviews();
  renderAmbience();
  updateStatus();
});
$<HTMLInputElement>(root, '.js-video-select').addEventListener('change', (e) => {
  beginEdit();
  char().videoOnSelect = (e.target as HTMLInputElement).checked;
  renderPreviews();
  updateStatus();
});
$(root, '.js-video-pause').addEventListener('click', (e) => {
  pvVideo = !pvVideo;
  (e.currentTarget as HTMLElement).textContent = pvVideo ? 'Show the still' : 'Keep playing';
  $$<HTMLVideoElement>(root, '.pv--menu video.art-vid').forEach((v) => setPreviewVideo(v, pvVideo));
});
$(root, '.js-video-loop').addEventListener('click', () => {
  const vids = $$<HTMLVideoElement>(root, 'video.art-vid').filter((v) => v.duration > 0);
  if (!vids.length) return toast('The video hasn’t loaded yet', true);
  vids.forEach((v) => {
    v.currentTime = Math.max(0, v.duration - 1.5);
    v.play().catch(() => {});
  });
  pvVideo = true;
  $(root, '.js-video-pause').textContent = 'Show the still';
  toast('Jumped to 1.5 s before the end: watch it loop back to the start');
});
$<HTMLSelectElement>(root, '.js-music').addEventListener('change', (e) => {
  beginEdit();
  char().theme.music = (e.target as HTMLSelectElement).value;
  $(root, '.js-gen-wrap').classList.toggle('is-muted', !!char().theme.music);
  updateStatus();
});
$<HTMLSelectElement>(root, '.js-gen').addEventListener('change', (e) => {
  beginEdit();
  char().theme.generated = (e.target as HTMLSelectElement).value;
  updateStatus();
});

$(root, '.js-play').addEventListener('click', async () => {
  await unlock();
  music.setEnabled(true);
  music.stop();
  const t = char().theme;
  music.play(`preview-${Date.now()}`, themeTrack(t));
  toast(t.music ? `Playing ${t.music.split('/').pop()}` : `Playing generated tune "${t.generated}"`);
});
$(root, '.js-stop').addEventListener('click', () => music.stop());

// ---------- uploads ----------
const fileInput = $<HTMLInputElement>(root, '.js-file');

async function upload(file: File) {
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(file.name);
  const isAudio = file.type.startsWith('audio/') || /\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(file.name);
  const isVideo = /\.(mp4|webm|m4v)$/i.test(file.name);
  if (!isVideo && (file.type.startsWith('video/') || /\.(mov|avi|mkv|wmv)$/i.test(file.name)))
    return toast('Videos need to be MP4 (H.264) or WebM: re-export it in one of those', true);
  if (!isImage && !isAudio && !isVideo) return toast('Only image, video or music files', true);
  const c = char();
  toast(`Uploading ${file.name}…`);
  try {
    const r = await fetch(`/__studio/upload?id=${encodeURIComponent(c.id)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    const res = await r.json();
    if (!r.ok) throw new Error(res.error);
    beginEdit();
    bust[res.path] = String(Date.now());
    if (isVideo) c.video = res.path;
    else if (isImage) c.image = res.path;
    else c.theme.music = res.path;
    await loadFiles();
    renderList();
    renderPreviews();
    renderDetails();
    updateStatus();
    const mb = file.size / 1024 / 1024;
    toast(
      isVideo && mb > 25
        ? `Saved ${res.path.split('/').pop()} (${mb.toFixed(0)} MB, heavy for a menu loop: try a shorter or 1080p export)`
        : `Saved ${res.path.split('/').pop()} to public/characters/${c.id}/`,
      isVideo && mb > 25,
    );
  } catch (err) {
    toast(`Upload failed: ${(err as Error).message}`, true);
  }
}

for (const [sel, kind] of [
  ['.js-drop-image', 'image'],
  ['.js-drop-video', 'video'],
  ['.js-drop-music', 'audio'],
] as const) {
  const zone = $(root, sel);
  zone.addEventListener('click', () => {
    fileInput.accept = kind === 'image' ? 'image/*' : kind === 'video' ? 'video/mp4,video/webm,.mp4,.webm,.m4v' : 'audio/*';
    fileInput.click();
  });
  zone.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && zone.click());
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-over');
    const f = e.dataTransfer?.files[0];
    if (f) upload(f);
  });
}
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) upload(f);
  fileInput.value = '';
});
// Dropping an image anywhere on the previews also works
previews.addEventListener('dragover', (e) => e.preventDefault());
previews.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files[0];
  if (f) upload(f);
});

// ---------- save ----------
async function save() {
  const body = snapshotJSON();
  try {
    const r = await fetch('/__studio/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!r.ok) throw new Error((await r.json()).error);
    savedJSON = body;
    updateStatus();
    toast('Saved. Reload the game tab to see it.');
  } catch (err) {
    toast(`Save failed: ${(err as Error).message}`, true);
  }
}
$(root, '.js-save').addEventListener('click', save);

// ---------- keyboard ----------
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    save();
    return;
  }
  const typing = (e.target as Element).closest('input, textarea, select');
  if (mod && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    undo();
    return;
  }
  if (typing) return;
  const step = e.shiftKey ? 5 : 0.5;
  const fr = char().frames[frame];
  const layer = $(root, `.pv--${frame} .pv-layer`);
  const moves: Record<string, Partial<Framing>> = {
    ArrowLeft: { x: fr.x - step },
    ArrowRight: { x: fr.x + step },
    ArrowUp: { y: fr.y - step },
    ArrowDown: { y: fr.y + step },
  };
  if (moves[e.key]) {
    e.preventDefault();
    beginEdit();
    setFraming(frame, moves[e.key]);
  } else if ((e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') && layer) {
    e.preventDefault();
    beginEdit();
    const factor = e.key === '+' || e.key === '=' ? (e.shiftKey ? 1.1 : 1.02) : e.shiftKey ? 1 / 1.1 : 1 / 1.02;
    zoomAt(frame, factor, layer);
  }
});

window.addEventListener('beforeunload', (e) => {
  if (snapshotJSON() !== savedJSON) e.preventDefault();
});

// ---------- start ----------
(async () => {
  try {
    const r = await fetch('/__studio/data');
    if (!r.ok) throw new Error();
    const data = await r.json();
    chars = (data.characters as Array<Partial<Character> & { id: string }>).map(normalizeCharacter);
    savedJSON = snapshotJSON();
    await renderAll();
  } catch {
    root.innerHTML = `<div class="st-offline"><h1>Character Studio</h1><p>The studio only works while the dev server is running.<br>Run <code>npm run dev</code> and open <code>http://localhost:5173/studio.html</code>.</p></div>`;
  }
})();
