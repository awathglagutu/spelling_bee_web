import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Character studio back-end (development only).
 * Lets /studio.html list, upload and save character files on your computer:
 *   public/characters/<id>/   images, videos and music for each character
 *   src/data/characters.json  names, framing, themes (a backup is kept as characters.backup.json)
 * None of this is included in `npm run build`.
 */
function characterStudio(): Plugin {
  const root = process.cwd();
  const dataFile = path.join(root, 'src/data/characters.json');
  const backupFile = path.join(root, 'src/data/characters.backup.json');
  const charsDir = path.join(root, 'public/characters');
  const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
  const AUDIO = /\.(mp3|ogg|wav|m4a|aac|flac)$/i;
  const VIDEO = /\.(mp4|webm|m4v)$/i;
  const validId = (id: string | null) => !!id && /^[a-z0-9][a-z0-9-]{0,31}$/.test(id);
  const cleanName = (n: string) =>
    path
      .basename(n)
      .replace(/[^\w.\- ]+/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 80);

  const readBody = (req: import('http').IncomingMessage, limit: number) =>
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('File too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

  return {
    name: 'character-studio',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__studio', async (req, res) => {
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        };
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const id = url.searchParams.get('id');

          // Current characters.json
          if (req.method === 'GET' && url.pathname === '/data') {
            return send(200, JSON.parse(fs.readFileSync(dataFile, 'utf8')));
          }

          // Files in public/characters/<id>/
          if (req.method === 'GET' && url.pathname === '/files') {
            if (!validId(id)) return send(400, { error: 'Bad character id' });
            const dir = path.join(charsDir, id!);
            const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
            const toPath = (f: string) => `/characters/${id}/${f}`;
            return send(200, {
              images: files.filter((f) => IMAGE.test(f)).map(toPath),
              audio: files.filter((f) => AUDIO.test(f)).map(toPath),
              videos: files.filter((f) => VIDEO.test(f)).map(toPath),
            });
          }

          // Upload an image, video or music file into public/characters/<id>/
          if (req.method === 'POST' && url.pathname === '/upload') {
            const name = cleanName(url.searchParams.get('name') ?? '');
            if (!validId(id)) return send(400, { error: 'Bad character id' });
            if (!name || !(IMAGE.test(name) || AUDIO.test(name) || VIDEO.test(name))) return send(400, { error: 'Only image, video (MP4 / WebM) or audio files' });
            const body = await readBody(req, (VIDEO.test(name) ? 300 : 60) * 1024 * 1024);
            const dir = path.join(charsDir, id!);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, name), body);
            return send(200, { path: `/characters/${id}/${name}` });
          }

          // Save characters.json (previous version kept as a backup)
          if (req.method === 'POST' && url.pathname === '/save') {
            const body = await readBody(req, 2 * 1024 * 1024);
            const data = JSON.parse(body.toString('utf8'));
            if (!data || !Array.isArray(data.characters)) return send(400, { error: 'Invalid data' });
            if (fs.existsSync(dataFile)) fs.copyFileSync(dataFile, backupFile);
            fs.writeFileSync(dataFile, JSON.stringify(data, null, 2) + '\n');
            return send(200, { ok: true });
          }

          send(404, { error: 'Not found' });
        } catch (e) {
          send(500, { error: (e as Error).message });
        }
      });

      server.httpServer?.once('listening', () => {
        setTimeout(() => {
          const port = server.config.server.port ?? 5173;
          server.config.logger.info(`\n  Character studio: http://localhost:${port}/studio.html\n`);
        }, 50);
      });
    },
  };
}

/**
 * Light copies of character images (build only).
 * Your originals in public/characters can be big (2–5 MB). For the game, each one gets two
 * WebP copies sized for how it's shown: `lg` (1600 px tall: menu portrait, dossier) and
 * `sm` (720 px: cards, seats, avatars, blurred background). They land in dist/assets with a
 * content hash in the name, so browsers can keep them forever and identical files are made once.
 * The game reads the mapping from `virtual:char-images`; while developing (npm run dev) the
 * mapping is empty and the originals are used, so the studio always shows your real files.
 */
const SIZES = { lg: 1600, sm: 720 } as const;
function characterImages(): Plugin {
  const ID = 'virtual:char-images';
  const RID = '\0' + ID;
  let isBuild = false;
  const root = process.cwd();
  const cacheDir = path.join(root, 'node_modules/.cache/char-images');
  return {
    name: 'character-images',
    configResolved(c) {
      isBuild = c.command === 'build';
    },
    resolveId(id) {
      return id === ID ? RID : null;
    },
    async load(id) {
      if (id !== RID) return null;
      if (!isBuild) return 'export default {};';
      let sharp: typeof import('sharp').default;
      try {
        sharp = (await import('sharp')).default;
      } catch {
        this.warn('sharp is not installed (npm install), so the game uses the original character images.');
        return 'export default {};';
      }
      const data = JSON.parse(fs.readFileSync(path.join(root, 'src/data/characters.json'), 'utf8'));
      const images = [...new Set<string>(data.characters.map((c: { image?: string }) => c.image).filter(Boolean))];
      fs.mkdirSync(cacheDir, { recursive: true });
      const out: Record<string, Record<string, string>> = {};
      let saved = 0;
      for (const img of images) {
        const file = path.join(root, 'public', img);
        if (!/\.(png|jpe?g|webp|avif|gif)$/i.test(img) || !fs.existsSync(file)) continue;
        const src = fs.readFileSync(file);
        const hash = crypto.createHash('sha1').update(src).digest('hex').slice(0, 12);
        const base = path.basename(img).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').slice(0, 40);
        out[img] = {};
        for (const [size, height] of Object.entries(SIZES)) {
          const cached = path.join(cacheDir, `${hash}-${size}.webp`);
          let buf: Buffer;
          try {
            buf = fs.existsSync(cached)
              ? fs.readFileSync(cached)
              : await sharp(src).rotate().resize({ height, withoutEnlargement: true }).webp({ quality: size === 'lg' ? 84 : 80 }).toBuffer();
            if (!fs.existsSync(cached)) fs.writeFileSync(cached, buf);
          } catch (e) {
            this.warn(`Could not shrink ${img}: ${(e as Error).message}`);
            delete out[img];
            break;
          }
          const ref = this.emitFile({ type: 'asset', name: `${base}-${size}.webp`, source: buf });
          out[img][size] = `__FILE_${ref}__`;
          if (size === 'lg') saved += src.length - buf.length;
        }
      }
      if (images.length) this.info?.(`character images: ${Object.keys(out).length} shrunk, ${(saved / 1e6).toFixed(1)} MB lighter`);
      // turn the placeholders into real asset URLs
      // (reference ids can contain "$", so match anything up to the closing "__", and use a function so
      // "$" in the id isn't read as a replacement pattern)
      return `export default ${JSON.stringify(out).replace(/"__FILE_([^"]+?)__"/g, (_, ref: string) => `import.meta.ROLLUP_FILE_URL_${ref}`)};`;
    },
  };
}

export default defineConfig({
  plugins: [characterStudio(), characterImages()],
  server: {
    // The studio rewrites characters.json; the studio page reloads it itself.
    watch: { ignored: ['**/characters.backup.json'] },
    // Multiplayer while developing: forward to the game server (npm run serve, or the launcher)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
  // the game server and launcher are plain Node files, not part of the web build
  build: { rollupOptions: { input: 'index.html' } },
});
