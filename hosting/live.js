import { check, commandFor } from '../server/shared.js';
import { centralOnly, controlled, saveRegular, rankingSheet, interruptedMatch } from '../server/central.js';

// Leases and compare-and-set commands work across independent Worker instances.
export const lease = 22000;
const wireId = (v) => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
const stale = '사대 상태가 변경되었습니다. 다시 확인하세요.';
function validState(value) {
  return (
    ['playing', 'idle', 'paused'].includes(value.status) &&
    ['3', '6', 'ranking', 'custom'].includes(value.mode) &&
    ['free', 'staff', 'locked'].includes(value.access) &&
    typeof value.title === 'string' &&
    value.title.length <= 128 &&
    Number.isSafeInteger(value.version) &&
    Number.isSafeInteger(value.revision) &&
    Number.isFinite(value.elapsed) &&
    Number.isFinite(value.maximum) &&
    Number.isFinite(value.allowance) &&
    Number.isInteger(value.end) &&
    Number.isInteger(value.ends) &&
    Number.isInteger(value.offset) &&
    typeof value.score === 'string' &&
    value.score.length <= 240 &&
    Array.isArray(value.rows) &&
    value.rows.length <= 101 &&
    value.rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length <= 8 &&
        row.every((point) => typeof point === 'string' || Number.isFinite(point))
    )
  );
}
export async function live(db, user, body, settings) {
  const { one, all, run, q, batch } = db;
  const { id: sid, store, lane, role } = user;
  const { op, connection } = body;
  const now = Date.now();
  const revisions = {
    settings: user.settingsRev,
    games: user.gamesRev,
    slides: user.slidesRev,
    records: user.recordsRev,
  };
  const isManager = role === 'owner' || role === 'staff';
  check(wireId(connection));
  if (op === 'control' && isManager) {
    const r = body.request;
    check(
      r &&
        Number.isInteger(r.lane) &&
        r.lane >= 1 &&
        r.lane <= user.lanes &&
        wireId(r.connection) &&
        Number.isInteger(r.version) &&
        Number.isInteger(r.revision)
    );
    if (controlled(settings.central, r.lane)) return { error: centralOnly };
    const library =
      r.action === 'start'
        ? JSON.parse((await one('SELECT library FROM stores WHERE id=?', store)).library)
        : null;
    const command = commandFor(r, role, () => library);
    if (command.error) return command;
    const key = crypto.randomUUID();
    command.expires = Date.now() + 5500;
    const result = await run(
      `UPDATE stations SET pending=?,command=?,deadline=?,result=NULL
      WHERE store=? AND lane=? AND connection=? AND revision=? AND seen>?
      AND (pending IS NULL OR deadline<?) AND (?<>'edit' OR version=?)
      AND EXISTS(SELECT 1 FROM stores WHERE id=? AND settingsRev=?)`,
      key,
      JSON.stringify(command),
      command.expires,
      store,
      r.lane,
      r.connection,
      r.revision,
      now - lease,
      now,
      r.action,
      r.version,
      store,
      user.settingsRev
    );
    return result.meta.changes ? { key } : { error: stale };
  }
  if (op === 'review' && isManager) {
    check(wireId(body.key));
    const row = await one(
      'SELECT pending,result,deadline,state FROM stations WHERE store=? AND lane=? AND pending=?',
      store,
      body.lane,
      body.key
    );
    if (!row || (row.deadline < now && !row.result)) return { error: '응답이 없습니다. 사대 상태를 확인하세요.' };
    if (!row.result) return { waiting: true };
    await run(
      'UPDATE stations SET pending=NULL,command=NULL,result=NULL WHERE store=? AND lane=? AND pending=?',
      store,
      body.lane,
      body.key
    );
    return { ...JSON.parse(row.result), state: JSON.parse(row.state) };
  }
  if (op === 'result' && lane) {
    const m = body.result;
    if (controlled(settings.central, lane)) {
      if (!interruptedMatch(settings.central, lane, m?.started)) return { error: centralOnly };
      const current = await one(
        'SELECT 1 FROM stations WHERE store=? AND lane=? AND sid=? AND connection=? AND seen>?',
        store,
        lane,
        sid,
        connection,
        now - lease
      );
      if (!current) return { error: centralOnly };
    }
    check(
      m &&
        Number.isSafeInteger(m.started) &&
        m.started > 0 &&
        Number.isSafeInteger(m.elapsed) &&
        m.elapsed >= 0 &&
        Number.isSafeInteger(m.maximum) &&
        ['3', '6', 'ranking', 'custom'].includes(m.mode) &&
        typeof m.title === 'string' &&
        typeof m.score === 'string' &&
        /^\d{1,100}(\.\d{1,100})?$/.test(m.score)
    );
    await batch([
      q(
        saveRegular,
        store,
        lane,
        m.started,
        now,
        m.mode,
        m.title.slice(0, 128),
        m.elapsed,
        m.score,
        m.maximum,
        Number(!!m.done),
        rankingSheet(m)
      ),
      q('UPDATE stores SET recordsRev=recordsRev+1 WHERE id=?', store),
    ]);
    return { ok: true };
  }
  if (op === 'leave' && lane) {
    await batch([
      q('DELETE FROM stations WHERE store=? AND lane=? AND sid=? AND connection=?', store, lane, sid, connection),
      q('DELETE FROM calls WHERE store=? AND lane=? AND connection=?', store, lane, connection),
    ]);
    return { ok: true };
  }
  if (op === 'signal' || op === 'video' || op === 'end') {
    check(settings.camera && role !== 'staff', '권한이 없습니다.', 403);
    if (op === 'video') {
      check(role === 'owner' && Number.isInteger(body.lane));
      const active = await one(
        'SELECT connection,state FROM stations WHERE store=? AND lane=? AND seen>?',
        store,
        body.lane,
        now - lease
      );
      if (!active?.state || !JSON.parse(active.state).camera) return { error: '과녁 카메라를 확인하세요.' };
      await batch([
        q('DELETE FROM calls WHERE store=? AND (viewer=? OR lane=?)', store, connection, body.lane),
        q(
          'INSERT INTO calls(store,lane,connection,viewer,owner,seen) VALUES(?,?,?,?,?,?)',
          store,
          body.lane,
          active.connection,
          connection,
          sid,
          now
        ),
      ]);
      return { ok: true };
    }
    const where = lane ? 'store=? AND lane=? AND connection=?' : 'store=? AND owner=? AND viewer=?';
    const args = [store, lane || sid, connection];
    if (op === 'end') await run('DELETE FROM calls WHERE ' + where, ...args);
    else {
      const field = lane ? 'offer' : 'answer';
      const data = JSON.stringify(body.signal);
      check(data && data.length < 20000 && wireId(body.viewer));
      await run(
        `UPDATE calls SET ${field}=json_insert(${field},'$[#]',json(?)) WHERE ${where}
        AND viewer=? AND seen>? AND length(${field})<64000`,
        data,
        ...args,
        body.viewer,
        now - lease
      );
    }
    return { ok: true };
  }
  check(op === 'poll');
  const reply = { now, revisions };
  if (lane) {
    const current = await one(
      'SELECT connection,sid,seen,pending,command,result,deadline FROM stations WHERE store=? AND lane=?',
      store,
      lane
    );
    if (!current || current.seen < now - lease || current.connection !== connection || current.sid !== sid) {
      const claim = await run(
        `INSERT INTO stations(store,lane,sid,connection,seen) VALUES(?,?,?,?,?)
        ON CONFLICT(store,lane) DO UPDATE SET sid=excluded.sid,connection=excluded.connection,seen=excluded.seen,
        state=NULL,revision=0,version=0,pending=NULL,result=NULL,command=NULL,deadline=0 WHERE stations.seen<?`,
        store,
        lane,
        sid,
        connection,
        now,
        now - lease
      );
      if (!claim.meta.changes) return { duplicate: true };
      reply.claimed = true;
    }
    const { state, ack } = body;
    if (state) {
      check(validState(state));
      const value = JSON.stringify({ ...state, connection, lane, at: now });
      check(value.length < 120000);
      const updates = [
        q(
          `UPDATE stations SET seen=?,state=?,version=?,revision=? WHERE store=? AND lane=? AND sid=? AND connection=? AND version<=?`,
          now,
          value,
          state.version,
          state.revision,
          store,
          lane,
          sid,
          connection,
          state.version
        ),
      ];
      if (ack && wireId(ack.key)) {
        const result = ack.ok ? { ok: true } : { error: String(ack.error || stale).slice(0, 120) };
        updates.push(
          q(
            'UPDATE stations SET result=? WHERE store=? AND lane=? AND sid=? AND connection=? AND pending=?',
            JSON.stringify(result),
            store,
            lane,
            sid,
            connection,
            ack.key
          )
        );
      }
      await batch(updates);
    } else if (current && current.seen < now - 5000) {
      await run(
        'UPDATE stations SET seen=? WHERE store=? AND lane=? AND sid=? AND connection=?',
        now,
        store,
        lane,
        sid,
        connection
      );
    }
    if (
      !reply.claimed &&
      !controlled(settings.central, lane) &&
      current.pending &&
      current.deadline > now &&
      !current.result &&
      current.pending !== ack?.key
    )
      reply.control = { key: current.pending, command: JSON.parse(current.command) };
  } else {
    const rows = await all(
      'SELECT state FROM stations WHERE store=? AND seen>? AND state IS NOT NULL ORDER BY lane',
      store,
      now - lease
    );
    reply.states = rows.map((r) => JSON.parse(r.state));
  }
  if (settings.camera && role !== 'staff') {
    const row = lane
      ? await one(
          'SELECT viewer,answer AS signals FROM calls WHERE store=? AND lane=? AND connection=? AND seen>?',
          store,
          lane,
          connection,
          now - lease
        )
      : await one(
          'SELECT viewer,offer AS signals,seen FROM calls WHERE store=? AND owner=? AND viewer=? AND seen>?',
          store,
          sid,
          connection,
          now - lease
        );
    if (row) {
      if (!lane && row.seen < now - 5000)
        await run('UPDATE calls SET seen=? WHERE store=? AND owner=? AND viewer=?', now, store, sid, connection);
      reply.call = { viewer: row.viewer, signals: JSON.parse(row.signals) };
    }
  }
  return reply;
}
