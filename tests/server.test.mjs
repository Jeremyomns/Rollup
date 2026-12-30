/* =============================================================
   tests/server.test.mjs — Tests du serveur (API, fichiers, sauvegardes)
   Lancement : npm test   (ou node --test tests/server.test.mjs)
   ============================================================= */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let dataDir;
let db;
let server;
let base;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-test-'));
  db = openDatabase(dataDir);
  server = http.createServer(createApp({ db, staticDir: root, version: '9.9.9', log: () => {} }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const api = async (p, { method = 'GET', body, raw } = {}) => {
  const res = await fetch(base + p, {
    method,
    headers: body !== undefined || raw ? { 'Content-Type': 'application/json' } : {},
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* texte brut */ }
  return { status: res.status, json, text, headers: res.headers };
};

const game = (over = {}) => ({
  id: 'g-1', name: 'Les Cités de Sable', minPlayers: 2, maxPlayers: 4, duration: 90,
  category: 'strategie', complexity: 'expert', favorite: true, played: false, ...over,
});

test('santé et informations', async () => {
  const h = await api('/healthz');
  assert.equal(h.status, 200);
  assert.equal(h.text, 'ok\n');
  const info = await api('/api/info');
  assert.equal(info.status, 200);
  assert.equal(info.json.app, 'rollup');
  assert.equal(info.json.version, '9.9.9');
  assert.equal(info.json.storage, 'sqlite');
  assert.equal(info.json.games, 0);
  assert.equal(info.json.players, 0);
  assert.equal(info.json.plays, 0);
});

test('créer, lire, modifier et supprimer un jeu', async () => {
  const created = await api('/api/games/g-1', { method: 'PUT', body: game() });
  assert.equal(created.status, 200);
  assert.equal(created.json.name, 'Les Cités de Sable');
  const createdAt = created.json.createdAt;

  const list = await api('/api/games');
  assert.equal(list.json.length, 1);

  await new Promise((r) => setTimeout(r, 5));
  const updated = await api('/api/games/g-1', { method: 'PUT', body: game({ duration: 75, createdAt: '2000-01-01T00:00:00Z' }) });
  assert.equal(updated.json.duration, 75);
  assert.equal(updated.json.createdAt, createdAt, 'la date de création d’origine est conservée');

  const one = await api('/api/games/g-1');
  assert.equal(one.json.duration, 75);

  assert.equal((await api('/api/games/g-1', { method: 'DELETE' })).status, 204);
  assert.equal((await api('/api/games/g-1', { method: 'DELETE' })).status, 404);
  assert.equal((await api('/api/games')).json.length, 0);
});

test('les données sont normalisées par le serveur (même modèle que le navigateur)', async () => {
  const r = await api('/api/games/g-2', { method: 'PUT', body: game({ id: 'autre', category: 'inconnue', favorite: 'oui', duration: '45' }) });
  assert.equal(r.status, 200);
  assert.equal(r.json.id, 'g-2', 'l’identifiant de l’adresse fait foi');
  assert.equal(r.json.category, 'autres');
  assert.equal(r.json.favorite, true);
  assert.equal(r.json.duration, 45);
  const incoherent = await api('/api/games/g-3', { method: 'PUT', body: game({ minPlayers: 6, maxPlayers: 2 }) });
  assert.equal(incoherent.status, 400, 'max < min refusé, comme dans le formulaire');
  assert.ok(incoherent.json.fields.maxPlayers);
});

test('un jeu invalide est refusé avec un message clair', async () => {
  const r = await api('/api/games/x', { method: 'PUT', body: game({ name: '   ' }) });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /nom/i);
  assert.ok(r.json.fields.name);
  const bad = await api('/api/games/x', { method: 'PUT', raw: '{pas du json' });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /JSON/);
});

test('remplacer toute la bibliothèque, avec sauvegarde juste avant', async () => {
  assert.ok((await api('/api/info')).json.games > 0, 'la base contient déjà un jeu');
  const list = [game({ id: 'a', name: 'A' }), game({ id: 'b', name: 'B' }), { name: '' }, game({ id: 'a', name: 'A bis' })];
  const r = await api('/api/games', { method: 'PUT', body: { games: list } });
  assert.equal(r.status, 200);
  assert.equal(r.json.count, 2, 'jeux sans nom et doublons d’identifiant ignorés');

  const dir = path.join(dataDir, 'backups', 'avant-remplacement');
  assert.ok(fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.db')), 'sauvegarde avant remplacement');

  const empty = await api('/api/games', { method: 'PUT', body: { games: [] } });
  assert.equal(empty.json.count, 0);
  assert.equal((await api('/api/info')).json.games, 0);
  assert.equal((await api('/api/games', { method: 'PUT', body: { nope: 1 } })).status, 400);
});

test('une sauvegarde est une vraie base SQLite relisible', async () => {
  await api('/api/games/s-1', { method: 'PUT', body: game({ id: 's-1', name: 'Sauvé' }) });
  const r = await api('/api/backups', { method: 'POST' });
  assert.equal(r.status, 201);
  const file = path.join(dataDir, 'backups', 'manuelle', r.json.file);
  const restoredDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-restore-'));
  fs.copyFileSync(file, path.join(restoredDir, 'rollup.db'));
  const restored = openDatabase(restoredDir);
  assert.ok(restored.list('games').some((g) => g.name === 'Sauvé'));
  restored.close();
  assert.ok((await api('/api/info')).json.lastBackup);
});

test('métadonnées', async () => {
  assert.equal((await api('/api/meta/seeded', { method: 'PUT', body: { value: true } })).status, 200);
  assert.deepEqual((await api('/api/meta')).json, { seeded: true });
  assert.equal((await api('/api/meta/../../x', { method: 'PUT', body: { value: 1 } })).status, 404);
  assert.equal((await api('/api/meta/a%20b', { method: 'PUT', body: { value: 1 } })).status, 400);
});

test('requête trop volumineuse refusée', async () => {
  const huge = 'x'.repeat(17 * 1024 * 1024);
  const r = await api('/api/games/big', { method: 'PUT', raw: JSON.stringify(game({ description: huge })) }).catch((e) => ({ status: 'coupé', e }));
  assert.ok(r.status === 413 || r.status === 'coupé', `statut ${r.status}`);
  assert.equal((await api('/api/games/big')).status, 404);
});

test('les fichiers de l’interface sont servis avec les bons en-têtes', async () => {
  const home = await api('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /<title>Rollup/);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');

  const js = await api('/js/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal(js.headers.get('cache-control'), 'no-cache');

  const svg = await api('/assets/favicon.svg');
  assert.match(svg.headers.get('cache-control'), /max-age/);

  const etag = js.headers.get('etag');
  const again = await fetch(`${base}/js/app.js`, { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
});

test('le code du serveur et les données ne sont jamais servis', async () => {
  for (const p of ['/server/db.js', '/package.json', '/data/rollup.db', '/js/%2e%2e/server/db.js',
    '/css/..%2f..%2fpackage.json', '/js/../package.json', '/.git/config']) {
    const r = await api(p);
    assert.equal(r.status, 404, `${p} → ${r.status}`);
  }
  assert.equal((await api('/api/inconnu')).status, 404);
  assert.equal((await api('/api/inconnu/1', { method: 'PUT', body: {} })).status, 404);
  assert.equal((await api('/api/__proto__')).status, 404);
  assert.equal((await api('/api/games', { method: 'DELETE' })).status, 405);
});

test('joueurs : création, nom unique (409), renommage', async () => {
  const a = await api('/api/players/p-theo', { method: 'PUT', body: { name: '  Theo ' } });
  assert.equal(a.status, 200);
  assert.equal(a.json.name, 'Theo');
  assert.equal((await api('/api/players/p-fabio', { method: 'PUT', body: { name: 'Fabio' } })).status, 200);
  const dup = await api('/api/players/p-autre', { method: 'PUT', body: { name: 'theo' } });
  assert.equal(dup.status, 409);
  assert.match(dup.json.error, /existe déjà/);
  const renamed = await api('/api/players/p-theo', { method: 'PUT', body: { name: 'Théo' } });
  assert.equal(renamed.json.name, 'Théo');
  assert.equal(renamed.json.createdAt, a.json.createdAt);
  assert.equal((await api('/api/players/p-x', { method: 'PUT', body: { name: '' } })).status, 400);
  assert.equal((await api('/api/players')).json.length, 2);
});

test('parties : création, validation, et joueur protégé tant qu’il a des parties', async () => {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const ok = await api('/api/plays/j-1', {
    method: 'PUT',
    body: { gameId: 'g-x', gameName: 'Les Cités de Sable', date: iso, playerIds: ['p-theo', 'p-fabio'], winnerIds: ['p-fabio'], scores: { 'p-theo': 87, 'p-fabio': '112' } },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.winnerIds, ['p-fabio']);
  assert.equal(ok.json.scores['p-fabio'], 112);

  const future = await api('/api/plays/j-2', { method: 'PUT', body: { gameId: 'g', date: '2999-01-01' } });
  assert.equal(future.status, 400);
  assert.match(future.json.error, /futur/);
  const intrus = await api('/api/plays/j-3', { method: 'PUT', body: { gameId: 'g', date: iso, playerIds: ['p-theo'], winnerIds: ['p-fabio'] } });
  assert.equal(intrus.status, 400);
  assert.equal((await api('/api/plays/j-4', { method: 'PUT', body: { date: iso } })).status, 400, 'jeu obligatoire');

  const refus = await api('/api/players/p-fabio', { method: 'DELETE' });
  assert.equal(refus.status, 409);
  assert.match(refus.json.error, /1 partie/);

  assert.equal((await api('/api/plays/j-1', { method: 'DELETE' })).status, 204);
  assert.equal((await api('/api/players/p-fabio', { method: 'DELETE' })).status, 204, 'plus de partie : suppression permise');
});

test('restauration complète : jeux, joueurs et parties d’un bloc, avec sauvegarde avant', async () => {
  const before = fs.readdirSync(path.join(dataDir, 'backups', 'avant-remplacement')).length;
  const r = await api('/api/library', {
    method: 'PUT',
    body: {
      games: [game({ id: 'r-1', name: 'Restauré' }), { name: '' }],
      players: [{ id: 'p1', name: 'Léa' }, { id: 'p2', name: '' }],
      plays: [{ id: 'j1', gameId: 'r-1', gameName: 'Restauré', date: '2026-01-02', playerIds: ['p1'] }, { id: 'j2' }],
    },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { games: 1, players: 1, plays: 1 });
  assert.equal(fs.readdirSync(path.join(dataDir, 'backups', 'avant-remplacement')).length, before + 1);
  assert.equal((await api('/api/players')).json[0].name, 'Léa');
  assert.equal((await api('/api/library', { method: 'PUT', body: { players: [] } })).status, 400);
  assert.equal((await api('/api/library')).status, 405);
});

test('révision : avance à chaque écriture, renvoyée par les écritures, stable sinon', async () => {
  const r0 = (await api('/api/revision')).json.revision;
  assert.equal((await api('/api/revision')).json.revision, r0, 'une lecture ne change rien');
  await api('/api/games');
  assert.equal((await api('/api/revision')).json.revision, r0);

  const put = await api('/api/games/rev-1', { method: 'PUT', body: game({ id: 'rev-1', name: 'Révision' }) });
  assert.equal(Number(put.headers.get('x-rollup-revision')), r0 + 1, 'l’écriture annonce la nouvelle révision');
  const del = await api('/api/games/rev-1', { method: 'DELETE' });
  assert.equal(del.status, 204);
  assert.equal(Number(del.headers.get('x-rollup-revision')), r0 + 2);
  await api('/api/meta/seeded', { method: 'PUT', body: { value: true } });
  assert.equal((await api('/api/revision')).json.revision, r0 + 3);
  assert.equal((await api('/api/games/absent', { method: 'DELETE' })).status, 404);
  assert.equal((await api('/api/revision')).json.revision, r0 + 3, 'un refus ne change pas la révision');
  assert.equal((await api('/api/info')).json.revision, r0 + 3);
});

test('compression : gzip quand le navigateur l’accepte, au-delà de 1 Ko', async () => {
  const raw = (url, enc) => new Promise((resolve, reject) => {
    http.get(base + url, { headers: enc ? { 'Accept-Encoding': enc } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  const zlib = await import('node:zlib');

  const css = await raw('/css/styles.css', 'gzip, deflate, br');
  assert.equal(css.res.headers['content-encoding'], 'gzip');
  assert.match(css.res.headers.vary, /Accept-Encoding/);
  const plain = fs.readFileSync(path.join(root, 'css/styles.css'));
  assert.ok(css.body.length < plain.length / 2, `compressé ${css.body.length} < ${plain.length}`);
  assert.deepEqual(zlib.gunzipSync(css.body), plain);

  const sans = await raw('/css/styles.css');
  assert.equal(sans.res.headers['content-encoding'], undefined);
  assert.equal(sans.body.length, plain.length);

  const png = await raw('/assets/icon-180.png', 'gzip');
  assert.equal(png.res.headers['content-encoding'], undefined, 'une image PNG n’est pas recompressée');
  assert.equal(png.res.headers['content-type'], 'image/png');

  const rev = await raw('/api/revision', 'gzip');
  assert.equal(rev.res.headers['content-encoding'], undefined, 'trop petit pour être compressé');

  for (let i = 0; i < 20; i += 1) await api(`/api/games/z-${i}`, { method: 'PUT', body: game({ id: `z-${i}`, name: `Jeu ${i}` }) });
  const list = await raw('/api/games', 'gzip');
  assert.equal(list.res.headers['content-encoding'], 'gzip');
  assert.ok(JSON.parse(zlib.gunzipSync(list.body)).length >= 20);
});
