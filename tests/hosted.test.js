import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { worker, verifier } from '../hosting/worker.js';

test('hosted HTTP transport enforces login, guards commands, handles duplicate leases and staff access', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync('hosting/drizzle/0000_stores.sql', 'utf8'));
  const pw = crypto.randomUUID();
  const env = {
    INITIAL_ACCOUNTS: JSON.stringify(
      Object.fromEntries(
        await Promise.all(
          ['lane', 'owner', 'staff', 'master'].map(async (role) => [role, await verifier(pw + role)])
        )
      )
    ),
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            const stmt = db.prepare(sql);
            return {
              run: () => ({ meta: stmt.run(...args) }),
              first: () => stmt.get(...args),
              all: () => ({ results: stmt.all(...args) }),
            };
          },
        };
      },
      batch(statements) {
        return statements.map((stmt) => stmt.all());
      },
    },
  };
  const app = worker({
    '/index.html': ['text/html', readFileSync('public/index.html', 'utf8')],
    '/manage/index.html': ['text/html', 'manager'],
    '/board/index.html': ['text/html', '<head>'],
  });
  async function call(endpoint, session, data) {
    const headers = { 'Content-Type': 'application/json', 'X-Robin': '1' };
    if (session) Object.assign(headers, { 'X-Session': session.sid, Cookie: session.cookie });
    return app.fetch(
      new Request('https://test.example/' + endpoint, {
        method: data ? 'POST' : 'GET',
        body: JSON.stringify(data),
        headers,
      }),
      env
    );
  }
  async function login(role, demo = false, number = 1) {
    const res = demo
      ? await call('api/demo', null, { role, lane: number })
      : await call('api/login', null, {
          role: role === 'staff' || role === 'owner' ? 'manager' : role,
          store: 'sinchon',
          password: pw + role,
          name: role,
          lane: number,
        });
    assert.equal(res.status, 200);
    return {
      ...(await res.json()),
      connection: crypto.randomUUID(),
      cookie: res.headers.get('set-cookie').split(';')[0],
    };
  }
  const owner = await login('owner'),
    staff = await login('staff'),
    lane = await login('lane');
  const live = async (user, op, more = {}) =>
    (await call('api/live', user, { op, connection: user.connection, ...more })).json();
  assert.equal((await call('api/me')).status, 401);
  assert.equal((await call('api/me', { ...staff, cookie: owner.cookie })).status, 401);
  assert.equal((await call('api/settings', staff, {})).status, 403);
  assert.equal((await call('api/records', lane)).status, 403);
  assert.equal((await call('manage/', lane)).status, 302);
  assert.match(await (await call('board/', lane)).text(), /sinchon\.1/);
  assert.equal((await live(lane, 'poll')).claimed, true);
  assert.equal((await live({ ...lane, connection: crypto.randomUUID() }, 'poll')).duplicate, true);
  const state = {
    status: 'idle',
    mode: '6',
    title: '정규',
    access: 'free',
    allowance: 0,
    maximum: 360,
    version: 1,
    revision: 1,
    elapsed: 0,
    score: '0',
    end: 1,
    ends: 6,
    offset: 0,
    rows: [],
  };
  await live(lane, 'poll', { state });
  const first = (await live(staff, 'poll')).states[0];
  const request = { ...first, action: 'start', minutes: 0 };
  await t.test('create and resize stores up to 1024 lanes and operate the last lane', async () => {
    const master = await login('master');
    const shop = { id: 'large', name: '대형 매장', ownerPassword: pw + 'a', lanePassword: pw + 'b' };
    assert.equal((await call('api/stores', master, { ...shop, lanes: 1025 })).status, 400);
    assert.equal((await call('api/stores', master, { ...shop, lanes: 1024 })).status, 200);
    const stores = await (await call('api/stores', master)).json();
    assert.equal(stores.find((s) => s.id === shop.id).lanes, 1024);
    assert.equal((await call('api/settings', owner, { lanes: 65 })).status, 200);
    assert.equal((await call('api/settings', owner, { lanes: 1024 })).status, 200);
    assert.equal((await call('api/open', owner, { lane: 1025 })).status, 400);
    const last = await login('lane', false, 1024);
    assert.match(await (await call('board/', last)).text(), /sinchon\.1024/);
    await live(last, 'poll', { state });
    const top = (await live(staff, 'poll')).states.find((s) => s.lane === 1024);
    const { key } = await live(staff, 'control', { request: { ...top, action: 'start', minutes: 0 } });
    assert.ok(key);
    assert.equal((await live(last, 'poll')).control.key, key);
    assert.equal((await call('api/settings', owner, { lanes: 1023 })).status, 409);
    await live(last, 'leave');
    assert.equal((await call('api/settings', owner, { lanes: 10 })).status, 200);
  });
  await t.test(
    'owners change lane count, protect connected lanes and retire removed device sessions',
    async () => {
      const profile = async (user) => (await call('api/me', user)).json();
      assert.equal((await profile(owner)).lanes, 10);
      assert.equal((await profile(owner)).branch, '신촌로빈훗 본점');
      assert.equal((await call('api/settings', staff, { lanes: 8 })).status, 403);
      assert.equal((await call('api/settings', lane, { lanes: 8 })).status, 403);
      for (const lanes of [0, -1, 1.2, 1025, '10', null])
        assert.equal((await call('api/settings', owner, { lanes })).status, 400);
      const last = await login('lane', false, 10);
      await live(last, 'poll', { state });
      const shrink = () => call('api/settings', owner, { lanes: 8, previousLanes: 10, language: 'en' });
      assert.equal((await shrink()).status, 409);
      assert.equal((await profile(owner)).settings.language, 'ko');
      assert.equal((await profile(last)).lane, 10);
      await live(last, 'leave');
      assert.equal((await shrink()).status, 200);
      assert.equal((await profile(staff)).lanes, 8);
      assert.equal((await profile(staff)).settings.language, 'en');
      assert.equal((await call('api/me', last)).status, 401);
      assert.equal((await call('api/open', owner, { lane: 9 })).status, 400);
      assert.equal((await shrink()).status, 409);
      assert.equal((await call('api/settings', owner, { lanes: 10, language: 'ko' })).status, 200);
      assert.equal((await call('api/me', last)).status, 401);
      assert.equal((await call('api/open', owner, { lane: 10 })).status, 200);
    }
  );
  await t.test('public demo is opt-in, isolated and never issues company or account privileges', async () => {
    assert.doesNotMatch(await (await call('')).text(), /data-demo-lanes/);
    assert.equal((await call('api/demo', null, { role: 'owner' })).status, 403);
    env.PUBLIC_DEMO = '1';
    assert.match(await (await call('')).text(), /data-demo-lanes="10"/);
    for (const data of [{ role: 'master' }, { role: 'owner', store: 'sinchon' }, { role: 'lane', lane: 11 }])
      assert.equal((await call('api/demo', null, data)).status, 400);
    const manager = await login('owner', true);
    const employee = await login('staff', true);
    const device = await login('lane', true);
    assert.equal((await (await call('api/me', manager)).json()).demo, true);
    assert.equal((await (await call('api/me', owner)).json()).demo, false);
    assert.equal((await call('api/stores', manager)).status, 403);
    assert.equal((await call('api/account', manager, { name: 'staff', remove: true })).status, 403);
    assert.equal((await call('api/settings', manager, { camera: true })).status, 403);
    assert.equal((await call('api/ads', manager, {})).status, 403);
    assert.equal((await call('api/open', employee, { lane: 2 })).status, 403);
    assert.equal((await call('api/open', manager, { lane: 2 })).status, 200);
    assert.equal((await call('api/settings', manager, { lanes: 1024 })).status, 200);
    assert.match(await (await call('')).text(), /data-demo-lanes="1024"/);
    assert.equal((await (await call('api/demo-lanes')).json()).lanes, 1024);
    assert.equal((await call('api/demo', null, { role: 'lane', lane: 1025 })).status, 400);
    assert.equal((await (await call('api/me', owner)).json()).lanes, 10);
    assert.equal((await (await call('api/me', employee)).json()).lanes, 1024);
    const extra = await login('lane', true, 1024);
    assert.equal((await (await call('api/me', extra)).json()).lane, 1024);
    assert.equal((await call('api/settings', manager, { lanes: 6 })).status, 200);
    assert.equal((await call('api/demo', null, { role: 'lane', lane: 7 })).status, 400);
    assert.match(await (await call('')).text(), /data-demo-lanes="6"/);
    assert.deepEqual((await live(manager, 'poll')).states, []);
    assert.ok((await live(manager, 'control', { request })).error);
    await live(device, 'poll', { state });
    assert.equal((await live(employee, 'poll')).states[0].connection, device.connection);
    assert.equal((await live(owner, 'poll')).states[0].connection, lane.connection);
    assert.equal((await call('api/logout', employee, {})).status, 200);
    assert.equal((await call('api/me', employee)).status, 401);
    delete env.PUBLIC_DEMO;
    assert.equal((await call('api/me', manager)).status, 401);
    assert.equal((await call('api/me', device)).status, 401);
    assert.equal((await call('api/me', owner)).status, 200);
  });
  assert.ok((await live(staff, 'control', { request: { ...request, action: 'access', value: 'staff' } })).error);
  const { key } = await live(staff, 'control', { request });
  assert.ok(key);
  assert.ok((await live(owner, 'control', { request })).error);
  assert.equal((await live(lane, 'poll')).control.command.action, 'start');
  await live(lane, 'poll', {
    ack: { key, ok: true },
    state: { ...state, status: 'playing', version: 2, revision: 2 },
  });
  assert.equal((await live(staff, 'review', { lane: 1, key })).ok, true);
  assert.ok((await live(owner, 'control', { request })).error);
  assert.equal((await live(owner, 'poll')).states[0].status, 'playing');
  await live(lane, 'result', { result: { ...state, started: Date.now(), score: '123', done: true } });
  assert.equal((await (await call('api/records', staff)).json()).records[0].score, '123');
  await call('api/account', owner, { name: 'staff', remove: true });
  assert.equal((await call('api/me', staff)).status, 401);
  await live(lane, 'leave');
  assert.equal((await live(owner, 'poll')).states.length, 0);
});
