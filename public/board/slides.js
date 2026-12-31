'use strict';

window.idleSlides = (() => {
  const panel = document.getElementById('slides');
  let interval = 45000;
  let timer;
  let generation = 0;
  let cycling = false;

  async function loadOnce() {
    try {
      const list = await RH.api('slides.json?t=' + Date.now());
      interval = list.seconds * 1000;
      return list.ids.map(String);
    } catch {
      return [];
    }
  }

  let slides = loadOnce();

  async function cycle(session) {
    const ids = await slides;
    if (session !== generation || !ids.length) return;
    const current = panel.querySelector('img');
    const start = ids.indexOf(current?.dataset.id) + 1;
    const order = ids.slice(start).concat(ids.slice(0, start));
    for (const id of order) {
      if (current?.dataset.id === id) break;
      const image = new Image();
      image.dataset.id = id;
      image.referrerPolicy = 'no-referrer';
      image.src = RH.url('/api/image/' + id);
      const loaded = await Promise.race([
        image.decode().then(
          () => true,
          () => false
        ),
        new Promise((resolve) => setTimeout(() => resolve(false), 8000)),
      ]);
      if (session !== generation) return;
      if (loaded) {
        // The user may have switched languages while the image was decoding.
        image.alt = window.i18n?.t('advertisement') ?? '매장 광고';
        current?.remove();
        panel.append(image);
        break;
      }
    }
    if (ids.length > 1) timer = setTimeout(() => cycle(session), interval);
  }

  return {
    refresh() {
      slides = loadOnce();
      clearTimeout(timer);
      panel.querySelector('img')?.remove();
      if (cycling) cycle(++generation);
    },
    show(idle, previewCamera = false) {
      // Previewing the camera leaves the current ad and its rotation intact.
      panel.hidden = !idle || previewCamera;
      if (cycling === idle) return;
      cycling = idle;
      clearTimeout(timer);
      generation++;
      panel.querySelector('img')?.remove();
      if (idle) cycle(generation);
    },
  };
})();
