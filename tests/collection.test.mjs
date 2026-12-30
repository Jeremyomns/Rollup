/* =============================================================
   tests/collection.test.mjs — 0.4.0 : couvertures en fichiers,
   migration des anciennes données, jeux de démo, import BoardGameGeek
   Lancement : npm test
   ============================================================= */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';
import { parseBGGExport, mergeBGG, weightToComplexity } from '../js/bgg.js';
import { toCSV, parseImport } from '../js/io.js';
import { normalizeGame, validateGame, parseBggId } from '../js/model.js';
import { SEED_GAMES } from '../js/seed.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const closers = [];
after(() => {
  for (const close of closers) close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

/* ---------- Images de test : un vrai PNG et un vrai JPEG ---------- */
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function png(r, g, b) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat([0, 1].map(() => Buffer.from([0, r, g, b, r, g, b])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const dataUrl = (buf, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`;
const RED = png(255, 0, 0);
const BLUE = png(0, 0, 255);

async function start(dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-col-'))) {
  if (!dirs.includes(dataDir)) dirs.push(dataDir);
  const db = openDatabase(dataDir);
  const server = http.createServer(createApp({ db, staticDir: root, version: '0.4.0-test', log: () => {} }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let closed = false;
  const stop = () => { if (!closed) { closed = true; server.close(); db.close(); } };
  closers.push(stop);
  const api = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch { /* binaire ou texte */ }
    return { status: res.status, json, buf, headers: res.headers };
  };
  return { db, base, api, stop, dataDir };
}

const game = (over = {}) => ({
  id: 'g-1', name: 'Azul', minPlayers: 2, maxPlayers: 4, duration: 40,
  category: 'reflexion', complexity: 'facile', ...over,
});

/* =============================================================
   Couvertures
   ============================================================= */

test('une couverture importée devient un fichier, servie avec un cache long', async () => {
  const { api, dataDir } = await start();
  const put = await api('/api/games/g-1', { method: 'PUT', body: game({ image: dataUrl(RED) }) });
  assert.equal(put.status, 200);
  assert.match(put.json.image, /^covers\/[a-f0-9]{32}\.png$/);

  // La base ne contient plus que le chemin : la liste est légère.
  const list = await api('/api/games');
  assert.equal(list.json[0].image, put.json.image);
  assert.ok(list.buf.length < 1000, `liste de ${list.buf.length} octets`);

  // Le fichier est sur le disque et servi tel quel.
  const name = put.json.image.slice('covers/'.length);
  assert.ok(fs.existsSync(path.join(dataDir, 'covers', name)));
  const img = await api(`/${put.json.image}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('cache-control'), /immutable/);
  assert.ok(img.buf.equals(RED));

  // Revalidation : 304 sans corps.
  const again = await api(`/${put.json.image}`, { headers: { 'If-None-Match': img.headers.get('etag') } });
  assert.equal(again.status, 304);
});

test('une même image n’est stockée qu’une fois', async () => {
  const { api, dataDir } = await start();
  const a = await api('/api/games/a', { method: 'PUT', body: game({ id: 'a', name: 'A', image: dataUrl(BLUE) }) });
  const b = await api('/api/games/b', { method: 'PUT', body: game({ id: 'b', name: 'B', image: dataUrl(BLUE) }) });
  assert.equal(a.json.image, b.json.image);
  assert.equal(fs.readdirSync(path.join(dataDir, 'covers')).length, 1);
});

test('SVG, contenu qui ne correspond pas au format annoncé, et URL : restent tels quels', async () => {
  const { api } = await start();
  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;
  const fake = dataUrl(Buffer.from('pas une image du tout'), 'image/jpeg');
  const url = 'https://exemple.fr/azul.jpg';
  for (const [id, image] of [['s', svg], ['f', fake], ['u', url]]) {
    const r = await api(`/api/games/${id}`, { method: 'PUT', body: game({ id, name: id, image }) });
    assert.equal(r.status, 200);
    assert.equal(r.json.image, image, id);
  }
});

test('les adresses de couverture invalides ne servent rien d’autre', async () => {
  const { api } = await start();
  for (const p of ['/covers/rollup.db', '/covers/../rollup.db', '/covers/%2e%2e%2frollup.db',
    '/covers/0123456789abcdef0123456789abcdef.svg', '/covers/0123456789abcdef0123456789abcdef.png']) {
    const r = await api(p);
    assert.equal(r.status, 404, p);
  }
});

test('import en bloc et restauration : les couvertures sont aussi rangées en fichiers', async () => {
  const { api } = await start();
  const bulk = await api('/api/games', { method: 'PUT', body: { games: [game({ image: dataUrl(RED) })] } });
  assert.equal(bulk.status, 200);
  assert.match((await api('/api/games')).json[0].image, /^covers\//);

  const lib = await api('/api/library', {
    method: 'PUT',
    body: { games: [game({ id: 'z', name: 'Z', image: dataUrl(BLUE) })], players: [], plays: [] },
  });
  assert.equal(lib.status, 200);
  assert.match((await api('/api/games/z')).json.image, /^covers\//);
});

test('un lien absolu vers une couverture de ce NAS (CSV réimporté) redevient un chemin', async () => {
  const { api, base } = await start();
  const first = await api('/api/games/a', { method: 'PUT', body: game({ id: 'a', image: dataUrl(RED) }) });
  const absolute = `${base}/${first.json.image}`;
  const again = await api('/api/games/b', { method: 'PUT', body: game({ id: 'b', name: 'B', image: absolute }) });
  assert.equal(again.json.image, first.json.image);
  // Un lien vers une couverture inconnue reste un lien.
  const unknown = 'http://autre-nas:8085/covers/0123456789abcdef0123456789abcdef.png';
  const c = await api('/api/games/c', { method: 'PUT', body: game({ id: 'c', name: 'C', image: unknown }) });
  assert.equal(c.json.image, unknown);
});

test('les sauvegardes emportent les couvertures', async () => {
  const { api, dataDir } = await start();
  const put = await api('/api/games/g-1', { method: 'PUT', body: game({ image: dataUrl(RED) }) });
  const res = await api('/api/backups', { method: 'POST' });
  assert.equal(res.status, 201);
  const name = put.json.image.slice('covers/'.length);
  assert.ok(fs.existsSync(path.join(dataDir, 'backups', 'covers', name)));
});

/* =============================================================
   Migration d'une base 0.3 (couvertures en data URL, démo non marquée)
   ============================================================= */

function legacyDatabase(dataDir, games) {
  const db = new DatabaseSync(path.join(dataDir, 'rollup.db'));
  db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);');
  const ins = db.prepare('INSERT INTO games VALUES (?, ?, ?, ?)');
  for (const g of games) ins.run(g.id, JSON.stringify(g), g.createdAt, g.updatedAt);
  db.close();
}

test('migration 0.3 → 0.4 : couvertures sorties de la base, démo marquée, dates intactes', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-mig-'));
  const old = '2025-03-01T10:00:00.000Z';
  const seedName = SEED_GAMES[0].name;
  legacyDatabase(dataDir, [
    { ...normalizeGame(game({ id: 'mine', name: 'Azul', image: dataUrl(RED) })), createdAt: old, updatedAt: old },
    { ...normalizeGame({ ...SEED_GAMES[0], id: 'demo', demo: false }), createdAt: old, updatedAt: old },
  ]);
  const before = fs.statSync(path.join(dataDir, 'rollup.db')).size;

  const { db, api } = await start(dataDir);
  assert.deepEqual({ covers: db.startup.migratedCovers, demo: db.startup.markedDemo }, { covers: 1, demo: 1 });

  // La base d'avant la migration est gardée telle quelle : revenir à la 0.3 reste possible.
  assert.match(db.startup.preMigrationBackup, /backups\/avant-remplacement\/rollup-.*\.db$/);
  const snapshot = new DatabaseSync(db.startup.preMigrationBackup, { readOnly: true });
  const kept = JSON.parse(snapshot.prepare("SELECT data FROM games WHERE id = 'mine'").get().data);
  snapshot.close();
  assert.ok(kept.image.startsWith('data:image/png;base64,'));

  const mine = (await api('/api/games/mine')).json;
  assert.match(mine.image, /^covers\/[a-f0-9]{32}\.png$/);
  assert.equal(mine.updatedAt, old);
  assert.equal(mine.demo, false);
  assert.ok((await api(`/${mine.image}`)).buf.equals(RED));

  const demo = (await api('/api/games/demo')).json;
  assert.equal(demo.name, seedName);
  assert.equal(demo.demo, true);
  assert.equal(demo.updatedAt, old);
  assert.ok(before > 0);
  // Le drapeau interne de migration n'apparaît pas dans les métadonnées publiques.
  assert.equal((await api('/api/meta')).json._demoMarked, undefined);
});

test('la marque démo n’est posée qu’une fois : un redémarrage ne la remet pas', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-once-'));
  const first = await start(dataDir);
  // Un jeu au nom d'un jeu de démo, créé APRÈS la migration : il reste un jeu normal.
  await first.api('/api/games/x', { method: 'PUT', body: { ...SEED_GAMES[1], id: 'x', demo: false } });
  first.stop();
  const second = await start(dataDir);
  assert.equal(second.db.startup.markedDemo, 0);
  assert.equal(second.db.startup.preMigrationBackup, null, 'rien à migrer : pas de copie inutile');
  assert.equal((await second.api('/api/games/x')).json.demo, false);
});

test('démarrage : couverture manquante recopiée depuis les sauvegardes, inutilisée rangée', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-heal-'));
  const first = await start(dataDir);
  const kept = (await first.api('/api/games/a', { method: 'PUT', body: game({ id: 'a', image: dataUrl(RED) }) })).json.image;
  const dropped = (await first.api('/api/games/b', { method: 'PUT', body: game({ id: 'b', name: 'B', image: dataUrl(BLUE) }) })).json.image;
  await first.api('/api/backups', { method: 'POST' });
  await first.api('/api/games/b', { method: 'DELETE' });
  first.stop();

  // On simule une couverture perdue (base restaurée à la main sans le dossier covers).
  const coversDir = path.join(dataDir, 'covers');
  fs.rmSync(path.join(coversDir, kept.slice(7)));

  const second = await start(dataDir);
  assert.equal(second.db.startup.healedCovers, 1);
  assert.equal(second.db.startup.prunedCovers, 1);
  assert.ok(fs.existsSync(path.join(coversDir, kept.slice(7))), 'couverture utilisée recopiée');
  assert.ok(!fs.existsSync(path.join(coversDir, dropped.slice(7))), 'couverture inutilisée rangée');
  assert.ok(fs.existsSync(path.join(dataDir, 'backups', 'covers', dropped.slice(7))), 'sa copie reste dans backups');
});

test('une couverture sans copie de sauvegarde n’est jamais supprimée', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-keep-'));
  const first = await start(dataDir);
  const img = (await first.api('/api/games/a', { method: 'PUT', body: game({ id: 'a', image: dataUrl(BLUE) }) })).json.image;
  await first.api('/api/games/a', { method: 'DELETE' });
  first.stop();
  const second = await start(dataDir);
  assert.equal(second.db.startup.prunedCovers, 0);
  assert.ok(fs.existsSync(path.join(dataDir, 'covers', img.slice(7))));
});

/* =============================================================
   Modèle : champs facultatifs
   ============================================================= */

test('identifiant BGG : numéro ou lien de fiche', () => {
  assert.equal(parseBggId('13'), '13');
  assert.equal(parseBggId('https://boardgamegeek.com/boardgame/266192/wingspan'), '266192');
  assert.equal(parseBggId('https://boardgamegeek.com/boardgame/13/catan-2015-edition'), '13');
  assert.equal(parseBggId('https://boardgamegeek.com/boardgameexpansion/325/catan-seafarers'), '325');
  assert.equal(parseBggId('catan'), '');
  assert.ok(validateGame(game({ bggId: 'pas un lien' })).bggId);
  assert.ok(validateGame(game({ year: '19' })).year);
  assert.deepEqual(validateGame(game({ bggId: '', year: '' })), {});
  assert.deepEqual(validateGame(game({ image: 'covers/0123456789abcdef0123456789abcdef.jpg' })), {});
});

test('CSV : année et lien BGG font l’aller-retour, couvertures en lien complet', () => {
  const g = normalizeGame(game({ year: 2017, bggId: '230802', image: 'covers/0123456789abcdef0123456789abcdef.jpg' }));
  const csv = toCSV([g], ',', 'http://nas.local:8085/');
  assert.match(csv, /http:\/\/nas\.local:8085\/covers\/0123456789abcdef0123456789abcdef\.jpg/);
  const [back] = parseImport(csv, 'rollup.csv');
  const n = normalizeGame(back);
  assert.equal(n.year, 2017);
  assert.equal(n.bggId, '230802');
});

/* =============================================================
   Import BoardGameGeek
   ============================================================= */

// Extrait au format de l'export « Download › owned » de BGG (colonnes en minuscules).
const BGG_CSV = [
  'objectname,objectid,rating,numplays,weight,own,fortrade,want,wanttobuy,wanttoplay,prevowned,preordered,wishlist,wishlistpriority,comment,avgweight,rank,minplayers,maxplayers,playingtime,maxplaytime,minplaytime,yearpublished,itemtype',
  'Les Aventuriers du Rail,9209,8,14,0,1,0,0,0,0,0,0,0,,"Le préféré de la famille, à 4",1.83,180,2,5,60,60,30,2004,standalone',
  'Terraforming Mars,167791,9,3,0,1,0,0,0,0,0,0,0,,,3.26,7,1,5,120,120,120,2016,standalone',
  'Azul,230802,7,0,0,1,0,0,0,0,0,0,0,,,1.76,60,2,4,45,45,30,2017,standalone',
  'Terraforming Mars: Prelude,247030,0,0,0,1,0,0,0,0,0,0,0,,,2.6,0,1,5,0,0,0,2018,expansion',
  'Brass: Birmingham,224517,0,0,0,0,0,0,0,0,0,0,1,2,,3.86,1,2,4,120,120,60,2018,standalone',
  'Azul,230802,7,0,0,1,0,0,0,0,0,0,0,,,1.76,60,2,4,45,45,30,2017,standalone',
].join('\n');

test('BGG : l’export est reconnu, jeux possédés seulement, sans extensions ni doublons', () => {
  const r = parseBGGExport(BGG_CSV);
  assert.ok(r);
  assert.deepEqual(r.games.map((g) => g.name), ['Les Aventuriers du Rail', 'Terraforming Mars', 'Azul']);
  assert.deepEqual(r.skipped, { expansions: 1, notOwned: 1 });
  const [ticket, mars] = r.games;
  assert.deepEqual(
    { id: ticket.bggId, min: ticket.minPlayers, max: ticket.maxPlayers, d: ticket.duration, y: ticket.year, c: ticket.complexity, p: ticket.played },
    { id: '9209', min: 2, max: 5, d: 60, y: 2004, c: 'facile', p: true },
  );
  assert.equal(ticket.description, 'Le préféré de la famille, à 4');
  assert.equal(mars.complexity, 'expert');
  assert.equal(r.games[2].played, false);
});

test('BGG : un CSV ordinaire n’est pas pris pour un export BGG', () => {
  assert.equal(parseBGGExport('nom,joueurs min\nAzul,2'), null);
  assert.equal(parseBGGExport(''), null);
});

test('BGG : poids → complexité', () => {
  assert.equal(weightToComplexity(1.3), 'facile');
  assert.equal(weightToComplexity(2.3), 'intermediaire');
  assert.equal(weightToComplexity(3.9), 'expert');
  assert.equal(weightToComplexity(0), 'intermediaire');
});

test('BGG : fusion sans rien écraser (même nom ou même identifiant)', () => {
  const existing = [
    normalizeGame({ id: 'mine', name: 'AZUL', category: 'reflexion', complexity: 'intermediaire', duration: 35, description: 'Mes notes' }),
    normalizeGame({ id: 'linked', name: 'TM (ma boîte)', bggId: '167791', category: 'strategie', year: 2016, played: true }),
  ];
  const { games } = parseBGGExport(BGG_CSV);
  const r = mergeBGG(existing, games);
  assert.deepEqual({ added: r.added, completed: r.completed, unchanged: r.unchanged }, { added: 1, completed: 1, unchanged: 1 });
  const azul = r.games.find((g) => g.id === 'mine');
  assert.equal(azul.name, 'AZUL');
  assert.equal(azul.duration, 35);
  assert.equal(azul.complexity, 'intermediaire');
  assert.equal(azul.description, 'Mes notes');
  assert.equal(azul.bggId, '230802');
  assert.equal(azul.year, 2017);
  const tm = r.games.find((g) => g.id === 'linked');
  assert.equal(tm.name, 'TM (ma boîte)');
  assert.ok(r.games.some((g) => g.name === 'Les Aventuriers du Rail' && !g.id));
  // Réimporter le même fichier ne change plus rien.
  const again = mergeBGG(r.games.map(normalizeGame), games);
  assert.equal(again.added, 0);
  assert.equal(again.completed, 0);
});

test('BGG : séparateur point-virgule et BOM d’Excel acceptés', () => {
  const csv = `\ufeff${BGG_CSV.split('\n').map((l) => l.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ';')).join('\r\n')}`;
  const r = parseBGGExport(csv);
  assert.equal(r.games.length, 3);
  assert.equal(r.games[0].description, 'Le préféré de la famille, à 4');
});

/* =============================================================
   Jeux de démo
   ============================================================= */

test('les jeux de démo sont marqués et ont tous des noms inventés distincts', () => {
  assert.ok(SEED_GAMES.length >= 10);
  assert.ok(SEED_GAMES.every((g) => g.demo === true));
  assert.equal(new Set(SEED_GAMES.map((g) => g.name.toLowerCase())).size, SEED_GAMES.length);
  assert.ok(SEED_GAMES.every((g) => normalizeGame(g).demo === true));
});
