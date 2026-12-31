import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { join } from 'node:path';

const derive = promisify(scrypt);
export const secret = () => randomBytes(24).toString('base64url');
export function check(ok, message = '입력값을 확인해 주세요.', status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
export function label(value, max = 40) {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= max);
  return value.trim();
}
export function code(value) {
  check(
    typeof value === 'string' && /^[a-z0-9_-]{2,32}$/.test(value),
    '영문 소문자, 숫자, -, _를 2~32자로 입력하세요.'
  );
  return value;
}
async function hash(password, salt = secret()) {
  check(
    typeof password === 'string' && password.length >= 10 && password.length <= 128,
    '비밀번호는 10~128자로 입력하세요.'
  );
  const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 });
  return salt + '.' + key.toString('base64url');
}
export async function matches(password, encoded) {
  const result = await hash(password, encoded.split('.')[0]);
  return timingSafeEqual(Buffer.from(result), Buffer.from(encoded));
}

const examples = [
  ['target', '목표 점수 도전', '설정된 목표 점수에 도전', 'none'],
  ['speed', '스피드 챌린지', '제한 시간 안에 최고 점수 도전', 'game'],
  ['free', '자유 점수전', '이벤트 과녁의 점수를 자유롭게 입력', 'end'],
].map(([id, name, description, scope]) => ({
  id,
  name,
  description,
  scope,
  ends: 3,
  shots: 6,
  seconds: scope === 'end' ? 60 : 180,
  high: id === 'free',
  decimal: id === 'free',
  version: 1,
}));
const defaults = { mode: '6', language: 'ko', ads: true, seconds: 45, camera: false };

export async function database(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'store.sqlite'));
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS stores (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, lanes INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, settings TEXT NOT NULL, library TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts (
      store TEXT, name TEXT, role TEXT NOT NULL, password TEXT NOT NULL, PRIMARY KEY(store,name)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, digest TEXT NOT NULL, store TEXT, name TEXT, lane INTEGER, expires INTEGER,
      FOREIGN KEY(store,name) REFERENCES accounts(store,name) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS ads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, store TEXT REFERENCES stores(id), name TEXT, mime TEXT, image BLOB, position INTEGER
    );
    CREATE TABLE IF NOT EXISTS matches (
      store TEXT, lane INTEGER, started INTEGER, updated INTEGER, mode TEXT, title TEXT, elapsed INTEGER,
      score TEXT, maximum INTEGER, done INTEGER, PRIMARY KEY(store, lane, started)
    );
    CREATE INDEX IF NOT EXISTS recent ON matches(store,updated);
  `);
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  async function addStore({ id, name, lanes, ownerPassword, lanePassword }, master) {
    code(id);
    name = label(name);
    check(Number.isInteger(lanes) && lanes > 0 && lanes <= 64, '사대 수는 1~64개입니다.');
    check(ownerPassword !== lanePassword, '관리자와 사대의 비밀번호를 다르게 설정하세요.');
    const owner = await hash(ownerPassword);
    const device = await hash(lanePassword);
    atomic(() => {
      check(!get('SELECT id FROM stores WHERE id=?', id), '이미 등록된 매장 코드입니다.', 409);
      run(
        'INSERT INTO stores(id,name,lanes,settings,library) VALUES(?,?,?,?,?)',
        id,
        name,
        lanes,
        JSON.stringify(defaults),
        JSON.stringify({ revision: 1, games: examples })
      );
      const add = 'INSERT INTO accounts VALUES(?,?,?,?)';
      run(add, id, 'owner', 'owner', owner);
      run(add, id, 'lane', 'lane', device);
      if (master) run(add, '', 'master', 'master', master);
    });
  }
  if (!get("SELECT 1 FROM accounts WHERE store=''")) {
    const master = process.env.MASTER_PASSWORD || secret().slice(0, 18);
    const ownerPassword = process.env.OWNER_PASSWORD || secret().slice(0, 18);
    const lanePassword = process.env.LANE_PASSWORD || secret().slice(0, 18);
    const generated = [
      !process.env.MASTER_PASSWORD && '본사 관리자  ' + master,
      !process.env.OWNER_PASSWORD && '매장 관리자 (owner)  ' + ownerPassword,
      !process.env.LANE_PASSWORD && '사대 기기  ' + lanePassword,
    ].filter(Boolean);
    if (generated.length) {
      writeFileSync(join(dir, 'first-login.txt'), ['테스트 매장 코드  sinchon', ...generated].join('\n') + '\n', {
        mode: 0o600,
        flag: 'wx',
      });
      console.log('자동 생성한 초기 비밀번호는 데이터 폴더의 first-login.txt에 저장했습니다.');
    }
    await addStore({ id: 'sinchon', name: '신촌점', lanes: 6, ownerPassword, lanePassword }, await hash(master));
  }
  return { db, run, get, all, atomic, hash, addStore };
}
