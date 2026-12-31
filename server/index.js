import { readIcons } from './icons.js';
import express from 'express';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { database } from './database.js';
import { auth } from './auth.js';
import { stores } from './stores.js';
import { realtime } from './live.js';
import { loginPage } from './shared.js';

const root = fileURLToPath(new URL('../', import.meta.url));
export async function createApp(dir = process.env.DATA_DIR || root + 'data') {
  const data = await database(dir);
  const app = express();
  const server = createServer(app);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(self), microphone=()',
    });
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  const lookup = auth(app, data, () => live.invalidate());
  const live = realtime(server, data, lookup);
  stores(app, data, live);
  app.get('/health', (_, res) => res.json({ ok: true }));
  const board = readFileSync(root + 'public/board/index.html', 'utf8');
  app.get(['/board/', '/board/index.html'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = lookup(req, req.query.sid);
    if (!user?.lane) return res.redirect('/?role=lane');
    const scope = user.store + '.' + user.lane;
    res.send(board.replace('<head>', '<head><meta name="station" content="' + scope + '">'));
  });
  app.get(['/manage/', '/manage/index.html'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = lookup(req, req.query.sid);
    if (!user || user.lane) return res.redirect('/');
    res.sendFile(root + 'public/manage/index.html');
  });
  const sprite = readIcons(root);
  app.get('/icons.svg', (_, res) => res.type('svg').send(sprite));
  const login = readFileSync(root + 'public/index.html', 'utf8');
  app.get(['/', '/index.html'], (_, res) =>
    res.set('Cache-Control', 'no-cache').send(loginPage(login, data.demoLanes()))
  );
  app.use(express.static(root + 'public', { index: false }));
  app.use((error, req, res, next) => {
    const status = error.name === 'MulterError' ? 413 : error.status || 500;
    if (status === 500) console.error(error);
    res.status(status).json({
      error:
        status === 413
          ? '파일이나 요청 크기가 너무 큽니다.'
          : status >= 500
            ? '서버 처리 중 문제가 발생했습니다.'
            : error.message,
    });
  });
  return {
    server,
    data,
    io: live.io,
    async close() {
      await new Promise((resolve) => live.io.close(resolve));
      data.db.close();
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--demo')) process.env.PUBLIC_DEMO = '1';
  const { server } = await createApp();
  server.listen(Number(process.env.PORT || 3000), process.env.HOST || '0.0.0.0', () => {
    console.log('ROBIN HOOD  http://localhost:' + server.address().port);
  });
}
