'use strict';

const byId = (id) => document.getElementById(id);
const standardEnds = 6;
let rules = null;
const { scaledTotal, sumScores, customPattern } = Scoring;
let darts = null;
function gameComplete() {
  return darts ? darts.won : scores.length === ends;
}
let endStartedMs = 0;
let expired = false;
let deadline;
let ends = standardEnds;
const endsPerSet = 3;
const current = byId('current');
const historyTable = byId('history');
const cameraStatus = byId('camera-status');
const cameraToggle = byId('camera-toggle');
const video = byId('video');
const start = byId('start');
const pause = byId('pause');
const stop = byId('stop');
const confirmEnd = byId('confirm');
const t = (key, values) => window.i18n.t(key, values);
let cameraMessage = '';

const mode = byId('mode');
const ranking = byId('ranking');
const custom = byId('custom');
let shots;
let scores = [];
let endIndex = 0;
let activeGame = false;
let cameraRequest = null;
let previewCamera = false;
const storageKey = RH.storage('previous');
const standardPattern = /^(?:0*(?:[0-9]|10)|[Xx])$/;
let scorePattern = standardPattern;
const storedScorePattern = /^(?:[0-9]+|[0-9]*\.[0-9]+|[Xx])$/;
const restore = byId('restore');
let previousGame = readPreviousGame();
let startedAt = 0;
let playedMs = 0;
let allowance = 0;
let resumedAt = null;
let clockInterval;

function readPreviousGame() {
  try {
    const game = JSON.parse(localStorage.getItem(storageKey));
    if (!game || !Number.isFinite(game.startedAt)
        || !Number.isFinite(game.playedMs) || game.playedMs < 0) return null;
    if (game.rules && (!customMenu.valid(game.rules) || game.rules.ends !== game.customEnds
        || game.shots !== (game.rules.shots ?? 6) || !Number.isFinite(game.endStartedMs) || game.endStartedMs < 0
        || game.endStartedMs > game.playedMs)) return null;
    if (game.customEnds !== undefined) {
      if (game.ranking || !Number.isInteger(game.customEnds) || game.customEnds < 1 || (!game.rules && game.customEnds > 12)
          || !customMenu.validShots(game.shots)) return null;
    } else if (![3, 6].includes(game.shots) || (game.ranking === true && game.shots !== 6)) return null;
    const validRows = Array.isArray(game.scores) && (game.rules?.target || game.scores.length <= (game.customEnds ?? standardEnds))
      && game.scores.every(row => Array.isArray(row) && row.length === game.shots
        && row.every(point => (typeof point === 'string' && storedScorePattern.test(point))
          || (Number.isSafeInteger(point) && point >= 0)));
    const validDraft = Array.isArray(game.draft) && game.draft.length === game.shots
      && game.draft.every(value => typeof value === 'string');
    return validRows && validDraft ? game : null;
  } catch {
    return null;
  }
}

function elapsedMs() {
  return playedMs + (resumedAt === null ? 0 : performance.now() - resumedAt);
}

function remainingMs() {
  if (!rules || rules.scope === 'none') return Infinity;
  return rules.seconds * 1000 - (elapsedMs() - (rules.scope === 'end' ? endStartedMs : 0));
}

function timeLabel(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function displayTimes() {
  window.stationClock?.();
  const left = remainingMs();
  if (Number.isFinite(left)) byId('remaining').textContent = timeLabel(Math.max(0, Math.ceil(left / 1000)));
  if (activeGame && !expired && left <= 0) {
    // Resolve unfinished edits before disabling validation on the inputs.
    for (const field of document.querySelectorAll('.point:invalid')) {
      field.value = field.defaultValue;
      validateScore(field);
    }
    expired = true;
    updateControls();
  }
  const seconds = Math.floor(elapsedMs() / 1000);
  byId('elapsed').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  byId('started').textContent = startedAt
    ? new Date(startedAt).toLocaleTimeString('ko-KR', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '--:--:--';
}

function syncClock() {
  clearInterval(clockInterval);
  clearTimeout(deadline);
  displayTimes();
  if (resumedAt !== null) {
    clockInterval = setInterval(displayTimes, 250);
    const left = remainingMs();
    if (Number.isFinite(left) && left > 0) deadline = setTimeout(displayTimes, Math.ceil(left));
  }
}

function saveGame(keepEmpty = false) {
  if (window.centralGame) return;
  const draft = [...current.querySelectorAll('input')].map(input => input.value);
  if (!startedAt || (!keepEmpty && previousGame && !scores.length && draft.every(value => value === ''))) return;
  previousGame = { shots, ranking: ranking.checked, scores: scores.map(row => [...row]), draft, startedAt, allowance, playedMs: elapsedMs() };
  if (custom.checked) {
    previousGame.customEnds = rules?.ends ?? ends;
    if (rules) Object.assign(previousGame, {rules, endStartedMs});
  }
  persistPreviousGame();
}

function persistPreviousGame() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(previousGame));
    byId('storage-status').textContent = '';
  } catch {
    byId('storage-status').textContent = window.i18n.staffText('storageWarning');
  }
}

function cell(row, tag, value, className = '') {
  const element = document.createElement(tag);
  element.textContent = value;
  element.className = className;
  row.append(element);
  return element;
}

function makeHeader(table) {
  table.replaceChildren();
  const columns = document.createElement('colgroup');
  for (let i = 0; i < shots + 2 + (table === historyTable && ranking.checked ? 1 : 0); i++) {
    const column = document.createElement('col');
    column.className = i === 0 ? 'end-column' : i <= shots ? 'shot-column' : i === shots + 1 ? 'total-column' : 'set-column';
    columns.append(column);
  }
  table.append(columns);
  const row = table.createTHead().insertRow();
  const labels = [t('end'), ...Array.from({length: shots}, (_, i) => i + 1), t(table === current ? 'total' : 'endTotal')];
  for (const label of labels) cell(row, 'th', label).scope = 'col';
}

function scoreHint() {
  if (!rules) return t('scoreHint');
  return [rules.high ? '0 이상' : '0~10', rules.decimal ? '소수 가능' : '정수', 'X'].join(' · ');
}

function scoreInput(end, shot) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'point';
  input.inputMode = 'text';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.pattern = scorePattern.source;
  input.title = scoreHint();
  input.dataset.end = end;
  input.dataset.shot = shot;
  input.addEventListener('input', event => {
    if (!event.isComposing) validateScore(input);
  });
  input.addEventListener('compositionend', () => validateScore(input));
  input.addEventListener('keydown', event => {
    // Deleting an already empty field after a rejected paste emits no input event.
    if (!event.isComposing && !input.value && ['Backspace', 'Delete'].includes(event.key)) validateScore(input);
  });
  input.addEventListener('blur', () => {
    if (input.validity.valid) clearScoreWarning(input);
    else showScoreWarning(input);
  });
  input.addEventListener('invalid', event => {
    event.preventDefault();
    showScoreWarning(input);
    input.focus();
  });
  input.setAttribute('aria-label', t('scoreLabel', {end, shot}));
  return input;
}

function validateScore(input) {
  // Convert only full-width digits and X, after the IME has finished composing.
  const value = input.value.replace(/[０-９Ｘｘ]+/g, text => text.normalize('NFKC'));
  const tooHigh = !rules?.high && Number(value) > 10;
  // A rejected digit should not make a valid, visible score block Tab or Enter.
  // Some keyboards deliver two digits in a single input event.
  if (tooHigh) input.value = input.defaultValue || (/^[1-9][0-9]$/.test(value) ? value[0] : '');
  else if (value !== input.value) input.value = value;
  input.pattern = scorePattern.source;
  decorateScore(input);
  input.setCustomValidity((tooHigh && !input.value) || input.validity.patternMismatch ? input.title : '');
  if (input.validity.valid) {
    input.defaultValue = input.value;
    clearScoreWarning(input);
  }
  if (tooHigh) showScoreWarning(input);
}

function showScoreWarning(input) {
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', input.closest('table').id + '-warning');
}

function clearScoreWarning(input) {
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
}

function renderCurrent(draft = []) {
  makeHeader(current);
  const row = current.createTBody().insertRow();
  cell(row, 'th', endIndex + 1).scope = 'row';
  for (let i = 0; i < shots; i++) {
    const input = scoreInput(endIndex + 1, i + 1);
    input.value = scores[endIndex]?.[i] ?? draft[i] ?? '';
    cell(row, 'td', '').append(input);
    if (scores[endIndex]) decorateScore(input);
    else validateScore(input);
  }
  cell(row, 'td', '', 'sum');
  updateControls();
}

function isX(point) {
  return point === 'X' || point === 'x';
}

function decorateScore(input) {
  input.classList.toggle('is-x', isX(input.value));
}

function averageScore(points) {
  if (!points.length) return '0.00';
  const { sum, scale } = scaledTotal(points);
  const divisor = BigInt(points.length) * 10n ** BigInt(scale);
  // Round once, to the nearest hundredth, including exact half points.
  const hundredths = (sum * 100n + divisor / 2n) / divisor;
  return (hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0');
}

function draftTurn() {
  const values = [...current.querySelectorAll('input')].map(input => scorePattern.test(input.value) ? input.value : '');
  return Scoring.turn(rules.target, darts.score, values);
}

function updateTotal() {
  const entered = scores[endIndex] ?? [...current.querySelectorAll('input')].map(input => input.value).filter(value => scorePattern.test(value));
  const turn = darts && (darts.turns[endIndex] ?? draftTurn());
  const counted = turn?.bust ? [] : entered;
  const points = darts ? darts.counted.flat().concat(scores[endIndex] ? [] : counted) : scores.slice(0, endIndex).flat().concat(entered);
  current.querySelector('.sum').textContent = turn?.bust ? t('bang') : sumScores(counted);
  current.classList.toggle('busted', !!turn?.bust);
  const total = byId('total-value');
  total.textContent = total.title = turn ? turn.score : sumScores(points);
  // Fit longer decimal totals without changing the standard scoreboard.
  total.style.fontSize = rules && total.textContent.length > 3
    ? Math.max(0.36, 3.15 / total.textContent.length) + 'em' : '';
  byId('maximum-value').textContent = '/ ' + (rules?.target || ends * shots * 10);
  if (turn) {
    byId('dart-left').textContent = byId('dart-left').title = turn.left;
    confirmEnd.textContent = turn.won ? t('hit') + (darts.won ? '' : ' · ' + t('confirm'))
      : turn.bust ? t('bang') + ' · ' + t('confirm') : t('confirm');
    [...current.querySelectorAll('input')].forEach((field, index) => {
      field.readOnly = index >= turn.used;
      field.classList.toggle('unused', field.readOnly);
    });
  }
  byId('average-value').textContent = averageScore(points);
  byId('average-value').title = averageScore(points);
  window.stationChanged?.();
  byId('x-count').textContent = t('count', {n: points.filter(isX).length});
}

function historyInput(end, shot) {
  const input = scoreInput(end + 1, shot + 1);
  function resetToSaved() {
    input.value = scores[end][shot];
    input.defaultValue = input.value;
    decorateScore(input);
    // An untouched score from an older game may contain a decimal.
    input.pattern = scorePattern.test(input.value) ? scorePattern.source : storedScorePattern.source;
    input.setCustomValidity('');
    clearScoreWarning(input);
  }
  resetToSaved();
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      resetToSaved();
      input.blur();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (input.reportValidity()) input.blur();
    }
  });
  function commitEdit() {
    if (window.centralGame && !window.centralGame.canEdit(end + 1)) return resetToSaved();
    if (!input.validity.valid) return;
    if (input.value === '') input.value = input.defaultValue = '0';
    if (input.value === String(scores[end][shot])) return;
    if (darts) {
      if (!editDart(end, shot, input.value)) resetToSaved();
      return;
    }
    scores[end][shot] = input.value;
    updateHistoryTotals();
    if (end === endIndex) renderCurrent();
    else updateTotal();
    if (scores.length === ends) { saveGame(); window.recordMatch?.(); }
  }
  input.addEventListener('blur', commitEdit);
  // Send timed edits immediately except in darts, where a partial number
  // could prematurely finish the game before the user enters the next digit.
  if (window.centralGame && !darts) input.addEventListener('input', event => {
    if (!event.isComposing && input.value) commitEdit();
  });
  return input;
}

function updateHistoryTotals() {
  const body = historyTable.tBodies[0];
  const counted = darts ? darts.counted : scores;
  const totals = Array.from({ length: shots }, (_, shot) => sumScores(counted.map(row => row[shot] ?? '0')));
  scores.forEach((points, end) => {
    const turn = darts?.turns[end];
    const row = body.rows[end];
    row.classList.toggle('busted', !!turn?.bust);
    row.classList.toggle('hit', !!turn?.won);
    row.querySelector('.sum').textContent = turn?.bust ? t('bang') : sumScores(counted[end]);
    if (turn) [...row.querySelectorAll('input')].forEach((field,i) => {
      field.readOnly = i >= turn.used;
      field.classList.toggle('unused',field.readOnly);
    });
  });
  historyTable.querySelectorAll('.set-total').forEach((setCell, set) => {
    const first = set * endsPerSet;
    const points = scores.slice(first, first + endsPerSet).flat();
    setCell.querySelector('span').textContent = points.length ? sumScores(points) : '–';
    setCell.querySelector('.set-x-count').textContent = 'X : ' + points.filter(isX).length;
  });
  const footer = historyTable.tFoot.rows[0];
  [...totals, sumScores(totals)].forEach((total, i) => {
    footer.cells[i + 1].textContent = scores.length ? total : '';
  });
}

function renderHistory() {
  if (rules?.target) {
    darts = Scoring.darts(rules.target, scores);
    darts.counted = scores.map((row,i) => {
      const turn = darts.turns[i];
      return !turn || turn.bust ? [] : row.slice(0,turn.used);
    });
    ends = Math.max(standardEnds, scores.length + (darts.won ? 0 : 1));
    historyTable.classList.toggle('scrolling', ends > 6);
    historyTable.style.setProperty('--ends', ends);
  }
  makeHeader(historyTable);
  if (ranking.checked) cell(historyTable.tHead.rows[0], 'th', t('setTotal')).scope = 'col';
  const body = historyTable.createTBody();
  for (let end = 0; end < ends; end++) {
    const row = body.insertRow();
    row.classList.toggle('current-end', activeGame && end === endIndex && scores.length < ends);
    const saved = scores[end];
    const heading = cell(row, 'th', end + 1);
    heading.scope = 'row';
    if (saved) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'edit-score';
      button.textContent = end + 1;
      button.dataset.end = end + 1;
      button.setAttribute('aria-label', t('editEnd', {end: end + 1}));
      button.addEventListener('click', () => row.querySelector('input').focus());
      heading.replaceChildren(button);
    }
    for (let shot = 0; shot < shots; shot++) {
      const point = cell(row, 'td', '');
      if (saved) point.append(historyInput(end, shot));
    }
    cell(row, 'td', '', 'sum');
    if (ranking.checked && end % endsPerSet === 0) {
      row.classList.add('set-start');
      const setCell = cell(row, 'td', '', 'set-total');
      setCell.rowSpan = endsPerSet;
      const label = document.createElement('small');
      label.className = 'set-label';
      label.dataset.set = end / endsPerSet + 1;
      label.textContent = t('set', {n: label.dataset.set});
      const count = document.createElement('small');
      count.className = 'set-x-count';
      setCell.append(label, document.createElement('span'), count);
    }
  }
  const foot = historyTable.createTFoot().insertRow();
  cell(foot, 'th', t('footer')).scope = 'row';
  for (let i = 0; i <= shots; i++) cell(foot, 'th', '');
  if (ranking.checked) foot.lastElementChild.colSpan = 2;
  updateHistoryTotals();
}

function updateCameraPanel() {
  if (activeGame) previewCamera = false;
  const cameraOnly = activeGame || !byId('custom-panel').hidden;
  cameraToggle.hidden = cameraOnly;
  cameraToggle.setAttribute('aria-pressed', String(previewCamera));
  window.idleSlides?.show(!cameraOnly, previewCamera);
}

cameraToggle.addEventListener('click', () => {
  if (activeGame) return;
  previewCamera = !previewCamera;
  updateCameraPanel();
  if (previewCamera) showCamera();
});

function updateControls() {
  const paused = activeGame && resumedAt === null;
  const inMenu = !byId('custom-panel').hidden;
  byId('game').dataset.screen = startedAt ? 'game' : inMenu ? 'custom' : 'start';
  byId('composition').textContent = darts ? t('goal',{n:rules.target}) : custom.checked ? ends + '엔드 · ' + ends * shots + '발' : '';
  byId('countdown').hidden = !activeGame || !rules || rules.scope === 'none';
  if (rules?.scope === 'end') byId('timer-label').textContent = (endIndex + 1) + (darts ? '' : ' / ' + ends) + '엔드 남은 시간';
  byId('countdown').classList.toggle('expired', expired);
  for (const warning of document.querySelectorAll('.score-warning')) {
    warning.textContent = rules ? scoreHint() : t('scoreWarning');
  }
  byId('game').dataset.mode = mode.querySelector(':checked').value;
  document.querySelectorAll('.menu-modes button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.mode === byId('game').dataset.mode));
  });
  start.disabled = activeGame || inMenu;
  pause.disabled = !activeGame || !!darts?.won;
  pause.textContent = window.i18n.staffText(paused ? 'resume' : 'pause');
  pause.classList.toggle('resume', paused);
  stop.disabled = !startedAt;
  updateCameraPanel();
  restore.disabled = paused || !previousGame || (activeGame && gameComplete());
  const controlledEnd = window.centralGame?.end;
  for (const field of historyTable.querySelectorAll('input, button')) {
    field.disabled = paused || expired || (!!controlledEnd && Number(field.dataset.end) !== controlledEnd);
  }
  mode.disabled = activeGame;
  const canEnterScore = activeGame && !paused && !gameComplete() && scores.length < (controlledEnd || ends);
  [...historyTable.tBodies[0]?.rows ?? []].forEach((row, index) => {
    row.classList.toggle('current-end', activeGame && index === endIndex && !gameComplete() && !scores[endIndex]);
  });
  confirmEnd.disabled = !canEnterScore || (expired && rules?.scope !== 'end');
  for (const input of current.querySelectorAll('input')) input.disabled = !canEnterScore || expired;
  if (ends > 6 && activeGame) {
    const body = historyTable.tBodies[0];
    const row = body?.rows[endIndex];
    if (row) body.scrollTop = Math.max(0, (endIndex + 1) * row.getBoundingClientRect().height - body.clientHeight);
  }
  updateTotal();
}

// A delayed timer callback in a background tab must not allow late edits.
for (const table of [current, historyTable]) {
  table.addEventListener('beforeinput', event => {
    if (remainingMs() <= 0 || (window.centralGame && !window.centralGame.canEdit(Number(event.target.dataset.end)))) {
      event.preventDefault();
      displayTimes();
    }
  }, true);
}

function releaseCamera() {
  cameraRequest = null;
  if (video.srcObject) {
    for (const track of video.srcObject.getTracks()) track.stop();
    video.srcObject = null;
  }
}

async function showCamera() {
  if (cameraRequest || video.srcObject?.active) return;
  const request = Symbol();
  cameraRequest = request;
  cameraMessage = 'cameraConnecting';
  cameraStatus.textContent = t(cameraMessage);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } }, audio: false
    });
    if (request !== cameraRequest) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    video.srcObject = stream;
    stream.oninactive = () => window.stationChanged?.();
    window.stationChanged?.();
    cameraMessage = '';
    cameraStatus.textContent = '';
  } catch (error) {
    if (request !== cameraRequest) return;
    cameraMessage = error.name === 'NotAllowedError' ? 'cameraPermission' : 'cameraUnavailable';
    cameraStatus.textContent = t(cameraMessage);
  } finally {
    if (cameraRequest === request) cameraRequest = null;
  }
}

function newBoard(begin) {
  expired = false;
  endStartedMs = 0;
  activeGame = begin;
  startedAt = begin ? Date.now() : 0;
  resumedAt = begin ? performance.now() : null;
  playedMs = 0;
  scores = [];
  endIndex = 0;
  renderHistory();
  renderCurrent();
  syncClock();
}

function applySettings(options = null, legacy = null) {
  rules = options;
  darts = null;
  dartFeedback.reset(!!rules?.target);
  const title = byId('custom-title');
  const name = typeof rules?.name === 'string' ? rules.name.trim() : '';
  title.textContent = title.title = custom.checked ? name || (rules?.target ? t('darts',{n:rules.target}) : '커스텀 게임') : '';
  scorePattern = rules ? customPattern(rules) : standardPattern;
  ends = rules?.ends ?? legacy?.customEnds ?? standardEnds;
  shots = legacy?.shots ?? rules?.shots ?? (ranking.checked || custom.checked ? 6 : Number(mode.querySelector(':checked').value));
  historyTable.style.setProperty('--ends', ends);
  historyTable.classList.toggle('scrolling', ends > 6);
  if (rules) {
    const perEnd = rules.scope === 'end';
    const duration = timeLabel(rules.seconds);
    if (!perEnd) byId('timer-label').textContent = '게임 전체 남은 시간';
    byId('timer-note').textContent = perEnd ? '새 엔드마다 ' + duration + '으로 초기화' : '경기 중 계속 차감';
    byId('duration-label').textContent = '/ ' + duration;
  }
}

function resetBoard() {
  byId('custom-panel').hidden = true;
  allowance = 0;
  if (custom.checked) mode.querySelector('[value="6"]').checked = true;
  configureBoard();
}

function configureBoard() {
  if (activeGame) return;
  applySettings();
  newBoard(false);
}

mode.addEventListener('change', configureBoard);

document.querySelectorAll('.menu-modes button').forEach(button => {
  button.addEventListener('click', () => {
    if (activeGame) return;
    const field = mode.querySelector('input[value="' + button.dataset.mode + '"]');
    if (field === custom) {
      customMenu.open(options => {
        custom.checked = true;
        applySettings(options);
        beginGame();
      }, updateControls);
      updateControls();
      showCamera();
      return;
    }
    field.checked = true;
    configureBoard();
  });
});

byId('menu-start').addEventListener('click', () => start.click());

// Translate existing nodes in place so drafts, edits and focus survive a language change.
window.addEventListener('languagechange', () => {
  for (const table of [current, historyTable]) {
    if (!table.tHead) continue;
    table.tHead.rows[0].cells[0].textContent = t('end');
    table.tHead.rows[0].cells[shots + 1].textContent = t(table === current ? 'total' : 'endTotal');
  }
  if (ranking.checked) historyTable.tHead.rows[0].cells[shots + 2].textContent = t('setTotal');
  if (historyTable.tFoot) historyTable.tFoot.rows[0].cells[0].textContent = t('footer');
  document.querySelectorAll('.point').forEach(input => {
    input.title = scoreHint();
    input.setAttribute('aria-label', t('scoreLabel', input.dataset));
    if (input.validity.customError) input.setCustomValidity(input.title);
  });
  document.querySelectorAll('.edit-score').forEach(button => button.setAttribute('aria-label', t('editEnd', button.dataset)));
  document.querySelectorAll('.set-label').forEach(label => label.textContent = t('set', {n: label.dataset.set}));
  cameraStatus.textContent = cameraMessage ? t(cameraMessage) : '';
  updateControls();
});

start.addEventListener('click', beginGame);

function beginGame() {
  newBoard(true);
  showCamera();
  current.querySelector('input').focus();
}

function freezeClock() {
  playedMs = elapsedMs();
  resumedAt = null;
}

function finishDarts() {
  endIndex = scores.length - 1;
  if (resumedAt !== null) freezeClock();
  renderCurrent();
  syncClock();
  saveGame();
  window.recordMatch?.();
  dartFeedback.show(darts,endIndex);
}

// Corrections replay all confirmed turns. Never discard a later end or draft
// because an earlier correction would retroactively finish the match.
function editDart(end, shot, value) {
  if (darts.won || shot >= darts.turns[end].used) return false;
  const previous = scores[end][shot];
  scores[end][shot] = value;
  const replay = Scoring.darts(rules.target, scores);
  const hasDraft = !scores[endIndex] && [...current.querySelectorAll('input')].some(input => input.value);
  if (replay.won && (replay.turns.length < scores.length || hasDraft)) {
    scores[end][shot] = previous;
    dartFeedback.blocked();
    return false;
  }
  renderHistory();
  if (darts.won) finishDarts();
  else {
    if (end === endIndex) renderCurrent();
    else updateControls();
    if (darts.turns[end]?.bust) dartFeedback.show(darts.turns[end],end);
  }
  return true;
}

function focusNextShot() {
  const fields = [...current.querySelectorAll('input')];
  (fields.find(input => !input.value || !input.validity.valid) ?? fields[0]).focus();
}

pause.addEventListener('click', () => {
  if (resumedAt === null) {
    resumedAt = performance.now();
  } else {
    freezeClock();
  }
  updateControls();
  syncClock();
  if (!confirmEnd.disabled) focusNextShot();
});

stop.addEventListener('click', () => {
  saveGame();
  window.recordMatch?.();
  activeGame = false;
  resetBoard();
});

restore.addEventListener('click', () => {
  const game = previousGame;
  if (!game) return;
  if (activeGame) saveGame();
  if (game.customEnds) {
    custom.checked = true;
  } else {
    mode.querySelector('input[value="' + (game.ranking === true ? 'ranking' : game.shots) + '"]').checked = true;
  }
  byId('custom-panel').hidden = true;
  applySettings(game.rules, game);
  expired = false;
  endStartedMs = game.endStartedMs || 0;
  scores = game.scores.map(row => [...row]);
  startedAt = game.startedAt;
  playedMs = game.playedMs;
  allowance = game.allowance || 0;
  activeGame = true;
  resumedAt = performance.now();
  renderHistory();
  endIndex = Math.min(scores.length, ends - 1);
  if (darts?.won) {
    endIndex = scores.length - 1;
    resumedAt = null;
    dartFeedback.show(darts,endIndex);
  }
  renderCurrent(game.draft);
  updateControls();
  syncClock();
  if (!confirmEnd.disabled) focusNextShot();
});

current.addEventListener('input', updateTotal);
current.addEventListener('compositionend', updateTotal);
current.addEventListener('keydown', event => {
  if (!event.target.matches('.point') || event.isComposing) return;
  if (darts && ['Tab','Enter'].includes(event.key) && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
    const turn = draftTurn();
    if ((turn.won || turn.bust) && Number(event.target.dataset.shot) === turn.used) {
      event.preventDefault();
      if (!event.repeat) event.target.form.requestSubmit(confirmEnd);
      return;
    }
  }
  const next = event.target.parentElement.nextElementSibling?.querySelector('input');
  if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
      && !next && event.target.value !== '') {
    event.preventDefault();
    if (!event.repeat) event.target.form.requestSubmit(confirmEnd);
  } else if (event.key === 'Enter' && next) {
    event.preventDefault();
    if (event.target.reportValidity()) next.focus();
  }
});

byId('end-form').addEventListener('submit', event => {
  event.preventDefault();
  if (remainingMs() <= 0) displayTimes();
  if (window.centralGame && !window.centralGame.canEdit(endIndex + 1)) return;
  if (confirmEnd.disabled) return;
  const invalidEdit = historyTable.querySelector('input:invalid');
  if (invalidEdit) {
    invalidEdit.reportValidity();
    return;
  }
  const used = darts ? draftTurn().used : shots;
  scores.push([...current.querySelectorAll('input')].map((input, i) => i < used && input.value || '0'));
  renderHistory();
  if (darts?.won) return finishDarts();
  if (darts?.bust) dartFeedback.show(darts,endIndex);
  if (scores.length === (window.centralGame?.end || ends)) {
    // Lock score entry but keep the match clock running until PAUSE or STOP.
    renderCurrent();
    saveGame();
    window.recordMatch?.();
    return;
  }
  endIndex++;
  if (rules?.scope === 'end') {
    endStartedMs = elapsedMs();
    expired = false;
    syncClock();
  }
  renderCurrent();
  current.querySelector('input').focus();
});

window.addEventListener('pagehide', () => {
  if (activeGame && (gameComplete() || darts)) saveGame();
  releaseCamera();
});
window.addEventListener('pageshow', showCamera);

configureBoard();
