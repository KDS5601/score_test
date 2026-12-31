'use strict';

window.RH = (() => {
  const sid = new URLSearchParams(location.search).get('sid') || '';
  const station = document.querySelector('meta[name=station]')?.content;
  const storage = (key) => 'score-test.' + (station || 'local') + '.' + key;
  const url = (path) => path + (path.includes('?') ? '&' : '?') + 'sid=' + encodeURIComponent(sid);
  const modes = { 3: '미니', 6: '정규', ranking: '랭킹', custom: '커스텀' };
  const languages = { ko: '한국어', en: 'English', zh: '中文', ja: '日本語' };
  const access = { free: '자율', staff: '관리', locked: '잠금' };
  const clock = (ms) => {
    const n = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
      .map((x) => String(x).padStart(2, '0'))
      .join(':');
  };
  const icon = (name) => '<svg class="ico" aria-hidden="true"><use href="/icons.svg#' + name + '"/></svg>';
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  async function api(path, payload) {
    const opts = { headers: { 'X-Session': sid, 'X-Robin': '1' }, signal: AbortSignal.timeout(12000) };
    if (payload !== undefined) {
      opts.method = 'POST';
      if (payload instanceof FormData) opts.body = payload;
      else {
        opts.body = JSON.stringify(payload);
        opts.headers['Content-Type'] = 'application/json';
      }
    }
    let res;
    try {
      res = await fetch('/api/' + path, opts);
    } catch {
      throw new Error('서버에 연결할 수 없습니다. 네트워크를 확인하세요.');
    }
    if (res.status === 204) return;
    const result = await res.json();
    if (!res.ok) {
      if (res.status === 401 && path !== 'login') location.replace('/');
      throw new Error(result.error);
    }
    return result;
  }
  function socket() {
    const client = io({ auth: { sid }, autoConnect: false, reconnectionDelayMax: 5000 });
    client.on('revoked', () => location.replace('/'));
    client.on('connect_error', (error) => {
      if (error.message === '로그인이 필요합니다.') location.replace('/');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (client.connected) client.emit('snapshot');
      else client.connect();
    });
    return client;
  }
  async function logout() {
    await api('logout', {});
    location.replace('/');
  }
  return { sid, station, storage, url, modes, languages, access, clock, icon, escape, api, socket, logout };
})();
