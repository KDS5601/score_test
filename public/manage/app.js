import { $, me, icon, esc, owner, names, socket, dialog, page, failure, actionBar } from './ui.js';
import { dashboard, updateGames, init } from './dashboard.js';
import { games, ads, records, settings, staff, stores } from './sections.js';

const sections =
  me.role === 'master'
    ? { stores: ['매장 관리', 'building-2', stores] }
    : {
        dashboard: ['사대 현황', 'layout-grid', dashboard],
        records: ['경기 기록', 'chart-no-axes-combined', records],
        ...(owner
          ? {
              games: ['게임 관리', 'gamepad-2', games],
              ...(me.demo
                ? {}
                : {
                    ads: ['광고 관리', 'images', ads],
                    staff: ['직원 관리', 'users', staff],
                  }),
              settings: ['매장 설정', 'settings-2', settings],
            }
          : {}),
      };
const store = me.branch || '본사';
$('#store').innerHTML = icon('store') + esc(store);
$('#branch').innerHTML =
  icon('store') +
  '<div>' +
  esc(store) +
  '<small>' +
  esc(me.demo ? '비밀번호 없이 접속 중' : me.store || '중앙 관리') +
  '</small></div>';
$('#account').innerHTML = icon('circle-user-round') + esc(me.role === 'staff' ? me.name : names[me.role]);
$('#logout').onclick = () => RH.logout().catch(failure);
$('nav').innerHTML = Object.entries(sections)
  .map(([id, [title, ico]]) => `<a href="#${id}">${icon(ico)}${title}</a>`)
  .join('');
let current;
async function route() {
  const key = location.hash.slice(1);
  current = Object.hasOwn(sections, key) ? key : Object.keys(sections)[0];
  const [title, , render] = sections[current];
  document.title = store + ' · ' + title + ' | ROBIN HOOD';
  $('h1').textContent = title;
  for (const a of document.querySelectorAll('nav a'))
    a.setAttribute('aria-current', a.hash === '#' + current ? 'page' : 'false');
  if (dialog.open) dialog.close();
  page.replaceChildren();
  actionBar();
  try {
    await render();
  } catch (e) {
    failure(e);
  }
}
window.addEventListener('hashchange', route);
if (socket) {
  init();
  async function refreshStore() {
    const user = await RH.api('me');
    const changed = me.lanes !== user.lanes;
    Object.assign(me, user);
    if (!changed) return;
    if (current === 'dashboard') dashboard();
    if (current === 'staff') await staff();
    const field = $('#lane-count');
    if (field && field.value === field.defaultValue) field.value = field.defaultValue = String(me.lanes);
  }
  socket.on('connect', () => refreshStore().catch(failure));
  socket.on('changed', async (topic) => {
    if (topic === 'games') await updateGames().catch(failure);
    if (topic === 'settings') await refreshStore().catch(failure);
    if (current === 'records' && topic === 'records') records().catch(failure);
  });
  socket.connect();
  await updateGames().catch(failure);
} else $('#connection').hidden = true;
route();
