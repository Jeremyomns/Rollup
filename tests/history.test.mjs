/* =============================================================
   tests/history.test.mjs — Parties, joueurs et classement
   Lancement : npm test
   ============================================================= */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePlayer, validatePlayer, normalizePlay, validatePlay, sortPlays, lastPlayerIds,
  winnersFromScores, computeRanking, gameHistory, relativeDay, formatDate, todayISO, inPeriod,
} from '../js/history.js';

const NOW = new Date(2026, 11, 30, 21, 0); // 30 décembre 2026, 21 h
const theo = { id: 't', name: 'Theo' };
const fabio = { id: 'f', name: 'Fabio' };
const charles = { id: 'c', name: 'Charles' };
const players = [theo, fabio, charles];

const play = (o) => normalizePlay({ gameId: 'g1', gameName: 'Jeu', date: '2026-12-20', playerIds: ['t', 'f', 'c'], ...o });

test('joueurs : nom nettoyé, obligatoire, unique sans tenir compte de la casse', () => {
  assert.equal(normalizePlayer({ name: '  Jean   Paul ' }).name, 'Jean Paul');
  assert.ok(validatePlayer({ name: '   ' }).name);
  assert.match(validatePlayer({ name: 'fabio' }, players).name, /existe déjà/);
  assert.deepEqual(validatePlayer({ id: 'f', name: 'FABIO' }, players), {}, 'renommer en changeant la casse est permis');
  assert.deepEqual(validatePlayer({ name: 'Léa' }, players), {});
});

test('partie : le gagnant doit avoir joué, les doublons disparaissent', () => {
  const p = normalizePlay({ gameId: 'g', date: '2026-12-01', playerIds: ['t', 't', 'f'], winnerIds: ['f', 'x'] });
  assert.deepEqual(p.playerIds, ['t', 'f']);
  assert.deepEqual(p.winnerIds, ['f']);
  assert.equal(p.mode, 'versus');
  assert.equal(p.coopResult, null);
});

test('partie coopérative : pas de gagnant individuel, résultat collectif', () => {
  const p = normalizePlay({ gameId: 'g', mode: 'coop', playerIds: ['t', 'f'], winnerIds: ['t'], coopResult: 'win' });
  assert.deepEqual(p.winnerIds, []);
  assert.equal(p.coopResult, 'win');
  assert.equal(normalizePlay({ gameId: 'g', mode: 'coop', coopResult: 'peut-être' }).coopResult, null);
});

test('partie : points facultatifs, seulement pour les joueurs présents', () => {
  const p = normalizePlay({ gameId: 'g', playerIds: ['t', 'f'], scores: { t: '87', f: 112, c: 50, x: 'abc' } });
  assert.deepEqual(p.scores, { t: 87, f: 112 });
  assert.deepEqual(winnersFromScores(p), ['f']);
  assert.deepEqual(winnersFromScores(normalizePlay({ playerIds: ['t', 'f'], scores: { t: 10, f: 10 } })).sort(), ['f', 't']);
  assert.deepEqual(winnersFromScores(normalizePlay({ playerIds: ['t'] })), []);
});

test('validation : jeu obligatoire, date réelle et pas dans le futur', () => {
  assert.ok(validatePlay({ date: '2026-12-01' }, NOW).game);
  assert.ok(validatePlay({ gameId: 'g', date: '2026-02-30' }, NOW).date);
  assert.ok(validatePlay({ gameId: 'g', date: '2027-01-15' }, NOW).date);
  assert.deepEqual(validatePlay({ gameId: 'g', date: '2026-12-31' }, NOW), {}, 'un jour de marge pour les fuseaux');
  assert.ok(validatePlay({ gameId: 'g', date: '2026-12-01', playerIds: ['t'], winnerIds: ['f'] }, NOW).winnerIds);
  assert.deepEqual(validatePlay({ gameName: 'Jeu supprimé', date: '2026-12-01' }, NOW), {});
});

test('ordre de l’historique et joueurs pré-cochés', () => {
  const a = { ...play({ date: '2026-12-01' }), createdAt: '2026-12-01T20:00:00Z' };
  const b = { ...play({ date: '2026-12-05', playerIds: ['t', 'f'] }), createdAt: '2026-12-05T20:00:00Z' };
  const c = { ...play({ date: '2026-12-05', playerIds: ['t', 'c'] }), createdAt: '2026-12-05T23:00:00Z' };
  assert.deepEqual(sortPlays([a, b, c]).map((p) => p.date + p.playerIds.join('')), ['2026-12-05tc', '2026-12-05tf', '2026-12-01tfc']);
  assert.deepEqual(lastPlayerIds([a, b, c]), ['t', 'c']);
  assert.deepEqual(lastPlayerIds([]), []);
});

test('classement : victoires, puis taux, puis parties jouées', () => {
  const plays = [
    play({ winnerIds: ['f'] }),
    play({ winnerIds: ['f'] }),
    play({ winnerIds: ['t'] }),
    play({ playerIds: ['t', 'c'], winnerIds: ['t'] }),
    play({ playerIds: ['c', 'f'], winnerIds: ['c'] }),
  ];
  const r = computeRanking(plays, players, { now: NOW });
  assert.deepEqual(r.map((x) => x.player.name), ['Fabio', 'Theo', 'Charles']);
  const [f, t, c] = r;
  assert.equal(f.wins, 2); assert.equal(f.plays, 4); assert.equal(f.winRate, 0.5);
  assert.equal(t.wins, 2); assert.equal(t.plays, 4); assert.equal(t.winRate, 0.5);
  assert.equal(f.rank, 1); assert.equal(t.rank, 1, 'égalité parfaite : même rang');
  assert.equal(c.rank, 3);
});

test('classement : une partie sans gagnant noté ne pénalise personne', () => {
  const r = computeRanking([play({ winnerIds: ['t'] }), play({ winnerIds: [] })], players, { now: NOW });
  const t = r.find((x) => x.player.id === 't');
  assert.equal(t.plays, 2);
  assert.equal(t.wins, 1);
  assert.equal(t.winRate, 1, 'taux calculé sur les parties dont le résultat est connu');
});

test('classement : les coopératives comptent à part', () => {
  const r = computeRanking([
    play({ mode: 'coop', coopResult: 'win' }),
    play({ mode: 'coop', coopResult: 'loss' }),
    play({ winnerIds: ['c'] }),
  ], players, { now: NOW });
  const t = r.find((x) => x.player.id === 't');
  assert.equal(t.plays, 3);
  assert.equal(t.wins, 0);
  assert.equal(t.coopPlays, 2);
  assert.equal(t.coopWins, 1);
  assert.equal(r[0].player.name, 'Charles');
});

test('classement : période (ce mois, cette année, toujours) et joueurs supprimés ignorés', () => {
  const plays = [
    play({ date: '2026-12-02', winnerIds: ['t'] }),
    play({ date: '2026-03-10', winnerIds: ['f'] }),
    play({ date: '2025-06-01', winnerIds: ['f'] }),
    play({ playerIds: ['t', 'fantome'], winnerIds: ['fantome'] }),
  ];
  assert.equal(computeRanking(plays, players, { period: 'month', now: NOW })[0].player.name, 'Theo');
  assert.equal(computeRanking(plays, players, { period: 'year', now: NOW }).find((x) => x.player.id === 'f').wins, 1);
  assert.equal(computeRanking(plays, players, { period: 'all', now: NOW }).find((x) => x.player.id === 'f').wins, 2);
  assert.ok(computeRanking(plays, players, { now: NOW }).every((x) => x.player), 'aucun joueur inconnu');
  assert.equal(inPeriod({ date: '2026-11-30' }, 'month', NOW), false);
});

test('historique d’un jeu', () => {
  const h = gameHistory([play({ date: '2026-11-02' }), play({ date: '2026-12-24' }), play({ gameId: 'autre' })], 'g1');
  assert.equal(h.count, 2);
  assert.equal(h.lastDate, '2026-12-24');
  assert.equal(gameHistory([], 'g1').lastDate, null);
});

test('dates lisibles en français', () => {
  assert.equal(todayISO(NOW), '2026-12-30');
  assert.equal(relativeDay('2026-12-30', NOW), 'aujourd’hui');
  assert.equal(relativeDay('2026-12-29', NOW), 'hier');
  assert.equal(relativeDay('2026-12-25', NOW), 'il y a 5 jours');
  assert.equal(relativeDay('2026-12-16', NOW), 'il y a 2 semaines');
  assert.equal(relativeDay('2026-09-30', NOW), 'il y a 3 mois');
  assert.equal(relativeDay('2024-12-01', NOW), 'il y a 2 ans');
  assert.equal(formatDate('2026-03-01'), '1er mars 2026');
  assert.equal(formatDate('2026-12-24'), '24 décembre 2026');
});
