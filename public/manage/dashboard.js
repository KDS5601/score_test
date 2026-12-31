import {
  $,
  api,
  icon,
  esc,
  me,
  owner,
  socket,
  button,
  modal,
  toast,
  failure,
  num,
  clock,
  languages,
  access,
  input,
  select,
  actionBar,
  page,
  dialog,
} from './ui.js';
import { endStrip, rankingTable } from './ranking.js';

const pageSize = 24;
let pageIndex = 0;
let lanes = [];
const live = new Map();
const status = { all: '전체', playing: '이용 중', paused: '일시정지', idle: '대기 중', offline: '미연결' };
const symbols = ['target', 'circle-play', 'circle-pause', 'circle-check', 'unplug'];
const control = {
  start: '경기 시작',
  pause: '일시정지',
  resume: '재개',
  stop: '경기 종료',
  restore: '직전 경기 복구',
  notice: '메시지 보내기',
  access: '조작 권한',
  time: '이용 시간 변경',
  language: '언어 변경',
  edit: '점수 수정',
  slides: '대기 화면',
};
const permission = owner ? ['access', 'edit', 'slides'] : [];
let filter = 'all',
  clockOffset = 0,
  presets = [],
  detailLane;
export const get = (n) => live.get(n) || { lane: n, status: 'offline' };
export const serverNow = () => Date.now() + clockOffset;
const centralLane = (n) => {
  const c = me.settings.central;
  return c && (c.scope === 'all' || c.lanes.includes(n));
};
const isOnline = (n) => get(n).status !== 'offline';
const cards = () => $('#lanes');
const badge = (s) =>
  won(s)
    ? '<span class="tag playing">목표 달성</span>'
    : `<span class="tag ${s.status}">${status[s.status]}</span>`;
const defaultMode = () => me.settings.mode;
export const dartPresets = () => presets.filter((g) => g.target);
const won = (s) => !!s.target && s.done;
const progressTitle = (s) =>
  s.done
    ? s.target
      ? '목표 달성'
      : '경기 완료'
    : s.expired
      ? '시간 종료'
      : s.target
        ? esc(s.end) + '엔드 · ' + esc(s.left) + '점 남음'
        : esc(s.end) + ' / ' + esc(s.ends) + ' 엔드';
export async function updateGames() {
  presets = (await api('sync', { op: 'read' })).games;
}

function time(state) {
  return state.elapsed + (state.status === 'playing' ? Math.max(0, Date.now() + clockOffset - state.at) : 0);
}
function updateClock() {
  for (const el of document.querySelectorAll('[data-clock]')) {
    const s = get(+el.dataset.clock);
    el.textContent = s.allowance ? clock(s.allowance - time(s)) : clock(time(s));
  }
}
function summary() {
  const counts = { all: lanes.length, playing: 0, paused: 0, idle: 0, offline: lanes.length };
  for (const s of live.values()) {
    if (s.lane > lanes.length) continue;
    counts[s.status]++;
    counts.offline--;
  }
  for (const key of Object.keys(status)) {
    const btn = $('[data-filter="' + key + '"]');
    btn.querySelector('b').textContent = counts[key];
    btn.setAttribute('aria-pressed', String(key === filter));
  }
  $('#guide').hidden = !!live.size;
  const available = [...live.keys()].some((n) => !centralLane(n));
  for (const btn of document.querySelectorAll('#actions button')) btn.disabled = !available;
}
function card(n) {
  const el = $('#lane-' + n);
  if (!el) return;
  const s = get(n);
  const active = ['playing', 'paused'].includes(s.status);
  const paused = s.status === 'paused';
  const connected = isOnline(n);
  const central = centralLane(n);
  const locked = s.access === 'locked';
  const canStart = connected && !locked;
  const more = button('detail', locked && owner ? '잠금 설정' : '상세', 'sliders-horizontal');
  el.className = 'lane ' + s.status;
  const focused = el.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  el.innerHTML = `<div class="row"><h2><span>${num(n)}</span>번 사대</h2>${badge(s)}</div>
    ${
      active
        ? `<div class="metrics"><div><small>${esc(s.title)}</small><strong>${esc(s.score)}<small> / ${esc(s.maximum)}점</small></strong></div>
    <div><small>${s.allowance ? '남은 시간' : '경과 시간'}</small><strong data-clock="${n}"></strong></div></div>
    <div class="end"><progress value="${Number(s.target ? s.score : s.end)}" max="${Number(s.target ? s.maximum : s.ends)}"></progress>${progressTitle(s)}</div>
    ${s.mode === 'ranking' ? endStrip(s.rows, s.confirmed) : ''}`
        : `<div class="waiting">${icon(!connected ? 'monitor-off' : locked ? 'lock-keyhole' : 'target')}
      <div>${!connected ? '연결된 기기가 없습니다' : central ? '중앙에서 경기 시작 대기 중' : locked ? '사대 잠금 중' : esc(s.title) + ' · ' + esc(access[s.access]) + ' 모드'}</div></div>`
    }
    <footer>${
      central
        ? (owner
            ? button('central', '중앙제어 게임', 'radio', 'central-link')
            : '<small>중앙제어 게임 · 조작 잠금</small>') +
          (!connected
            ? button('join', '사대 연결', 'link-2')
            : active && s.mode === 'ranking'
              ? button('detail', '엔드별 점수', 'target')
              : '')
        : connected
          ? (active
              ? (won(s)
                  ? ''
                  : button(
                      paused ? 'resume' : 'pause',
                      paused ? '재개' : '일시정지',
                      paused ? 'play' : 'pause',
                      paused ? 'primary' : ''
                    )) + button('stop', '종료', 'square', 'stop')
              : canStart
                ? button('start', '경기 시작', 'play', 'primary')
                : '') + more
          : button('join', '사대 연결 안내', 'link-2', 'join')
    }</footer>`;
  if (focused) el.querySelector('[data-action="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
}
function renderPage(grid) {
  const query = $('#lane-search')?.value.trim();
  const matches = lanes.filter(
    (n) => (!query || n === Number(query)) && (filter === 'all' || get(n).status === filter)
  );
  const pages = Math.ceil(matches.length / pageSize);
  pageIndex = Math.max(0, Math.min(pageIndex, pages - 1));
  const first = pageIndex * pageSize;
  const visible = matches.slice(first, first + pageSize);
  if (grid.childElementCount !== visible.length || visible.some((n, i) => +grid.children[i].dataset.lane !== n)) {
    grid.innerHTML = visible.map((n) => `<article data-lane="${n}" id="lane-${n}"></article>`).join('');
  }
  visible.forEach(card);
  $('#no-match').hidden = !!visible.length;
  $('#no-match').textContent = query ? '번호와 상태가 일치하는 사로가 없습니다.' : '해당 상태의 사대가 없습니다.';
  if ($('#lane-pager')) {
    $('#lane-pager').hidden = pages <= 1;
    $('#lane-prev').disabled = !pageIndex;
    $('#lane-next').disabled = pageIndex + 1 >= pages;
    $('#lane-page').textContent = `${pageIndex + 1} / ${pages}`;
  }
}
function refresh() {
  const grid = cards();
  if (grid) {
    renderPage(grid);
    summary();
  }
  updateClock();
  detailScores();
}
let refreshTimer;
function queueRefresh() {
  if (refreshTimer) return;
  // Coalesce bursts from several lanes, including in a background manager tab.
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refresh();
  }, 16);
}
export function dashboard() {
  pageIndex = 0;
  lanes = Array.from({ length: me.lanes }, (_, i) => i + 1);
  for (const n of live.keys()) if (n > me.lanes) live.delete(n);
  actionBar(button('notice', '안내 메시지', 'megaphone') + button('batch', '일괄 제어', 'layers', 'primary'));
  page.innerHTML = `<section class="summary" aria-label="사대 상태 필터">
    ${Object.entries(status)
      .map(
        ([k, v], i) => `<button data-filter="${k}" class="${k}">
      ${icon(symbols[i])}<span>${v}<b></b></span></button>`
      )
      .join('')}</section>
    <div class="section-title"><h2>실시간 사대</h2><button data-action="join" class="plain">${icon('circle-help')} 연결 방법</button></div>
    <div id="guide">${icon('info')}<div>사대 컴퓨터에서 <b>사대 기기</b>로 로그인하세요.${owner ? ' 여기서 테스트할 사대를 새 탭으로 열 수도 있습니다.' : ''}</div></div>
    ${
      lanes.length > pageSize
        ? `<div class="lane-browser">
      <input type="search" id="lane-search" inputmode="numeric" placeholder="사로 번호 검색" aria-label="사로 번호 검색">
      <div id="lane-pager">
        <button id="lane-prev" aria-label="이전 페이지">이전</button>
        <span id="lane-page" aria-live="polite"></span>
        <button id="lane-next" aria-label="다음 페이지">다음</button>
      </div>
    </div>`
        : ''
    }
    <section id="lanes"></section>
    <p class="empty" id="no-match" hidden></p>`;
  if ($('#lane-search')) {
    $('#lane-search').oninput = () => {
      pageIndex = 0;
      refresh();
    };
    $('#lane-prev').onclick = () => {
      pageIndex--;
      refresh();
    };
    $('#lane-next').onclick = () => {
      pageIndex++;
      refresh();
    };
  }
  refresh();
}

async function send(targets, action, args = {}) {
  if (!socket.connected) throw new Error('서버에 다시 연결한 후 시도하세요.');
  async function issue({ lane, connection, version, revision }) {
    if (centralLane(lane)) return lane + '번 중앙제어 중';
    try {
      const result = await socket
        .timeout(6000)
        .emitWithAck('control', { lane, connection, version, revision, action, ...args });
      if (result.ok) return null;
      return lane + '번 ' + result.error;
    } catch {
      return lane + '번 응답 없음';
    }
  }
  // Keep browser requests bounded and stay below the server's per-socket rate limit.
  const results = [];
  const chunk = 16;
  const progress = $('#batch-progress');
  for (let i = 0; i < targets.length; i += chunk) {
    if (i && (!dialog.open || !progress?.isConnected || !socket.connected)) {
      toast(`${targets.length}개 중 ${i}개 전송 후 중단했습니다. 사대 상태를 확인하세요.`, true);
      return;
    }
    if (progress && targets.length > chunk) progress.textContent = `사대에 적용 중 · ${i} / ${targets.length}`;
    const start = Date.now();
    results.push(...(await Promise.all(targets.slice(i, i + chunk).map(issue))));
    if (i + chunk < targets.length) {
      const delay = 400 - (Date.now() - start);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  const errors = results.filter(Boolean);
  if (errors.length) {
    if (targets.length === 1) throw new Error(errors[0]);
    toast(
      `${targets.length - errors.length}개 적용 · ${errors.length}개 실패 · ${errors.slice(0, 3).join(' / ')}`,
      true
    );
  } else
    toast(
      (targets.length === 1 ? targets[0].lane + '번 사대' : targets.length + '개 사대') +
        ' · ' +
        control[action] +
        ' 완료'
    );
}

export function join(number) {
  const n = number || lanes.find((n) => !isOnline(n)) || 1;
  const body = `<p>사대 컴퓨터에서 아래 주소를 열고 <b>사대 기기</b>를 선택하세요.</p>
    <div class="well wrap">${esc(location.origin)}/?role=lane${me.demo ? '' : '&amp;login=account'}</div>
    ${
      me.demo
        ? `<p>사대 번호를 <b>${n}번</b>으로 설정하고 <b>점수판 열기</b>를 누르세요.</p>`
        : `<p>매장 코드 <b>${esc(me.store)}</b>와 사대 번호 <b>${n}</b>, 사대 기기용 비밀번호를 입력하세요.</p>`
    }
    ${owner ? '<p>같은 브라우저에서 테스트하려면 새 탭으로 여세요. 사대 탭의 카메라 사용 권한을 확인해 주세요.</p>' : ''}`;
  modal(num(n) + '번 사대 연결', body, owner ? '새 탭에서 사대 열기' : '', async () => {
    const tab = window.open('about:blank', '_blank');
    if (!tab) throw new Error('팝업을 허용해 주세요.');
    tab.opener = null;
    try {
      tab.location.replace((await api('open', { lane: n })).path);
    } catch (error) {
      tab.close();
      throw error;
    }
  });
}
function commandFields(action, s) {
  if (action === 'start') {
    const list = { 3: '미니 · 18발', 6: '정규 · 36발', ranking: '랭킹 · 36발' };
    for (const g of presets)
      list[g.id] = g.name + ' · ' + (g.target ? '다트 ' + g.target : g.ends * g.shots + '발');
    return (
      select('mode', '경기 방식', list, s && list[s.mode] ? s.mode : defaultMode()) +
      input('minutes', '이용 시간 (분)', 'number', 0, 'required min="0" max="720"') +
      '<small>0분은 시간 제한 없이 시작합니다. 이용 시간이 끝나면 경기가 일시정지됩니다.</small>'
    );
  }
  if (action === 'time')
    return (
      input('value', '변경할 시간 (분)', 'number', 5, 'required min="-720" max="720"') +
      '<small>양수는 연장, 음수는 차감, 0은 제한 해제입니다. 무제한 경기에는 지금부터 적용됩니다.</small>'
    );
  if (action === 'notice')
    return '<label>안내 문구<textarea name="value" maxlength="120" required placeholder="사대에 10초간 표시합니다."></textarea></label>';
  if (action === 'language') return select('value', '언어', languages, s?.language);
  if (action === 'access')
    return (
      select('value', '조작 권한', access, s?.access) +
      '<small>자율은 직접 조작, 관리는 점수 입력만 허용합니다. 잠금은 대기 중에만 적용됩니다.</small>'
    );
  if (action === 'slides')
    return select('value', '화면', { yes: '매장 광고', no: '카메라 미리보기' }, s?.slides ? 'yes' : 'no');
  if (action === 'stop')
    return '<p>현재 경기를 종료하고 대기 화면으로 돌아갑니다. 직전 경기는 사대에 저장됩니다.</p>';
  if (action === 'restore') return '<p>이 기기에 저장된 직전 경기를 이어서 진행합니다.</p>';
  return '';
}
function args(action, data) {
  if (action === 'start') return { mode: data.mode, minutes: Number(data.minutes) };
  if (action === 'time') return { value: Number(data.value) };
  if (action === 'slides') return { value: data.value === 'yes' };
  return { value: data.value };
}
function single(n, action) {
  const s = get(n);
  if (!isOnline(n)) return toast('미연결 사대입니다.', true);
  if (action === 'pause' || action === 'resume') return send([s], action).catch(failure);
  modal(
    num(n) + '번 사대 · ' + control[action],
    commandFields(action, s),
    control[action],
    (data) => send([s], action, args(action, data)),
    action === 'stop'
  );
}
function batch(notice) {
  const choices = Object.fromEntries(
    ['start', 'pause', 'resume', 'stop', 'time', 'language', ...permission.filter((k) => k !== 'edit')].map(
      (a) => [a, control[a]]
    )
  );
  const states = lanes.filter((n) => isOnline(n) && !centralLane(n)).map(get);
  const form = modal(
    notice ? '안내 메시지' : '일괄 제어',
    (notice ? '' : select('action', '제어할 기능', choices, 'start')) +
      `<div id="command" class="stack"></div><div class="row"><b>대상 사대</b><label class="check"><input id="all" type="checkbox">전체 선택</label></div>
    <small id="batch-progress" role="status">${me.settings.central ? '중앙제어 중인 사로는 제외됩니다.' : lanes.length > pageSize ? '전체 페이지에서 연결된 사대를 표시합니다.' : ''}</small>
    <div class="choices">${states.map((s) => `<label class="check"><input type="checkbox" name="targets" value="${s.lane}">${num(s.lane)}번 · ${status[s.status]}</label>`).join('')}</div>`,
    '적용하기',
    async (data) => {
      const action = notice ? 'notice' : data.action;
      const list = new Set(new FormData(form).getAll('targets').map(Number));
      if (!list.size) throw new Error('사대를 선택하세요.');
      const names = list.size > 12 ? `선택한 ${list.size}개 사대` : [...list].join(', ') + '번 사대';
      if (action === 'stop' && !confirm(names + '의 경기를 종료할까요?')) return true;
      await send(
        states.filter((s) => list.has(s.lane)),
        action,
        args(action, data)
      );
    }
  );
  function update() {
    const key = notice ? 'notice' : form.elements.action.value;
    $('#command').innerHTML = commandFields(key);
    const valid = {
      start: ['idle'],
      pause: ['playing'],
      resume: ['paused'],
      stop: ['playing', 'paused'],
      time: ['playing', 'paused'],
      slides: ['idle'],
    };
    for (const box of form.querySelectorAll('[name=targets]')) {
      const s = get(+box.value);
      box.disabled =
        (won(s) && ['resume', 'time'].includes(key)) ||
        (!!valid[key] && (!valid[key].includes(s.status) || (key === 'start' && s.access === 'locked')));
      box.checked = !box.disabled;
    }
    $('#all').checked = true;
  }
  if (!notice) form.elements.action.onchange = update;
  $('#all').onchange = (e) =>
    form.querySelectorAll('[name=targets]:enabled').forEach((b) => (b.checked = e.target.checked));
  form.querySelector('.choices').onchange = () => {
    $('#all').checked = !form.querySelector('[name=targets]:enabled:not(:checked)');
  };
  update();
}

function detailScores() {
  if (!detailLane || !$('#scores')) return;
  const s = get(detailLane);
  if (s.status === 'offline') {
    dialog.close();
    return;
  }
  $('#detail-state').innerHTML =
    badge(s) + ' ' + esc(s.title) + ' · ' + (centralLane(s.lane) ? '중앙제어' : esc(access[s.access]) + ' 모드');
  const editable = owner && !centralLane(s.lane) && !won(s);
  $('#scores').innerHTML =
    s.status === 'idle'
      ? ''
      : `<div class="row"><b>${esc(s.score)} / ${esc(s.maximum)}점</b>
    <span>${progressTitle(s)}</span></div>
    ${editable ? '<small>칸을 선택하면 점수를 수정할 수 있습니다.</small>' : ''}
    ${s.offset ? '<small>최근 확정한 100개 엔드만 표시합니다.</small>' : ''}
    ${
      s.mode === 'ranking'
        ? rankingTable(s.rows, s.confirmed, editable)
        : `<div class="score-grid">${s.rows
            .map(
              (row, r) =>
                `<div class="${s.busts?.[r] ? 'busted' : ''}"><b>${Number(s.offset) + r + 1}</b>${row
                  .map(
                    (v, i) =>
                      `<button type="button" data-shot="${i}" data-row="${Number(s.offset) + r}" ${editable ? '' : 'disabled'}>${esc(v || '–')}</button>`
                  )
                  .join('')}</div>`
            )
            .join('')}</div>`
    }`;
}
export function viewCentralRanking(n) {
  if (centralLane(n) && get(n).mode === 'ranking') detail(n);
}
function detail(n, video) {
  const s = get(n),
    idle = s.status === 'idle';
  detailLane = n;
  const camera = owner && !centralLane(n) && me.settings.camera;
  const tools = centralLane(n)
    ? []
    : [
        ['notice', 'megaphone'],
        ['language', 'languages'],
        ...(idle ? [['restore', 'history']] : won(s) ? [] : [['time', 'timer']]),
        ...(owner ? [['access', 'lock-keyhole'], ...(idle ? [['slides', 'image']] : [])] : []),
      ];
  modal(
    num(n) + '번 사대',
    `<div id="detail-state"></div><div id="scores" class="stack"></div>
    <div class="toolbox" data-lane="${n}">${tools
      .filter(([id]) => id !== 'restore' || s.restore)
      .map(([id, ico]) => button(id, control[id], ico))
      .join('')}
    ${camera ? button('video', '과녁 카메라', 'video') + (me.relay === false ? '' : button('relay', '저속 중계', 'radio')) : ''}</div>
    ${camera && me.relay !== false ? '<small>저속 중계는 과녁 사진을 초당 한 장씩 서버를 통해 전송합니다. 사진은 저장하지 않습니다.</small>' : ''}
    <div id="watch" hidden><video autoplay playsinline muted hidden></video><img alt="과녁" hidden><small>연결 중…</small></div>`
  );
  detailScores();
  $('#scores').onclick = (e) => {
    const b = e.target.closest('[data-shot]');
    if (!b || !video || !owner || centralLane(n) || won(get(n))) return;
    video.close();
    detailLane = null;
    const snapshot = get(n);
    const row = Number(b.dataset.row),
      shot = Number(b.dataset.shot);
    modal(
      row + 1 + '엔드 · ' + (shot + 1) + '발 점수 수정',
      input('value', '점수', 'text', snapshot.rows[row - snapshot.offset][shot], 'required maxlength="16"'),
      '수정하기',
      (data) => send([snapshot], 'edit', { row, shot, value: data.value })
    );
  };
}
export function init() {
  const badge = $('#connection');
  let photo;
  const video = videoLink(
    socket,
    () => me,
    (stream) => {
      if (!$('#watch')) return video.close();
      $('#watch video').hidden = false;
      $('#watch video').srcObject = stream;
      $('#watch video').onplaying = () => {
        if ($('#watch small')) $('#watch small').textContent = '영상 수신 중';
      };
    },
    (error) => {
      if (photo) URL.revokeObjectURL(photo);
      photo = null;
      if (error && dialog.open) $('#modal .error').textContent = error;
      if ($('#watch')) {
        $('#watch video').srcObject = null;
        $('#watch').hidden = $('#watch img').hidden = $('#watch video').hidden = true;
        if ($('[data-action=relay]')) $('[data-action=relay]').textContent = '저속 중계';
        $('[data-action=video]').textContent = '과녁 카메라';
      }
    },
    (bytes) => {
      if (!$('#watch')) return video.close();
      if (photo) URL.revokeObjectURL(photo);
      photo = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      $('#watch img').hidden = false;
      $('#watch img').src = photo;
      $('#watch small').textContent = '저속 중계 중 · 초당 1장';
    }
  );
  dialog.addEventListener('close', () => {
    detailLane = null;
    video.close();
  });
  document.addEventListener('click', async (event) => {
    const btn = event.target.closest('button');
    if (!btn || btn.disabled) return;
    if (btn.dataset.filter) {
      filter = btn.dataset.filter;
      pageIndex = 0;
      refresh();
      return;
    }
    const action = btn.dataset.action;
    if (!action || !cards()) return;
    const n = Number(btn.closest('[data-lane]')?.dataset.lane);
    if (action === 'video' || action === 'relay') {
      const close = btn.textContent === '카메라 닫기';
      video.close();
      if (close) return;
      $('#modal .error').textContent = '';
      $('#watch').hidden = false;
      $('#watch small').textContent = '연결 중…';
      btn.textContent = '카메라 닫기';
      try {
        await video.start(n, action === 'relay');
      } catch (e) {
        video.close();
        $('#modal .error').textContent = e.message;
      }
      return;
    }
    video.close();
    detailLane = null;
    if (action === 'central') location.hash = 'central';
    else if (action === 'join') join(n);
    else if (action === 'detail') detail(n, video);
    else if (!n) batch(action === 'notice');
    else single(n, action);
  });
  socket.on('connect', () => {
    badge.textContent = '연결됨';
    badge.classList.add('online');
    socket.emit('snapshot');
    updateGames().catch(failure);
  });
  socket.on('disconnect', () => {
    badge.textContent = '재연결 중';
    badge.classList.remove('online');
    live.clear();
    refresh();
  });
  socket.on('snapshot', (list, now) => {
    clockOffset = now - Date.now();
    live.clear();
    for (const s of list) live.set(s.lane, s);
    refresh();
  });
  socket.on('clock', (time) => {
    clockOffset = time - Date.now();
  });
  socket.on('lane', (s) => {
    const previous = get(s.lane);
    live.set(s.lane, s);
    if (previous.status !== s.status) queueRefresh();
    else if ($('#lane-' + s.lane)) {
      card(s.lane);
      updateClock();
    }
    if (detailLane === s.lane && dialog.open) {
      if ((previous.status === 'idle') !== (s.status === 'idle')) dialog.close();
      else detailScores();
    }
  });
  socket.on('offline', (n) => {
    live.delete(n);
    queueRefresh();
  });
  setInterval(updateClock, 500);
}
