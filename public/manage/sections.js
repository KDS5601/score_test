import {
  $,
  me,
  api,
  icon,
  esc,
  button,
  modal,
  confirmAction,
  toast,
  failure,
  num,
  clock,
  modes,
  languages,
  input,
  password,
  select,
  check,
  actionBar,
  page,
  formData,
  empty,
} from './ui.js';
import { updateGames } from './dashboard.js';
import { Scoring } from '../scoring.js';
import { rankingTable } from './ranking.js';

function area(name) {
  page.innerHTML = `<section class="stack" id="${name}"></section>`;
  return page.firstChild;
}
function tools(i, count) {
  return `<button title="위로" aria-label="위로" data-action="up" ${!i ? 'disabled' : ''}>${icon('arrow-up')}</button>
    <button title="아래로" aria-label="아래로" data-action="down" ${i === count - 1 ? 'disabled' : ''}>${icon('arrow-down')}</button>
    <button title="삭제" aria-label="삭제" data-action="delete">${icon('trash-2')}</button>`;
}
function row(title, description, buttons, i, img = '') {
  return `<article class="item" data-index="${i}">${img}<div class="wrap"><h3>${title}</h3>
    <p>${esc(description)}</p></div><div class="buttons">${buttons}</div></article>`;
}
function handle(el, list, fn) {
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const item = list[b.closest('[data-index]').dataset.index];
    Promise.resolve(fn(b.dataset.action, item)).catch(failure);
  };
}
const step = (id) => (id === 'up' ? -1 : id === 'down' ? 1 : 0);
const scopes = { none: '제한 없음', game: '경기 전체', end: '엔드별' };
export async function games() {
  const box = area('games');
  actionBar(button('add', '게임 등록', 'plus', 'primary'));
  const edit = (game = {}) => {
    const form = modal(
      game.id ? '게임 수정' : '게임 등록',
      input('name', '게임 이름', 'text', game.name, 'required maxlength="128"') +
        input('description', '게임 설명', 'text', game.description, 'maxlength="512"') +
        '<div class="two">' +
        select('scoring', '점수 방식', Scoring.choices, Scoring.picker(game.target)) +
        input(
          'target',
          '목표 점수',
          'number',
          game.target || 501,
          'min="1" max="999999" step="1" inputmode="numeric" required'
        ) +
        '</div><small id="dart-help" hidden>목표 점수에 정확히 도달하면 성공합니다. 초과하면 뱅! 해당 엔드는 0점이 되고 다음 엔드로 이어집니다.</small>' +
        '<div class="two">' +
        input('ends', '엔드 수', 'number', game.ends || 3, 'min="1" max="9999" required') +
        input('shots', '엔드당 발수', 'number', game.shots || 6, 'min="1" max="8" required') +
        '</div><div class="two">' +
        select('scope', '제한 시간', scopes, game.scope) +
        input('seconds', '시간 (초)', 'number', game.seconds || 180, 'required min="1" max="5999"') +
        '</div>' +
        check('high', '10점 초과 입력', game.high) +
        check('decimal', '소수점 입력', game.decimal),
      '저장하기',
      async (data) => {
        await save('save', {
          ...game,
          ...data,
          shots: +data.shots,
          target: Scoring.targetFor(data.scoring, data.target),
          ends: +data.ends || game.ends || 3,
          seconds: +data.seconds || 180,
          high: !!data.high,
          decimal: !!data.decimal,
        });
      }
    );
    const sync = () => {
      form.elements.seconds.disabled = form.elements.scope.value === 'none';
      const { scoring, target, ends } = form.elements;
      const darts = scoring.value !== 'sum';
      target.disabled = target.closest('label').hidden = scoring.value !== 'custom';
      ends.disabled = ends.closest('label').hidden = darts;
      $('#dart-help').hidden = !darts;
    };
    form.elements.scope.onchange = sync;
    form.elements.scoring.onchange = sync;
    sync();
  };
  $('#actions button').onclick = () => edit();
  async function save(op, game, move) {
    await api('sync', { op, game, step: move });
    await updateGames();
    toast('매장 게임 목록을 업데이트했습니다.');
    if (box.isConnected) await games();
  }
  const list = (await api('sync', { op: 'read' })).games;
  box.innerHTML =
    '<p>모든 사대의 커스텀 게임 목록에 이 순서로 표시됩니다.</p>' +
    (list
      .map((g, i) =>
        row(
          esc(g.name),
          [
            g.description,
            g.target ? '다트 ' + g.target + ' · 엔드당 ' + g.shots + '발' : g.ends + '엔드 × ' + g.shots + '발',
            scopes[g.scope] + (g.scope !== 'none' ? ' ' + g.seconds + '초' : ''),
          ]
            .filter(Boolean)
            .join(' · '),
          button('edit', '수정', 'pencil') + tools(i, list.length),
          i
        )
      )
      .join('') || empty('등록한 게임이 없습니다.'));
  handle(box, list, (action, g) => {
    if (action === 'edit') return edit(g);
    if (action === 'delete')
      return confirmAction('게임 삭제', '‘' + g.name + '’을 모든 사대의 목록에서 삭제할까요?', '삭제', () =>
        save('delete', g)
      );
    return save('move', g, step(action));
  });
}

export async function ads() {
  const box = area('ads');
  actionBar(button('add', '광고 등록', 'image-plus', 'primary'));
  $('#actions button').onclick = () =>
    modal(
      '광고 등록',
      input('title', '광고 제목', 'text', '', 'required maxlength="80"') +
        input('image', '이미지 · 3MB 이하', 'file', '', 'required accept="image/jpeg,image/png,image/webp"'),
      '등록하기',
      async (_, form) => {
        const body = new FormData(form);
        if (body.get('image').size > 3 * 1024 * 1024) throw new Error('3MB 이하의 이미지를 선택하세요.');
        await api('ads', body);
        await ads();
        toast('광고를 등록했습니다.');
      }
    );
  const list = await api('ads');
  box.innerHTML =
    `<p>대기 화면에 순서대로 표시합니다. 현재 설정은 ${me.settings.ads ? me.settings.seconds + '초 간격' : '광고 끄기'}입니다.</p>` +
    (list
      .map((ad, i) =>
        row(
          esc(ad.name),
          '순서 ' + (i + 1),
          tools(i, list.length),
          i,
          `<img src="${RH.url('/api/image/' + ad.id)}" alt="">`
        )
      )
      .join('') || empty('등록한 광고가 없습니다. 기본 안내 문구가 표시됩니다.'));
  handle(box, list, (action, item) => {
    async function change() {
      await api('order', { id: item.id, step: step(action) });
      await ads();
    }
    if (action === 'delete')
      return confirmAction('광고 삭제', '‘' + item.name + '’을 삭제할까요?', '삭제', change);
    return change();
  });
}

export function settings() {
  actionBar();
  const s = me.settings;
  const box = area('settings');
  box.innerHTML = `<form class="panel stack">
    <div class="lane-count">
      <div><label for="lane-count">사로 수</label>
      <p id="lane-hint">1개부터 ${me.maxLanes.toLocaleString('ko-KR')}개까지 설정할 수 있습니다. 사로 수를 줄이려면 제외할 사로에서 먼저 로그아웃하세요.</p>
      <p id="central-hint" ${s.central ? '' : 'hidden'}>중앙제어를 해제한 뒤 사로 수를 변경할 수 있습니다.</p></div>
      <div class="count-input"><input id="lane-count" name="lanes" type="number" inputmode="numeric" ${s.central ? 'readonly' : ''}
        required min="1" max="${me.maxLanes}" step="1" value="${me.lanes}" aria-describedby="lane-hint"><span>개</span></div>
    </div>
    <hr>
    <h2>점수판 기본값</h2><p>대기 중인 사대에 적용합니다. 진행 중인 경기는 종료 후 적용됩니다.</p>
    <div class="two">${select('mode', '경기 방식', { 3: '미니', 6: '정규', ranking: '랭킹' }, s.mode)}
    ${select('language', '시작 언어', languages, s.language)}</div>
    ${
      me.demo
        ? '<p>광고 관리와 원격 카메라는 기존 계정으로 로그인한 매장에서만 사용할 수 있습니다.</p>'
        : `<hr><h2>대기 화면</h2>${check('ads', '등록한 광고 표시', s.ads)}
    ${input('seconds', '광고 전환 간격 (초)', 'number', s.seconds, 'min="5" max="600" required')}
    <hr><h2>과녁 카메라</h2>${check('camera', '관리자의 원격 영상 확인 허용', s.camera)}
    <p>사대의 카메라 권한이 필요합니다. 공유 중인 사대에 표시되며 소리와 영상은 서버에 저장되지 않습니다.</p>`
    }
    <button type="submit" class="primary">설정 저장</button></form>`;
  box.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const { lanes, ...f } = formData(e.target);
    const field = e.target.elements.lanes;
    const previousLanes = Number(field.defaultValue);
    const button = e.target.querySelector('[type=submit]');
    const settings = me.demo
      ? { ...s, ...f, camera: false }
      : { ...f, ads: !!f.ads, camera: !!f.camera, seconds: +f.seconds };
    button.disabled = true;
    try {
      const saved = await api('settings', { ...settings, lanes: Number(lanes), previousLanes });
      me.settings = saved.settings;
      me.lanes = saved.lanes;
      field.defaultValue = String(saved.lanes);
      toast(saved.lanes === previousLanes ? '설정을 저장했습니다.' : `사로 수를 ${saved.lanes}개로 변경했습니다.`);
    } catch (error) {
      failure(error);
    } finally {
      button.disabled = false;
    }
  };
}

function reset(name, store) {
  const title = name === 'lane' ? '사대 기기' : '매장 관리자';
  modal(
    title + ' 비밀번호 변경',
    password('password', '새 비밀번호') +
      '<p>해당 계정의 다른 기기는 로그아웃됩니다. 경기 중에는 변경하지 마세요.</p>',
    '변경하기',
    async (data) => {
      await api('account', { ...data, name, store });
      toast('비밀번호를 변경했습니다.');
    }
  );
}
export async function staff() {
  const box = area('staff');
  actionBar(button('add', '직원 등록', 'user-plus', 'primary'));
  $('#actions button').onclick = () =>
    modal(
      '직원 등록',
      input(
        'name',
        '직원 아이디',
        'text',
        '',
        'required minlength="2" maxlength="32" pattern="[a-z0-9_\\-]+" placeholder="영문 소문자, 숫자, -, _"'
      ) + password('password', '비밀번호'),
      '등록하기',
      async (data) => {
        if (['owner', 'master', 'lane'].includes(data.name)) throw new Error('다른 아이디를 선택하세요.');
        await api('account', data);
        await staff();
      }
    );
  const list = await api('staff');
  box.innerHTML =
    `<p>직원은 사대 운영과 경기 기록 확인만 할 수 있습니다. 점수 수정과 원격 영상 확인은 매장 관리자 전용입니다.</p>
    ${row('매장 관리자', 'owner', button('owner', '비밀번호 변경', 'key-round'), 0)}
    ${row('사대 기기', me.lanes + '개 사대 공통', button('lane', '비밀번호 변경', 'key-round'), 0)}
    <h2>직원 ${list.length}명</h2>` +
    list.map((user, i) => row(esc(user.name), '직원', button('remove', '계정 삭제', 'trash-2'), i)).join('');
  handle(box, list, (action, user) => {
    if (action !== 'remove') return reset(action);
    confirmAction('직원 계정 삭제', user.name + ' 계정의 접근을 차단하고 삭제합니다.', '삭제하기', async () => {
      await api('account', { name: user.name, remove: true });
      await staff();
    });
  });
}

export async function stores() {
  const box = area('stores');
  actionBar(button('refresh', '새로고침', 'refresh-cw') + button('add', '매장 등록', 'plus', 'primary'));
  $('#actions [data-action=refresh]').onclick = () => stores().catch(failure);
  $('#actions [data-action=add]').onclick = () =>
    modal(
      '매장 등록',
      input('name', '매장 이름') +
        input('id', '매장 코드', 'text', '', 'required maxlength="32" placeholder="영문 소문자, 숫자, -, _"') +
        input('lanes', '사로 수', 'number', 6, `required min="1" max="${me.maxLanes}" inputmode="numeric"`) +
        password('ownerPassword', '매장 관리자 비밀번호') +
        password('lanePassword', '사대 기기 비밀번호'),
      '등록하기',
      async (f) => {
        await api('stores', { ...f, lanes: +f.lanes });
        await stores();
        toast('매장을 등록했습니다. 관리자 아이디는 owner입니다.');
      }
    );
  const list = await api('stores');
  box.innerHTML = list
    .map((s, i) =>
      row(
        esc(s.name) + ' · ' + esc(s.id),
        (s.enabled ? '운영 중' : '중지됨') + ' · ' + s.online + ' / ' + s.lanes + '개 사대 연결',
        button('reset', '관리자 비밀번호', 'key-round') +
          button('toggle', s.enabled ? '이용 중지' : '다시 활성화'),
        i
      )
    )
    .join('');
  handle(box, list, (action, s) => {
    if (action === 'reset') return reset('owner', s.id);
    confirmAction(
      s.name,
      s.enabled ? '모든 사대와 관리자 연결이 종료됩니다. 이용을 중지할까요?' : '매장 로그인을 다시 허용할까요?',
      s.enabled ? '중지' : '활성화',
      async () => {
        await api('enabled', { id: s.id, enabled: !s.enabled });
        await stores();
      }
    );
  });
}

let days = 1;
const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export async function records() {
  const box = area('records');
  actionBar(
    `<div class="tabs">${[1, 7, 30].map((n) => `<button data-days="${n}" aria-pressed="${days === n}">${n === 1 ? '오늘' : n + '일'}</button>`).join('')}</div>`
  );
  for (const b of document.querySelectorAll('[data-days]'))
    b.onclick = () => {
      days = +b.dataset.days;
      records().catch(failure);
    };
  const data = await api('records?days=' + days);
  const count = data.summary.reduce((sum, item) => sum + item.count, 0);
  const duration = data.summary.reduce((sum, item) => sum + item.total, 0);
  function breakdown(m) {
    if (m.mode !== 'ranking' || !m.sheet) return '';
    const { scores, draft } = JSON.parse(m.sheet);
    const values = draft?.some(Boolean) ? [...scores, draft] : scores;
    return `<details class="record-ends"><summary>엔드별 점수</summary>${rankingTable(values, scores.length)}</details>`;
  }
  const rows = (list) =>
    list
      .map(
        (m) =>
          row(
            num(m.lane) + '번 · ' + esc(m.title),
            date.format(m.updated) +
              ' · ' +
              clock(m.elapsed) +
              ' · ' +
              (m.done ? '완료' : m.sheet ? '일부 입력' : '중도 종료'),
            `<strong>${esc(m.score)} / ${m.maximum}점</strong>`,
            0
          ) + breakdown(m)
      )
      .join('');
  box.innerHTML = `<div class="two"><div class="panel"><p>기록된 경기</p><h1>${count}회</h1></div>
    <div class="panel"><p>평균 경기 시간</p><h1>${clock(count ? duration / count : 0)}</h1></div></div>
    <div class="panel stack"><h2>경기 방식별 이용</h2>
    ${data.summary.map((g) => `<div class="bar">${modes[g.mode]}<progress value="${g.count}" max="${count}"></progress>${g.count}회</div>`).join('') || '<p>저장된 경기가 없습니다.</p>'}</div>
    <h2>랭킹 경기 상위 10위</h2>${rows(data.ranking) || empty('완료한 랭킹 경기가 없습니다.')}
    <h2>최근 경기</h2><p>한국 시간 기준 · 최근 100경기까지 표시합니다.</p>
    ${rows(data.records) || empty('종료한 경기가 없습니다.')}`;
}
