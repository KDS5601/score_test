'use strict';

// The board renders the store's schedule. Only the server can open an input window
// or advance the end. Keep score submissions ordered and coalesce rapid keystrokes.
function centralStation(socket, now, reload, message) {
  const timer = byId('central-time');
  let tickTimer,
    ready = false,
    lastSheet,
    writing = false,
    pending,
    phase,
    closed;
  const connected = () => socket.connected && ready;

  function canEdit(end) {
    const c = window.centralGame;
    return (
      connected() &&
      c?.phase === 'playing' &&
      !closed &&
      now() >= c.at &&
      now() < c.until &&
      (!c.end || end === c.end)
    );
  }

  function tick() {
    const c = window.centralGame;
    if (!c) return;
    const time = now();
    const paused = c.phase === 'paused';
    if (!paused && time >= c.until) closed = true;
    const next = !connected()
      ? 'offline'
      : c.phase === 'ready'
        ? 'ready'
        : paused
          ? 'paused'
          : closed
            ? 'closed'
            : time < c.at
              ? 'waiting'
              : 'open';
    const left = paused ? c.remaining : c.until - Math.max(c.at, time);
    const clock = RH.clock(Math.ceil(Math.max(0, left) / 1000) * 1000);
    const label = c.end ? c.end + (c.game ? '엔드' : ' / 6 엔드') : '경기 전체';
    const status = {
      offline: '재연결 중 · 입력 잠금',
      ready: '시작 대기',
      waiting: '입력 시작까지',
      paused: '일시정지',
      closed: '점수 입력 마감',
      open: '점수 입력 · 남은 시간',
    };
    const title = '중앙제어 · ' + (c.game ? '다트 ' + c.game.target : RH.modes[c.mode]) + ' · ' + label;
    const value =
      next === 'waiting'
        ? Math.ceil((c.at - time) / 1000) + '초'
        : ['offline', 'ready', 'closed'].includes(next)
          ? ''
          : clock;
    const text = status[next] + (value ? '  ' + value : '');
    if (timer.lastElementChild.textContent !== text) timer.lastElementChild.textContent = text;
    if (phase === next) return;
    phase = next;
    timer.dataset.state = next;
    timer.firstElementChild.textContent = title;
    if (!activeGame) return;
    const open = next === 'open' && !darts?.won;
    playedMs = c.used + (paused ? 0 : Math.max(0, Math.min(time, c.until) - c.at));
    resumedAt = open ? performance.now() : null;
    expired = !!closed;
    if (closed) {
      for (const field of document.querySelectorAll('.point:invalid')) {
        field.value = field.defaultValue;
        validateScore(field);
      }
    }
    updateControls();
    syncClock();
    if (open && !confirmEnd.disabled) focusNextShot();
  }

  function apply(c, sheet) {
    const previous = window.centralGame;
    if (!previous && !c) return;
    if (ready && previous && previous.rev === c?.rev) return;
    if (!previous && activeGame) {
      // Capture the regular game before the new board replaces its scores.
      saveGame(true);
      window.recordMatch();
      message('중앙제어로 전환했습니다. 기존 경기는 해제 후 복구할 수 있습니다.', 3000);
    }
    const changed = previous?.rev !== c?.rev;
    clearInterval(tickTimer);
    if (changed) pending = null;
    ready = true;
    phase = null;
    closed = !changed && closed;
    window.centralGame = c ? { ...c, canEdit } : null;
    timer.hidden = !c?.started;
    if (!c || !c.started) {
      activeGame = false;
      resetBoard();
      return;
    }
    byId('custom-panel').hidden = true;
    mode.querySelector('[value="' + c.mode + '"]').checked = true;
    applySettings(c.game);
    allowance = 0;
    activeGame = true;
    startedAt = c.started;
    resumedAt = null;
    expired = false;
    scores = sheet.scores;
    lastSheet = JSON.stringify(sheet);
    renderHistory();
    endIndex = darts?.won ? scores.length - 1 : c.end ? c.end - 1 : Math.min(scores.length, ends - 1);
    renderCurrent(sheet.draft);
    if (darts?.won) dartFeedback.show(darts, endIndex);
    tick();
    tickTimer = setInterval(tick, 100);
    showCamera();
  }

  async function send() {
    if (writing || !pending) return;
    writing = true;
    const item = pending;
    pending = null;
    try {
      await RH.api('central-score', item);
    } catch (error) {
      if (window.centralGame?.rev === item.rev) {
        pending = null;
        suspend();
        message(error.message);
        await reload();
      }
    } finally {
      writing = false;
      if (pending) send();
    }
  }

  function capture() {
    const c = window.centralGame;
    if (!c || !canEdit(endIndex + 1)) return;
    const draft =
      darts?.won || scores.length === (c.end || ends)
        ? Array(shots).fill('')
        : [...current.querySelectorAll('input')].map((input) =>
            input.validity.valid ? input.value : input.defaultValue
          );
    const sheet = JSON.stringify({ scores, draft });
    if (sheet === lastSheet) return;
    lastSheet = sheet;
    pending = { ...JSON.parse(sheet), rev: c.rev, connection: socket.id };
    send();
  }

  function suspend() {
    ready = false;
    tick();
  }
  return { apply, capture, suspend };
}
