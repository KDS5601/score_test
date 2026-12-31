import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
import { createApp } from '../server/index.js';

test(
  'separate stores, sessions, permissions, sync, stale commands and revocation',
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'robin-test-'));
    const masterKey = (process.env.MASTER_PASSWORD = randomUUID());
    const ownerKey = (process.env.OWNER_PASSWORD = randomUUID());
    const laneKey = (process.env.LANE_PASSWORD = randomUUID());
    delete process.env.PUBLIC_ORIGIN;
    const app = await createApp(dir);
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + app.server.address().port;
    const sockets = [];
    t.after(async () => {
      sockets.forEach((s) => s.close());
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    });
    function request(path, user, body, origin = url) {
      const headers = { 'X-Robin': '1', Origin: origin };
      if (user) Object.assign(headers, { 'X-Session': user.sid, Cookie: user.cookie });
      if (body && !(body instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
      }
      return fetch(url + '/api/' + path, { headers, method: body ? 'POST' : 'GET', body });
    }
    async function login(role, password, store = 'sinchon', name = 'owner') {
      const response = await request('login', null, { role, password, store, name, lane: 1 });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Strict/);
      return { ...(await response.json()), cookie: cookie.split(';')[0] };
    }
    async function connect(user, expected = 'connect') {
      const client = io(url, {
        auth: { sid: user.sid },
        extraHeaders: { Cookie: user.cookie },
        transports: ['websocket'],
        reconnection: false,
      });
      sockets.push(client);
      await once(client, expected);
      return client;
    }
    const master = await login('master', masterKey);
    const a = await login('manager', ownerKey);
    const lane = await login('lane', laneKey);
    const input = { id: 'east', name: '동쪽', lanes: 3, ownerPassword: randomUUID(), lanePassword: randomUUID() };
    assert.equal((await request('stores', a, input)).status, 403);
    assert.equal((await request('stores', master, { ...input, id: 'large', lanes: 1025 })).status, 400);
    assert.equal((await request('stores', master, { ...input, id: 'large', lanes: 1024 })).status, 200);
    assert.equal((await request('stores', master, input)).status, 200);
    const b = await login('manager', input.ownerPassword, input.id);
    assert.equal((await request('me')).status, 401);
    assert.equal((await request('me', { ...lane, sid: a.sid })).status, 401);
    assert.equal((await request('me', a, null, 'https://other.example')).status, 403);
    assert.equal((await request('records', lane)).status, 403);
    assert.equal((await request('settings', lane, {})).status, 403);
    const name = 'staff1',
      password = randomUUID();
    assert.equal((await request('account', a, { name, password })).status, 200);
    const staff = await login('manager', password, 'sinchon', name);
    assert.equal((await request('open', staff, { lane: 2 })).status, 403);
    assert.equal((await request('sync', staff, { op: 'delete', game: { id: 'speed', version: 1 } })).status, 403);
    const read = async (user) => (await request('sync', user, { op: 'read' })).json();
    const game = (await read(a)).games[0];
    const save = { op: 'save', game: { ...game, name: '신촌 전용' } };
    assert.equal((await request('sync', lane, save)).status, 403);
    assert.equal((await request('sync', a, save)).status, 200);
    assert.equal((await request('sync', a, save)).status, 409);
    assert.equal((await read(lane)).games[0].name, '신촌 전용');
    assert.equal((await read(b)).games[0].name, game.name);
    const image = new FormData();
    image.set('title', '광고');
    image.set('image', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'ad.png');
    assert.equal((await request('ads', a, image)).status, 200);
    assert.equal((await request('image/1', b)).status, 404);
    assert.equal((await request('image/1', lane)).status, 200);
    assert.equal((await request('order', a, { id: 1, step: 0 })).status, 200);
    const screen = await connect(lane);
    await connect(lane, 'connect_error');
    const manager = await connect(a);
    const other = await connect(b);
    const employee = await connect(staff);
    await t.test('per-store lane count survives reconnect and prevents removing an online lane', async () => {
      const update = (user, lanes) => request('settings', user, { lanes });
      const profile = async (user) => (await request('me', user)).json();
      assert.equal((await profile(a)).lanes, 10);
      assert.equal((await update(staff, 5)).status, 403);
      assert.equal((await update(a, 65)).status, 200);
      assert.equal((await update(a, 1024)).status, 200);
      assert.equal((await update(a, 1025)).status, 400);
      assert.equal((await profile(staff)).lanes, 1024);
      assert.equal((await request('open', a, { lane: 1025 })).status, 400);
      const station = await request('open', a, { lane: 1024 });
      const device = { ...(await station.json()), cookie: station.headers.get('set-cookie').split(';')[0] };
      const client = await connect(device);
      assert.equal((await update(a, 9)).status, 409);
      assert.equal((await profile(device)).lane, 1024);
      const left = once(manager, 'offline');
      client.close();
      await left;
      assert.equal((await update(a, 9)).status, 200);
      assert.equal((await request('open', a, { lane: 10 })).status, 400);
      assert.equal((await profile(staff)).lanes, 9);
      assert.equal((await profile(b)).lanes, 3);
      assert.equal((await update(a, 1024)).status, 200);
      assert.equal((await request('me', device)).status, 401);
      assert.equal((await update(a, 10)).status, 200);
    });
    const state = {
      lane: 3,
      version: 1,
      revision: 1,
      status: 'idle',
      title: '정규',
      score: '0',
      elapsed: 0,
      rows: [],
    };
    const received = once(manager, 'lane');
    screen.emit('state', state);
    const [s] = await received;
    assert.equal(s.lane, 1);
    const snap = once(other, 'snapshot');
    other.emit('snapshot');
    assert.deepEqual((await snap)[0], []);
    const issue = (socket, command) =>
      socket.timeout(1500).emitWithAck('control', { ...s, action: 'start', mode: '6', minutes: 0, ...command });
    assert.ok((await issue(other, {})).error);
    assert.ok((await issue(employee, { action: 'access', value: 'locked' })).error);
    assert.ok((await issue(manager, { revision: 0 })).error);
    screen.once('control', (cmd, ack) => ack({ ok: cmd.mode === '6' }));
    assert.equal((await issue(manager, {})).ok, true);
    const match = {
      started: Date.now(),
      elapsed: 3000,
      score: '23',
      maximum: 360,
      title: '랭킹',
      mode: 'ranking',
      done: true,
    };
    await screen.timeout(2000).emitWithAck('result', match);
    await screen.timeout(2000).emitWithAck('result', { ...match, score: '24' });
    const results = await (await request('records', a)).json();
    assert.equal(results.ranking.length, 1);
    assert.equal(results.ranking[0].score, '24');
    assert.equal((await (await request('records', b)).json()).records.length, 0);
    await t.test('selected takeover is scoped to this store and the current paused game', async () => {
      const setup = { action: 'enable', scope: 'selected', lanes: [1], mode: '3', timing: 'game', seconds: 30 };
      const started = Date.now() - 30000;
      const forceMatches = { 1: started };
      const playing = once(manager, 'lane');
      screen.emit('state', { ...state, started, status: 'paused', version: 2 });
      await playing;
      assert.equal((await request('central', a, setup)).status, 409);
      assert.equal((await request('central', a, { ...setup, forceMatches: { 1: started - 1 } })).status, 409);
      assert.equal((await request('central', staff, { ...setup, forceMatches })).status, 403);
      assert.equal((await request('central', b, { ...setup, forceMatches })).status, 409);
      assert.equal((await request('central', a, { ...setup, forceMatches })).status, 200);
      const ready = (await (await request('me', a)).json()).settings.central;
      assert.equal(ready.phase, 'ready');
      assert.equal((await (await request('me', lane)).json()).settings.central.interrupted, undefined);
      assert.ok((await screen.timeout(2000).emitWithAck('result', match)).error);
      assert.equal(await screen.timeout(2000).emitWithAck('result', { ...match, started, done: false }), true);
      assert.equal((await request('central', a, { action: 'release', rev: ready.rev })).status, 200);
      const idle = once(manager, 'lane');
      screen.emit('state', { ...state, version: 3 });
      await idle;
    });
    await t.test('only the store owner controls reserved lanes and the connected lane can score', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const central = (body) => request('central', a, body);
      const profile = async (user) => (await (await request('me', user)).json()).settings.central;
      const setup = { action: 'enable', scope: 'all', mode: '3', timing: 'game', seconds: 5 };
      assert.equal((await request('central', staff, setup)).status, 403);
      assert.equal((await request('central', lane, setup)).status, 403);
      assert.equal((await central(setup)).status, 200);
      const ready = await profile(lane);
      assert.equal(await profile(b), undefined);
      assert.equal((await request('central', staff)).status, 403);
      assert.match((await issue(employee, {})).error, /중앙제어/);
      assert.match((await issue(manager, { action: 'edit', value: '9', row: 0, shot: 0 })).error, /중앙제어/);
      assert.equal((await central({ action: 'start', rev: ready.rev })).status, 200);
      const round = await profile(a);
      const submit = (data) =>
        request('central-score', lane, {
          connection: screen.id,
          rev: round.rev,
          scores: [],
          draft: ['9', 'X', ''],
          ...data,
        });
      assert.equal((await submit()).status, 409);
      t.mock.timers.tick(3000);
      assert.equal((await submit({ connection: manager.id })).status, 403);
      assert.equal((await submit()).status, 200);
      const scores = async () => (await request('central', a)).json();
      assert.equal((await scores())[0].score, '19');
      assert.equal((await submit({ scores: [['9', 'X', '8']] })).status, 200);
      t.mock.timers.tick(5000);
      assert.equal((await submit({ scores: [['9', 'X', '9']] })).status, 409);
      assert.equal((await scores())[0].score, '46');
      assert.ok((await screen.timeout(2000).emitWithAck('result', { ...match, started: round.started })).error);
      assert.equal((await central({ action: 'stop', rev: round.rev })).status, 200);
      assert.equal((await central({ action: 'release', rev: (await profile(a)).rev })).status, 200);
      assert.equal(await profile(lane), undefined);
    });
    const revoked = once(employee, 'revoked');
    await request('account', a, { name, remove: true });
    await revoked;
    assert.equal((await request('me', staff)).status, 401);
    const disconnect = once(screen, 'disconnect');
    await request('enabled', master, { id: 'sinchon', enabled: false });
    await disconnect;
    assert.equal((await request('me', a)).status, 401);
    assert.equal((await request('me', b)).status, 200);
  }
);
