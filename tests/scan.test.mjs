/* =============================================================
   tests/scan.test.mjs — 0.6.0 : scan de la boîte par l'IA
   Un faux serveur imite l'API Messages d'Anthropic : on vérifie ce
   que Rollup envoie, et ce qu'il fait de chaque réponse possible.
   Lancement : npm test
   ============================================================= */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createScanner, readToolAnswer, TOOL, DEFAULT_MODEL } from '../server/scan.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cleanups = [];
after(() => { for (const c of cleanups.reverse()) c(); });

const KEY = 'sk-ant-test-0000';
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64')}`;

const GOOD = {
  reconnu: true,
  propositions: [{
    nom: 'Les Aventuriers du Rail', annee: 2004, joueurs_min: 2, joueurs_max: 5, duree_minutes: 60,
    categorie: 'familial', complexite: 'facile', confiance: 'haute', chiffres_surs: true,
    description: 'Des trains et des cartes pour relier les villes d’Amérique du Nord.',
  }],
};

/** Faux serveur Anthropic : `reply(req, body)` décide de la réponse ; les requêtes sont gardées. */
async function fakeAnthropic(reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    seen.push({ url: req.url, headers: req.headers, body });
    const { status = 200, json, hang } = await reply(req, body);
    if (hang) return; // ne répond jamais (délai dépassé)
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(json));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => server.closeAllConnections?.() ?? server.close());
  cleanups.push(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

const toolReply = (input) => ({ json: {
  id: 'msg_test', type: 'message', role: 'assistant', model: DEFAULT_MODEL, stop_reason: 'tool_use',
  content: [{ type: 'tool_use', id: 'toolu_1', name: 'fiche_jeu', input }],
} });

async function startRollup(scanner) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-scan-'));
  const db = openDatabase(dir);
  const server = http.createServer(createApp({ db, staticDir: root, version: '0.6.0-test', log: () => {}, scanner }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (p, body) => {
    const res = await fetch(base + p, body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, json: JSON.parse(text), text };
  };
  return { api };
}

test('sans clé : scan désactivé, annoncé par /api/info, refusé proprement', async () => {
  const { api } = await startRollup(createScanner({ apiKey: '' }));
  assert.deepEqual((await api('/api/info')).json.scan, { enabled: false, model: null });
  const r = await api('/api/scan', { image: JPEG });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /ANTHROPIC_API_KEY/);
});

test('scan : requête conforme à l’API Anthropic, fiche renvoyée, clé jamais divulguée', async () => {
  const fake = await fakeAnthropic(() => toolReply(GOOD));
  const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: fake.url }));
  const info = await api('/api/info');
  assert.deepEqual(info.json.scan, { enabled: true, model: DEFAULT_MODEL });
  assert.doesNotMatch(info.text, /sk-ant/);

  const r = await api('/api/scan', { image: JPEG });
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /sk-ant/);
  assert.equal(r.json.found, true);
  assert.deepEqual(r.json.candidates[0], {
    name: 'Les Aventuriers du Rail', year: 2004, minPlayers: 2, maxPlayers: 5, duration: 60,
    category: 'familial', complexity: 'facile',
    description: 'Des trains et des cartes pour relier les villes d’Amérique du Nord.',
    confidence: 'haute', verify: false,
  });

  const [call] = fake.seen;
  assert.equal(call.url, '/v1/messages');
  assert.equal(call.headers['x-api-key'], KEY);
  assert.equal(call.headers['anthropic-version'], '2023-06-01');
  assert.equal(call.body.model, DEFAULT_MODEL);
  assert.deepEqual(call.body.tool_choice, { type: 'tool', name: 'fiche_jeu' });
  assert.equal(call.body.tools[0].name, TOOL.name);
  const [image, question] = call.body.messages[0].content;
  assert.deepEqual(image.source, { type: 'base64', media_type: 'image/jpeg', data: JPEG.split(',')[1] });
  assert.equal(question.type, 'text');
  assert.ok(call.body.max_tokens >= 512);
});

test('réponse de l’IA : valeurs hors cadre ramenées dans les règles de Rollup', () => {
  const r = readToolAnswer({
    reconnu: true,
    propositions: [
      { nom: '  Skull  ', annee: 0, joueurs_min: 3, joueurs_max: 2, duree_minutes: -5, categorie: 'bluff', complexite: 'très dur', confiance: 'bof', description: 'x'.repeat(900) },
      { nom: '', joueurs_min: 2, joueurs_max: 4, duree_minutes: 30, categorie: 'cartes', complexite: 'facile', confiance: 'moyenne' },
      { nom: 'A' }, { nom: 'B' }, { nom: 'C' },
    ],
  });
  assert.equal(r.found, true);
  assert.equal(r.candidates.length, 2, '3 propositions au plus, sans nom : ignorée');
  const [skull] = r.candidates;
  assert.equal(skull.name, 'Skull');
  assert.equal(skull.year, null);
  assert.ok(skull.maxPlayers >= skull.minPlayers);
  assert.ok(skull.duration > 0);
  assert.equal(skull.category, 'autres');
  assert.equal(skull.complexity, 'intermediaire');
  assert.equal(skull.confidence, 'faible');
  assert.equal(skull.verify, true, 'sans « chiffres_surs », les chiffres sont à vérifier');
  assert.ok(skull.description.length <= 400);
});

test('jeu non reconnu : raison renvoyée, aucune proposition', async () => {
  const fake = await fakeAnthropic(() => toolReply({ reconnu: false, raison: 'La photo montre une tasse, pas un jeu.', propositions: [] }));
  const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: fake.url }));
  const r = await api('/api/scan', { image: JPEG });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.candidates, []);
  assert.equal(r.json.found, false);
  assert.match(r.json.reason, /tasse/);
});

test('photo refusée avant tout appel à l’IA : mauvais format, trop lourde', async () => {
  const fake = await fakeAnthropic(() => toolReply(GOOD));
  const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: fake.url }));
  for (const image of ['', 'https://exemple.fr/boite.jpg', `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`]) {
    assert.equal((await api('/api/scan', { image })).status, 400, image.slice(0, 30));
  }
  const big = `data:image/jpeg;base64,${Buffer.alloc(6 * 1024 * 1024, 1).toString('base64')}`;
  assert.equal((await api('/api/scan', { image: big })).status, 413);
  assert.equal(fake.seen.length, 0);
});

test('erreurs d’Anthropic traduites en messages clairs', async () => {
  const cases = [
    [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 502, /Clé d’API refusée/],
    [429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 503, /réessaie dans une minute/],
    [529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 503, /surchargée/],
    [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, 502, /credit balance is too low/],
  ];
  for (const [status, json, expected, pattern] of cases) {
    const fake = await fakeAnthropic(() => ({ status, json }));
    const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: fake.url }));
    const r = await api('/api/scan', { image: JPEG });
    assert.equal(r.status, expected, `Anthropic ${status}`);
    assert.match(r.json.error, pattern);
  }
  // Réponse sans l'outil attendu.
  const odd = await fakeAnthropic(() => ({ json: { content: [{ type: 'text', text: 'Bonjour' }] } }));
  const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: odd.url }));
  const r = await api('/api/scan', { image: JPEG });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /inattendue/);
});

test('IA injoignable ou trop lente : 502 et 504', async () => {
  const closed = createScanner({ apiKey: KEY, baseUrl: 'http://127.0.0.1:9' });
  await assert.rejects(closed.scan(JPEG), (e) => e.status === 502 && /connexion à Internet/.test(e.message));
  const slow = await fakeAnthropic(() => ({ hang: true }));
  const lazy = createScanner({ apiKey: KEY, baseUrl: slow.url, timeoutMs: 200 });
  await assert.rejects(lazy.scan(JPEG), (e) => e.status === 504);
});

test('limite par heure : Rollup n’a pas de mot de passe, les scans sont comptés', async () => {
  let t = 0;
  const fake = await fakeAnthropic(() => toolReply(GOOD));
  const s = createScanner({ apiKey: KEY, baseUrl: fake.url, perHour: 2, now: () => t });
  await s.scan(JPEG);
  await s.scan(JPEG);
  await assert.rejects(s.scan(JPEG), (e) => e.status === 429 && /2 scans par heure/.test(e.message));
  t += 3_600_001; // une heure plus tard
  assert.equal((await s.scan(JPEG)).found, true);
  assert.equal(fake.seen.length, 3, 'le scan refusé n’a pas été envoyé');
});

test('vérifier la clé : requête minuscule, réponse « ok »', async () => {
  const fake = await fakeAnthropic(() => ({ json: { content: [{ type: 'text', text: 'ok' }] } }));
  const { api } = await startRollup(createScanner({ apiKey: KEY, baseUrl: fake.url }));
  const r = await api('/api/scan/check', {});
  assert.deepEqual(r.json, { ok: true, model: DEFAULT_MODEL });
  assert.equal(fake.seen[0].body.max_tokens, 5);
  assert.equal(fake.seen[0].body.tools, undefined);
});
