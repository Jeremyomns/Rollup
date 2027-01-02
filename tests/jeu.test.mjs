/* =============================================================
   tests/jeu.test.mjs — 0.5.0 : « déjà joué » déduit de l'historique,
   tirage qui favorise les jeux oubliés, statistiques d'un jeu
   Lancement : npm test
   ============================================================= */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePlay, lastPlayedByGame, hasBeenPlayed, drawWeight, pickGame, DRAW_WEIGHT, gameStats,
} from '../js/history.js';
import { normalizeGame, filterGames, emptyFilters } from '../js/model.js';

const NOW = new Date(2027, 0, 2, 20, 0); // 2 janvier 2027, 20 h
const theo = { id: 't', name: 'Théo' };
const lea = { id: 'l', name: 'Léa' };
const charles = { id: 'c', name: 'Charles' };
const players = [theo, lea, charles];

const game = (id, over = {}) => normalizeGame({ id, name: `Jeu ${id}`, minPlayers: 2, maxPlayers: 4, duration: 30, ...over });
const play = (o) => normalizePlay({ gameId: 'a', date: '2026-12-20', playerIds: ['t', 'l'], ...o });

/* ---------- « Déjà joué » ---------- */

test('déjà joué : une partie notée suffit, la case « avant Rollup » compte aussi', () => {
  const plays = [play({ gameId: 'a', date: '2026-11-01' }), play({ gameId: 'a', date: '2026-12-24' }), play({ gameId: 'b', date: '2026-06-10' })];
  const last = lastPlayedByGame(plays);
  assert.equal(last.get('a'), '2026-12-24');
  assert.equal(last.get('b'), '2026-06-10');
  assert.equal(hasBeenPlayed(game('a'), last), true);
  assert.equal(hasBeenPlayed(game('z'), last), false);
  assert.equal(hasBeenPlayed(game('z', { played: true }), last), true);
});

test('filtres « Déjà joués / Jamais joués » : d’après l’historique quand on le fournit', () => {
  const games = [game('a'), game('b', { played: true }), game('c')];
  const last = lastPlayedByGame([play({ gameId: 'a' })]);
  const isPlayed = (g) => hasBeenPlayed(g, last);
  const ids = (list) => list.map((g) => g.id);
  assert.deepEqual(ids(filterGames(games, { ...emptyFilters(), played: 'played' }, isPlayed)), ['a', 'b']);
  assert.deepEqual(ids(filterGames(games, { ...emptyFilters(), played: 'never' }, isPlayed)), ['c']);
  // Sans historique fourni : l'ancien comportement (case du jeu seule).
  assert.deepEqual(ids(filterGames(games, { ...emptyFilters(), played: 'played' })), ['b']);
});

/* ---------- Poids du tirage ---------- */

test('poids : 1 joué aujourd’hui, croît avec le temps, plafonne à 5 ; jamais joué = 5', () => {
  const g = game('a');
  assert.equal(drawWeight(g, '2027-01-02', NOW), 1);
  assert.equal(drawWeight(g, '2026-11-18', NOW), 1 + 45 / 45); // 45 jours
  assert.equal(drawWeight(g, '2026-10-04', NOW), 1 + 90 / 45); // 90 jours
  assert.equal(drawWeight(g, '2025-01-01', NOW), 5);
  assert.equal(drawWeight(g, null, NOW), DRAW_WEIGHT.max);
  assert.equal(drawWeight(game('b', { played: true }), null, NOW), DRAW_WEIGHT.playedBeforeRollup);
  assert.ok(drawWeight(g, '2027-01-05', NOW) >= 1, 'une date future ne donne jamais un poids nul');
});

test('tirage pondéré : proportions conformes aux poids, aucun jeu exclu', () => {
  const games = [game('hier'), game('oublie'), game('jamais')];
  const last = new Map([['hier', '2027-01-01'], ['oublie', '2026-04-01']]);
  // Générateur déterministe : on balaie [0, 1) régulièrement.
  const N = 10_000;
  const counts = { hier: 0, oublie: 0, jamais: 0 };
  for (let i = 0; i < N; i += 1) {
    const g = pickGame(games, { weighted: true, last, now: NOW, random: () => (i + 0.5) / N });
    counts[g.id] += 1;
  }
  const w = { hier: drawWeight(games[0], '2027-01-01', NOW), oublie: 5, jamais: 5 };
  const total = w.hier + w.oublie + w.jamais;
  for (const id of Object.keys(counts)) {
    assert.ok(Math.abs(counts[id] / N - w[id] / total) < 0.002, `${id} : ${counts[id]}`);
  }
  assert.ok(counts.hier > 0, 'le jeu joué hier reste possible');
  assert.ok(counts.jamais > 4 * counts.hier, 'un jeu jamais joué sort bien plus souvent');
});

test('tirage : hasard pur si désactivé, jamais deux fois de suite le même, liste vide', () => {
  const games = [game('a'), game('b'), game('c'), game('d')];
  const last = new Map([['a', '2027-01-02']]);
  const seen = new Set();
  for (let i = 0; i < 4; i += 1) seen.add(pickGame(games, { weighted: false, last, random: () => i / 4 }).id);
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c', 'd'], 'sans pondération, chaque quart de [0,1) donne un jeu différent');
  for (let i = 0; i < 50; i += 1) {
    assert.notEqual(pickGame(games, { weighted: true, last, excludeId: 'b', random: () => i / 50 }).id, 'b');
  }
  assert.equal(pickGame([games[0]], { weighted: true, excludeId: 'a' }).id, 'a', 'seul candidat : il ressort');
  assert.equal(pickGame([], { weighted: true }), null);
});

/* ---------- Statistiques d'un jeu ---------- */

test('statistiques : parties, dernière date, plus titré, score le plus haut, moyenne, coopératif', () => {
  const plays = [
    play({ date: '2026-12-01', playerIds: ['t', 'l', 'c'], winnerIds: ['t'], scores: { t: 82, l: 77, c: 61 } }),
    play({ date: '2026-12-10', playerIds: ['t', 'l'], winnerIds: ['l'], scores: { t: 70, l: 90 } }),
    play({ date: '2026-12-15', playerIds: ['t', 'l'], winnerIds: ['t'] }),
    play({ date: '2026-12-28', playerIds: ['t', 'l', 'c'], mode: 'coop', coopResult: 'win' }),
    play({ date: '2026-12-30', playerIds: ['l', 'c'], mode: 'coop', coopResult: 'loss' }),
    play({ gameId: 'autre', date: '2026-12-31', playerIds: ['c'], winnerIds: ['c'], scores: { c: 500 } }),
  ];
  const s = gameStats(plays, 'a', players);
  assert.equal(s.count, 5);
  assert.equal(s.versus, 3);
  assert.equal(s.coop, 2);
  assert.equal(s.coopWins, 1);
  assert.equal(s.lastDate, '2026-12-30');
  assert.deepEqual(s.champions.map((p) => p.name), ['Théo']);
  assert.equal(s.topWins, 2);
  assert.deepEqual({ score: s.best.score, who: s.best.player.name, date: s.best.date }, { score: 90, who: 'Léa', date: '2026-12-10' });
  assert.equal(s.avgPlayers, 12 / 5);
});

test('statistiques : égalité au titre, jeu jamais joué, joueur supprimé ignoré', () => {
  const plays = [
    play({ date: '2026-12-01', winnerIds: ['t'] }),
    play({ date: '2026-12-02', winnerIds: ['l'] }),
    play({ date: '2026-12-03', playerIds: ['t', 'x'], winnerIds: ['x'], scores: { x: 999 } }),
  ];
  const s = gameStats(plays, 'a', players);
  assert.deepEqual(s.champions.map((p) => p.name), ['Léa', 'Théo']);
  assert.equal(s.best, null, 'le score d’un joueur supprimé ne compte pas');
  const none = gameStats(plays, 'rien', players);
  assert.deepEqual({ count: none.count, last: none.lastDate, champions: none.champions, best: none.best, avg: none.avgPlayers }, { count: 0, last: null, champions: [], best: null, avg: null });
});
