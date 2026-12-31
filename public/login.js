'use strict';
const find = (selector) => document.querySelector(selector);
const form = find('#signin');
const fields = form.elements;
const recent = find('#return-device');
let role;
function setRole(value) {
  role = value;
  find('h1').textContent = value === 'master' ? '본사 관리자 로그인' : '매장 로그인';
  find('.tabs').hidden = value === 'master';
  find('#switch').innerHTML =
    value === 'master'
      ? RH.icon('arrow-left') + '매장 로그인으로'
      : RH.icon('shield-check') + '본사 관리자 로그인';
  for (const b of document.querySelectorAll('[data-role]'))
    b.setAttribute('aria-pressed', String(b.dataset.role === value));
  for (const [key, visible] of Object.entries({
    store: value !== 'master',
    name: value === 'manager',
    lane: value === 'lane',
  })) {
    fields[key].disabled = fields[key].parentElement.hidden = !visible;
  }
  fields.password.value = '';
  find('.error').textContent = '';
  recent.hidden = true;
  if (value === 'lane') {
    try {
      const id = localStorage.getItem('score-test.device');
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
  try {
    const result = await RH.api('login', { ...data, role, lane: Number(data.lane) });
    if (role === 'lane') {
      try {
        localStorage.setItem('score-test.device', result.sid);
      } catch {}
    }
    location.assign(result.path);
  } catch (error) {
    find('.error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
setRole(new URLSearchParams(location.search).get('role') === 'lane' ? 'lane' : 'manager');
