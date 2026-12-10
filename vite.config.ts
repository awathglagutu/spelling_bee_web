import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Character studio back-end (development only).
 * Lets /studio.html list, upload and save character files on your computer:
 *   public/characters/<id>/   images and music for each character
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
            });
          }

          // Upload an image or music file into public/characters/<id>/
          if (req.method === 'POST' && url.pathname === '/upload') {
            const name = cleanName(url.searchParams.get('name') ?? '');
            if (!validId(id)) return send(400, { error: 'Bad character id' });
            if (!name || !(IMAGE.test(name) || AUDIO.test(name))) return send(400, { error: 'Only image or audio files' });
            const body = await readBody(req, 60 * 1024 * 1024);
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

export default defineConfig({
  plugins: [characterStudio()],
  server: {
    // The studio rewrites characters.json; the studio page reloads it itself.
    watch: { ignored: ['**/characters.backup.json'] },
    // Multiplayer while developing: forward to the game server (npm run serve, or the launcher)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
  // the game server and launcher are plain Node files, not part of the web build
  build: { rollupOptions: { input: 'index.html' } },
});
