// Browser integration test with an isolated store, server, database and synthetic camera.
const { chromium } = require('playwright-core');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'robin-browser-'));
  const password = randomUUID();
  process.env.MASTER_PASSWORD = randomUUID();
  process.env.OWNER_PASSWORD = password;
  process.env.LANE_PASSWORD = randomUUID();
  process.env.PUBLIC_DEMO = '1';
  delete process.env.PUBLIC_ORIGIN;
  const { createApp } = await import('../server/index.js');
  const app = await createApp(tmp);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + app.server.address().port;
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({
      executablePath:
        process.env.CHROME_PATH ||
        (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : chromium.executablePath()),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    });
    async function visit(lane, mobile = false, demoRole) {
      const ctx = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 },
      });
      ctx.setDefaultTimeout(9000);
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(demoRole ? url : url + '/?login=account');
      if (demoRole) {
        if (demoRole === 'staff') await p.click('[data-role=staff]');
        assert.ok(await p.isHidden('[name=password]'));
        assert.ok(await p.isHidden('[name=store]'));
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      if (lane) {
        await p.click('[data-role=lane]');
        await p.fill('[name=lane]', String(lane));
      }
      if (!demoRole) await p.fill('[name=password]', lane ? process.env.LANE_PASSWORD : password);
      await p.click('button[type=submit]');
      await p.waitForSelector(lane ? '#station-label:not(.down)' : '#connection.online');
      return p;
    }
    const desk = await visit();
    await desk.click('[href="#settings"]');
    assert.equal(await desk.inputValue('[name=lanes]'), '10');
    assert.equal(await desk.getAttribute('#lane-count', 'max'), '1024');
    await desk.check('[name=camera]');
    await desk.click('#settings button');
    await desk.waitForSelector('#toast:not([hidden])');
    await desk.click('[href="#dashboard"]');
    const phone = await visit(0, true);
    const a = await visit(1);
    const b = await visit(2);
    const wait = (p, n, s) => p.waitForSelector('#lane-' + n + '.' + s);
    const click = (p, n, action) => p.click((n ? '#lane-' + n : '') + ' [data-action="' + action + '"]');
    const ok = async (p) => {
      await p.click('#modal [type=submit]');
      await p.waitForFunction(
        () => !document.querySelector('dialog').open || !!document.querySelector('.error').textContent
      );
      assert.equal(await p.innerText('.error'), '');
    };
    await wait(desk, 1, 'idle');
    const demo = await visit(0, true, 'owner');
    const staff = await visit(0, true, 'staff');
    await wait(demo, 1, 'offline');
    await wait(staff, 1, 'offline');
    assert.ok(await demo.isHidden('[href="#staff"]'));
    assert.ok(await staff.isHidden('[href="#games"]'));
    assert.ok(await staff.isHidden('[href="#central"]'));
    await demo.click('[href="#settings"]');
    assert.equal(await demo.inputValue('#lane-count'), '10');
    assert.ok(await demo.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const changeLanes = async (count, expected) => {
      await demo.fill('#lane-count', String(count));
      const response = demo.waitForResponse((r) => r.url().endsWith('/api/settings'));
      await demo.click('#settings [type=submit]');
      assert.equal((await response).status(), expected);
    };
    await changeLanes(1024, 200);
    await staff.waitForSelector('#lane-search');
    assert.equal(await staff.innerText('[data-filter=all] b'), '1024');
    assert.equal(await staff.locator('#lanes article').count(), 24);
    assert.ok(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await staff.click('#lane-next');
    await wait(staff, 25, 'offline');
    await staff.click('#lane-prev');
    await wait(staff, 1, 'offline');
    await staff.fill('#lane-search', '1024');
    await wait(staff, 1024, 'offline');
    const last = await visit(1024, false, 'lane');
    await wait(staff, 1024, 'idle');
    await staff.fill('#lane-search', '');
    await staff.click('[data-filter=idle]');
    await wait(staff, 1024, 'idle');
    await click(staff, 1024, 'start');
    await ok(staff);
    await staff.click('[data-filter=playing]');
    await wait(staff, 1024, 'playing');
    await staff.click('[data-filter=all]');
    await staff.fill('#lane-search', '1024');
    await wait(staff, 1024, 'playing');
    await changeLanes(1023, 409);
    await last.context().close();
    await wait(staff, 1024, 'offline');
    console.log('PASS: 1024 lanes, paged dashboard, exact search, status filters and last-lane control.');
    await changeLanes(12, 200);
    await wait(staff, 12, 'offline');
    assert.equal(await desk.locator('#lanes article').count(), 10);
    const twelve = await visit(12, false, 'lane');
    await wait(staff, 12, 'idle');
    await changeLanes(10, 409);
    await demo.waitForSelector('#toast.bad');
    await wait(staff, 12, 'idle');
    await twelve.context().close();
    await wait(staff, 12, 'offline');
    await changeLanes(10, 200);
    await staff.waitForSelector('#lane-11', { state: 'detached' });
    assert.equal(await staff.innerText('[data-filter=all] b'), '10');
    await demo.click('[href="#dashboard"]');
    await wait(demo, 10, 'offline');
    assert.equal(await demo.locator('#lanes article').count(), 10);
    console.log('PASS: mobile lane count changes update staff, allow lane 12 and preserve connected devices.');
    const testLane = await visit(1, false, 'lane');
    await wait(demo, 1, 'idle');
    await click(demo, 1, 'start');
    await ok(demo);
    await wait(staff, 1, 'playing');
    await click(staff, 1, 'pause');
    await wait(demo, 1, 'paused');
    assert.ok(await testLane.locator('#current input').first().isDisabled());
    await click(demo, 1, 'stop');
    await ok(demo);
    await wait(staff, 1, 'idle');
    await click(staff, 1, 'start');
    await staff.selectOption('#modal [name=mode]', 'ranking');
    await ok(staff);
    await wait(demo, 1, 'playing');
    const firstShot = testLane.locator('#current input').first();
    await firstShot.fill('X');
    await testLane.locator('#current input').nth(1).pressSequentially('24');
    await testLane.click('#confirm');
    await firstShot.fill('8');
    await testLane.click('#confirm');
    await firstShot.fill('7');
    for (const viewer of [staff, demo]) {
      await viewer.waitForFunction(
        () => document.querySelector('#lane-1 .end-strip .provisional b')?.textContent === '7'
      );
      assert.deepEqual(await viewer.locator('#lane-1 .end-strip b').allTextContents(), [
        '12',
        '8',
        '7',
        '–',
        '–',
        '–',
      ]);
      await click(viewer, 1, 'detail');
      assert.equal(await viewer.locator('#scores .ranking-sheet section').count(), 2);
      assert.equal(await viewer.locator('#scores .ranking-sheet .row strong').first().innerText(), '27점');
      assert.equal(await viewer.locator('#scores .ranking-sheet [data-shot]').count(), viewer === staff ? 0 : 18);
      assert.ok(
        await viewer.evaluate(
          () => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth
        )
      );
      await viewer.click('#close');
    }
    await click(demo, 1, 'stop');
    await ok(demo);
    await staff.click('[href="#records"]');
    await staff.click('.record-ends summary');
    assert.equal(await staff.locator('.record-ends .ranking-sheet .row strong').first().innerText(), '27점');
    console.log('PASS: staff and manager live ranking ends, X count, set total and saved breakdown.');
    await demo.click('[href="#games"]');
    await click(demo, 0, 'add');
    await demo.fill('#fields [name=name]', '대회 501');
    await demo.selectOption('#fields [name=scoring]', 'darts501');
    await demo.check('#fields [name=high]');
    await ok(demo);
    await demo.getByText('대회 501', { exact: true }).waitFor();
    await demo.click('[href="#central"]');
    await demo.selectOption('#central [name=mode]', { label: '대회 501 · 다트 501' });
    await demo.click('#enable-central');
    await demo.click('#central-action[data-command=start]');
    await testLane.waitForSelector('#central-time[data-state=open]');
    await firstShot.fill('499');
    await testLane.click('#confirm');
    await demo.getByText('499점', { exact: true }).waitFor();
    await firstShot.fill('10');
    await testLane.click('#confirm');
    await testLane.waitForSelector('#history .busted');
    await demo.getByText('2엔드', { exact: true }).waitFor();
    await firstShot.fill('2');
    await testLane.click('#confirm');
    await demo.getByText('목표 달성', { exact: true }).waitFor();
    await testLane.reload();
    await testLane.waitForSelector('#dart-result[data-type=win]');
    assert.equal(await testLane.textContent('#total-value'), '501');
    assert.ok(await firstShot.isDisabled());
    await finishRoom(demo);
    console.log('PASS: custom darts preset, central 501, bust, win, authoritative score after reconnect.');
    await wait(desk, 1, 'idle');
    for (const tab of [testLane, staff, demo]) await tab.context().close();
    console.log('PASS: passwordless manager, staff and lane operate separately from the protected store.');
    await a.click('.menu-modes [data-mode="ranking"]');
    await a.click('#menu-start');
    await a.locator('#current input').first().fill('X');
    await a.click('#confirm');
    await a.locator('#current input').first().fill('8');
    await b.click('#menu-start');
    await b.locator('#current input').first().fill('6');
    await b.click('#pause');
    await wait(phone, 1, 'playing');
    await wait(phone, 2, 'paused');
    await phone.click('[href="#central"]');
    await phone.click('#enable-central');
    assert.equal(await phone.locator('#interrupted-games li').count(), 2);
    assert.match(await phone.innerText('#interrupted-games'), /일시정지/);
    assert.match(await phone.innerText('#interrupted-games'), /18점/);
    await phone.click('#cancel');
    assert.ok(await a.isEnabled('#confirm'));
    await phone.click('#pick-exclude');
    assert.equal(await phone.textContent('#selected-count'), '8 / 10개');
    await phone.click('#pick-clear');
    await phone.click('[data-pick="1"]');
    await phone.selectOption('#central [name=mode]', '3');
    await phone.selectOption('#central [name=timing]', 'end');
    await phone.fill('#central [name=minutes]', '0');
    await phone.fill('#central [name=seconds]', '4');
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await phone.click('#enable-central');
    assert.equal(await phone.locator('#interrupted-games li').count(), 1);
    assert.ok(
      await phone.evaluate(
        () => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth
      )
    );
    await ok(phone);
    await a.waitForSelector('#game[data-access=central]');
    assert.ok(await a.isHidden('#menu-start'));
    assert.equal(await b.textContent('#total-value'), '6');
    assert.ok(await b.isDisabled('#confirm'));
    await b.click('#stop');
    await wait(desk, 2, 'idle');
    await phone.waitForFunction(async () =>
      (await RH.api('records')).records.some((m) => m.mode === 'ranking' && m.score === '18' && !m.done)
    );
    await desk.waitForSelector('#lane-1 [data-action=central]');
    await click(desk, 0, 'batch');
    assert.equal(await desk.locator('[name=targets]').count(), 1);
    assert.equal(await desk.locator('[name=targets]').getAttribute('value'), '2');
    await desk.click('#cancel');
    await click(desk, 1, 'central');
    await phone.click('#central-action[data-command=start]');
    const phase = (name, board = a) => board.waitForSelector('#central-time[data-state=' + name + ']');
    await phase('waiting');
    assert.ok(await a.locator('#current input').first().isDisabled());
    await phase('open');
    assert.ok(await a.isHidden('#stop'));
    await a.locator('#current input').first().fill('X');
    await a.click('#confirm');
    await desk.getByText('10점', { exact: true }).waitFor();
    await desk.click('#central-action[data-command=pause]');
    await phase('paused');
    assert.ok(await a.locator('#history input').first().isDisabled());
    await a.reload();
    await phase('paused');
    assert.equal(await a.textContent('#total-value'), '10');
    await phone.click('#central-action[data-command=resume]');
    await phase('open');
    await a.locator('#history input').first().fill('9');
    await phone.getByText('9점', { exact: true }).waitFor();
    await phase('closed');
    assert.ok(await a.locator('#history input').first().isDisabled());
    assert.ok(await a.isDisabled('#confirm'));
    await phone.click('#central-action[data-command=next]');
    await phase('open');
    assert.ok(await a.locator('#history input').first().isDisabled());
    assert.ok(await a.locator('#current input').first().isEnabled());
    await a.locator('#current input').first().fill('8');
    await phone.getByText('17점', { exact: true }).waitFor();
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    async function finishRoom(p) {
      await p.click('#central-stop');
      await ok(p);
      await p.waitForSelector('#central-action[data-command=start]');
      await p.click('#central-stop');
      await ok(p);
      await p.waitForSelector('#enable-central');
    }
    await finishRoom(phone);
    await a.waitForSelector('#menu-start');
    await a.click('#restore');
    assert.equal(await a.textContent('#total-value'), '18');
    assert.equal(await a.locator('#history input').first().inputValue(), 'X');
    assert.equal(await a.locator('#current input').first().inputValue(), '8');
    await a.click('#stop');
    await desk.waitForSelector('[data-pick="1"][data-state="idle"]');
    console.log(
      'PASS: cancel, exclude busy lanes, force selected lane, preserve other game and restore scores after release.'
    );
    await desk.selectOption('#central [name=mode]', 'ranking');
    await desk.click('#enable-central');
    await b.waitForSelector('#game[data-access=central]');
    await desk.click('#central-action[data-command=start]');
    await phase('open');
    await phase('open', b);
    const round = (p) => p.evaluate(() => window.centralGame.until);
    assert.equal(await round(a), await round(b));
    await a.locator('#current input').first().fill('X');
    await desk.click('[data-ranking="1"]');
    await desk.locator('#scores .ranking-sheet .row strong').filter({ hasText: '10점' }).waitFor();
    assert.equal(await desk.locator('#scores [data-shot]').count(), 0);
    await desk.click('#close');
    await finishRoom(desk);
    await b.waitForSelector('#menu-start');
    await phone.click('[href="#dashboard"]');
    await wait(phone, 1, 'idle');
    console.log(
      'PASS: selected and whole-store central games, countdown, pause, reconnect, timed scoring and end locks.'
    );
    await desk.click('[href="#ads"]');
    await click(desk, 0, 'add');
    await desk.fill('[name=title]', '테스트 이미지');
    const png = await phone.locator('#store').screenshot();
    await desk.setInputFiles('[name=image]', { name: 'test.png', mimeType: 'image/png', buffer: png });
    await ok(desk);
    await a.waitForFunction(() => document.querySelector('#slides img')?.naturalWidth > 0);
    await desk.click('#ads [data-action=delete]');
    await ok(desk);
    await a.waitForSelector('#slides img', { state: 'detached' });
    await desk.click('[href="#dashboard"]');
    await wait(phone, 2, 'idle');
    await wait(desk, 2, 'idle');
    await click(desk, 0, 'batch');
    await desk.selectOption('#modal [name=mode]', '3');
    await desk.fill('#modal [name=minutes]', '15');
    await ok(desk);
    assert.match(await desk.textContent('#toast'), /완료/);
    await wait(phone, 1, 'playing');
    await wait(phone, 2, 'playing');
    assert.equal(await a.locator('#current input').count(), 3);
    await a.locator('#current input').first().fill('X');
    await a.click('#confirm');
    await phone.waitForFunction(() => document.querySelector('#lane-1 .metrics').innerText.includes('10'));
    await click(phone, 1, 'pause');
    await wait(desk, 1, 'paused');
    assert.ok(await a.locator('#current input').first().isDisabled());
    await click(desk, 1, 'detail');
    await desk.click('[data-row="0"][data-shot="0"]');
    await desk.fill('#fields [name=value]', '8');
    await ok(desk);
    assert.equal(await a.textContent('#total-value'), '8');
    await click(phone, 1, 'detail');
    await click(phone, 0, 'time');
    await ok(phone);
    assert.ok(
      (await a.innerText('#station-time')).includes('00:20:') ||
        (await a.innerText('#station-time')).includes('00:19:')
    );
    await click(desk, 1, 'resume');
    await wait(phone, 1, 'playing');
    await click(phone, 1, 'detail');
    await phone.click('#fields [data-action=notice]');
    await phone.fill('textarea', '테스트 안내');
    await ok(phone);
    assert.equal(await a.innerText('#notice'), '테스트 안내');
    assert.ok(await b.isHidden('#notice'));
    await click(desk, 1, 'detail');
    await click(desk, 0, 'relay');
    await desk.waitForFunction(() => document.querySelector('#watch img')?.naturalWidth > 0);
    assert.ok(await a.isVisible('#sharing'));
    await desk.click('#close');
    await a.waitForSelector('#sharing', { state: 'hidden' });
    console.log('PASS: PC and phone + two stations, bulk control, time, edit, notice, one-way image relay.');
    const boardSocket = [...app.io.sockets.sockets.values()].find((s) => s.user.lane === 1);
    boardSocket.conn.close();
    await a.locator('#current input').first().fill('7');
    await desk.waitForFunction(() => document.querySelector('#lane-1 .metrics')?.innerText.includes('15'));
    await click(phone, 1, 'stop');
    await ok(phone);
    await wait(desk, 1, 'idle');
    await click(desk, 1, 'detail');
    await click(desk, 0, 'restore');
    await ok(desk);
    assert.match(await desk.textContent('#toast'), /완료/);
    await wait(phone, 1, 'playing');
    assert.equal(await a.textContent('#total-value'), '15');
    await click(desk, 1, 'stop');
    await ok(desk);
    await click(desk, 1, 'detail');
    await click(desk, 0, 'access');
    await desk.selectOption('#fields select', 'locked');
    await ok(desk);
    await a.waitForSelector('#station-lock');
    assert.ok(await phone.isHidden('#lane-1 [data-action=start]'));
    await click(desk, 1, 'detail');
    await click(desk, 0, 'access');
    await desk.selectOption('#fields select', 'staff');
    await ok(desk);
    assert.ok(await a.isHidden('#menu-start'));
    await desk.click('[href="#games"]');
    await click(desk, 0, 'add');
    await desk.fill('#modal [name=name]', '이벤트 경기');
    await desk.fill('[name=shots]', '8');
    await ok(desk);
    await desk.getByText('이벤트 경기', { exact: true }).waitFor();
    await desk.click('[href="#dashboard"]');
    await click(desk, 1, 'start');
    await desk.selectOption('[name=mode]', { label: '이벤트 경기 · 24발' });
    await ok(desk);
    assert.match(await desk.textContent('#toast'), /완료/);
    await wait(phone, 1, 'playing');
    assert.equal(await a.textContent('#custom-title'), '이벤트 경기');
    assert.equal(await a.locator('#current input').count(), 8);
    await phone.click('[href="#records"]');
    await phone.getByText('15 / 180점', { exact: true }).waitFor();
    for (const p of [phone, desk])
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await desk.click('[href="#staff"]');
    await click(desk, 0, 'add');
    await desk.fill('#modal [name=name]', 'operator');
    await desk.fill('#modal [name=password]', randomUUID());
    await ok(desk);
    await desk.getByText('operator', { exact: true }).waitFor();
    await desk.click('#staff [data-action=remove]');
    await ok(desk);
    await desk.waitForSelector('#staff [data-action=remove]', { state: 'detached' });
    await phone.click('#logout');
    await phone.click('#mode');
    await phone.waitForSelector('#switch');
    await phone.click('#switch');
    await phone.fill('[name=password]', process.env.MASTER_PASSWORD);
    await phone.click('button[type=submit]');
    await phone.waitForSelector('#stores');
    await click(phone, 0, 'add');
    await phone.fill('#modal [name=name]', '두 번째 매장');
    await phone.fill('[name=id]', 'other');
    await phone.fill('#modal [name=lanes]', '1024');
    await phone.fill('[name=ownerPassword]', randomUUID());
    await phone.fill('[name=lanePassword]', randomUUID());
    await ok(phone);
    await phone.getByText('두 번째 매장 · other').waitFor();
    assert.match(await phone.textContent('#stores'), /1024개 사대 연결/);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('PASS: ad upload, display and removal, staff registration and removal, master store creation.');
    assert.deepEqual(errors, []);
    console.log('PASS: reconnect, restore, lock, staff mode, remote custom game, saved stats and viewport.');
  } finally {
    await browser?.close();
    await app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
