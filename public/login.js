'use strict';
const find = (selector) => document.querySelector(selector);
const form = find('#signin');
const fields = form.elements;
const maxLanes = fields.lane.max;
const recent = find('#return-device');
const params = new URLSearchParams(location.search);
let demoLanes = Number(document.body.dataset.demoLanes);
let demo = demoLanes > 0 && params.get('login') !== 'account';
const titles = { manager: '관리자 화면 열기', staff: '직원 화면 열기', lane: '점수판 열기' };
const deviceKey = () => (demo ? 'score-test.demo-device' : 'score-test.device');
let role;
function laneRange() {
  fields.lane.max = demo ? demoLanes : maxLanes;
  find('#lane-label').textContent = demo ? `사대 번호 (1~${demoLanes})` : '사대 번호';
}
async function updateRange() {
  if (!demo || role !== 'lane' || document.hidden) return;
  try {
    const { lanes } = await RH.api('demo-lanes');
    if (lanes) demoLanes = lanes;
    laneRange();
  } catch {
    // Keep the range rendered by the server. Login validates it again.
  }
}
document.addEventListener('visibilitychange', updateRange);
fields.lane.addEventListener('focus', updateRange);
function setRole(value) {
  role = value;
  document.body.classList.toggle('demo', demo);
  find('h1').textContent = demo ? '공개 테스트 매장' : value === 'master' ? '본사 관리자 로그인' : '매장 로그인';
  find('#shared').hidden = find('[data-role=staff]').hidden = !demo;
  find('[data-role=manager] span').textContent = demo ? '매장 관리자' : '관리자 · 직원';
  find('#mode').hidden = !demoLanes;
  find('#mode').textContent = demo ? '기존 계정으로 로그인' : '비밀번호 없이 테스트하기';
  find('#switch').hidden = demo;
  find('[type=submit]').textContent = demo ? titles[value] : '로그인';
  laneRange();
  fields.password.disabled = find('#password-field').hidden = demo;
  find('.tabs').hidden = value === 'master';
  find('#switch').innerHTML =
    value === 'master' ? '매장 로그인으로' : RH.icon('shield-check') + '본사 관리자 로그인';
  for (const b of document.querySelectorAll('[data-role]'))
    b.setAttribute('aria-pressed', String(b.dataset.role === value));
  for (const [key, visible] of Object.entries({
    store: !demo && value !== 'master',
    name: !demo && value === 'manager',
    lane: value === 'lane',
  })) {
    fields[key].disabled = fields[key].parentElement.hidden = !visible;
  }
  fields.password.value = '';
  find('.error').textContent = '';
  recent.hidden = true;
  if (value === 'lane') {
    updateRange();
    try {
      const id = localStorage.getItem(deviceKey());
      if (id && /^[\w-]{32}$/.test(id)) {
        recent.hidden = false;
        recent.onclick = () => location.assign('/board/?sid=' + id);
      }
    } catch {
      /* Cookies are required, local preferences are optional. */
    }
  }
}
for (const button of document.querySelectorAll('[data-role]')) button.onclick = () => setRole(button.dataset.role);
find('#mode').onclick = () => {
  demo = !demo;
  setRole(role === 'lane' ? 'lane' : 'manager');
};
find('#switch').onclick = () => setRole(role === 'master' ? 'manager' : 'master');
find('#reveal').innerHTML = RH.icon('eye');
find('#reveal').onclick = (e) => {
  const hide = fields.password.type === 'text';
  fields.password.type = hide ? 'password' : 'text';
  e.currentTarget.innerHTML = RH.icon(hide ? 'eye' : 'eye-off');
  e.currentTarget.setAttribute('aria-label', hide ? '비밀번호 표시' : '비밀번호 숨김');
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  find('.error').textContent = '';
  const button = find('[type=submit]');
  button.disabled = true;
  const lane = role === 'lane';
  const key = deviceKey();
  try {
    const result = demo
      ? await RH.api('demo', {
          role: role === 'manager' ? 'owner' : role,
          lane: lane ? Number(data.lane) : 0,
        })
      : await RH.api('login', { ...data, role, lane: Number(data.lane) });
    if (lane) {
      try {
        localStorage.setItem(key, result.sid);
      } catch {}
    }
    location.assign(result.path);
  } catch (error) {
    find('.error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
setRole(params.get('role') === 'lane' ? 'lane' : demo && params.get('role') === 'staff' ? 'staff' : 'manager');
