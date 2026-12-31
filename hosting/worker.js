// HTTP service for the hosted test site. The Node edition uses Socket.IO instead.
import { check, code, label, defaults, examples, changeGames, commandFor } from '../server/shared.js';
import { demoStore, demoSeed, demoLogin, loginPage, checkDemoWrite } from '../server/shared.js';
import { sinchon, storeSettings, occupiedLanes, maxLanes, validateLaneCount } from '../server/shared.js';
import { live, lease } from './live.js';
import { changeCentral, controlled, centralConflict, centralSheet } from '../server/central.js';
import { centralScore, readSheet, readResults, saveSheet } from '../server/central.js';

const encode = (text) => new TextEncoder().encode(text);
const base64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('/', '_')
    .replaceAll('+', '-');
const random = () => base64(crypto.getRandomValues(new Uint8Array(24)));
const digest = async (text) => base64(await crypto.subtle.digest('SHA-256', encode(text)));
const day = 86400000;
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const ok = () => json({ ok: true });
const invalid = () => check(false, '매장 코드와 로그인 정보를 확인하세요.', 401);
const stringify = JSON.stringify;

export async function verifier(password, salt = random()) {
  check(
    typeof password === 'string' && password.length >= 10 && password.length <= 128,
    '비밀번호는 10~128자로 입력하세요.'
  );
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  const bytes = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encode(salt), iterations: 100000 },
    key,
    256
  );
  return salt + '.' + base64(bytes);
}

function sql(db) {
  const q = (text, ...params) => db.prepare(text).bind(...params);
  const one = (...args) => q(...args).first();
  const all = async (...args) => (await q(...args).all()).results;
  const run = (...args) => q(...args).run();
  const batch = (parts) => db.batch(parts);
  const storeRow = (id, name, lanes) => [
    id,
    name,
    lanes,
    stringify(defaults),
    stringify({ revision: 1, games: examples }),
  ];
  return { q, one, all, run, batch, storeRow };
}

async function login(req, env, db, form, issue, demo) {
  const { q, one, run, batch, storeRow } = db;
  const ip = (demo ? 'demo-' : '') + (await digest(req.headers.get('cf-connecting-ip') || 'local'));
  const now = Date.now();
  const attempts = await one(
    `INSERT INTO attempts VALUES (?,?,1)
    ON CONFLICT(source) DO UPDATE SET start=CASE WHEN start<? THEN excluded.start ELSE start END,
    count=CASE WHEN start<? THEN 1 ELSE count+1 END RETURNING count`,
    ip,
    now,
    now - 60000,
    now - 60000
  );
  check(attempts.count <= 30, '요청이 많습니다. 1분 후 다시 시도하세요.', 429);
  if (demo) {
    const shop = await one('SELECT lanes FROM stores WHERE id=?', demoStore);
    const entry = demoLogin(env.PUBLIC_DEMO === '1', form, shop?.lanes ?? sinchon.lanes);
    if (!shop) await batch(demoSeed().map((args) => q(...args)));
    await batch([
      q('DELETE FROM attempts WHERE start<?', now - day),
      q('DELETE FROM sessions WHERE expires<=?', now),
    ]);
    return issue(demoStore, entry.name, entry.lane, '');
  }
  const { role, password } = form;
  const store = role === 'master' ? '' : code(form.store);
  const name = role === 'manager' ? code(form.name) : role;
  check(['manager', 'lane', 'master'].includes(role));
  if (!(await one("SELECT 1 FROM accounts WHERE store='' AND name='master'"))) {
    check(env.INITIAL_ACCOUNTS, '초기 계정 설정이 필요합니다.', 503);
    const initial = JSON.parse(env.INITIAL_ACCOUNTS);
    await batch([
      q(
        'INSERT OR IGNORE INTO stores(id,name,lanes,settings,library) VALUES(?,?,?,?,?)',
        ...storeRow(sinchon.id, sinchon.name, sinchon.lanes)
      ),
      ...['master', 'owner', 'lane', 'staff'].map((r) =>
        q('INSERT OR IGNORE INTO accounts VALUES(?,?,?,?)', r === 'master' ? '' : 'sinchon', r, r, initial[r])
      ),
    ]);
  }
  const user = await one('SELECT * FROM accounts WHERE store=? AND name=?', store, name);
  const actual = await verifier(password, user?.password.split('.')[0]);
  if (
    !user ||
    actual !== user.password ||
    (role === 'manager' ? !['owner', 'staff'].includes(user.role) : user.role !== role)
  )
    invalid();
  const shop = await one('SELECT * FROM stores WHERE id=?', store);
  if (store === sinchon.id && shop?.name === '신촌점') {
    await run("UPDATE stores SET name=? WHERE id=? AND name='신촌점'", sinchon.name, store);
  }
  check(!store || shop?.enabled, '현재 이용이 중지된 매장입니다.', 403);
  const lane = role === 'lane' ? form.lane : 0;
  if (role === 'lane') check(Number.isInteger(lane) && lane >= 1 && lane <= shop.lanes, '사대 번호를 확인하세요.');
  await batch([
    q('DELETE FROM attempts WHERE source=? OR start<?', ip, now - day),
    q('DELETE FROM sessions WHERE expires<=?', now),
    q('DELETE FROM calls WHERE seen<?', now - 30000),
    q('DELETE FROM stations WHERE seen<?', now - 60000),
  ]);
  return issue(store, name, lane, actual);
}

async function serve(req, env, assets) {
  const url = new URL(req.url);
  const path = url.pathname;
  const isBoard = path === '/board/' || path === '/board/index.html';
  const isAdmin = path === '/manage/' || path === '/manage/index.html';
  const apiRoute = path.startsWith('/api/');
  const post = req.method === 'POST';
  check(req.method === 'GET' || post, '허용되지 않은 요청입니다.', 405);
  if (!isBoard && !isAdmin && !apiRoute) {
    check(!post);
    const index = path === '/' || path === '/index.html';
    const asset = assets[index ? '/index.html' : path];
    if (!asset) return new Response('Not found', { status: 404 });
    const [mime, content, binary] = asset;
    const headers = { 'Content-Type': mime, 'Cache-Control': binary ? 'public,max-age=86400' : 'no-cache' };
    if (index && env.PUBLIC_DEMO === '1') {
      const shop = await sql(env.DB).one('SELECT lanes FROM stores WHERE id=?', demoStore);
      return new Response(loginPage(content, shop?.lanes ?? sinchon.lanes), { headers });
    }
    return new Response(binary ? Uint8Array.from(atob(content), (x) => x.charCodeAt(0)) : content, {
      headers,
    });
  }
  if (post) {
    check(
      req.headers.get('X-Robin') === '1' &&
        (!req.headers.has('origin') || req.headers.get('origin') === url.origin),
      '허용되지 않은 요청입니다.',
      403
    );
    check(
      Number(req.headers.get('content-length') || 0) <= (path === '/api/ads' ? 3300000 : 128 * 1024),
      '요청 크기가 너무 큽니다.',
      413
    );
  }
  const db = sql(env.DB);
  const { q, one, all, run, batch, storeRow } = db;
  if (!post && path === '/api/demo-lanes') {
    if (env.PUBLIC_DEMO !== '1') return json({ lanes: 0 });
    const shop = await one('SELECT lanes FROM stores WHERE id=?', demoStore);
    return json({ lanes: shop?.lanes ?? sinchon.lanes });
  }
  async function issue(store, name, lane, hash) {
    const sid = random(),
      token = random(),
      ttl = lane && store !== demoStore ? 30 * day : day / 2;
    const inserted = await run(
      `INSERT INTO sessions SELECT ?,?,store,name,?,? FROM accounts
      WHERE store=? AND name=? AND (password=? OR ? IS NULL)
        AND (?=0 OR EXISTS(SELECT 1 FROM stores WHERE id=accounts.store AND lanes>=?))`,
      sid,
      await digest(token),
      lane,
      Date.now() + ttl,
      store,
      name,
      hash,
      hash,
      lane,
      lane
    );
    if (!inserted.meta.changes) invalid();
    return json({ sid, path: (lane ? '/board/' : '/manage/') + '?sid=' + sid }, 200, {
      'Set-Cookie':
        'rh-' + sid + '=' + token + '; Path=/; Secure; SameSite=Strict; HttpOnly; Max-Age=' + ttl / 1000,
    });
  }
  let body = {};
  if (post && path !== '/api/ads') {
    check(req.headers.get('content-type')?.includes('application/json'));
    body = await req.json();
    check(body && typeof body === 'object');
  }
  // Judge a complete submission by server receipt, before database round trips.
  const receivedAt = Date.now();
  if (post && (path === '/api/login' || path === '/api/demo'))
    return login(req, env, db, body, issue, path === '/api/demo');
  const sid = req.headers.get('X-Session') || url.searchParams.get('sid');
  const key = 'rh-' + sid + '=';
  const cookie = (req.headers.get('cookie') || '').split(/;\s*/).find((s) => s.startsWith(key));
  const session =
    cookie &&
    (await one(
      `SELECT s.id,s.store,s.name,s.lane,s.expires,a.role,b.name AS branch,
    b.lanes,b.settings,b.settingsRev,b.gamesRev,b.slidesRev,b.recordsRev
    FROM sessions s JOIN accounts a ON s.store=a.store AND s.name=a.name
    LEFT JOIN stores b ON b.id=s.store WHERE s.id=? AND s.digest=? AND s.expires>?
      AND (a.role='master' OR (b.enabled=1 AND s.lane<=b.lanes))`,
      sid,
      await digest(cookie.slice(key.length)),
      Date.now()
    ));
  const user = session?.store === demoStore && env.PUBLIC_DEMO !== '1' ? null : session;
  if (isBoard || isAdmin) {
    if (!user || isBoard !== !!user.lane)
      return new Response(null, { status: 302, headers: { Location: isBoard ? '/?role=lane' : '/' } });
    const html = assets[isBoard ? '/board/index.html' : '/manage/index.html'][1];
    return new Response(
      isBoard ? html.replace('<head>', `<head><meta name="station" content="${user.store}.${user.lane}">`) : html,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
  check(user, '다시 로그인해 주세요.', 401);
  const { role, store, lane, name, branch, lanes } = user;
  if (post && store === demoStore) checkDemoWrite(path.slice(5), body);
  const settings = user.settings ? JSON.parse(user.settings) : {};
  const permit = (...roles) => check(roles.includes(role), '권한이 없습니다.', 403);
  const method = req.method + ' ' + path.slice(5);
  const c = settings.central;
  if (method === 'GET me' && c) delete c.interrupted;
  if (method === 'GET me')
    return json({
      role,
      store,
      lane,
      name,
      branch,
      lanes,
      maxLanes,
      demo: store === demoStore,
      settings,
      sheet:
        lane && controlled(c, lane) && c.started
          ? centralSheet(c, (await one(readSheet, store, lane, c.started))?.sheet)
          : undefined,
      now: Date.now(),
      relay: false,
      iceServers: settings.camera && role !== 'staff' ? JSON.parse(env.ICE_SERVERS || '[]') : [],
    });
  if (method === 'POST logout') {
    await run('DELETE FROM sessions WHERE id=?', sid);
    return json({ ok: true }, 200, {
      'Set-Cookie': 'rh-' + sid + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
    });
  }
  if (method === 'POST open') {
    permit('owner');
    check(Number.isInteger(body.lane) && body.lane > 0 && body.lane <= lanes);
    return issue(store, 'lane', body.lane, null);
  }
  if (method === 'GET stores') {
    permit('master');
    return json(
      await all(
        `SELECT id,name,lanes,enabled,(SELECT count(*) FROM stations WHERE store=stores.id AND seen>? AND state IS NOT NULL) AS online FROM stores WHERE id<>? ORDER BY rowid`,
        Date.now() - 22000,
        demoStore
      )
    );
  }
  if (method === 'POST stores') {
    permit('master');
    const id = code(body.id),
      title = label(body.name);
    validateLaneCount(body.lanes);
    check(body.ownerPassword !== body.lanePassword, '관리자와 사대의 비밀번호를 다르게 설정하세요.');
    check(!(await one('SELECT 1 FROM stores WHERE id=?', id)), '이미 등록한 매장입니다.', 409);
    const owner = await verifier(body.ownerPassword),
      device = await verifier(body.lanePassword);
    await batch([
      q(
        'INSERT INTO stores(id,name,lanes,settings,library) VALUES(?,?,?,?,?)',
        ...storeRow(id, title, body.lanes)
      ),
      q("INSERT INTO accounts VALUES(?,'owner','owner',?)", id, owner),
      q("INSERT INTO accounts VALUES(?,'lane','lane',?)", id, device),
    ]);
    return ok();
  }
  if (method === 'POST enabled') {
    permit('master');
    check(typeof body.enabled === 'boolean');
    const parts = [q('UPDATE stores SET enabled=? WHERE id=?', Number(body.enabled), code(body.id))];
    if (!body.enabled) parts.push(q('DELETE FROM sessions WHERE store=?', body.id));
    await batch(parts);
    return ok();
  }
  if (method === 'POST account') {
    permit('owner', 'master');
    const name = code(body.name);
    const target = role === 'master' ? code(body.store) : store;
    const staff = !['owner', 'lane', 'master'].includes(name);
    check(role === 'master' ? name === 'owner' : name !== 'master');
    check(await one('SELECT 1 FROM stores WHERE id=?', target));
    if (body.remove) {
      check(staff);
      await run("DELETE FROM accounts WHERE store=? AND name=? AND role='staff'", target, name);
    } else {
      const hashed = await verifier(body.password);
      if (staff)
        check(
          (await run("INSERT OR IGNORE INTO accounts VALUES(?,?,'staff',?)", target, name, hashed)).meta.changes,
          '이미 등록한 직원입니다.',
          409
        );
      else
        await batch([
          q('UPDATE accounts SET password=? WHERE store=? AND name=?', hashed, target, name),
          q('DELETE FROM sessions WHERE store=? AND name=? AND id<>?', target, name, sid),
        ]);
    }
    return ok();
  }
  permit('owner', 'staff', 'lane');
  if (method === 'GET staff') {
    permit('owner');
    return json(await all("SELECT name FROM accounts WHERE store=? AND role='staff'", store));
  }
  if (method === 'POST central') {
    permit('owner');
    const enabling = body.action === 'enable';
    const now = Date.now();
    const busy = enabling
      ? await all(
          `SELECT lane, json_extract(state,'$.started') AS started,
              (pending IS NOT NULL AND deadline>? AND result IS NULL) AS pending
             FROM stations WHERE store=? AND seen>? AND
              (json_extract(state,'$.status')<>'idle' OR (pending IS NOT NULL AND deadline>? AND result IS NULL))`,
          now,
          store,
          now - lease,
          now
        )
      : [];
    const next = changeCentral(
      user,
      body,
      busy,
      enabling ? JSON.parse((await one('SELECT library FROM stores WHERE id=?', store)).library) : null
    );
    // Recheck the target lanes in the write. Polls and new commands can arrive
    // on other Workers between reading the station list and changing settings.
    const guard = enabling
      ? ` AND NOT EXISTS (
      SELECT 1 FROM stations WHERE store=? AND seen>?
        AND (?='all' OR lane IN (SELECT value FROM json_each(?)))
        AND ((pending IS NOT NULL AND deadline>? AND result IS NULL)
          OR (json_extract(state,'$.status')<>'idle' AND
            coalesce(json_extract(state,'$.started'),0) IS NOT json_extract(?, '$."' || lane || '"')))
    )`
      : '';
    const result = await run(
      'UPDATE stores SET settings=?,settingsRev=settingsRev+1 WHERE id=? AND settingsRev=?' + guard,
      stringify(next),
      store,
      user.settingsRev,
      ...(enabling
        ? [
            store,
            now - lease,
            next.central.scope,
            stringify(next.central.lanes),
            now,
            stringify(next.central.interrupted ?? {}),
          ]
        : [])
    );
    check(result.meta.changes, centralConflict, 409);
    return ok();
  }
  if (method === 'GET central') {
    permit('owner');
    return json(c?.started ? await all(readResults, store, c.started) : []);
  }
  if (method === 'POST central-score') {
    permit('lane');
    check(typeof body.connection === 'string');
    const saved = (await one(readSheet, store, lane, c?.started || 0))?.sheet ?? null;
    const values = centralScore(user, body, saved, receivedAt);
    const [written] = await batch([
      q(
        saveSheet(true) + ' RETURNING lane',
        ...values,
        store,
        body.rev,
        store,
        lane,
        sid,
        body.connection,
        Date.now() - lease,
        saved
      ),
      q('UPDATE stores SET recordsRev=recordsRev+1 WHERE id=? AND changes()>0', store),
    ]);
    check(written.results.length, centralConflict, 409);
    return ok();
  }
  if (method === 'POST settings') {
    permit('owner');
    const { settings: next, lanes: count } = storeSettings(body, user);
    // Check station leases inside the write so a newly connected lane cannot be removed.
    const updates = [
      q(
        `UPDATE stores SET settings=?,lanes=?,settingsRev=settingsRev+1 WHERE id=? AND settingsRev=?
          AND NOT EXISTS(SELECT 1 FROM stations WHERE store=? AND lane>? AND seen>?)
          RETURNING lanes`,
        stringify(next),
        count,
        store,
        user.settingsRev,
        store,
        count,
        Date.now() - lease
      ),
    ];
    if (count < lanes) {
      updates.push(
        q('DELETE FROM sessions WHERE store=? AND lane>(SELECT lanes FROM stores WHERE id=?)', store, store)
      );
      updates.push(
        q('DELETE FROM calls WHERE store=? AND lane>(SELECT lanes FROM stores WHERE id=?)', store, store)
      );
    }
    if (!next.camera && settings.camera)
      updates.push(
        q(
          "DELETE FROM calls WHERE store=? AND (SELECT json_extract(settings,'$.camera') FROM stores WHERE id=?)=0",
          store,
          store
        )
      );
    const [saved] = await batch(updates);
    check(saved.results.length, count < lanes ? occupiedLanes : '설정이 변경되었습니다. 다시 확인하세요.', 409);
    return json({ ok: true, lanes: count, settings: next });
  }
  if (method === 'POST sync') {
    const saved = await one('SELECT library FROM stores WHERE id=?', store);
    const library = JSON.parse(saved.library);
    if (body.op === 'read')
      return body.revision === library.revision ? new Response(null, { status: 204 }) : json(library);
    permit('owner');
    changeGames(library, body);
    const updated = await run(
      'UPDATE stores SET library=?,gamesRev=gamesRev+1 WHERE id=? AND library=?',
      stringify(library),
      store,
      saved.library
    );
    check(updated.meta.changes, '목록이 변경되었습니다. 다시 확인하세요.', 409);
    return json(library);
  }
  if (method === 'GET records') {
    permit('owner', 'staff');
    const days = Number(url.searchParams.get('days') || 1);
    check([1, 7, 30].includes(days));
    const offset = 9 * 3600000,
      since = Math.floor((Date.now() + offset) / day) * day - offset - (days - 1) * day;
    const where = ' FROM matches WHERE store=? AND updated>=? ';
    const [summary, records, ranking] = await batch([
      q(
        'SELECT mode,count(*) AS count,sum(elapsed) AS total' + where + 'GROUP BY mode ORDER BY count DESC',
        store,
        since
      ),
      q('SELECT *' + where + 'ORDER BY updated DESC LIMIT 100', store, since),
      q(
        'SELECT *' + where + "AND done=1 AND mode='ranking' ORDER BY CAST(score AS REAL) DESC,elapsed LIMIT 10",
        store,
        since
      ),
    ]);
    return json({ summary: summary.results, records: records.results, ranking: ranking.results });
  }
  if (method === 'POST live') return json(await live(db, user, body, settings));
  return advertisement(req, env, db, method, user, settings, body, permit);
}

async function advertisement(req, env, db, method, user, settings, body, permit) {
  const { one, all, q, batch } = db;
  const { store } = user;
  if (/^GET image\/\d+$/.test(method)) {
    permit('owner', 'lane');
    const item = await one('SELECT file,mime FROM ads WHERE store=? AND id=?', store, method.split('/')[1]);
    const image = item && (await env.BUCKET.get(item.file));
    check(image, '광고를 찾을 수 없습니다.', 404);
    return new Response(image.body, { headers: { 'Content-Type': item.mime } });
  }
  if (method === 'GET slides.json') {
    permit('lane');
    const ads = settings.ads ? await all('SELECT id FROM ads WHERE store=? ORDER BY position,id', store) : [];
    return json({ seconds: settings.seconds, ids: ads.map((s) => s.id) });
  }
  permit('owner');
  const list = await all('SELECT id,name,file FROM ads WHERE store=? ORDER BY position,id', store);
  const change = q('UPDATE stores SET slidesRev=slidesRev+1 WHERE id=?', store);
  if (method === 'GET ads') return json(list.map(({ id, name }) => ({ id, name })));
  if (method === 'POST order') {
    const { id, step } = body;
    const i = list.findIndex((a) => a.id === id);
    check(i >= 0 && (step === 0 || ([-1, 1].includes(step) && list[i + step])));
    const [ad] = list.splice(i, 1);
    const parts = [change];
    if (step) list.splice(i + step, 0, ad);
    else parts.push(q('DELETE FROM ads WHERE id=? AND store=?', id, store));
    await batch([
      ...parts,
      ...list.map((row, j) => q('UPDATE ads SET position=? WHERE id=? AND store=?', j, row.id, store)),
    ]);
    if (!step) await env.BUCKET.delete(ad.file);
    return ok();
  }
  if (method === 'POST ads') {
    const form = await req.formData();
    const title = label(form.get('title'), 80),
      img = form.get('image');
    check(list.length < 30 && img?.size <= 3 * 1024 * 1024, '광고는 최대 30장, 장당 3MB 이하입니다.');
    const bytes = await img.arrayBuffer();
    const head = Array.from(new Uint8Array(bytes).slice(0, 12), (n) => n.toString(16).padStart(2, '0')).join('');
    const mime = head.startsWith('89504e470d0a1a0a')
      ? 'image/png'
      : head.startsWith('ffd8ff')
        ? 'image/jpeg'
        : /^52494646.{8}57454250/.test(head)
          ? 'image/webp'
          : '';
    check(mime && mime === img.type, '이미지 형식을 확인하세요.');
    const key = store + '/' + random();
    await env.BUCKET.put(key, bytes);
    try {
      await batch([
        change,
        q(
          'INSERT INTO ads(store,name,file,mime,position) VALUES(?,?,?,?,?)',
          store,
          title,
          key,
          mime,
          list.length
        ),
      ]);
    } catch (error) {
      await env.BUCKET.delete(key);
      throw error;
    }
    return ok();
  }
  return new Response(null, { status: 404 });
}

export function worker(assets) {
  return {
    async fetch(request, env) {
      let res;
      try {
        res = await serve(request, env, assets);
      } catch (e) {
        if (!e.status) console.error('Request failed', e.name);
        res = json({ error: e.status ? e.message : '요청을 처리할 수 없습니다.' }, e.status || 500);
      }
      const h = res.headers;
      h.set('X-Content-Type-Options', 'nosniff');
      h.set('Referrer-Policy', 'no-referrer');
      h.set('Permissions-Policy', 'camera=(self), microphone=()');
      h.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
      );
      if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
      return res;
    },
  };
}
