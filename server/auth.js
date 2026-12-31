import { createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { matches, secret } from './database.js';
import { check, code, checkDemoWrite, demoLogin, demoStore } from './shared.js';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const day = 86400000;
export function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  if (process.env.PUBLIC_ORIGIN) return origin === process.env.PUBLIC_ORIGIN;
  return [req.headers.host, process.env.CODEX_PREVIEW_HOST].some(
    (host) => host && (origin === 'https://' + host || origin === 'http://' + host)
  );
}

export function auth(app, data, invalidate) {
  const { get, run, demoEnabled } = data;
  function lookup(req, sid) {
    if (typeof sid !== 'string' || !/^[\w-]{32}$/.test(sid)) return;
    const key = 'rh-' + sid + '=';
    const cookie = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(key));
    if (!cookie) return;
    const user = get(
      `SELECT s.id,s.store,s.name,a.role,s.lane,s.expires,
        b.name AS branch,b.lanes,b.settings FROM sessions s
      JOIN accounts a ON s.store=a.store AND s.name=a.name
      LEFT JOIN stores b ON b.id=s.store
      WHERE s.id=? AND s.digest=? AND s.expires>? AND (a.role='master' OR (b.enabled=1 AND s.lane<=b.lanes))`,
      sid,
      digest(cookie.slice(key.length)),
      Date.now()
    );
    if (user?.store !== demoStore || demoEnabled) return user;
  }
  function issue(req, res, store, name, lane = 0) {
    const sid = secret();
    const token = secret();
    const ttl = lane && store !== demoStore ? 30 * day : day / 2;
    run('DELETE FROM sessions WHERE expires<=?', Date.now());
    run('INSERT INTO sessions VALUES(?,?,?,?,?,?)', sid, digest(token), store, name, lane, Date.now() + ttl);
    res.cookie('rh-' + sid, token, {
      maxAge: ttl,
      httpOnly: true,
      sameSite: 'strict',
      secure:
        req.secure ||
        req.headers.origin?.startsWith('https://') ||
        !!process.env.PUBLIC_ORIGIN?.startsWith('https://'),
    });
    res.json({ sid, path: (lane ? '/board/' : '/manage/') + '?sid=' + sid });
  }
  function validLane(store, lane) {
    check(store && Number.isInteger(lane) && lane >= 1 && lane <= store.lanes, '등록된 사대 번호를 확인하세요.');
  }
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    check(
      sameSite(req) && (req.method === 'GET' || req.headers['x-robin'] === '1'),
      '허용되지 않은 요청입니다.',
      403
    );
    next();
  });
  app.get('/api/demo-lanes', (_, res) => res.json({ lanes: data.demoLanes() }));
  app.post(
    '/api/demo',
    rateLimit({ windowMs: 60000, limit: 30, message: { error: '1분 후 다시 시도하세요.' } }),
    (req, res) => {
      const { name, lane } = demoLogin(demoEnabled, req.body, data.demoLanes());
      issue(req, res, demoStore, name, lane);
    }
  );
  app.post(
    '/api/login',
    rateLimit({
      windowMs: 60000,
      limit: 20,
      skipSuccessfulRequests: true,
      message: { error: '잠시 후 다시 로그인하세요.' },
    }),
    async (req, res) => {
      const { role, password, lane } = req.body;
      check(['master', 'manager', 'lane'].includes(role));
      const store = role === 'master' ? '' : code(req.body.store);
      const name = role === 'manager' ? code(req.body.name) : role;
      const account = get('SELECT * FROM accounts WHERE store=? AND name=?', store, name);
      const actual = await matches(
        password,
        account?.password ?? get("SELECT password FROM accounts WHERE store=''").password
      );
      check(
        actual &&
          account &&
          (role === 'manager' ? ['owner', 'staff'].includes(account.role) : account.role === role) &&
          get('SELECT 1 FROM accounts WHERE store=? AND name=? AND password=?', store, name, account.password),
        '매장 코드와 로그인 정보를 확인하세요.',
        401
      );
      const shop = get('SELECT * FROM stores WHERE id=?', store);
      check(!store || shop?.enabled, '현재 이용이 중지된 매장입니다.', 403);
      if (role === 'lane') validLane(shop, lane);
      issue(req, res, store, name, role === 'lane' ? lane : 0);
    }
  );
  app.use('/api', (req, res, next) => {
    req.user = lookup(req, req.get('X-Session') || req.query.sid);
    check(req.user, '다시 로그인해 주세요.', 401);
    if (req.method === 'POST' && req.user.store === demoStore)
      checkDemoWrite(req.path.slice(1).toLowerCase().replace(/\/$/, ''), req.body);
    next();
  });
  app.post('/api/logout', (req, res) => {
    run('DELETE FROM sessions WHERE id=?', req.user.id);
    res.clearCookie('rh-' + req.user.id);
    res.json({ ok: true });
    invalidate();
  });
  app.post('/api/open', permit('owner'), (req, res) => {
    validLane(req.user, req.body.lane);
    issue(req, res, req.user.store, 'lane', req.body.lane);
  });
  return lookup;
}

export function permit(...roles) {
  return (req, res, next) => {
    check(roles.includes(req.user.role), '권한이 없습니다.', 403);
    next();
  };
}
