import {
  $,
  api,
  clock,
  esc,
  icon,
  me,
  modes,
  num,
  page,
  select,
  socket,
  failure,
  confirmAction,
  modal,
} from './ui.js';
import { get, join, serverNow, dartPresets, viewCentralRanking } from './dashboard.js';

let refreshStore,
  renderLive,
  renderTime,
  busy = false;
let results = new Map();
const online = (n) => get(n).status !== 'offline';
const occupied = (n) => ['playing', 'paused'].includes(get(n).status);
const allLanes = () => Array.from({ length: me.lanes }, (_, i) => i + 1);
const duration = (ms) => clock(Math.ceil(ms / 1000) * 1000).replace(/^00:/, '');
const search =
  '<input id="central-search" type="search" inputmode="numeric" placeholder="사로 번호 검색" aria-label="사로 번호 검색">';
const active = () => !!$('#central');

export function initCentral(refresh) {
  refreshStore = refresh;
  let paint, reload;
  function queue() {
    if (!active() || paint) return;
    paint = setTimeout(() => {
      paint = null;
      if (active()) renderLive();
    }, 65);
  }
  for (const event of ['snapshot', 'lane', 'offline', 'disconnect', 'connect']) socket.on(event, queue);
  socket.on('changed', (topic) => {
    if (topic === 'records' && active() && !reload)
      reload = setTimeout(() => {
        reload = null;
        loadResults();
      }, 200);
  });
  socket.on('connect', loadResults);
  setInterval(() => {
    if (active()) renderTime?.();
  }, 150);
}

let resultRequest = 0,
  displayed = 0;
async function loadResults() {
  const round = me.settings.central?.started;
  if (!round || !active()) return;
  const ticket = ++resultRequest;
  try {
    const rows = await api('central');
    if (ticket < displayed || !active() || round !== me.settings.central?.started) return;
    displayed = ticket;
    results = new Map(rows.map((row) => [row.lane, row]));
    renderLive();
  } catch (error) {
    failure(error);
  }
}

async function change(action, config = {}) {
  if (busy) return;
  busy = true;
  try {
    await api('central', { action, rev: me.settings.central?.rev, ...config });
  } catch (error) {
    failure(error);
  } finally {
    busy = false;
    await refreshStore().catch(failure);
  }
}

function enable(config, targets) {
  const matches = targets
    .filter(occupied)
    .sort((a, b) => a - b)
    .map(get);
  if (!matches.length) return change('enable', config);
  const forceMatches = Object.fromEntries(matches.map((s) => [s.lane, s.started]));
  const scope = config.scope === 'all' ? '매장 전체' : '선택한';
  const rows = matches
    .map(
      (s) =>
        `<li><b>${num(s.lane)}번</b><div>${esc(s.title)}<small>${s.status === 'paused' ? '일시정지' : '이용 중'}</small></div><strong>${esc(s.score)}점</strong></li>`
    )
    .join('');
  modal(
    '중앙제어로 강제 전환할까요?',
    `<p>${scope} 사로 ${targets.length}개를 중앙제어 대기로 전환합니다. 아래 <b>경기 ${matches.length}개</b>가 중단됩니다.</p>
    <ul id="interrupted-games" aria-label="중단할 경기">${rows}</ul>
    <p>현재 점수를 저장합니다. 중앙제어 해제 후 같은 사대 기기에서 <b>직전 경기 불러오기</b>로 이어갈 수 있습니다.</p>`,
    '강제 전환',
    () => {
      if (!socket.connected) throw new Error('서버에 다시 연결한 뒤 시도하세요.');
      return change('enable', { ...config, forceMatches });
    },
    true
  );
  $('#cancel').focus();
}

function setup() {
  const numbers = allLanes();
  const games = dartPresets();
  const choices = { 3: '미니 · 3발 × 6엔드', 6: '정규 · 6발 × 6엔드', ranking: '랭킹 · 6발 × 6엔드' };
  for (const game of games) choices[game.id] = game.name + ' · 다트 ' + game.target;
  const selected = new Set();
  let scope = 'all';
  page.innerHTML = `<form id="central" class="central-setup">
    <section class="panel stack">
      <div class="row"><h2>대상 사로</h2><b id="selected-count"></b></div>
      <div class="tabs" role="group" aria-label="대상 사로">
        <button type="button" data-scope="all" aria-pressed="true">매장 전체</button>
        <button type="button" data-scope="selected" aria-pressed="false">사로 선택</button>
      </div>
      <div id="pick-tools" class="row" hidden>${search}<button type="button" id="pick-online">대기 사로 선택</button><button type="button" id="pick-clear">초기화</button></div>
      <div id="pick-grid">${numbers.map((n) => `<button type="button" data-pick="${n}" aria-pressed="true"><b>${num(n)}</b><small></small></button>`).join('')}</div>
      <div class="row" id="scope-overview"><span></span><button type="button" class="plain" id="link-board">${icon('link-2')} 사로 연결</button></div>
      <div id="pick-warning" hidden><span role="status"></span><button type="button" id="pick-exclude">이용 중 제외</button></div>
    </section>
    <section class="panel stack">
      <h2>경기 설정</h2>
      ${select('mode', '경기 방식', choices, me.settings.mode)}
      ${select('timing', '점수 입력 시간 적용', { game: '경기 전체', end: '엔드별' }, 'game')}
      <div class="two">
        <label>분<input name="minutes" type="number" inputmode="numeric" min="0" max="720" required value="3"></label>
        <label>초<input name="seconds" type="number" inputmode="numeric" min="0" max="59" required value="0"></label>
      </div>
      <small id="timing-help"></small>
      <hr>
      <div class="central-note">${icon('shield-check')}<div>경기 조작은 중앙에서만 가능합니다. 사로에서는 제한 시간 안에 점수를 입력하고 수정할 수 있습니다.</div></div>
      <button type="submit" class="primary" id="enable-central">${icon('radio')}<span>중앙제어 시작</span></button>
      <small class="center-note" id="enable-help"></small>
    </section>
  </form>`;
  const form = $('#central');
  const boxes = [...form.querySelectorAll('[data-pick]')];
  const target = () => (scope === 'all' ? numbers : [...selected]);
  const preset = () => games.find((g) => g.id === form.elements.mode.value);
  const toggle = () => {
    if (preset()) {
      $('#timing-help').textContent =
        '다트는 중앙제어의 제한 시간을 사용합니다. 마감 전에 확인한 엔드만 점수에 반영됩니다.';
      return;
    }
    $('#timing-help').textContent =
      form.elements.timing.value === 'end'
        ? '각 엔드의 시간이 끝나면 점수가 잠깁니다. 다음 엔드는 중앙에서 시작합니다.'
        : '여섯 엔드에 하나의 제한 시간을 적용합니다. 일시정지하면 남은 시간도 멈춥니다.';
  };
  toggle();
  form.elements.timing.onchange = toggle;
  form.elements.mode.onchange = toggle;
  renderLive = () => {
    const list = target();
    const all = scope === 'all';
    const count = list.filter(online).length;
    const inUse = list.filter(occupied).length;
    const query = $('#central-search').value.trim();
    $('#selected-count').textContent = list.length + ' / ' + me.lanes + '개';
    $('#pick-tools').hidden = all;
    for (const btn of form.querySelectorAll('[data-scope]'))
      btn.setAttribute('aria-pressed', btn.dataset.scope === scope);
    for (const box of boxes) {
      const n = Number(box.dataset.pick);
      box.hidden = !all && query && n !== Number(query);
      box.setAttribute('aria-pressed', all || selected.has(n));
      box.disabled = all;
      box.dataset.state = get(n).status;
      box.lastElementChild.textContent =
        get(n).status === 'paused' ? '일시정지' : occupied(n) ? '이용 중' : online(n) ? '대기' : '미연결';
    }
    $('#scope-overview span').textContent = `연결 ${count} · 미연결 ${list.length - count}`;
    $('#pick-warning').hidden = !inUse;
    $('#pick-warning span').textContent = `이용 중인 사로 ${inUse}개가 포함됩니다.`;
    const button = $('#enable-central');
    button.disabled = !list.length || !socket.connected;
    button.className = inUse ? 'danger' : 'primary';
    button.lastElementChild.textContent = inUse ? '중앙제어 강제 전환' : '중앙제어 시작';
    $('#enable-help').textContent = inUse
      ? `중단할 경기 ${inUse}개를 확인한 뒤 전환합니다.`
      : '대기 화면으로 전환한 뒤 경기를 시작합니다.';
  };
  form.onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.type === 'submit') return;
    const n = Number(btn.dataset.pick);
    if (btn.dataset.scope) scope = btn.dataset.scope;
    if (n) selected.has(n) ? selected.delete(n) : selected.add(n);
    if (btn.id === 'pick-online') numbers.filter((n) => get(n).status === 'idle').forEach((n) => selected.add(n));
    if (btn.id === 'pick-clear') selected.clear();
    if (btn.id === 'pick-exclude') {
      const keep = target().filter((n) => !occupied(n));
      scope = 'selected';
      selected.clear();
      for (const lane of keep) selected.add(lane);
      $('#central-search').value = '';
    }
    if (btn.id === 'link-board') join(target().find((n) => !online(n)) || numbers.find((n) => !online(n)) || 1);
    renderLive();
  };
  $('#central-search').oninput = renderLive;
  form.onsubmit = (e) => {
    e.preventDefault();
    const { mode, timing, minutes, seconds } = form.elements;
    const limit = Number(minutes.value) * 60 + Number(seconds.value);
    if (limit < 1 || limit > 43200) return failure(new Error('점수 입력 시간은 1초~12시간으로 설정하세요.'));
    enable(
      {
        scope,
        lanes: scope === 'all' ? [] : [...selected],
        mode: mode.value,
        version: preset()?.version,
        timing: timing.value,
        seconds: limit,
      },
      target()
    );
  };
  renderLive();
}

function controlRoom(c) {
  const numbers = c.scope === 'all' ? allLanes() : c.lanes;
  const ready = c.phase === 'ready';
  const paused = c.phase === 'paused';
  const end = c.timing === 'end';
  const scope = c.scope === 'all' ? '매장 전체' : '선택 사로';
  results = new Map();
  page.innerHTML = `<div id="central" class="stack">
    <section class="control-room">
      <div class="room-header"><span>${icon('radio')} 중앙제어 중</span><span>${scope} · ${numbers.length}개 사로</span></div>
      <div class="room-body">
        <div><h2>${c.game ? esc(c.game.name) + ' · 다트 ' + c.game.target : modes[c.mode] + ' · ' + (c.mode === '3' ? 3 : 6) + '발 × 6엔드'}</h2>
        <p>${end ? '엔드별' : '경기 전체'} 점수 입력 시간 ${duration(c.seconds * 1000)}</p></div>
        <div class="room-clock"><small id="window-label"></small><strong id="window-time"></strong></div>
      </div>
      <div id="window-track"><div></div></div>
      <div class="room-foot"><span id="window-help"></span>
        <div class="buttons">
          <button type="button" id="central-stop">${ready ? '중앙제어 해제' : '경기 종료'}</button>
          <button type="button" id="central-action"></button>
        </div>
      </div>
    </section>
    <section class="panel stack">
      <div class="row roster-heading"><div><h2>참가 사로</h2><p id="ready-count"></p></div>${numbers.length > 12 ? search : ''}</div>
      <div id="roster">
        <div class="roster-head"><span>사로</span><span>연결 상태</span><span>확인한 엔드</span><span>저장 점수</span></div>
        <div id="roster-body"></div>
      </div>
      <small>마감 전 서버에 도착한 점수만 반영합니다. 미연결 사로는 연결하면 같은 마감 시각으로 합류합니다.</small>
    </section>
  </div>`;
  const action = $('#central-action');
  const stop = $('#central-stop');
  const tbody = $('#roster-body');
  tbody.innerHTML =
    numbers
      .map(
        (n) => `<div data-participant="${n}"><b>${num(n)}번</b><span></span><span></span><strong></strong></div>`
      )
      .join('') + '<p class="empty" hidden>해당 번호는 참가 사로에 없습니다.</p>';
  const participants = [...tbody.querySelectorAll('[data-participant]')];
  let connected = 0,
    joined = 0,
    phase;
  renderTime = () => {
    const time = serverNow();
    const left = ready ? c.seconds * 1000 : paused ? c.remaining : Math.max(0, c.until - Math.max(time, c.at));
    const step = ready ? 'ready' : paused ? 'paused' : time < c.at ? 'waiting' : left ? 'open' : 'closed';
    const current = end && !ready ? c.end + '엔드 · ' : '';
    const next = step === 'closed' && c.end && c.end < (c.game ? 9999 : 6);
    const clock = $('#window-time');
    clock.textContent = step === 'waiting' ? Math.ceil((c.at - time) / 1000) + '초' : duration(left);
    $('#window-track div').style.width = (100 * left) / (c.seconds * 1000) + '%';
    if (step !== phase) {
      phase = step;
      $('.control-room').dataset.phase = phase;
      $('#window-label').textContent =
        current +
        {
          ready: '시작 대기',
          waiting: '입력 시작까지',
          open: '점수 입력 마감까지',
          paused: '일시정지',
          closed: '입력 마감',
        }[phase];
      const command = ready ? 'start' : paused ? 'resume' : next ? 'next' : 'pause';
      action.dataset.command = command;
      action.innerHTML =
        icon(command === 'pause' ? 'pause' : 'play') +
        { start: '경기 시작', resume: '경기 재개', next: '다음 엔드 시작', pause: '일시정지' }[command];
      action.hidden = phase === 'waiting' || (phase === 'closed' && !next);
    }
    action.disabled = !socket.connected || (ready && !joined);
    stop.disabled = !socket.connected;
    $('#window-help').textContent = !socket.connected
      ? '서버에 다시 연결하는 중입니다.'
      : ready
        ? !joined
          ? connected
            ? '적용이 지연되면 사로 점수판을 새로고침하세요.'
            : '아래에서 점수판을 연결하세요.'
          : '시작을 누르면 3초 뒤 입력이 열립니다.'
        : paused
          ? '모든 참가 사로의 점수 입력이 잠겼습니다.'
          : phase === 'closed'
            ? next
              ? '이전 엔드의 점수는 잠긴 상태로 유지됩니다.'
              : '점수를 확인한 뒤 경기를 종료하세요.'
            : c.game
              ? '마감 전에 확인한 엔드만 반영됩니다.'
              : '점수 입력과 수정은 제한 시간 안에만 가능합니다.';
  };
  renderLive = () => {
    const query = $('#central-search')?.value.trim();
    connected = numbers.filter(online).length;
    joined = numbers.filter((n) => get(n).central === c.rev).length;
    $('#ready-count').textContent =
      `연결 ${connected} · 중앙제어 적용 ${joined} · 미연결 ${numbers.length - connected}`;
    // Preserve focus and scroll position as individual scores arrive.
    for (const row of participants) {
      const n = Number(row.dataset.participant);
      row.hidden = !!query && Number(query) !== n;
      if (row.hidden) continue;
      const entry = results.get(n);
      const link = !online(n) ? 'offline' : get(n).central === c.rev ? 'linked' : 'syncing';
      if (row.dataset.link !== link) {
        row.dataset.link = link;
        row.children[1].innerHTML =
          link === 'offline'
            ? `<button type="button" data-open="${n}">연결하기</button>`
            : link === 'syncing'
              ? '<span class="syncing">적용 중</span>'
              : '<span class="linked">연결됨</span>';
      }
      const score = entry ? entry.score + '점' : '—';
      const progress = c.game
        ? entry?.done
          ? '목표 달성'
          : (entry?.confirmed || 0) + '엔드'
        : (entry?.confirmed || 0) + ' / 6';
      const cell = row.children[2];
      const showEnds = c.mode === 'ranking' && !ready && link === 'linked' && occupied(n);
      if (showEnds && !cell.querySelector('button')) {
        cell.innerHTML = `<button type="button" data-ranking="${n}" aria-label="${n}번 사로 엔드별 점수"></button>`;
      }
      const label = showEnds ? cell.firstElementChild : cell;
      const text = showEnds ? progress + ' 보기' : progress;
      if (label.textContent !== text) label.textContent = text;
      if (row.lastElementChild.textContent !== score) row.lastElementChild.textContent = score;
    }
    tbody.lastElementChild.hidden = !query || numbers.includes(Number(query));
    renderTime();
  };
  if ($('#central-search')) $('#central-search').oninput = renderLive;
  tbody.onclick = (event) => {
    if (event.target.dataset.open) join(Number(event.target.dataset.open));
    if (event.target.dataset.ranking) viewCentralRanking(Number(event.target.dataset.ranking));
  };
  stop.onclick = () =>
    ready
      ? confirmAction('중앙제어 해제', '각 사로가 원래 조작 권한으로 돌아갑니다.', '해제', () => change('release'))
      : confirmAction(
          '경기 종료',
          '저장된 점수는 경기 기록에 남습니다. 참가 사로는 중앙제어 대기 상태로 돌아갑니다.',
          '경기 종료',
          () => change('stop')
        );
  action.onclick = () => change(action.dataset.command);
  renderLive();
  loadResults();
}

export function central() {
  renderTime = null;
  if (me.settings.central) controlRoom(me.settings.central);
  else setup();
}
