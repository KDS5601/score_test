'use strict';

const dartFeedback = (() => {
  const el = (id) => document.getElementById(id);
  const result = el('dart-result');
  const sound = el('dart-sound');
  const key = RH.storage('dart-sound');
  let enabled = true;
  let timer, audio;
  try {
    enabled = localStorage.getItem(key) !== 'off';
  } catch {
    /* Optional setting. */
  }

  // A short, percussive burst generated only on the station that confirmed a bust.
  function bang() {
    if (!enabled || !window.AudioContext) return;
    try {
      audio ??= new AudioContext();
      if (audio.state === 'suspended') audio.resume().catch(() => {});
      const rate = audio.sampleRate;
      const data = audio.createBuffer(1, Math.floor(rate * 0.32), rate);
      const wave = data.getChannelData(0);
      for (let i = 0; i < wave.length; i++) {
        const sec = i / rate;
        const thump = Math.sin(2 * Math.PI * (145 * sec - 175 * sec * sec));
        wave[i] = 0.28 * thump * Math.exp(-16 * sec) + (Math.random() - 0.5) * 0.35 * Math.exp(-24 * sec);
      }
      const source = audio.createBufferSource();
      source.buffer = data;
      source.connect(audio.destination);
      source.start();
    } catch {
      /* Visual feedback remains available without device audio. */
    }
  }
  function label() {
    sound.textContent = window.i18n.t('sound') + (enabled ? ' ON' : ' OFF');
    sound.setAttribute('aria-pressed', String(enabled));
  }
  sound.onclick = () => {
    enabled = !enabled;
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
    } catch {
      /* Keep in memory. */
    }
    label();
  };
  window.addEventListener('languagechange', label);

  function display(type, title, note) {
    clearTimeout(timer);
    result.hidden = false;
    result.dataset.type = type;
    result.firstElementChild.textContent = title;
    result.lastElementChild.textContent = note;
    if (type !== 'win')
      timer = setTimeout(() => {
        result.hidden = true;
      }, 2100);
  }
  return {
    reset(active) {
      clearTimeout(timer);
      result.hidden = true;
      el('average-metric').hidden = active;
      el('dart-metric').hidden = sound.hidden = !active;
      el('confirm').textContent = window.i18n.t('confirm');
      label();
    },
    show(turn, index) {
      const t = window.i18n.t;
      if (turn.won) display('win', t('hit'), t('hitNote', { n: turn.score, end: index + 1 }));
      else if (turn.bust) {
        display('bust', t('bang'), t('bustNote', { n: turn.left }));
        bang();
      }
    },
    blocked() {
      display('blocked', '', window.i18n.t('lateEdit'));
    },
  };
})();
