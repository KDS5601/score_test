'use strict';

if (RH.station)
  (async function station() {
    const socket = RH.socket();
    const root = byId('game');
    const info = byId('station-info');
    const label = byId('station-label');
    const sharing = byId('sharing');
    const read = (name, fallback) => {
      try {
        return JSON.parse(localStorage.getItem(RH.storage(name))) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const store = (name, value) => {
      try {
        localStorage.setItem(RH.storage(name), JSON.stringify(value));
      } catch {
        /* Work in memory. */
      }
    };
    let access = read('access', 'free');
    let serverOffset = 0;
    const now = () => Date.now() + serverOffset;
    const central = centralStation(socket, now, refreshProfile, message);
    let reloadNumber = 0;
    let retry;
    socket.on('clock', (time) => {
      serverOffset = time - Date.now();
    });
    let me,
      last,
      guard,
      revision = 0,
      version = 0,
      queued = false,
      noticeTimer;
    const results = read('pending', []);
    const link = videoLink(
      socket,
      () => me,
      (_, relay) => {
        sharing.hidden = false;
        sharing.textContent = (relay ? '저속 중계 중' : '카메라 공유 중') + ' · 끄기';
      },
      () => {
        sharing.hidden = true;
      }
    );
    sharing.onclick = () => link.close();
    label.onclick = () => info.showModal();
    byId('leave').onclick = () => {
      if (window.centralGame?.started) return message('중앙에서 경기를 종료한 뒤 로그아웃하세요.');
      if (!activeGame || confirm('현재 경기를 종료하고 로그아웃할까요?')) {
        if (activeGame) stop.click();
        RH.logout().catch((error) => message(error.message));
      }
    };
    function message(text, duration = 10000) {
      const toast = byId('notice');
      toast.textContent = text;
      toast.hidden = false;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        toast.hidden = true;
      }, duration);
    }
    function badge(error) {
      const status = error || (socket.connected ? '연결됨' : '재연결 중');
      label.textContent =
        RH.station.split('.')[1] +
        '번 사대 · ' +
        (window.centralGame ? '중앙제어' : RH.access[access]) +
        ' · ' +
        status;
      byId('device-status').textContent = status;
      label.classList.toggle('down', !socket.connected);
      byId('station').hidden = false;
    }
    function gate() {
      const effective = !me ? 'loading' : window.centralGame ? 'central' : access;
      root.dataset.access = effective;
      for (const part of document.querySelectorAll('.controls,.start-panel,#custom-panel,#camera-toggle'))
        part.inert = effective !== 'free';
      byId('leave').disabled = !!window.centralGame?.started;
      byId('station-lock').hidden = effective !== 'locked';
      root.inert = !me || effective === 'locked';
      badge();
    }
    function select(value, game) {
      mode.querySelector('[value="' + value + '"]').checked = true;
      byId('custom-panel').hidden = true;
      applySettings(game);
    }
    function defaults() {
      if (!me || activeGame || !byId('custom-panel').hidden) return;
      select(me.settings.mode);
      window.i18n.setLocale(me.settings.language);
      configureBoard();
    }
    async function refreshProfile() {
      const ticket = ++reloadNumber;
      const sent = Date.now();
      let user;
      try {
        user = await RH.api('me');
      } catch (error) {
        if (ticket !== reloadNumber) return;
        message(error.message);
        if (socket.connected) {
          socket.disconnect();
          retry = setTimeout(() => socket.connect(), 3000);
        }
        return;
      }
      if (ticket !== reloadNumber || !socket.connected) return;
      serverOffset = user.now - (Date.now() + sent) / 2;
      const previous = me;
      me = user;
      const c = me.settings.central;
      const wasCentral = !!window.centralGame;
      central.apply(c && (c.scope === 'all' || c.lanes.includes(me.lane)) ? c : null, me.sheet);
      gate();
      byId('device-name').textContent = me.branch + ' · ' + me.lane + '번 사대';
      if (
        wasCentral ||
        !previous ||
        previous.settings.mode !== me.settings.mode ||
        previous.settings.language !== me.settings.language
      )
        defaults();
      if (
        previous &&
        (previous.settings.ads !== me.settings.ads || previous.settings.seconds !== me.settings.seconds)
      )
        window.idleSlides.refresh();
      if (!me.settings.camera) link.close();
      publish(true);
      flush();
    }
    function state() {
      const mode = root.dataset.mode;
      const draft = [...current.querySelectorAll('input')].map((el) => el.value);
      const complete = gameComplete();
      const rows = scores.slice(-100);
      if (!complete && !scores[endIndex]) rows.push(draft);
      return {
        status: !activeGame ? 'idle' : resumedAt === null ? 'paused' : 'playing',
        mode,
        access,
        central: window.centralGame?.rev,
        allowance,
        title: mode === 'custom' ? byId('custom-title').textContent : RH.modes[mode],
        score: byId('total-value').textContent,
        maximum: rules?.target || shots * ends * 10,
        target: rules?.target,
        left: darts ? byId('dart-left').textContent : undefined,
        busts: darts?.turns.slice(-100).map((turn) => turn.bust),
        confirmed: scores.length,
        ends,
        end: endIndex + 1,
        done: complete,
        expired,
        rows,
        offset: Math.max(0, scores.length - 100),
        started: startedAt,
        language: window.i18n.locale,
        restore: !!previousGame && !window.centralGame,
        camera: !!video.srcObject?.active,
        slides: !byId('slides').hidden,
      };
    }
    function publish(force = false) {
      queued = false;
      if (!socket.connected || !me) return;
      central.capture();
      const value = state();
      const text = JSON.stringify(value);
      if (!force && last === text) return;
      // Camera readiness and individual shots must not invalidate a pending pause or start.
      const key = JSON.stringify([value.started, value.status, value.access, value.allowance, value.mode]);
      if (guard !== key || force) revision++;
      guard = key;
      last = text;
      socket.emit('state', { ...value, revision, version: ++version, elapsed: Math.floor(elapsedMs()) });
    }
    window.stationChanged = () => {
      if (!queued) {
        queued = true;
        queueMicrotask(() => publish());
      }
    };
    let saving = false;
    async function flush() {
      if (saving || !socket.connected || !results.length || window.centralGame) return;
      saving = true;
      const entry = results[0];
      try {
        const ack = await socket.timeout(5000).emitWithAck('result', entry);
        // If the next game has already started, retry after central release.
        if (!ack?.error && results[0] === entry) results.shift();
        store('pending', results);
      } catch {
        /* Retry after reconnect, keeping the same match key. */
      } finally {
        saving = false;
      }
      if (results.length) setTimeout(flush, 1000);
    }
    window.recordMatch = () => {
      if (!startedAt || window.centralGame) return;
      const { started, mode, title, maximum, score, done, rows } = state();
      const record = { started, mode, title, maximum, score, done, elapsed: Math.floor(elapsedMs()) };
      if (mode === 'ranking')
        record.ranking = {
          scores: scores.map((row) => [...row]),
          draft: done ? [] : rows.at(-1).map((value) => (scorePattern.test(value) ? value : '')),
        };
      const index = results.findIndex((m) => m.started === started);
      if (index >= 0) results[index] = record;
      else results.push(record);
      store('pending', results);
      flush();
    };
    window.stationClock = () => {
      const left = allowance - elapsedMs();
      const over = activeGame && allowance > 0 && left <= 0;
      byId('station-time').textContent =
        !activeGame || !allowance
          ? ''
          : over
            ? '이용 시간 종료'
            : '남은 이용 시간 ' + RH.clock(Math.ceil(left / 1000) * 1000);
      if (over && resumedAt !== null) {
        freezeClock();
        updateControls();
        syncClock();
      }
      if (over) pause.disabled = true;
    };
    stop.addEventListener('click', defaults);
    video.addEventListener('playing', window.stationChanged);
    video.addEventListener('emptied', window.stationChanged);
    cameraToggle.addEventListener('click', window.stationChanged);
    window.addEventListener('languagechange', window.stationChanged);

    function edit({ row, shot, value }) {
      const confirmed = row < scores.length;
      if (
        !activeGame ||
        darts?.won ||
        expired ||
        row < 0 ||
        row > endIndex ||
        shot < 0 ||
        shot >= shots ||
        !scorePattern.test(value)
      )
        return false;
      if (confirmed) {
        if (darts) return editDart(row, shot, value);
        scores[row][shot] = value;
        renderHistory();
        if (row === endIndex) renderCurrent();
        else updateTotal();
        updateControls();
        if (scores.length === ends) {
          saveGame();
          window.recordMatch();
        }
      } else {
        const field = current.querySelectorAll('input')[shot];
        field.value = value;
        validateScore(field);
        updateTotal();
      }
      return true;
    }
    function run(cmd) {
      const { action, value } = cmd;
      if (action === 'notice') message(value);
      else if (action === 'language') window.i18n.setLocale(value);
      else if (action === 'access' && (!activeGame || value !== 'locked')) {
        access = value;
        store('access', value);
        byId('custom-panel').hidden = true;
        updateControls();
        gate();
      } else if (action === 'slides' && !activeGame) {
        byId('custom-panel').hidden = true;
        previewCamera = !value;
        updateControls();
        if (previewCamera) showCamera();
      } else if (access === 'locked') return '먼저 사대 잠금을 해제하세요.';
      else if (action === 'start' && !activeGame) {
        select(cmd.mode, cmd.game);
        allowance = cmd.minutes * 60000;
        beginGame();
      } else if (action === 'restore' && !activeGame && previousGame) restore.click();
      else if (action === 'pause' && activeGame && resumedAt !== null) pause.click();
      else if (action === 'resume' && activeGame && resumedAt === null && !pause.disabled) pause.click();
      else if (action === 'stop' && activeGame) stop.click();
      else if (action === 'time' && activeGame && !darts?.won) {
        const next = value === 0 ? 0 : (allowance || Math.floor(elapsedMs())) + value * 60000;
        if ((value && next <= elapsedMs()) || next > 720 * 60000)
          return '남은 시간과 최대 이용 시간(12시간)을 확인하세요.';
        allowance = next;
        updateControls();
        displayTimes();
      } else if (action === 'edit') {
        if (!edit(cmd)) return '이 경기에서 허용되는 점수를 입력하세요.';
      } else return '현재 사대 상태에서 실행할 수 없습니다.';
      return '';
    }
    socket.on('control', (cmd, ack) => {
      if (window.centralGame || !me) return ack({ error: '중앙제어 상태를 확인하세요.' });
      publish();
      if (cmd.revision !== revision || (cmd.action === 'edit' && cmd.version !== version))
        return ack({ error: '사대 상태가 변경되었습니다.' });
      if (Date.now() + serverOffset > cmd.expires)
        return ack({ error: '명령이 만료되었습니다. 다시 시도하세요.' });
      try {
        const error = run(cmd);
        publish(true);
        ack(error ? { error } : { ok: true });
      } catch {
        ack({ error: '명령을 적용하지 못했습니다.' });
      }
    });
    socket.on('changed', (topic) => {
      if (topic === 'settings') refreshProfile();
      if (topic === 'slides') window.idleSlides.refresh();
      if (topic === 'games') customMenu.refresh();
    });
    socket.on('connect', () => {
      clearTimeout(retry);
      gate();
      refreshProfile();
    });
    socket.on('disconnect', () => {
      reloadNumber++;
      central.suspend();
      badge();
    });
    socket.on('connect_error', (e) => {
      if (!socket.active) {
        badge(e.message);
        if (!activeGame) root.inert = true;
        message(
          activeGame ? '이전 연결 종료를 기다리고 있습니다.' : e.message + ' 다른 사대 번호로 로그인하세요.'
        );
        // A previous transport may take a heartbeat timeout to leave the room.
        clearTimeout(retry);
        retry = setTimeout(() => socket.connect(), 10000);
      } else badge();
    });
    window.addEventListener('pagehide', () => {
      clearTimeout(retry);
      socket.disconnect();
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) socket.connect();
    });
    gate();
    socket.connect();
  })();
