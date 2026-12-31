import { Server } from 'socket.io';
import { sameSite } from './auth.js';

// Only an authenticated station reports its own lane. Managers subscribe by store.
export function realtime(server, data, lookup) {
  const io = new Server(server, {
    allowRequest: (req, done) => done(null, sameSite(req)),
    maxHttpBufferSize: 256 * 1024,
    pingInterval: 10000,
    pingTimeout: 10000,
  });
  const { get, run } = data;
  const devices = new Map();
  const calls = new Map();
  const iceServers = JSON.parse(process.env.ICE_SERVERS || '[]');
  const room = (id) => 'managers:' + id;
  const key = (id, lane) => id + '/' + lane;
  const states = (store) =>
    [...devices.values()].filter((d) => d.user.store === store && d.state).map((d) => d.state);
  const allowed = (socket) => lookup(socket.request, socket.user.id);
  const notify = (id, topic) =>
    io
      .to(room(id))
      .to('boards:' + id)
      .emit('changed', topic);
  function endCall(id) {
    const pair = calls.get(id);
    if (!pair) return;
    calls.delete(id);
    for (const peer of pair) peer.emit('video:end');
  }
  function closeCalls(socket) {
    for (const [id, pair] of calls) if (pair.includes(socket)) endCall(id);
  }
  function invalidate() {
    for (const socket of io.sockets.sockets.values()) {
      if (!allowed(socket)) {
        socket.emit('revoked');
        socket.disconnect(true);
      }
    }
  }
  const cleaner = setInterval(invalidate, 15000);
  server.on('close', () => clearInterval(cleaner));
  io.use((socket, next) => {
    const user = lookup(socket.request, socket.handshake.auth.sid);
    if (!user || user.role === 'master') return next(new Error('로그인이 필요합니다.'));
    if (user.lane && devices.has(key(user.store, user.lane))) return next(new Error('이미 연결된 사대입니다.'));
    socket.user = user;
    next();
  });
  io.on('connection', (socket) => {
    const { store, role, lane } = socket.user;
    const managers = room(store);
    const id = key(store, lane);
    let budget = 100,
      last = Date.now();
    socket.use((packet, next) => {
      const now = Date.now();
      budget = Math.min(100, budget + (now - last) / 20) - 1;
      last = now;
      if (budget < 0 || socket.user.expires <= now) return socket.disconnect(true);
      next();
    });
    socket.on('disconnect', () => {
      closeCalls(socket);
      if (devices.get(id) !== socket) return;
      devices.delete(id);
      io.to(managers).emit('offline', lane);
    });
    if (role === 'lane') {
      devices.set(id, socket);
      socket.join('boards:' + store);
      socket.emit('clock', Date.now());
      socket.on('state', (raw) => {
        if (
          !raw ||
          !['playing', 'paused', 'idle'].includes(raw.status) ||
          !Number.isInteger(raw.revision) ||
          !Number.isInteger(raw.version) ||
          typeof raw.score !== 'string' ||
          !Number.isFinite(raw.elapsed) ||
          typeof raw.title !== 'string' ||
          raw.title.length > 128 ||
          raw.score.length > 240 ||
          !Array.isArray(raw.rows) ||
          raw.rows.length > 101 ||
          !raw.rows.every(
            (r) => Array.isArray(r) && r.length <= 8 && r.every((p) => typeof p === 'string' || Number.isFinite(p))
          )
        )
          return;
        socket.state = { ...raw, lane, connection: socket.id, at: Date.now() };
        io.to(managers).emit('lane', socket.state);
      });
      socket.on('result', (m, ack) => {
        if (
          typeof ack !== 'function' ||
          !m ||
          !Number.isSafeInteger(m.started) ||
          m.started <= 0 ||
          !Number.isSafeInteger(m.elapsed) ||
          m.elapsed < 0 ||
          !Number.isSafeInteger(m.maximum) ||
          !['3', '6', 'ranking', 'custom'].includes(m.mode) ||
          typeof m.title !== 'string' ||
          typeof m.score !== 'string' ||
          !/^\d{1,100}(\.\d{1,100})?$/.test(m.score)
        )
          return;
        run(
          `INSERT INTO matches VALUES (?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(store,lane,started) DO UPDATE SET updated=excluded.updated,elapsed=excluded.elapsed,
          score=excluded.score,done=excluded.done`,
          store,
          lane,
          m.started,
          Date.now(),
          m.mode,
          m.title.slice(0, 128),
          m.elapsed,
          m.score,
          m.maximum,
          Number(!!m.done)
        );
        ack(true);
        io.to(managers).emit('changed', 'records');
      });
    } else {
      socket.join(managers);
      socket.on('snapshot', () => socket.emit('snapshot', states(store), Date.now()));
      socket.on('control', async (request, ack) => {
        if (typeof ack !== 'function' || !request) return;
        const fail = (error) => ack({ error });
        const { lane, action, connection, version, revision } = request;
        if (!Number.isInteger(lane)) return fail('사대 번호를 확인하세요.');
        const board = devices.get(key(store, lane));
        if (!board?.state) return fail('사대가 연결되어 있지 않습니다.');
        if (
          connection !== board.id ||
          revision !== board.state.revision ||
          board.pending ||
          (action === 'edit' && version !== board.state.version)
        )
          return fail('사대 상태가 바뀌었습니다. 다시 확인하세요.');
        if (
          ![
            'start',
            'pause',
            'resume',
            'stop',
            'restore',
            'notice',
            'time',
            'access',
            'edit',
            'language',
            'slides',
          ].includes(action)
        )
          return fail('지원하지 않는 명령입니다.');
        if (role !== 'owner' && ['access', 'edit', 'slides'].includes(action))
          return fail('매장 관리자 권한이 필요합니다.');
        const command = { action, version, revision, expires: Date.now() + 4000 };
        if (action === 'start') {
          const library = JSON.parse(get('SELECT library FROM stores WHERE id=?', store).library);
          command.game = library.games.find((g) => g.id === request.mode);
          if (!command.game && !['3', '6', 'ranking'].includes(request.mode))
            return fail('경기 방식을 다시 선택하세요.');
          command.mode = command.game ? 'custom' : request.mode;
          if (!Number.isInteger(request.minutes) || request.minutes < 0 || request.minutes > 720)
            return fail('시간을 확인하세요.');
          command.minutes = request.minutes;
        }
        if (action === 'notice') {
          if (typeof request.value !== 'string' || !request.value.trim() || request.value.length > 120)
            return fail('안내 문구는 1~120자로 입력하세요.');
          command.value = request.value.trim();
        }
        if (action === 'time' && Number.isInteger(request.value) && Math.abs(request.value) <= 720)
          command.value = request.value;
        if (action === 'access' && ['free', 'staff', 'locked'].includes(request.value))
          command.value = request.value;
        if (action === 'slides' && typeof request.value === 'boolean') command.value = request.value;
        if (action === 'language' && ['ko', 'en', 'zh', 'ja'].includes(request.value))
          command.value = request.value;
        if (
          action === 'edit' &&
          Number.isInteger(request.row) &&
          Number.isInteger(request.shot) &&
          typeof request.value === 'string' &&
          request.value.length <= 16
        )
          Object.assign(command, { row: request.row, shot: request.shot, value: request.value });
        if (['time', 'access', 'language', 'slides', 'edit'].includes(action) && command.value === undefined)
          return fail('입력값을 확인하세요.');
        board.pending = true;
        try {
          const result = await board.timeout(4500).emitWithAck('control', command);
          if (result?.ok) ack({ ok: true });
          else fail(typeof result?.error === 'string' ? result.error : '사대에서 거부했습니다.');
        } catch {
          fail('응답이 없습니다. 사대 상태를 확인하세요.');
        } finally {
          board.pending = false;
        }
      });
    }

    // WebRTC only uses signaling here. The separate JPEG relay requires explicit selection.
    if (role === 'owner')
      socket.on('video:start', (number, relay, ack) => {
        if (typeof ack !== 'function') return;
        const board = Number.isInteger(number) && devices.get(key(store, number));
        if (!board?.state?.camera || !JSON.parse(allowed(socket)?.settings || '{}').camera)
          return ack({ error: '과녁 카메라 연결과 매장 설정을 확인하세요.' });
        closeCalls(socket);
        closeCalls(board);
        const pair = [socket, board];
        pair.relay = relay === true;
        pair.sent = 0;
        calls.set(socket.id, pair);
        ack({ ok: true });
        board.emit('video:start', socket.id, pair.relay);
      });
    if (role === 'lane')
      socket.on('video:frame', (id, frame) => {
        const pair = calls.get(id);
        if (
          !pair?.relay ||
          pair[1] !== socket ||
          !Buffer.isBuffer(frame) ||
          frame.length > 120000 ||
          frame[0] !== 255 ||
          frame[1] !== 216 ||
          Date.now() - pair.sent < 750
        )
          return;
        pair.sent = Date.now();
        pair[0].volatile.emit('video:frame', id, frame);
      });
    socket.on('video:signal', (id, signal) => {
      const pair = calls.get(id);
      if (!pair?.relay && pair?.includes(socket)) pair.find((s) => s !== socket).emit('video:signal', id, signal);
    });
    socket.on('video:end', () => closeCalls(socket));
  });
  return {
    io,
    notify,
    invalidate,
    iceServers,
    count: (store) => states(store).length,
    stopVideo: (store) => {
      for (const [id, [s]] of calls) if (s.user.store === store) endCall(id);
    },
  };
}
