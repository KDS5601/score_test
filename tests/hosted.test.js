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
  async function login(role) {
    const res = await call('api/login', null, {
      role: role === 'staff' || role === 'owner' ? 'manager' : role,
      store: 'sinchon',
      password: pw + role,
      name: role,
      lane: 1,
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
