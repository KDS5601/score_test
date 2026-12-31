import test from 'node:test';
import assert from 'node:assert/strict';
import { Scoring } from '../public/scoring.js';
import { changeGames } from '../server/shared.js';
import { centralScore, changeCentral, centralSheet, rankingSheet } from '../server/central.js';

const preset = {
  name: '다트',
  description: '',
  shots: 3,
  ends: 6,
  scope: 'end',
  seconds: 90,
  high: true,
  decimal: true,
};
function library(target) {
  return changeGames({ revision: 0, games: [] }, { op: 'save', game: { ...preset, target } });
}

test('sum games remain compatible and only whole, in-range dart targets can be saved', () => {
  assert.equal(library(0).games[0].target, undefined);
  assert.equal(library(undefined).games[0].target, undefined);
  for (const target of [1, 301, 501, 701, 999999]) assert.equal(library(target).games[0].target, target);
  for (const target of [null, -1, 1.1, '501', 1000000]) assert.throws(() => library(target), /다트 목표/);
});

test('a bust loses the whole end, exact scores win on the first matching arrow, decimal points are exact', () => {
  const rows = [
    ['499', '0', '0'],
    ['1', '2', '0'],
    ['2', '10', 'X'],
  ];
  const match = Scoring.darts(501, rows);
  assert.deepEqual(match.turns[1], { score: '499', left: '2', bust: true, won: false, used: 2 });
  assert.equal(match.score, '501');
  assert.equal(match.used, 1);
  assert.equal(match.won, true);
  assert.equal(Scoring.turn(11, '0', ['X', '0.99999999999999999', '0.00000000000000001']).won, true);
  assert.equal(Scoring.turn(11, '0', ['X', '1.00000000000000001']).bust, true);
});

test('the server checks preset version, input window, confirmed darts and final score lock', () => {
  const store = { store: 'test', lane: 1, lanes: 10, settings: '{}' };
  const games = library(501);
  const game = games.games[0];
  const options = {
    action: 'enable',
    scope: 'all',
    mode: game.id,
    version: game.version,
    timing: 'game',
    seconds: 30,
  };
  assert.throws(() => changeCentral(store, { ...options, version: 0 }, [], games), /바뀌었습니다/);
  const ready = changeCentral(store, options, [], games);
  assert.equal(ready.central.game.scope, 'none');
  store.settings = JSON.stringify(ready);
  const settings = changeCentral(store, { action: 'start', rev: ready.central.rev });
  store.settings = JSON.stringify(settings);
  const { rev, at, until } = settings.central;
  const draft = ['2', '', ''];
  const scores = [
    ['499', '0', '0'],
    ['1', '2', '0'],
  ];
  const request = { scores, draft, rev };
  assert.throws(() => centralScore(store, request, null, until), /입력 시간/);
  const pending = centralScore(store, request, null, at);
  assert.equal(pending[7], '499');
  assert.equal(pending[9], 0);
  const next = centralSheet({ ...settings.central, end: 4 }, pending[10]);
  assert.deepEqual(next.scores[2], ['0', '0', '0']);
  scores.push(['2', '0', '0']);
  const won = centralScore(store, request, pending[10], at + 1);
  assert.equal(won[7], '501');
  assert.equal(won[9], 1);
  assert.throws(() => centralScore(store, request, won[10], at + 2), /목표를 달성/);
  assert.throws(
    () => centralScore(store, { ...request, scores: [...scores, ['0', '0', '0']] }, null, at + 2),
    /목표 달성 이후/
  );
});

test('ranking snapshots preserve misses and blanks, and reject invalid or unrelated sheets', () => {
  const ranking = { scores: [['10', 'X', '0', '0', '0', '0']], draft: ['0', '', '', '', '', ''] };
  const match = { mode: 'ranking', ranking };
  assert.deepEqual(JSON.parse(rankingSheet(match)), { ranking: true, ...ranking });
  assert.equal(rankingSheet({ mode: '3', ranking }), null);
  assert.equal(rankingSheet({ mode: 'ranking' }), null);
  ranking.draft[0] = '11';
  assert.equal(rankingSheet(match), null);
});
