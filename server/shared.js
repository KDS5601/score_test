import { Scoring } from '../public/scoring.js';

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
export const examples = [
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
export const defaults = { mode: '6', language: 'ko', ads: true, seconds: 45, camera: false };
export const sinchon = { id: 'sinchon', name: '신촌로빈훗 본점', lanes: 10 };
export const maxLanes = 1024;

export function validateLaneCount(lanes) {
  check(
    Number.isInteger(lanes) && lanes >= 1 && lanes <= maxLanes,
    `사로 수는 1~${maxLanes} 사이의 정수로 입력하세요.`
  );
}

export function storeSettings(body, user) {
  const saved = JSON.parse(user.settings);
  const { mode, language, ads, camera, seconds, lanes = user.lanes } = { ...saved, ...body };
  validateLaneCount(lanes);
  check(!saved.central || lanes === user.lanes, '중앙제어를 해제한 뒤 사로 수를 변경하세요.', 409);
  check(
    body.previousLanes === undefined || body.previousLanes === user.lanes,
    '다른 기기에서 사로 수를 변경했습니다. 매장 설정을 다시 열어 주세요.',
    409
  );
  check(
    ['3', '6', 'ranking'].includes(mode) &&
      ['ko', 'en', 'zh', 'ja'].includes(language) &&
      typeof ads === 'boolean' &&
      typeof camera === 'boolean' &&
      Number.isInteger(seconds) &&
      seconds >= 5 &&
      seconds <= 600
  );
  const settings = { mode, language, ads, camera, seconds };
  if (saved.central) settings.central = saved.central;
  return { lanes, settings };
}

export const occupiedLanes =
  '줄이려는 사로에 연결된 기기가 있습니다. 해당 사로에서 로그아웃한 뒤 다시 시도하세요.';

// The @ prefix is outside the store codes accepted by code(). Demo accounts
// have no password verifier and can only be selected through the demo route.
export const demoStore = '@demo';
const demoRoles = ['owner', 'staff', 'lane'];

export function demoSeed() {
  return [
    [
      'INSERT OR IGNORE INTO stores(id,name,lanes,settings,library) VALUES(?,?,?,?,?)',
      demoStore,
      '공개 테스트 매장',
      sinchon.lanes,
      JSON.stringify(defaults),
      JSON.stringify({ revision: 1, games: examples }),
    ],
    ...demoRoles.map((role) => ['INSERT OR IGNORE INTO accounts VALUES(?,?,?,?)', demoStore, role, role, '']),
  ];
}

export function demoLogin(enabled, { role, lane, store } = {}, lanes) {
  check(enabled, '공개 테스트가 종료되었습니다.', 403);
  check(demoRoles.includes(role) && store === undefined, '테스트 역할을 선택하세요.');
  if (role === 'lane')
    check(Number.isInteger(lane) && lane >= 1 && lane <= lanes, `사대 번호는 1~${lanes}번입니다.`);
  return { name: role, lane: role === 'lane' ? lane : 0 };
}

export function loginPage(html, lanes) {
  return lanes ? html.replace('<body class="login">', `<body class="login" data-demo-lanes="${lanes}">`) : html;
}

export function checkDemoWrite(path, body) {
  check(
    !['account', 'ads', 'order'].includes(path) && !(path === 'settings' && body?.camera),
    '공개 테스트 매장에서는 사용할 수 없는 기능입니다.',
    403
  );
}

function preset(game) {
  const { name, description, shots, ends, scope, seconds, high, decimal, target = 0 } = game;
  check(target === 0 || Scoring.validTarget(target), '다트 목표는 1~999,999 사이의 정수로 입력하세요.');
  check(
    typeof description === 'string' &&
      description.length <= 512 &&
      Number.isInteger(shots) &&
      shots >= 1 &&
      shots <= 8 &&
      Number.isInteger(ends) &&
      ends > 0 &&
      ends <= 9999 &&
      ['none', 'game', 'end'].includes(scope) &&
      Number.isInteger(seconds) &&
      seconds >= 1 &&
      seconds < 6000 &&
      typeof high === 'boolean' &&
      typeof decimal === 'boolean',
    '경기 설정을 확인하세요.'
  );
  return {
    name: label(name, 128),
    description,
    shots,
    ends,
    scope,
    seconds,
    high,
    decimal,
    ...(target ? { target } : {}),
  };
}

export function changeGames(library, { game, op, step }) {
  check(['save', 'delete', 'move'].includes(op) && game);
  const list = library.games;
  const index = list.findIndex((item) => item.id === game.id);
  const create = !game.id && op === 'save';
  check(
    create || (index >= 0 && game.version === list[index].version),
    '목록이 변경되었습니다. 다시 확인하세요.',
    409
  );
  library.revision++;
  if (op === 'delete') list.splice(index, 1);
  if (op === 'move') {
    check([-1, 1].includes(step) && list[index + step]);
    list.splice(index + step, 0, ...list.splice(index, 1));
  }
  if (op === 'save') {
    check(!create || list.length < 100, '최대 100개까지 등록할 수 있습니다.');
    list[create ? list.length : index] = {
      ...preset(game),
      id: create ? crypto.randomUUID() : game.id,
      version: library.revision,
    };
  }
  return library;
}

export function commandFor(request, role, readLibrary) {
  const { action, version, revision } = request;
  const invalid = (error) => ({ error });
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
    return invalid('지원하지 않는 명령입니다.');
  if (role !== 'owner' && ['access', 'edit', 'slides'].includes(action))
    return invalid('매장 관리자 권한이 필요합니다.');
  const command = { action, version, revision, expires: Date.now() + 4000 };
  if (action === 'start') {
    const library = readLibrary();
    command.game = library.games.find((g) => g.id === request.mode);
    if (!command.game && !['3', '6', 'ranking'].includes(request.mode))
      return invalid('경기 방식을 다시 선택하세요.');
    command.mode = command.game ? 'custom' : request.mode;
    if (!Number.isInteger(request.minutes) || request.minutes < 0 || request.minutes > 720)
      return invalid('시간을 확인하세요.');
    command.minutes = request.minutes;
  }
  if (action === 'notice') {
    if (typeof request.value !== 'string' || !request.value.trim() || request.value.length > 120)
      return invalid('안내 문구는 1~120자로 입력하세요.');
    command.value = request.value.trim();
  }
  if (action === 'time' && Number.isInteger(request.value) && Math.abs(request.value) <= 720)
    command.value = request.value;
  if (action === 'access' && ['free', 'staff', 'locked'].includes(request.value)) command.value = request.value;
  if (action === 'slides' && typeof request.value === 'boolean') command.value = request.value;
  if (action === 'language' && ['ko', 'en', 'zh', 'ja'].includes(request.value)) command.value = request.value;
  if (
    action === 'edit' &&
    Number.isInteger(request.row) &&
    Number.isInteger(request.shot) &&
    typeof request.value === 'string' &&
    request.value.length <= 16
  )
    Object.assign(command, { row: request.row, shot: request.shot, value: request.value });
  if (['time', 'access', 'language', 'slides', 'edit'].includes(action) && command.value === undefined)
    return invalid('입력값을 확인하세요.');
  return command;
}
