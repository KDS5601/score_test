'use strict';

const customMenu = (() => {
  const get = (id) => document.getElementById(id);
  const panel = get('custom-panel');
  const form = get('custom-settings');
  const features = { high: '10점 초과', decimal: '소수점' };
  const maxShots = 8;
  const defaults = { ends: 3, shots: 6, scope: 'game', seconds: 180, high: true, decimal: true };
  const shotPicker = get('custom-shots');
  const scoring = get('custom-scoring');
  const target = get('custom-target');
  for (const [id, label] of Object.entries(Scoring.choices)) scoring.add(new Option(label, id));
  for (let n = 1; n <= maxShots; n++) shotPicker.add(new Option(n + '발', n));
  const examples = [
    {
      ...defaults,
      id: 'target',
      name: '목표 점수 도전',
      description: '설정된 목표 점수에 도전',
      scope: 'none',
      high: false,
      decimal: false,
    },
    {
      ...defaults,
      id: 'speed',
      name: '스피드 챌린지',
      description: '제한 시간 안에 최고 점수 도전',
      high: false,
      decimal: false,
    },
    {
      ...defaults,
      id: 'free',
      name: '자유 점수전',
      description: '이벤트 과녁의 점수를 자유롭게 입력',
      scope: 'end',
      seconds: 60,
    },
  ];
  const library = gameLibrary(examples, valid);
  const status = get('sync-status');
  let draft, view, launch;
  let refreshing = false;

  function valid(game) {
    return (
      game &&
      Number.isSafeInteger(game.ends) &&
      game.ends > 0 &&
      game.ends <= 9999 &&
      (game.shots === undefined || validShots(game.shots)) &&
      (game.target === undefined || Scoring.validTarget(game.target)) &&
      ['none', 'game', 'end'].includes(game.scope) &&
      Number.isInteger(game.seconds) &&
      game.seconds > 0 &&
      game.seconds < 6000 &&
      Object.keys(features).every((key) => typeof game[key] === 'boolean')
    );
  }

  function validShots(count) {
    return Number.isInteger(count) && count >= 1 && count <= maxShots;
  }

  function list() {
    panel.hidden = false;
    form.hidden = true;
    get('custom-list').hidden = false;
    panel.scrollTop = 0;
    renderList();
    status.textContent = '매장 목록 확인 중…';
    refresh();
  }

  function showingList() {
    return !panel.hidden && !get('custom-list').hidden;
  }

  async function refresh() {
    if (!showingList() || refreshing || document.hidden) return;
    refreshing = true;
    try {
      const changed = await library.refresh();
      if (changed && showingList()) renderList();
      status.textContent = '매장 목록 · 자동 동기화';
    } catch (error) {
      if (showingList()) renderList();
      status.textContent =
        error instanceof TypeError || error.name === 'TimeoutError'
          ? '연결 안 됨 · 저장된 목록 표시 중'
          : error.message;
    } finally {
      refreshing = false;
    }
  }
  setInterval(refresh, 10000);
  window.addEventListener('online', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);

  function renderList() {
    get('saved-games').replaceChildren(
      ...library.all().map((game) => {
        const card = document.createElement('button');
        card.className = 'cut';
        const title = document.createElement('strong');
        title.textContent = game.name;
        const description = document.createElement('small');
        description.textContent = [game.target && '다트 ' + game.target, game.description]
          .filter(Boolean)
          .join(' · ');
        card.append(title, description);
        card.onclick = () => settings('locked', game);
        return card;
      })
    );
  }

  function updateEnds(delta) {
    draft.ends += delta;
    get('less').disabled = view === 'locked' || draft.ends <= 1;
    get('more').disabled = view === 'locked' || draft.ends >= 9999;
    get('custom-ends').value = draft.ends + ' 엔드 (' + draft.ends * draft.shots + '발)';
  }

  function scope(value) {
    draft.scope = value;
    for (const button of form.querySelectorAll('[data-scope]')) {
      button.setAttribute('aria-pressed', String(button.dataset.scope === value));
    }
    get('time-help').textContent = {
      game: '게임 시작부터 설정한 시간을 셉니다.',
      end: '매 엔드 시작 시 타이머가 초기화됩니다.',
      none: '제한 시간 없음',
    }[value];
    get('minutes').disabled = get('seconds').disabled = value === 'none' || view === 'locked';
  }

  function updateScoring() {
    const darts = scoring.value !== 'sum';
    const manual = scoring.value === 'custom';
    get('target-field').hidden = !manual;
    target.disabled = !manual || view === 'locked';
    for (const id of ['less', 'custom-ends', 'more']) get(id).hidden = darts;
    get('dart-help').hidden = get('until-goal').hidden = !darts;
    get('settings-error').textContent = '';
  }
  scoring.onchange = updateScoring;

  function settings(next, game) {
    view = next;
    draft = { ...defaults, ...game };
    get('custom-list').hidden = true;
    form.hidden = false;
    panel.scrollTop = 0;
    form.dataset.view = view;
    const fresh = view === 'new';
    const locked = view === 'locked';
    get('settings-error').textContent = '';
    get('to-list').hidden = !fresh;
    get('settings-title').textContent = fresh ? '게임 설정' : game.name;
    get('editing-note').textContent = game?.description || '';
    get('minutes').value = String(Math.floor(draft.seconds / 60)).padStart(2, '0');
    get('seconds').value = String(draft.seconds % 60).padStart(2, '0');
    for (const field of form.querySelectorAll('input, [data-scope]')) field.disabled = locked;
    shotPicker.value = draft.shots;
    shotPicker.disabled = locked;
    scoring.value = Scoring.picker(draft.target);
    scoring.disabled = locked;
    target.value = draft.target || 501;
    updateScoring();
    updateEnds(0);
    scope(draft.scope);
    get('extras').open = false;
    for (const key of Object.keys(features)) get(key).checked = draft[key];
    get('saved-summary').querySelector('small').textContent = [true, false]
      .map((on) => {
        const names = Object.keys(features)
          .filter((key) => draft[key] === on)
          .map((key) => features[key]);
        return names.length ? names.join(' · ') + (on ? ' ON' : ' OFF') : '';
      })
      .filter(Boolean)
      .join(' / ');
    get('primary').textContent = fresh ? '바로 시작' : '게임 시작하기';
  }

  function finish() {
    if (!form.reportValidity()) return;
    if (scoring.value === 'sum') delete draft.target;
    else draft.target = Scoring.targetFor(scoring.value, target.value);
    if (draft.scope !== 'none') draft.seconds = Number(get('minutes').value) * 60 + Number(get('seconds').value);
    if (!valid(draft)) {
      get('settings-error').textContent = '제한 시간을 1초 이상으로 설정하세요.';
      return;
    }
    for (const key of Object.keys(features)) draft[key] = get(key).checked;
    panel.hidden = true;
    launch({ ...draft });
  }

  get('custom-new').onclick = () => settings('new');
  get('to-list').onclick = list;
  get('less').onclick = () => updateEnds(-1);
  get('more').onclick = () => updateEnds(1);
  shotPicker.onchange = () => {
    draft.shots = Number(shotPicker.value);
    updateEnds(0);
  };
  for (const button of form.querySelectorAll('[data-scope]')) button.onclick = () => scope(button.dataset.scope);
  get('secondary').onclick = list;
  form.onsubmit = (event) => {
    event.preventDefault();
    finish();
  };
  form.addEventListener('click', (e) => {
    if (!e.target.closest('details')) get('extras').open = false;
  });
  return {
    valid,
    validShots,
    refresh,
    open(onLaunch, onBack) {
      launch = onLaunch;
      get('custom-back').onclick = () => {
        panel.hidden = true;
        onBack();
      };
      list();
    },
  };
})();
