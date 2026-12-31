'use strict';

// Adapt the board's events to authenticated HTTP requests on stateless Workers.
// Only one poll is in flight per tab. State and its command receipt travel together.
window.io = () => {
  const listeners = new Map();
  const connection = crypto.randomUUID();
  const request = (op, body = {}) => RH.api('live', { op, connection, ...body });
  const board = !!RH.station;
  const dispatch = (key, ...args) => {
    for (const fn of listeners.get(key) || []) fn(...args);
  };
  const known = new Map();
  let timer,
    busy = false,
    dirty = false,
    state,
    ack,
    revisions,
    call,
    count = 0,
    waiting = false,
    forceSnapshot = true;
  let signals = Promise.resolve();
  const schedule = (ms) => {
    if (!client.active) return;
    clearTimeout(timer);
    timer = setTimeout(poll, ms);
  };
  function accept(value) {
    const prior = known.get(value.lane);
    if (prior?.connection === value.connection && prior.version >= value.version) return;
    known.set(value.lane, value);
    dispatch('lane', value);
  }
  function refresh(list, now) {
    if (forceSnapshot) {
      forceSnapshot = false;
      known.clear();
      for (const s of list) known.set(s.lane, s);
      dispatch('snapshot', list, now);
    } else {
      const online = new Set();
      for (const value of list) {
        online.add(value.lane);
        accept(value);
      }
      for (const lane of known.keys())
        if (!online.has(lane)) {
          known.delete(lane);
          dispatch('offline', lane);
        }
    }
  }
  function video(next) {
    if (next?.viewer !== call) {
      if (call) dispatch('video:end');
      call = next?.viewer;
      count = 0;
      if (call && board) dispatch('video:start', call, false);
    }
    if (next) while (count < next.signals.length) dispatch('video:signal', call, next.signals[count++]);
  }
  async function poll() {
    if (busy || !client.active) return;
    busy = true;
    const sent = dirty ? state : null;
    const receipt = ack;
    const started = Date.now();
    let delay = board ? 720 : 950;
    try {
      const res = await request('poll', { state: sent, ack: receipt });
      if (!client.active) return;
      if (res.duplicate) {
        client.active = false;
        client.connected = false;
        dispatch('connect_error', new Error('이미 연결된 사대입니다.'));
        return;
      }
      if (state === sent) dirty = false;
      if (receipt === ack) ack = null;
      dispatch('clock', res.now + (Date.now() - started) / 2);
      if (!client.connected) {
        client.connected = true;
        forceSnapshot = true;
        dispatch('connect');
      } else if (res.claimed && state) dirty = true;
      if (revisions)
        for (const topic of Object.keys(res.revisions)) {
          if (res.revisions[topic] !== revisions[topic]) dispatch('changed', topic);
        }
      revisions = res.revisions;
      if (res.states) refresh(res.states, res.now);
      if (res.control) {
        const { command, key } = res.control;
        dispatch('control', command, (result) => {
          ack = { key, ...result };
          dirty = true;
        });
      }
      if (!waiting) video(res.call);
      if (call) delay = 650;
    } catch (error) {
      if (client.connected) dispatch('disconnect');
      client.connected = false;
      dispatch('connect_error', error);
      delay = 3000;
    } finally {
      busy = false;
      schedule(client.connected && dirty ? 0 : delay);
    }
  }
  const client = {
    id: connection,
    active: false,
    connected: false,
    on(key, handler) {
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(handler);
      return client;
    },
    connect() {
      client.active = true;
      schedule(0);
    },
    disconnect() {
      clearTimeout(timer);
      client.active = client.connected = false;
      if (board)
        fetch('/api/live', {
          method: 'POST',
          keepalive: true,
          headers: { 'X-Session': RH.sid, 'X-Robin': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ op: 'leave', connection }),
        }).catch(() => {});
      dispatch('disconnect');
    },
    emit(key, ...args) {
      if (key === 'state') {
        state = args[0];
        dirty = true;
        schedule(35);
      }
      if (key === 'snapshot' && !board) {
        forceSnapshot = true;
        schedule(0);
      }
      if (key === 'video:signal')
        signals = signals
          .then(() => request('signal', { viewer: args[0], signal: args[1] }))
          .catch(() => dispatch('video:end'));
      if (key === 'video:end') {
        call = undefined;
        request('end').catch(() => {});
      }
    },
    timeout() {
      return client;
    },
    async emitWithAck(key, arg) {
      if (key === 'result') return request('result', { result: arg });
      if (key === 'video:start') {
        waiting = true;
        try {
          return await request('video', { lane: arg });
        } finally {
          waiting = false;
        }
      }
      if (key !== 'control') return { error: '지원하지 않는 요청입니다.' };
      const command = await request('control', { request: arg });
      if (command.error) return command;
      const until = Date.now() + 7200;
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 370));
        const data = await request('review', { lane: arg.lane, key: command.key });
        if (data.waiting) continue;
        if (data.state) accept(data.state);
        return data;
      }
      return { error: '사대 응답을 기다리는 시간이 초과되었습니다. 상태를 확인하세요.' };
    },
  };
  return client;
};
