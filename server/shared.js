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

function preset(game) {
  const { name, description, shots, ends, scope, seconds, high, decimal } = game;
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
  return { name: label(name, 128), description, shots, ends, scope, seconds, high, decimal };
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
