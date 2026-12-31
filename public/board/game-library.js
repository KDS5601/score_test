'use strict';

// Registration and deletion belong to the store dashboard. Never import production data.
function gameLibrary(examples, valid) {
  const key = RH.storage('library');
  let copy = { revision: -1, games: examples };
  function apply(state) {
    if (
      !Number.isSafeInteger(state?.revision) ||
      state.revision <= copy.revision ||
      !Array.isArray(state.games) ||
      !state.games.every((game) => valid(game) && typeof game.name === 'string')
    )
      return false;
    copy = state;
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      /* optional cache */
    }
    return true;
  }
  try {
    apply(JSON.parse(localStorage.getItem(key)));
  } catch {
    /* ignore a damaged cache */
  }
  return {
    all: () => copy.games,
    async refresh() {
      return apply(await RH.api('sync', { op: 'read', revision: copy.revision }));
    },
  };
}
