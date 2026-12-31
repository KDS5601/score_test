export const $ = (selector) => document.querySelector(selector);
export const { api, icon, escape: esc, clock, modes, languages, access } = window.RH;
export const num = (n) => String(n).padStart(2, '0');
export const dialog = $('dialog');
export const me = await api('me');
export const owner = me.role === 'owner';
export const page = $('#page');
export const socket = me.role === 'master' ? null : RH.socket();
export const names = { owner: '매장 관리자', staff: '직원', master: '본사 관리자' };
export const options = (items, value) =>
  Object.entries(items)
    .map(([k, v]) => `<option value="${esc(k)}" ${String(value) === k ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
export const button = (id, text, ico, cls = '') =>
  `<button type="button" data-action="${esc(id)}" class="${cls}">${ico ? icon(ico) : ''}${esc(text)}</button>`;
export const input = (name, title, type = 'text', value = '', attributes = 'required') =>
  `<label>${title}<input type="${type}" name="${name}" value="${esc(value)}" ${attributes}></label>`;
export const select = (name, title, items, value) =>
  `<label>${title}<select name="${name}">${options(items, value)}</select></label>`;
export const check = (name, title, value = false) =>
  `<label class="check"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}>${title}</label>`;
export const password = (name, title) =>
  input(
    name,
    title,
    'password',
    '',
    'required minlength="10" maxlength="128" autocomplete="new-password" placeholder="10자 이상"'
  );
export function actionBar(html = '') {
  $('#actions').innerHTML = html;
}
export function empty(text) {
  return `<p class="empty">${esc(text)}</p>`;
}
let timer;
export function toast(text, error = false) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  el.classList.toggle('bad', error);
  clearTimeout(timer);
  timer = setTimeout(
    () => {
      el.hidden = true;
    },
    error ? 7000 : 3000
  );
}
export function failure(e) {
  toast(e.message || '다시 시도해 주세요.', true);
}
export function formData(form) {
  return Object.fromEntries(new FormData(form));
}

const form = $('#modal');
$('#cancel').onclick = $('#close').onclick = () => dialog.close();
export function modal(title, fields, submit, callback, danger = false) {
  $('#modal-title').textContent = title;
  $('#fields').innerHTML = fields;
  $('#modal .error').textContent = '';
  const ok = $('#modal [type=submit]');
  $('#modal footer').hidden = !submit;
  ok.textContent = submit;
  ok.className = danger ? 'danger' : 'primary';
  ok.disabled = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (ok.disabled || !callback) return;
    ok.disabled = true;
    try {
      const keep = await callback(formData(form), form);
      if (!keep) dialog.close();
    } catch (error) {
      $('#modal .error').textContent = error.message;
    } finally {
      ok.disabled = false;
    }
  };
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  return form;
}
export function confirmAction(title, body, submit, handler) {
  modal(title, `<p>${esc(body)}</p>`, submit, handler, true);
}
