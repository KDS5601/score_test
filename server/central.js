import { check } from './shared.js';

export const centralOnly = '중앙제어 게임에서만 조작할 수 있는 사로입니다.';
export const centralConflict = '경기 상태가 변경되었습니다. 다시 확인하세요.';
export const controlled = (c, lane) => !!c && (c.scope === 'all' || c.lanes.includes(lane));
const centralTitles = { 3: '미니', 6: '정규', ranking: '랭킹' };

// Persist one schedule for the store. Every device, including late arrivals, uses the
// same opening time and deadline. A new revision invalidates all old commands and edits.
export function changeCentral(user, body, busy = [], now = Date.now()) {
  const settings = JSON.parse(user.settings);
  const current = settings.central;
  const { action, scope, lanes, mode, seconds, timing } = body;
  const rev = crypto.randomUUID();
  if (action === 'enable') {
    check(!current, centralConflict, 409);
    check(['all', 'selected'].includes(scope), '대상 사로를 선택하세요.');
    check(['3', '6', 'ranking'].includes(mode), '경기 방식을 선택하세요.');
    check(['game', 'end'].includes(timing));
    check(Number.isInteger(seconds) && seconds >= 1 && seconds <= 43200, '점수 입력 시간은 1초~12시간입니다.');
    if (scope === 'selected')
      check(
        Array.isArray(lanes) &&
          lanes.length &&
          lanes.length <= user.lanes &&
          lanes.every((n) => Number.isInteger(n) && n >= 1 && n <= user.lanes) &&
          new Set(lanes).size === lanes.length,
        '이 매장의 사로를 하나 이상 선택하세요.'
      );
    const config = {
      scope,
      lanes: scope === 'all' ? [] : [...lanes].sort((a, b) => a - b),
      mode,
      seconds,
      timing,
    };
    const occupied = busy.filter((n) => controlled(config, n));
    check(
      !occupied.length,
      occupied.slice(0, 5).join(', ') + '번 사로가 이용 중입니다. 먼저 경기를 종료하세요.',
      409
    );
    settings.central = { ...config, rev, phase: 'ready' };
    return settings;
  }
  check(current && body.rev === current.rev, centralConflict, 409);
  const c = current;
  const ready = c.phase === 'ready';
  const paused = c.phase === 'paused';
  const left = ready ? 0 : paused ? c.remaining : Math.max(0, c.until - now);
  const at = now + 3000;
  if (action === 'release' && ready) delete settings.central;
  else if (action === 'stop' && !ready) {
    const { scope, lanes, mode, seconds, timing } = c;
    settings.central = { scope, lanes, mode, seconds, timing, rev, phase: 'ready' };
  } else if (action === 'start' && ready) {
    Object.assign(c, {
      rev,
      phase: 'playing',
      at,
      started: at,
      until: at + c.seconds * 1000,
      used: 0,
      end: c.timing === 'end' ? 1 : 0,
    });
  } else if (action === 'pause' && c.phase === 'playing' && now >= c.at && left > 0) {
    Object.assign(c, { rev, phase: 'paused', remaining: left, used: c.used + now - c.at });
  } else if (action === 'resume' && paused) {
    Object.assign(c, { rev, phase: 'playing', at, until: at + left });
    delete c.remaining;
  } else if (action === 'next' && c.end > 0 && c.end < 6 && c.phase === 'playing' && left === 0) {
    Object.assign(c, { rev, at, until: at + c.seconds * 1000, end: c.end + 1, used: c.end * c.seconds * 1000 });
  } else check(false, '지금은 실행할 수 없는 경기 조작입니다.', 409);
  return settings;
}

// Scores from earlier ends are immutable. Carry any partial draft forward at the
// deadline, counting missing arrows as zero, even when a station was disconnected.
export function centralSheet(c, saved) {
  const shots = c.mode === '3' ? 3 : 6;
  const empty = () => Array(shots).fill('');
  const sheet = saved ? JSON.parse(saved) : { scores: [], draft: empty() };
  while (sheet.scores.length < c.end - 1) {
    sheet.scores.push(sheet.draft.map((p) => p || '0'));
    sheet.draft = empty();
  }
  return sheet;
}

export function centralScore(user, body, saved, now = Date.now()) {
  const c = JSON.parse(user.settings).central;
  check(controlled(c, user.lane), '중앙제어 대상 사로가 아닙니다.', 403);
  check(
    c.rev === body.rev && c.phase === 'playing' && now >= c.at && now < c.until,
    '점수 입력 시간이 아닙니다. 서버에 저장된 점수를 표시합니다.',
    409
  );
  const shots = c.mode === '3' ? 3 : 6;
  const { scores, draft } = body;
  const row = (points, partial) =>
    Array.isArray(points) &&
    points.length === shots &&
    points.every(
      (p) => typeof p === 'string' && ((partial && p === '') || /^(?:0{0,12}(?:[0-9]|10)|[Xx])$/.test(p))
    );
  const limit = c.end || 6;
  check(
    Array.isArray(scores) && scores.length <= limit && scores.every((r) => row(r, false)) && row(draft, true),
    '화살마다 0~10점 또는 X를 입력하세요.'
  );
  const before = centralSheet(c, saved);
  check(scores.length >= before.scores.length, centralConflict, 409);
  if (c.end)
    check(
      JSON.stringify(scores.slice(0, c.end - 1)) === JSON.stringify(before.scores.slice(0, c.end - 1)),
      '이전 엔드의 점수는 수정할 수 없습니다.',
      409
    );
  const sheet = { scores, draft: scores.length === limit ? Array(shots).fill('') : draft };
  const score = scores
    .flat()
    .concat(sheet.draft)
    .reduce((total, p) => total + (p.toUpperCase() === 'X' ? 10 : Number(p)), 0);
  return [
    user.store,
    user.lane,
    c.started,
    now,
    c.mode,
    '중앙제어 · ' + centralTitles[c.mode],
    c.used + now - c.at,
    String(score),
    shots * 60,
    Number(scores.length === 6),
    JSON.stringify(sheet),
  ];
}

export const readSheet = 'SELECT sheet FROM matches WHERE store=? AND lane=? AND started=?';
export const readResults = `SELECT lane,score,done,json_array_length(sheet,'$.scores') AS confirmed
  FROM matches WHERE store=? AND started=? AND sheet IS NOT NULL ORDER BY lane`;
export const saveSheet = (
  checkLease = false
) => `INSERT INTO matches(store,lane,started,updated,mode,title,elapsed,score,maximum,done,sheet)
  SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM stores WHERE id=? AND json_extract(settings,'$.central.rev')=?)
  ${checkLease ? 'AND EXISTS(SELECT 1 FROM stations WHERE store=? AND lane=? AND sid=? AND connection=? AND seen>?)' : ''}
  ON CONFLICT(store,lane,started) DO UPDATE SET updated=excluded.updated,elapsed=excluded.elapsed,
    score=excluded.score,done=excluded.done,sheet=excluded.sheet WHERE matches.sheet IS ?`;
export const saveRegular = `INSERT INTO matches(store,lane,started,updated,mode,title,elapsed,score,maximum,done)
  VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(store,lane,started) DO UPDATE SET updated=excluded.updated,
  elapsed=excluded.elapsed, score=excluded.score,done=excluded.done WHERE matches.sheet IS NULL`;
