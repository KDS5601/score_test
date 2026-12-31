import multer from 'multer';
import { code, label, check, changeGames, demoStore, storeSettings, occupiedLanes, maxLanes } from './shared.js';
import { permit } from './auth.js';
import {
  changeCentral,
  controlled,
  centralConflict,
  centralSheet,
  centralScore,
  readSheet,
  readResults,
  saveSheet,
} from './central.js';

export function stores(app, data, live) {
  const { get, run, all, hash, atomic } = data;
  const owner = permit('owner');
  const admin = permit('owner', 'staff');
  const master = permit('master');
  const notify = (id, topic) => live.notify(id, topic);
  const ads = (id) => all('SELECT id,name FROM ads WHERE store=? ORDER BY position,id', id);
  app.get('/api/me', (req, res) => {
    const { name, role, store, branch, lane, lanes, settings } = req.user;
    const configuration = settings ? JSON.parse(settings) : {};
    const c = configuration.central;
    if (c) delete c.interrupted;
    const sheet =
      lane && controlled(c, lane) && c.started
        ? centralSheet(c, get(readSheet, store, lane, c.started)?.sheet)
        : undefined;
    const iceServers = configuration.camera && role !== 'staff' ? live.iceServers : [];
    res.json({
      name,
      role,
      store,
      branch,
      lane,
      lanes,
      maxLanes,
      demo: store === demoStore,
      settings: configuration,
      sheet,
      now: Date.now(),
      iceServers,
    });
  });
  app.get('/api/stores', master, (req, res) => {
    res.json(
      all('SELECT id,name,lanes,enabled FROM stores WHERE id<>? ORDER BY rowid', demoStore).map((s) => ({
        ...s,
        online: live.count(s.id),
      }))
    );
  });
  app.post('/api/stores', master, async (req, res) => {
    await data.addStore(req.body);
    res.json({ ok: true });
  });
  app.post('/api/enabled', master, (req, res) => {
    const { id, enabled } = req.body;
    check(typeof enabled === 'boolean');
    run('UPDATE stores SET enabled=? WHERE id=?', Number(enabled), code(id));
    if (!enabled) {
      run('DELETE FROM sessions WHERE store=?', id);
      live.invalidate();
    }
    res.json({ ok: true });
  });
  app.get('/api/staff', owner, (req, res) => {
    res.json(all("SELECT name FROM accounts WHERE store=? AND role='staff'", req.user.store));
  });
  app.post('/api/account', permit('master', 'owner'), async (req, res) => {
    const { role, store } = req.user;
    const name = code(req.body.name);
    const target = role === 'master' ? code(req.body.store) : store;
    check(get('SELECT 1 FROM stores WHERE id=?', target));
    const staff = !['owner', 'lane', 'master'].includes(name);
    check(role === 'master' ? name === 'owner' : staff || ['owner', 'lane'].includes(name));
    if (req.body.remove) {
      check(staff);
      run("DELETE FROM accounts WHERE store=? AND name=? AND role='staff'", target, name);
    } else {
      const password = await hash(req.body.password);
      if (staff) {
        check(
          !get('SELECT 1 FROM accounts WHERE store=? AND name=?', target, name),
          '이미 등록한 직원입니다.',
          409
        );
        run("INSERT INTO accounts VALUES(?,?,'staff',?)", target, name, password);
      } else {
        run('UPDATE accounts SET password=? WHERE store=? AND name=?', password, target, name);
        run('DELETE FROM sessions WHERE store=? AND name=? AND id<>?', target, name, req.user.id);
      }
    }
    live.invalidate();
    res.json({ ok: true });
  });
  app.post('/api/central', owner, (req, res) => {
    const { store } = req.user;
    const library =
      req.body.action === 'enable'
        ? JSON.parse(get('SELECT library FROM stores WHERE id=?', store).library)
        : null;
    const settings = changeCentral(req.user, req.body, live.busy(store), library);
    run('UPDATE stores SET settings=? WHERE id=?', JSON.stringify(settings), store);
    notify(store, 'settings');
    res.json({ ok: true });
  });
  app.get('/api/central', owner, (req, res) => {
    const c = JSON.parse(req.user.settings).central;
    res.json(c?.started ? all(readResults, req.user.store, c.started) : []);
  });
  app.post('/api/central-score', permit('lane'), (req, res) => {
    const { store, lane, settings } = req.user;
    check(live.owns(req.user, req.body.connection), '현재 연결된 사로에서만 입력하세요.', 403);
    const saved = get(readSheet, store, lane, JSON.parse(settings).central?.started || 0)?.sheet ?? null;
    const values = centralScore(req.user, req.body, saved);
    check(run(saveSheet(), ...values, store, req.body.rev, saved).changes, centralConflict, 409);
    notify(store, 'records');
    res.json({ ok: true });
  });
  app.post('/api/settings', owner, (req, res) => {
    const { store } = req.user;
    const { settings, lanes } = storeSettings(req.body, req.user);
    check(!live.hasLaneAbove(store, lanes), occupiedLanes, 409);
    atomic(() => {
      run('UPDATE stores SET settings=?,lanes=? WHERE id=?', JSON.stringify(settings), lanes, store);
      if (lanes < req.user.lanes) run('DELETE FROM sessions WHERE store=? AND lane>?', store, lanes);
    });
    if (!settings.camera) live.stopVideo(store);
    notify(store, 'settings');
    res.json({ ok: true, lanes, settings });
  });

  app.post('/api/sync', permit('owner', 'staff', 'lane'), (req, res) => {
    const { store, role } = req.user;
    const { op, revision } = req.body;
    const library = JSON.parse(get('SELECT library FROM stores WHERE id=?', store).library);
    if (op === 'read') {
      if (revision === library.revision) return res.status(204).end();
      return res.json(library);
    }
    check(role === 'owner', '매장 관리자만 게임 목록을 수정할 수 있습니다.', 403);
    changeGames(library, req.body);
    run('UPDATE stores SET library=? WHERE id=?', JSON.stringify(library), store);
    notify(store, 'games');
    res.json(library);
  });

  app.get('/api/ads', owner, (req, res) => res.json(ads(req.user.store)));
  app.get('/api/slides.json', permit('lane'), (req, res) => {
    const { store, settings } = req.user;
    const { seconds, ads: show } = JSON.parse(settings);
    res.json({ seconds, ids: show ? ads(store).map((item) => item.id) : [] });
  });
  app.get('/api/image/:id', permit('owner', 'lane'), (req, res) => {
    const ad = get('SELECT mime,image FROM ads WHERE store=? AND id=?', req.user.store, req.params.id);
    check(ad, '이미지를 찾을 수 없습니다.', 404);
    res.type(ad.mime).send(Buffer.from(ad.image));
  });
  const upload = multer({ limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 2 } });
  app.post('/api/ads', owner, upload.single('image'), (req, res) => {
    const { store } = req.user;
    const bytes = req.file?.buffer;
    const signature = bytes?.subarray(0, 12).toString('hex') ?? '';
    const mime = signature.startsWith('89504e470d0a1a0a')
      ? 'image/png'
      : signature.startsWith('ffd8ff')
        ? 'image/jpeg'
        : /^52494646.{8}57454250/.test(signature)
          ? 'image/webp'
          : '';
    check(mime && req.file.mimetype === mime, 'PNG, JPEG, WebP 이미지를 선택하세요.');
    const list = ads(store);
    check(list.length < 30, '광고는 최대 30장까지 등록할 수 있습니다.');
    run(
      'INSERT INTO ads(store,name,mime,image,position) VALUES(?,?,?,?,?)',
      store,
      label(req.body.title, 80),
      mime,
      bytes,
      list.length
    );
    notify(store, 'slides');
    res.json({ ok: true });
  });
  app.post('/api/order', owner, (req, res) => {
    const { id, step } = req.body;
    const { store } = req.user;
    const list = ads(store);
    const index = list.findIndex((item) => item.id === id);
    check(index >= 0 && (step === 0 || ([-1, 1].includes(step) && list[index + step])));
    atomic(() => {
      if (step === 0) {
        list.splice(index, 1);
        run('DELETE FROM ads WHERE store=? AND id=?', store, id);
      } else list.splice(index + step, 0, ...list.splice(index, 1));
      list.forEach((item, i) => run('UPDATE ads SET position=? WHERE store=? AND id=?', i, store, item.id));
    });
    notify(store, 'slides');
    res.json({ ok: true });
  });

  app.get('/api/records', admin, (req, res) => {
    const { store } = req.user;
    const days = Number(req.query.days || 1);
    check([1, 7, 30].includes(days));
    const offset = 9 * 3600000,
      day = 86400000;
    const since = Math.floor((Date.now() + offset) / day) * day - offset - (days - 1) * day;
    const args = [store, since];
    const where = 'FROM matches WHERE store=? AND updated>=?';
    const summary = all(
      'SELECT mode,count(*) AS count, sum(elapsed) AS total ' + where + ' GROUP BY mode ORDER BY count DESC',
      ...args
    );
    const records = all('SELECT * ' + where + ' ORDER BY updated DESC LIMIT 100', ...args);
    const ranking = all(
      `SELECT * ${where} AND done=1 AND mode='ranking'
      ORDER BY CAST(score AS REAL) DESC,elapsed LIMIT 10`,
      ...args
    );
    res.json({ summary, records, ranking });
  });
}
