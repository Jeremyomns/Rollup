/* =============================================================
   tests/e2e/scenarios.mjs — Scénarios de bout en bout dans Chrome
   Plusieurs « appareils » (contextes Chrome isolés, chacun avec son
   LocalStorage) partagent la bibliothèque d'un vrai serveur Rollup.

   Lancement : npm ci && npm run test:e2e
   Chrome : celui du système (CHROME_PATH pour en choisir un autre).
   Les dépendances (puppeteer-core, axe-core) ne servent qu'aux tests :
   elles n'entrent jamais dans l'image Docker.
   ============================================================= */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-e2e-'));
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const CHROME = process.env.CHROME_PATH || [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('Chrome introuvable : indique son chemin dans CHROME_PATH.');
  process.exit(1);
}
const servers = [];
function startServer(port, dataDir, extraEnv = {}) {
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, HOST: '127.0.0.1', ...extraEnv };
  if (!('ANTHROPIC_API_KEY' in extraEnv)) delete env.ANTHROPIC_API_KEY; // scan désactivé sauf demande
  const p = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(p);
  return new Promise((resolve, reject) => {
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (out.includes('est prête')) resolve(p); });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (c) => reject(new Error(`serveur arrêté (${c}) : ${out}`)));
  });
}
const stop = (p) => new Promise((r) => { p.removeAllListeners('exit'); p.on('exit', r); p.kill('SIGTERM'); });

let ok = 0; const fails = [];
async function test(name, fn) {
  try { await fn(); ok += 1; console.log(`  ✓ ${name}`); }
  catch (e) { fails.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const d of [`${TMP}/a`, `${TMP}/b`]) fs.rmSync(d, { recursive: true, force: true });
let srvA = await startServer(4101, `${TMP}/a`);
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server'],
});

async function device(url) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('    [erreur page]', e.message));
  await page.setViewport({ width: 1200, height: 900 });
  await page.goto(url, { waitUntil: 'networkidle0' });
  return { ctx, page };
}
const text = (page, sel = '#app') => page.$eval(sel, (n) => n.textContent);
const cards = (page) => page.$$eval('.game-card__title', (n) => n.map((x) => x.textContent));

const A = 'http://127.0.0.1:4101';
let devA, devB;

console.log('\nBibliothèque partagée sur le NAS');
await test('appareil A : la démo est installée sur le NAS au premier lancement', async () => {
  devA = await device(`${A}/#/`);
  await devA.page.waitForFunction(() => document.querySelector('[data-role="total"]')?.textContent === '12');
  const info = await (await fetch(`${A}/api/info`)).json();
  assert.equal(info.games, 12);
});

await test('appareil A : ajout d’un jeu via le formulaire', async () => {
  await devA.page.goto(`${A}/#/ajouter`, { waitUntil: 'networkidle0' });
  await devA.page.type('#name', 'Partie du réveillon');
  await devA.page.$eval('#minPlayers', (n) => { n.value = '3'; });
  await devA.page.$eval('#maxPlayers', (n) => { n.value = '8'; });
  await devA.page.$eval('#duration', (n) => { n.value = '40'; });
  await devA.page.click('button[type="submit"]');
  await devA.page.waitForFunction(() => location.hash.startsWith('#/jeu/'));
  assert.match(await text(devA.page), /Partie du réveillon/);
  const games = await (await fetch(`${A}/api/games`)).json();
  assert.ok(games.some((g) => g.name === 'Partie du réveillon' && g.maxPlayers === 8));
});

await test('appareil B (autre navigateur) : voit les 13 jeux, sans réinstaller la démo', async () => {
  devB = await device(`${A}/#/bibliotheque`);
  await devB.page.waitForSelector('.game-card');
  const titles = await cards(devB.page);
  assert.equal(titles.length, 13);
  assert.ok(titles.includes('Partie du réveillon'));
  const local = await devB.page.evaluate(() => localStorage.getItem('rollup.games.v1'));
  assert.equal(local, null, 'rien n’est stocké dans le navigateur de B');
});

await test('appareil B : favori et suppression enregistrés sur le NAS', async () => {
  const games = await (await fetch(`${A}/api/games`)).json();
  const target = games.find((g) => g.name === 'Partie du réveillon');
  await devB.page.goto(`${A}/#/jeu/${target.id}`, { waitUntil: 'networkidle0' });
  await devB.page.click('[data-action="favorite"]');
  await sleep(300);
  assert.equal((await (await fetch(`${A}/api/games/${target.id}`)).json()).favorite, true);
  await devB.page.click('[data-action="delete"]');
  await devB.page.waitForSelector('#modal-root [data-act="ok"]');
  await devB.page.click('#modal-root [data-act="ok"]');
  await devB.page.waitForFunction(() => location.hash === '#/bibliotheque');
  assert.equal((await (await fetch(`${A}/api/games/${target.id}`)).status), 404);
});

await test('appareil A : en revenant sur l’onglet, la suppression faite sur B apparaît', async () => {
  await devA.page.goto(`${A}/#/bibliotheque`, { waitUntil: 'networkidle0' });
  // Le serveur a 12 jeux ; A affiche encore son état chargé avant (13 au moment de l'ajout).
  await sleep(3200); // anti-rebond de 3 s du rafraîchissement
  await devA.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await devA.page.waitForFunction(() => document.querySelectorAll('.game-card').length === 12, { timeout: 5000 });
});

await test('le lancer de dés et le tirage fonctionnent toujours', async () => {
  await devA.page.goto(`${A}/#/`, { waitUntil: 'networkidle0' });
  await devA.page.click('[data-action="draw"]');
  await devA.page.waitForSelector('.dice-stage');
  await devA.page.waitForFunction(() => /Ce soir, vous jouez à/.test(document.querySelector('[data-role="draw-result"]')?.textContent || ''), { timeout: 6000 });
});

await test('Paramètres : stockage NAS, version, sauvegarde manuelle', async () => {
  await devA.page.goto(`${A}/#/parametres`, { waitUntil: 'networkidle0' });
  await devA.page.waitForFunction(() => /Bibliothèque sur le NAS/.test(document.querySelector('[data-role="storage"]')?.textContent || ''));
  assert.equal(await text(devA.page, '[data-role="version"]'), `Rollup ${JSON.parse(fs.readFileSync(`${ROOT}/package.json`, 'utf8')).version}`);
  await devA.page.click('[data-action="backup"]');
  await devA.page.waitForFunction(() => /Sauvegarde créée/.test(document.querySelector('#toast-zone')?.textContent || ''));
  assert.ok(fs.readdirSync(`${TMP}/a/backups/manuelle`).length >= 1);
  await devA.page.screenshot({ path: `${TMP}/parametres-nas.png`, fullPage: true });
});

await test('les données survivent à un redémarrage du conteneur', async () => {
  await stop(srvA);
  srvA = await startServer(4101, `${TMP}/a`);
  const { ctx, page } = await device(`${A}/#/bibliotheque`);
  await page.waitForSelector('.game-card');
  assert.equal((await cards(page)).length, 12);
  assert.ok(fs.readdirSync(`${TMP}/a/backups/auto`).length >= 1, 'sauvegarde automatique au démarrage');
  await ctx.close();
});

console.log('\nParties, joueurs et classement');
const api = (p) => fetch(`${A}/api/${p}`).then((r) => r.json());
const clickText = async (page, selector, txt) => {
  const ok = await page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll(sel)].find((n) => n.textContent.trim().includes(t));
    if (el) el.click();
    return Boolean(el);
  }, selector, txt);
  assert.ok(ok, `« ${txt} » introuvable (${selector})`);
};

await test('depuis le tirage : « On y a joué », ajout de 2 joueurs, gagnant, enregistrement', async () => {
  await devA.page.goto(`${A}/#/`, { waitUntil: 'networkidle0' });
  await devA.page.click('[data-action="draw"]');
  await devA.page.waitForSelector('[data-action="played-it"]', { timeout: 6000 });
  const drawn = await devA.page.$eval('[data-role="draw-result"] h2', (n) => n.textContent.trim());
  await devA.page.click('[data-action="played-it"]');
  await devA.page.waitForSelector('.play-form');
  assert.match(await text(devA.page, '.play-form__game'), new RegExp(drawn.split(' ')[0]));
  for (const name of ['Theo', 'Fabio']) {
    await devA.page.type('#play-new-player', name);
    await devA.page.keyboard.press('Enter');
    await devA.page.waitForFunction((n) => [...document.querySelectorAll('[data-player].is-on')].some((b) => b.textContent.trim() === n), {}, name);
  }
  // Selon le jeu tiré, la partie peut être proposée en coopératif : on force la compétition.
  if (await devA.page.$eval('[data-role="coop"]', (n) => n.checked)) await devA.page.click('[data-role="coop"] + .switch__track');
  await devA.page.waitForSelector('[data-winner]');
  await clickText(devA.page, '[data-winner]', 'Fabio');
  await devA.page.click('.play-form button[type="submit"]');
  await devA.page.waitForFunction(() => !document.querySelector('.play-form'));
  const plays = await api('plays');
  assert.equal(plays.length, 1);
  const players = await api('players');
  const fabio = players.find((p) => p.name === 'Fabio');
  assert.deepEqual(plays[0].winnerIds, [fabio.id]);
  assert.equal(plays[0].playerIds.length, 2);
  // Le jeu tiré reste affiché, le dashboard est à jour.
  await devA.page.waitForFunction(() => document.querySelector('[data-role="recent"] .play'));
  assert.ok(await devA.page.$('[data-action="played-it"]'), 'la carte du tirage reste affichée');
  assert.match(await text(devA.page, '[data-role="recent"]'), /Fabio/);
  assert.match(await text(devA.page, '[data-role="ranking"] .ranking__row'), /Fabio/);
  // Depuis la 0.5.0, « déjà joué » se déduit de la partie notée (la case « avant Rollup » n'est pas touchée).
  const played = await devA.page.evaluate(async (id) => {
    const { store } = await import('/js/store.js');
    return store.isPlayed(store.getById(id));
  }, plays[0].gameId);
  assert.equal(played, true, 'le jeu passe en « déjà joué »');
  await devA.page.waitForFunction(() => !/Jamais joué/.test(document.querySelector('.draw-result')?.textContent || ''));
});

await test('partie suivante : les joueurs de la dernière partie sont pré-cochés', async () => {
  await devA.page.click('[data-action="log-play"]');
  await devA.page.waitForSelector('.play-form');
  const on = await devA.page.$$eval('[data-player].is-on', (n) => n.map((b) => b.textContent.trim()).sort());
  assert.deepEqual(on, ['Fabio', 'Theo']);
  await devA.page.select('#play-game', (await api('games')).find((g) => g.name === 'Vol de Nuit').id);
  await clickText(devA.page, '[data-winner]', 'Theo');
  await devA.page.click('.play-form button[type="submit"]');
  await devA.page.waitForFunction(() => !document.querySelector('.play-form'));
  assert.equal((await api('plays')).length, 2);
});

await test('jeu coopératif depuis sa fiche : mode coop proposé, victoire collective', async () => {
  const rempart = (await api('games')).find((g) => g.name === 'Le Dernier Rempart');
  await devA.page.goto(`${A}/#/jeu/${rempart.id}`, { waitUntil: 'networkidle0' });
  await devA.page.click('[data-action="log-play"]');
  await devA.page.waitForSelector('.play-form');
  assert.equal(await devA.page.$eval('[data-role="coop"]', (n) => n.checked), true);
  await devA.page.click('[data-coop="win"]');
  await devA.page.click('.play-form button[type="submit"]');
  await devA.page.waitForFunction(() => /Victoire collective/.test(document.querySelector('[data-role="game-history"]')?.textContent || ''));
  const coop = (await api('plays')).find((p) => p.gameId === rempart.id);
  assert.equal(coop.mode, 'coop');
  assert.equal(coop.coopResult, 'win');
});

await test('points saisis sans gagnant : le meilleur score l’emporte', async () => {
  const vol = (await api('games')).find((g) => g.name === 'Vol de Nuit');
  await devA.page.goto(`${A}/#/jeu/${vol.id}`, { waitUntil: 'networkidle0' });
  await devA.page.click('[data-action="log-play"]');
  await devA.page.waitForSelector('.play-form__scores');
  await devA.page.click('.play-form__scores summary');
  const [p1, p2] = await devA.page.$$eval('[data-score]', (n) => n.map((i) => i.dataset.score));
  await devA.page.type(`[data-score="${p1}"]`, '42');
  await devA.page.type(`[data-score="${p2}"]`, '57');
  await devA.page.click('.play-form button[type="submit"]');
  await devA.page.waitForFunction(() => !document.querySelector('.play-form'));
  const last = (await api('plays')).find((p) => Object.keys(p.scores).length);
  assert.deepEqual(last.winnerIds, [p2]);
});

await test('appareil B : voit les parties et le classement, page Parties', async () => {
  await devB.page.goto(`${A}/#/parties`, { waitUntil: 'networkidle0' });
  await devB.page.waitForSelector('.plays-month');
  assert.equal(await devB.page.$$eval('.plays-month .play', (n) => n.length), 4);
  const first = await text(devB.page, '[data-role="ranking"] .ranking__row');
  assert.match(first, /Fabio|Theo/);
  assert.match(await text(devB.page, '[data-role="subtitle"]'), /4 parties/);
});

await test('joueurs : suppression bloquée s’il a joué, renommage répercuté partout', async () => {
  const fabioRow = (await devB.page.evaluateHandle(() => [...document.querySelectorAll('.player-list__row')].find((r) => /Fabio/.test(r.textContent)))).asElement();
  assert.equal(await fabioRow.$eval('[data-action="remove"]', (b) => b.disabled), true);
  await (await fabioRow.$('[data-action="rename"]')).click();
  await devB.page.waitForSelector('.player-list__row input');
  await devB.page.$eval('.player-list__row input', (i) => { i.value = 'Fabio R.'; });
  await devB.page.keyboard.press('Enter');
  await devB.page.waitForFunction(() => /Fabio R\./.test(document.querySelector('[data-role="history"]').textContent));
  const refuse = await fetch(`${A}/api/players/${(await api('players')).find((p) => p.name === 'Fabio R.').id}`, { method: 'DELETE' });
  assert.equal(refuse.status, 409, 'le serveur refuse aussi');
});

await test('supprimer une partie depuis l’historique', async () => {
  await devB.page.click('.plays-month .play [data-action="delete-play"]');
  await devB.page.waitForSelector('#modal-root [data-act="ok"]');
  await devB.page.click('#modal-root [data-act="ok"]');
  await devB.page.waitForFunction(() => document.querySelectorAll('.plays-month .play').length === 3);
  assert.equal((await api('plays')).length, 3);
});

await test('sauvegarde JSON complète : export puis restauration avec l’historique', async () => {
  const counts = await devA.page.evaluate(async () => {
    const { store } = await import('/js/store.js');
    const { toJSON, parseBackup } = await import('/js/io.js');
    await store.reload();
    const json = toJSON(store.getAll(), { players: store.players(), plays: store.plays() });
    const backup = parseBackup(json, 'rollup.json');
    await store.removePlay(store.plays()[0].id);           // on « perd » une partie…
    return store.restore(backup);                          // …et on restaure tout
  });
  assert.equal(counts.plays, 3);
  assert.equal((await api('plays')).length, 3);
  assert.equal((await api('players')).length, 2);
});

await test('supprimer ce qu’un autre appareil a déjà supprimé n’est pas une erreur', async () => {
  const msg = await devA.page.evaluate(async () => {
    const { store } = await import('/js/store.js');
    const p = await store.savePlay({ gameId: store.getAll()[0].id, playerIds: [] });
    await fetch(`/api/plays/${p.id}`, { method: 'DELETE' });   // supprimée « ailleurs »
    try { await store.removePlay(p.id); return 'ok'; } catch (e) { return e.message; }
  });
  assert.equal(msg, 'ok');
});

console.log('\nCorrectifs 0.3.1');
await test('vérification à vide : rien n’est retéléchargé tant que rien ne change', async () => {
  const seen = [];
  const onReq = (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) seen.push(u.pathname); };
  devA.page.on('request', onReq);
  await devA.page.goto(`${A}/#/bibliotheque`, { waitUntil: 'networkidle0' });
  // Remise à niveau : les scénarios précédents ont modifié les données.
  await devA.page.evaluate(async () => { const { store } = await import('/js/store.js'); await store.reload(); });
  await sleep(3200);
  seen.length = 0;
  await devA.page.goto(`${A}/#/parties`, { waitUntil: 'networkidle0' });
  await sleep(600);
  assert.ok(seen.includes('/api/revision'), `vérification faite (${seen.join(', ')})`);
  assert.ok(!seen.includes('/api/games'), `aucune liste retéléchargée (${seen.join(', ')})`);

  // Un autre appareil écrit : la vérification suivante relit, et l'écran suit.
  await fetch(`${A}/api/games/e2e-rev`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Ajouté ailleurs', minPlayers: 2, maxPlayers: 4, duration: 30 }) });
  await sleep(3200);
  seen.length = 0;
  await devA.page.goto(`${A}/#/bibliotheque`, { waitUntil: 'networkidle0' });
  await devA.page.waitForFunction(() => [...document.querySelectorAll('.game-card__title')].some((n) => n.textContent === 'Ajouté ailleurs'));
  assert.ok(seen.includes('/api/games'), 'relue après le changement');

  // Sa propre écriture ne déclenche pas de relecture complète.
  await devA.page.evaluate(async () => { const { store } = await import('/js/store.js'); await store.toggleFavorite('e2e-rev'); });
  await sleep(3200);
  seen.length = 0;
  await devA.page.goto(`${A}/#/parties`, { waitUntil: 'networkidle0' });
  await sleep(600);
  assert.ok(!seen.includes('/api/games'), `pas de relecture après sa propre écriture (${seen.join(', ')})`);
  devA.page.off('request', onReq);
});

await test('téléphone : filtres repliés, résumé des filtres actifs, dépliables au toucher', async () => {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(`${A}/#/bibliotheque`, { waitUntil: 'networkidle0' });
  assert.equal(await page.$eval('.filters', (n) => n.classList.contains('is-open')), false);
  assert.equal(await page.$eval('.filters__grid', (n) => getComputedStyle(n).display), 'none');
  const top = await page.$eval('.game-card', (n) => n.getBoundingClientRect().top + scrollY);
  assert.ok(top < 700, `premier jeu visible sans défiler (${Math.round(top)} px)`);
  await page.click('[data-action="toggle-filters"]');
  assert.equal(await page.$eval('[data-action="toggle-filters"]', (n) => n.getAttribute('aria-expanded')), 'true');
  await page.click('[data-filter="players"][data-value="4"]');
  await page.click('[data-action="toggle-filters"]');
  assert.match(await text(page, '.filters__summary'), /4 joueurs/);
  assert.equal(await text(page, '.filters__badge'), '1');
  await ctx.close();
});

await test('ordinateur : filtres dépliés par défaut', async () => {
  const { ctx, page } = await device(`${A}/#/`);
  assert.equal(await page.$eval('.filters', (n) => n.classList.contains('is-open')), true);
  await ctx.close();
});

await test('fenêtre de saisie : le clavier y reste, puis revient au bouton d’origine', async () => {
  await devA.page.goto(`${A}/#/`, { waitUntil: 'networkidle0' });
  await devA.page.focus('[data-action="log-play"]');
  await devA.page.keyboard.press('Enter');
  await devA.page.waitForSelector('.play-form');
  for (let i = 0; i < 25; i += 1) {
    await devA.page.keyboard.press('Tab');
    assert.ok(await devA.page.evaluate(() => Boolean(document.activeElement.closest('.modal'))), `tabulation ${i + 1} sortie de la fenêtre`);
  }
  await devA.page.keyboard.down('Shift');
  for (let i = 0; i < 5; i += 1) await devA.page.keyboard.press('Tab');
  await devA.page.keyboard.up('Shift');
  assert.ok(await devA.page.evaluate(() => Boolean(document.activeElement.closest('.modal'))));
  assert.equal(await devA.page.$eval('#app', (n) => n.hasAttribute('inert')), true, 'la page derrière est inactive');
  await devA.page.keyboard.press('Escape');
  assert.equal(await devA.page.evaluate(() => document.activeElement.dataset.action), 'log-play');
  assert.equal(await devA.page.$eval('#app', (n) => n.hasAttribute('inert')), false);
});

await test('contrastes : aucune erreur axe-core sur les pages principales, clair et sombre', async () => {
  const axeSrc = AXE;
  const { ctx, page } = await device(`${A}/#/`);
  const problems = [];
  for (const scheme of ['light', 'dark']) {
    await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
    for (const route of ['#/', '#/bibliotheque', '#/parties', '#/parametres']) {
      await page.goto(`${A}/${route}`, { waitUntil: 'networkidle0' });
      await page.reload({ waitUntil: 'networkidle0' });
      await sleep(300);
      await page.addScriptTag({ content: axeSrc });
      const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
        .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id}×${x.nodes.length} (${x.nodes[0].target.join(' ')})`));
      if (v.length) problems.push(`${scheme} ${route} : ${v.join(', ')}`);
    }
  }
  await ctx.close();
  assert.deepEqual(problems, []);
});

await test('icônes d’écran d’accueil en PNG', async () => {
  for (const [file, size] of [['icon-180.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512]]) {
    const r = await fetch(`${A}/assets/${file}`);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get('content-type'), 'image/png');
    const b = Buffer.from(await r.arrayBuffer());
    assert.equal(b.readUInt32BE(16), size, `${file} : largeur ${size}`);
  }
  const html = await (await fetch(`${A}/`)).text();
  assert.match(html, /apple-touch-icon" sizes="180x180" href="assets\/icon-180\.png"/);
});

console.log('\nMode sombre');
await test('le bouton passe en sombre, et le choix survit au rechargement', async () => {
  const { ctx, page } = await device(`${A}/#/`);
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.reload({ waitUntil: 'networkidle0' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.scheme), 'light');
  await page.click('[data-action="theme"]'); // auto → clair
  await page.click('[data-action="theme"]'); // clair → sombre
  assert.equal(await page.evaluate(() => document.documentElement.dataset.scheme), 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(14, 17, 32)');
  await page.reload({ waitUntil: 'networkidle0' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.scheme), 'dark', 'appliqué dès le chargement');
  await page.click('[data-action="theme"]'); // sombre → auto
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'dark');
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'light');
  await ctx.close();
});

console.log('\nDescription du tirage (0.4.1)');
{
  const longText = [
    'Une campagne coopérative de longue haleine : chaque partie fait avancer l’histoire et débloque de nouvelles cartes.',
    'Les règles s’apprennent en jouant, avec un tutoriel intégré qui guide les trois premières parties.',
    'À quatre, compter une bonne soirée ; en solo, le jeu tourne très bien en une heure et demie.',
    'Attention aux boîtes : le rangement fourni est léger, prévoir des sachets pour les jetons et un classeur pour les cartes de scénario.',
    'Notre avis : excellent avec des joueurs réguliers, moins adapté aux soirées où le groupe change souvent.',
  ].join('\n');
  const medium = 'Un jeu de placement de tuiles malin et rapide : chacun construit son paysage, on marque des points avec les animaux bien placés et les grands territoires, et la partie se termine en une petite demi-heure sans temps mort.';
  const put = (id, name, description) => fetch(`${A}/api/games/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, minPlayers: 1, maxPlayers: 4, duration: 60, category: 'cooperation', complexity: 'expert', description }),
  });
  await put('desc-long', 'Grimoire des Brumes', longText);
  await put('desc-short', 'Petit Duel', 'Rapide et méchant.');
  await put('desc-medium', 'Vallée Sauvage', medium);

  /** Tire au sort avec un seul jeu correspondant (recherche sur son nom), comme un vrai clic. */
  async function drawOnly(page, name) {
    await page.goto(`${A}/#/`, { waitUntil: 'networkidle0' });
    await page.evaluate(async (n) => {
      const { uiState } = await import('/js/state.js');
      uiState.filters.search = n;
      const { refresh } = await import('/js/router.js');
      refresh();
    }, name);
    await page.waitForFunction(() => document.querySelector('[data-role="matching"]')?.textContent === '1');
    await page.click('[data-action="draw"]');
    await page.waitForSelector('.draw-result', { timeout: 10000 });
    await sleep(150);
  }
  const state = (page) => page.evaluate(() => {
    const t = document.querySelector('.draw-result .clamp__text');
    const b = document.querySelector('.draw-result .clamp__toggle');
    const lh = parseFloat(getComputedStyle(t).lineHeight);
    return { lines: Math.round(t.clientHeight / lh), full: Math.round(t.scrollHeight / lh), button: !b.hidden, label: b.textContent, expanded: b.getAttribute('aria-expanded') };
  });

  await test('description longue : 4 lignes, puis « Afficher plus » / « Afficher moins »', async () => {
    const { ctx, page } = await device(`${A}/#/`);
    await drawOnly(page, 'Grimoire des Brumes');
    const closed = await state(page);
    assert.equal(closed.lines, 4, JSON.stringify(closed));
    assert.ok(closed.full > 4);
    assert.deepEqual([closed.button, closed.label, closed.expanded], [true, 'Afficher plus', 'false']);
    await page.click('.draw-result .clamp__toggle');
    const open = await state(page);
    assert.ok(open.lines > 4, JSON.stringify(open));
    assert.deepEqual([open.button, open.label, open.expanded], [true, 'Afficher moins', 'true']);
    assert.match(await text(page, '.draw-result .clamp__text'), /Notre avis/);
    await page.click('.draw-result .clamp__toggle');
    assert.equal((await state(page)).lines, 4);
    // Le bouton se manie au clavier et le reste du résultat n'a pas bougé.
    await page.focus('.draw-result .clamp__toggle');
    await page.keyboard.press('Enter');
    assert.equal((await state(page)).expanded, 'true');
    assert.ok(await page.$('.draw-result [data-action="redraw"]'));
    assert.ok(await page.$('.draw-result [data-action="played-it"]'));
    await ctx.close();
  });

  await test('description courte : affichée en entier, sans bouton', async () => {
    const { ctx, page } = await device(`${A}/#/`);
    await drawOnly(page, 'Petit Duel');
    const s1 = await state(page);
    assert.equal(s1.button, false);
    assert.equal(s1.lines, 1);
    await ctx.close();
  });

  await test('le bouton suit la largeur : absent sur écran large, présent sur téléphone', async () => {
    const { ctx, page } = await device(`${A}/#/`);
    await page.setViewport({ width: 900, height: 900 }); // colonne de texte large (accueil sur une colonne)
    await drawOnly(page, 'Vallée Sauvage');
    const wide = await state(page);
    assert.equal(wide.button, false, JSON.stringify(wide));
    await page.setViewport({ width: 390, height: 844 });
    await sleep(300);
    const narrow = await state(page);
    assert.equal(narrow.button, true, JSON.stringify(narrow));
    assert.equal(narrow.lines, 4);
    await page.setViewport({ width: 900, height: 900 });
    await sleep(300);
    assert.equal((await state(page)).button, false);
    await ctx.close();
  });

  await test('accessibilité du résultat avec description repliée et dépliée, clair et sombre', async () => {
    const axeSrc = AXE;
    const { ctx, page } = await device(`${A}/#/`);
    const problems = [];
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
      await page.reload({ waitUntil: 'networkidle0' });
      await drawOnly(page, 'Grimoire des Brumes');
      await sleep(400);
      for (const step of ['replié', 'déplié']) {
        if (step === 'déplié') await page.click('.draw-result .clamp__toggle');
        await page.addScriptTag({ content: axeSrc });
        const v = await page.evaluate(async () => (await window.axe.run('.draw-result', { resultTypes: ['violations'] })).violations
          .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id} (${x.nodes[0].target.join(' ')})`));
        if (v.length) problems.push(`${scheme} ${step} : ${v.join(', ')}`);
      }
    }
    await page.evaluate(() => localStorage.setItem('rollup.theme', 'light'));
    await ctx.close();
    for (const id of ['desc-long', 'desc-short', 'desc-medium']) await fetch(`${A}/api/games/${id}`, { method: 'DELETE' });
    assert.deepEqual(problems, []);
  });
}

console.log('\nOnglet Parties (0.4.2)');
{
  const P = 'http://127.0.0.1:4109';
  fs.rmSync(`${TMP}/p`, { recursive: true, force: true });
  const srvP = await new Promise((resolve, reject) => {
    const p = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
      cwd: ROOT, env: { ...process.env, PORT: '4109', DATA_DIR: `${TMP}/p`, HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    servers.push(p);
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (out.includes('est prête')) resolve(p); });
    p.on('exit', (c) => reject(new Error(`serveur arrêté (${c})`)));
  });

  await test('page vide : « Noter une partie » à taille normale, comme celui du haut, icône trophée', async () => {
    const { ctx, page } = await device(`${P}/#/parties`);
    await page.waitForSelector('.empty [data-action="log-play"]');
    const r = await page.evaluate(async () => {
      const { icons } = await import('/js/ui/dom.js');
      const size = (b) => ({ h: Math.round(b.getBoundingClientRect().height), icon: Math.round(b.querySelector('svg').getBoundingClientRect().width), fill: getComputedStyle(b.querySelector('svg')).fill });
      return {
        head: size(document.querySelector('.page-head [data-action="log-play"]')),
        empty: size(document.querySelector('.empty [data-action="log-play"]')),
        trophy: (() => {
          const ref = document.createElement('div'); ref.innerHTML = icons.trophy;
          return document.querySelector('.empty > svg path').getAttribute('d') === ref.querySelector('path').getAttribute('d');
        })(),
        bigIcon: Math.round(document.querySelector('.empty > svg').getBoundingClientRect().width),
      };
    });
    assert.deepEqual(r.empty, r.head);
    assert.ok(r.empty.h <= 48 && r.empty.icon === 18, JSON.stringify(r));
    assert.equal(r.empty.fill, 'rgb(255, 255, 255)');
    assert.ok(r.trophy, 'icône trophée');
    assert.equal(r.bigIcon, 46);
    // Même composant, même correction : bibliothèque vide.
    await page.evaluate(async () => { const { store } = await import('/js/store.js'); await store.replaceAll([]); });
    await page.goto(`${P}/#/bibliotheque`, { waitUntil: 'networkidle0' });
    const lib = await page.$eval('.empty .btn', (b) => ({ h: Math.round(b.getBoundingClientRect().height), icon: Math.round(b.querySelector('svg').getBoundingClientRect().width) }));
    assert.deepEqual(lib, { h: r.head.h, icon: 18 });
    await ctx.close();
  });

  await test('téléphone : l’onglet Parties ne glisse plus sur le côté, même avec des noms longs', async () => {
    const { ctx, page } = await device(`${P}/#/parties`);
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const g = await store.add({ name: 'Les Marchands d’Ombre et de Lumière : édition intégrale', minPlayers: 2, maxPlayers: 6, duration: 90 });
      const ids = [];
      for (const n of ['Maxime-Alexandre', 'Anne-Charlotte', 'Jean-Christophe', 'Marie-Bérénice']) ids.push((await store.addPlayer(n)).id);
      await store.savePlay({ gameId: g.id, playerIds: ids, winnerIds: [ids[0]], scores: Object.fromEntries(ids.map((id, i) => [id, 100 + i])) });
    });
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(`${P}/#/parties`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.play');
    const r = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth,
      trash: Math.round(document.querySelector('.play [data-action="delete-play"]').getBoundingClientRect().right),
    }));
    assert.equal(r.scroll, r.vw, JSON.stringify(r));
    assert.ok(r.trash <= r.vw, JSON.stringify(r));
    await ctx.close();
  });

  await test('classement : une ligne explique les égalités de victoires départagées au pourcentage', async () => {
    const { ctx, page } = await device(`${P}/#/parties`);
    const before = await page.evaluate(() => Boolean(document.querySelector('.ranking__note')));
    assert.equal(before, false, 'pas de départage : pas de note');
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const g = store.getAll()[0];
      const a = (await store.addPlayer('Alice')).id;
      const b = (await store.addPlayer('Bob')).id;
      // Alice : 2 victoires sur 4 ; Bob : 2 victoires sur 2.
      await store.savePlay({ gameId: g.id, playerIds: [a, b], winnerIds: [a] });
      await store.savePlay({ gameId: g.id, playerIds: [a, b], winnerIds: [a] });
      await store.savePlay({ gameId: g.id, playerIds: [a, b], winnerIds: [b] });
      await store.savePlay({ gameId: g.id, playerIds: [a, b], winnerIds: [b] });
      const c = (await store.addPlayer('Chloé')).id;
      await store.savePlay({ gameId: g.id, playerIds: [a, c], winnerIds: [c] });
      await store.savePlay({ gameId: g.id, playerIds: [a, c], winnerIds: [c] });
    });
    await page.waitForSelector('.ranking__note');
    assert.match(await text(page, '.ranking__note'), /À victoires égales, le meilleur pourcentage de victoires passe devant/);
    const rows = await page.$$eval('.plays-page .ranking__row', (rs) => rs.map((r) => `${r.querySelector('.ranking__rank').textContent}:${r.querySelector('b').textContent}`));
    assert.deepEqual(rows.slice(0, 3), ['1:Chloé', '2:Bob', '3:Alice']);
    await ctx.close();
    await stop(srvP);
  });
}

console.log('\nJeu 0.5.0 : déjà joué, tirage pondéré, statistiques');
{
  const J = 'http://127.0.0.1:4114';
  const srvJ = await startServer(4114, `${TMP}/j`);
  const apiJ = async (p, init) => (await fetch(`${J}/api/${p}`, init)).json();
  const putGame = (id, name, extra = {}) => fetch(`${J}/api/games/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, minPlayers: 2, maxPlayers: 4, duration: 45, category: 'strategie', complexity: 'intermediaire', ...extra }),
  });
  await putGame('hier', 'Poids Plume Hier');
  await putGame('jamais', 'Poids Plume Jamais');
  await putGame('stats', 'Salle des Records');
  const { ctx, page } = await device(`${J}/#/`);

  /** Filtre « Jamais joués » de la bibliothèque : noms affichés. */
  const neverPlayed = async () => {
    await page.goto(`${J}/#/bibliotheque`, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const { uiState } = await import('/js/state.js');
      Object.assign(uiState.filters, { search: 'Poids Plume', played: 'never' });
      (await import('/js/router.js')).refresh();
    });
    await sleep(200);
    return (await cards(page)).sort();
  };

  await test('« déjà joué » suit l’historique : une partie notée suffit, la supprimer le défait', async () => {
    assert.deepEqual(await neverPlayed(), ['Poids Plume Hier', 'Poids Plume Jamais']);
    const playId = await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const p = await store.addPlayer('Théo');
      return (await store.savePlay({ gameId: 'hier', playerIds: [p.id], winnerIds: [p.id] })).id;
    });
    assert.deepEqual(await neverPlayed(), ['Poids Plume Jamais']);
    assert.equal((await apiJ('games/hier')).played, false, 'la case « avant Rollup » n’est plus cochée d’office');

    // Fiche : « Déjà joué », et plus de bouton pour le défaire tant qu'une partie existe.
    await page.goto(`${J}/#/jeu/hier`, { waitUntil: 'networkidle0' });
    assert.match(await text(page, '.detail__badges'), /Déjà joué/);
    assert.equal(await page.$('[data-action="played"]'), null);
    await page.goto(`${J}/#/jeu/jamais`, { waitUntil: 'networkidle0' });
    assert.ok(await page.$('[data-action="played"]'), 'sans partie notée, la case manuelle reste disponible');

    await page.evaluate(async (id) => (await import('/js/store.js')).store.removePlay(id), playId);
    assert.deepEqual(await neverPlayed(), ['Poids Plume Hier', 'Poids Plume Jamais']);
    // On remet la partie d'aujourd'hui pour la suite.
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      await store.savePlay({ gameId: 'hier', playerIds: [store.players()[0].id] });
    });
  });

  await test('formulaire : la case s’appelle « Déjà joué avant Rollup »', async () => {
    await page.goto(`${J}/#/jeu/jamais/modifier`, { waitUntil: 'networkidle0' });
    assert.match(await text(page, 'form'), /Déjà joué avant Rollup/);
    assert.match(await text(page, '#played-hint'), /compte d’office/);
  });

  /**
   * Tirage réel (bouton et dés) avec un hasard figé, choisi pour qu'au hasard pur
   * il donne « Poids Plume Hier » : avec la pondération (1 contre 5), il doit donner « Jamais ».
   */
  async function drawFixed() {
    await page.goto(`${J}/#/`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const { uiState } = await import('/js/state.js');
      const { store } = await import('/js/store.js');
      Object.assign(uiState.filters, { search: 'Poids Plume', played: 'all' });
      (await import('/js/router.js')).refresh();
      const order = store.getAll().filter((g) => g.name.startsWith('Poids Plume')).map((g) => g.id);
      const r = order[0] === 'hier' ? 0.4 : 0.6; // hasard pur : 0,4 → 1er, 0,6 → 2e
      Math.random = () => r;
    });
    await page.waitForFunction(() => document.querySelector('[data-role="matching"]')?.textContent === '2');
    await page.click('[data-action="draw"]');
    await page.waitForSelector('.draw-result', { timeout: 10000 });
    return page.$eval('.draw-result h2', (h) => h.textContent.trim());
  }

  await test('tirage pondéré, actif d’office : le jeu jamais joué l’emporte sur celui sorti aujourd’hui', async () => {
    assert.equal(await drawFixed(), 'Poids Plume Jamais');
    assert.equal(await page.$('.draw-result__last'), null, 'pas de ligne « Dernière partie » pour un jeu jamais joué');
    assert.match(await text(page, '.draw-result'), /Jamais joué/);
  });

  await test('Paramètres : réglage coché par défaut ; décoché, c’est le hasard pur, sur tous les appareils', async () => {
    await page.goto(`${J}/#/parametres`, { waitUntil: 'networkidle0' });
    assert.equal(await page.$eval('[data-role="weighted-draw"]', (n) => n.checked), true);
    await page.click('.settings-switch');
    await page.waitForFunction(() => /hasard pur/.test(document.querySelector('.toast')?.textContent || ''));
    assert.equal((await apiJ('meta')).weightedDraw, false);
    assert.equal(await drawFixed(), 'Poids Plume Hier', 'hasard pur : le même tirage donne l’autre jeu');

    // Un autre appareil voit le réglage, et peut le rétablir.
    const other = await device(`${J}/#/parametres`);
    assert.equal(await other.page.$eval('[data-role="weighted-draw"]', (n) => n.checked), false);
    await other.page.click('.settings-switch');
    await other.page.waitForFunction(() => /oubliés/.test(document.querySelector('.toast')?.textContent || ''));
    await other.ctx.close();
    assert.equal((await apiJ('meta')).weightedDraw, true);
    assert.equal(await drawFixed(), 'Poids Plume Jamais', 'de retour sur le premier appareil : pondéré à nouveau');
  });

  await test('résultat du tirage : ligne discrète « Dernière partie aujourd’hui »', async () => {
    await page.goto(`${J}/#/`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const { uiState } = await import('/js/state.js');
      uiState.filters.search = 'Poids Plume Hier';
      (await import('/js/router.js')).refresh();
    });
    await page.waitForFunction(() => document.querySelector('[data-role="matching"]')?.textContent === '1');
    await page.click('[data-action="draw"]');
    await page.waitForSelector('.draw-result__last', { timeout: 10000 });
    assert.equal(await text(page, '.draw-result__last'), 'Dernière partie aujourd’hui');
    assert.doesNotMatch(await text(page, '.draw-result'), /Jamais joué/);
    assert.ok(await page.$('.draw-result [data-action="redraw"]'), 'boutons du résultat inchangés');
  });

  await test('fiche d’un jeu : statistiques tirées de l’historique', async () => {
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const theo = store.players()[0];
      const lea = await store.addPlayer('Léa');
      const max = await store.addPlayer('Max');
      await store.savePlay({ gameId: 'stats', date: '2026-12-01', playerIds: [theo.id, lea.id, max.id], winnerIds: [lea.id], scores: { [theo.id]: 71, [lea.id]: 88, [max.id]: 64 } });
      await store.savePlay({ gameId: 'stats', date: '2026-12-12', playerIds: [theo.id, lea.id], winnerIds: [lea.id] });
      await store.savePlay({ gameId: 'stats', date: '2026-12-20', playerIds: [theo.id, lea.id, max.id], mode: 'coop', coopResult: 'win' });
    });
    await page.goto(`${J}/#/jeu/stats`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.game-stats');
    const tiles = await page.$$eval('.game-stats__tile', (ts) => Object.fromEntries(ts.map((t) => [t.querySelector('dt').textContent, t.querySelector('dd').textContent.trim()])));
    assert.match(tiles.Parties, /^3dont 1 en coopératif$/);
    assert.match(tiles['Le plus titré'], /^Léa2 victoires$/);
    assert.match(tiles['Score le plus haut'], /^88Léa · 1er décembre 2026$/);
    assert.equal(tiles['Joueurs en moyenne'], '2,7');
    assert.match(tiles['Victoires collectives'], /^1 sur 1100 %$/);
    assert.ok(tiles['Dernière partie']);
    // Jeu sans partie : pas de statistiques.
    await page.goto(`${J}/#/jeu/jamais`, { waitUntil: 'networkidle0' });
    assert.equal(await page.$('.game-stats'), null);
  });

  await test('téléphone : statistiques lisibles, sans débordement', async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(`${J}/#/jeu/stats`, { waitUntil: 'networkidle0' });
    const r = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth, tiles: document.querySelectorAll('.game-stats__tile').length }));
    assert.equal(r.scroll, r.vw);
    assert.equal(r.tiles, 6);
    await page.setViewport({ width: 1200, height: 900 });
  });

  await test('accessibilité : fiche avec statistiques, Paramètres, résultat du tirage, clair et sombre', async () => {
    const problems = [];
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
      for (const route of ['#/jeu/stats', '#/parametres', '#/jeu/jamais/modifier']) {
        await page.goto(`${J}/${route}`, { waitUntil: 'networkidle0' });
        await page.reload({ waitUntil: 'networkidle0' });
        await sleep(300);
        await page.addScriptTag({ content: AXE });
        const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
          .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id} (${x.nodes[0].target.join(' ')})`));
        if (v.length) problems.push(`${scheme} ${route} : ${v.join(', ')}`);
      }
      await page.goto(`${J}/#/`, { waitUntil: 'networkidle0' });
      await page.reload({ waitUntil: 'networkidle0' });
      await page.evaluate(async () => {
        const { uiState } = await import('/js/state.js');
        uiState.filters.search = 'Poids Plume Hier';
        (await import('/js/router.js')).refresh();
      });
      await page.waitForFunction(() => document.querySelector('[data-role="matching"]')?.textContent === '1');
      await page.click('[data-action="draw"]');
      await page.waitForSelector('.draw-result__last', { timeout: 10000 });
      await sleep(400);
      await page.addScriptTag({ content: AXE });
      const v = await page.evaluate(async () => (await window.axe.run('.draw-result', { resultTypes: ['violations'] })).violations
        .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => x.id));
      if (v.length) problems.push(`${scheme} tirage : ${v.join(', ')}`);
    }
    await page.evaluate(() => localStorage.setItem('rollup.theme', 'light'));
    assert.deepEqual(problems, []);
  });

  await ctx.close();
  await stop(srvJ);
}

console.log('\nScan de la boîte par l’IA (0.6.0)');
{
  // Faux service Anthropic : même format de réponse que l'API Messages.
  const fake = { reply: null, seen: [] };
  const anthropic = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    fake.seen.push({ headers: req.headers, body });
    const { status = 200, json } = fake.reply(body);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(json));
  });
  await new Promise((r) => anthropic.listen(0, '127.0.0.1', r));
  const tool = (input) => ({ json: { type: 'message', role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'fiche_jeu', input }] } });
  const WINGSPAN = {
    nom: 'Wingspan', annee: 2019, joueurs_min: 1, joueurs_max: 5, duree_minutes: 70, categorie: 'strategie',
    complexite: 'intermediaire', confiance: 'haute', chiffres_surs: true, description: 'Attirer des oiseaux dans sa réserve naturelle.',
  };

  const S = 'http://127.0.0.1:4116';
  const srvS = await startServer(4116, `${TMP}/s`, {
    ANTHROPIC_API_KEY: 'sk-ant-e2e-secret', ANTHROPIC_BASE_URL: `http://127.0.0.1:${anthropic.address().port}`,
  });
  const apiS = async (p) => (await fetch(`${S}/api/${p}`)).json();
  const { ctx, page } = await device(`${S}/#/`);

  // Photo de boîte produite par Chrome.
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1400; c.height = 1400;
    const x = c.getContext('2d'); x.fillStyle = '#0e7490'; x.fillRect(0, 0, 1400, 1400);
    x.fillStyle = '#fff'; x.font = 'bold 160px sans-serif'; x.fillText('WINGSPAN', 120, 700);
    return c.toDataURL('image/jpeg', 0.9);
  });
  fs.writeFileSync(`${TMP}/boite.jpg`, Buffer.from(photo.split(',')[1], 'base64'));

  /** Ouvre « Ajouter un jeu » et envoie la photo au bouton de scan. */
  async function scan(reply) {
    fake.reply = reply;
    await page.goto(`${S}/#/ajouter`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' }); // formulaire neuf, même si la page était déjà ouverte
    await page.waitForSelector('[data-role="scan"]:not([hidden])');
    await (await page.$('[data-role="scan-file"]')).uploadFile(`${TMP}/boite.jpg`);
    // Cadrage (0.6.2) : on garde le cadre proposé et on lance l'analyse.
    await page.waitForSelector('.modal--crop [data-act="ok"]');
    await page.click('.modal--crop [data-act="ok"]');
    await page.waitForFunction(() => {
      const st = document.querySelector('[data-role="scan-status"]');
      return st && !st.querySelector('.spinner') && st.textContent.trim();
    }, { timeout: 15000 });
  }
  const values = () => page.evaluate(() => Object.fromEntries(
    ['name', 'minPlayers', 'maxPlayers', 'duration', 'category', 'complexity', 'year', 'description']
      .map((id) => [id, document.getElementById(id).value]),
  ));

  await test('sans clé sur le NAS, pas de bouton de scan ; avec la clé, il apparaît', async () => {
    const other = await device(`${A}/#/ajouter`);
    await sleep(500);
    assert.equal(await other.page.$eval('[data-role="scan"]', (n) => n.hidden), true);
    await other.page.goto(`${A}/#/parametres`, { waitUntil: 'networkidle0' });
    await other.page.waitForFunction(() => /Désactivé/.test(document.querySelector('[data-role="scan-state"]')?.textContent || ''));
    assert.match(await text(other.page, '[data-role="scan-state"]'), /ANTHROPIC_API_KEY/);
    await other.ctx.close();
    await page.goto(`${S}/#/ajouter`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-role="scan"]:not([hidden])');
    // En modification, pas de scan : il écraserait une fiche existante.
    const id = (await apiS('games'))[0].id;
    await page.goto(`${S}/#/jeu/${id}/modifier`, { waitUntil: 'networkidle0' });
    assert.equal(await page.$('[data-role="scan"]'), null);
  });

  await test('photo → fiche remplie, photo en couverture, enregistrée comme un ajout normal', async () => {
    fake.seen.length = 0;
    await scan(() => tool({ reconnu: true, propositions: [WINGSPAN] }));
    assert.match(await text(page, '.scan__note--ok'), /Fiche remplie d’après ta photo\. Jette un œil/);
    assert.deepEqual(await values(), {
      name: 'Wingspan', minPlayers: '1', maxPlayers: '5', duration: '70', category: 'strategie',
      complexity: 'intermediaire', year: '2019', description: 'Attirer des oiseaux dans sa réserve naturelle.',
    });
    assert.ok((await page.$$('.is-ai')).length >= 7, 'champs remplis par l’IA signalés');
    assert.ok(await page.$eval('[data-role="preview"] .cover__img', (i) => i.src.startsWith('data:image/jpeg')));
    // Ce qui est parti vers « Anthropic » : la photo réduite, la clé du NAS.
    const sent = fake.seen[0];
    assert.equal(sent.headers['x-api-key'], 'sk-ant-e2e-secret');
    const img = sent.body.messages[0].content[0].source;
    assert.equal(img.media_type, 'image/jpeg');
    assert.ok(Buffer.byteLength(img.data, 'base64') < 400_000, 'photo réduite avant envoi');
    // Retouche d'un champ : la marque IA disparaît sur ce champ seulement.
    await page.$eval('#duration', (n) => { n.value = ''; });
    await page.type('#duration', '60');
    assert.equal(await page.$eval('#duration', (n) => n.classList.contains('is-ai')), false);
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => /#\/jeu\/[^/]+$/.test(location.hash));
    const saved = (await apiS('games')).find((g) => g.name === 'Wingspan');
    assert.deepEqual({ y: saved.year, c: saved.category, d: saved.duration, max: saved.maxPlayers }, { y: 2019, c: 'strategie', d: 60, max: 5 });
    assert.match(saved.image, /^covers\/[a-f0-9]{32}\.jpg$/);
  });

  await test('jeu déjà dans la bibliothèque : prévenu, avec un lien vers sa fiche', async () => {
    await scan(() => tool({ reconnu: true, propositions: [WINGSPAN] }));
    await page.waitForSelector('.scan__note--warn a');
    assert.match(await text(page, '.scan__note--warn'), /Tu as déjà « Wingspan »/);
  });

  await test('l’IA hésite : « C’est lequel ? », puis le choix remplit la fiche', async () => {
    await scan(() => tool({ reconnu: true, propositions: [
      { ...WINGSPAN, nom: 'Wyrmspan', annee: 2024, duree_minutes: 90, confiance: 'moyenne' },
      { ...WINGSPAN, confiance: 'moyenne', chiffres_surs: false },
    ] }));
    assert.match(await text(page, '.scan__choices'), /C’est lequel \?/);
    const chips = await page.$$eval('[data-pick]', (b) => b.map((x) => x.textContent.trim()));
    assert.deepEqual(chips, ['Wyrmspan (2024)', 'Wingspan (2019)', 'Aucun des deux']);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.pick), '0', 'le focus va sur le premier choix');
    await page.click('[data-pick="1"]');
    await page.waitForSelector('.scan__note--ok');
    assert.equal((await values()).name, 'Wingspan');
    assert.match(await text(page, '.scan__note--ok'), /identification probable.*Vérifie le nombre de joueurs et la durée/);
  });

  await test('une seule proposition incertaine : confirmation demandée ; « Non » laisse la fiche vide', async () => {
    await scan(() => tool({ reconnu: true, propositions: [{ ...WINGSPAN, confiance: 'faible' }] }));
    assert.match(await text(page, '.scan__choices'), /C’est bien « Wingspan » \?/);
    await page.click('[data-pick="none"]');
    assert.equal((await values()).name, '');
    assert.match(await text(page, '[data-role="scan-status"]'), /remplis la fiche à la main/);
  });

  await test('photo sans jeu, clé refusée : messages clairs, rien n’est rempli', async () => {
    await scan(() => tool({ reconnu: false, raison: 'Je ne vois pas de boîte de jeu sur cette photo.', propositions: [] }));
    assert.match(await text(page, '.scan__note--warn'), /Je ne vois pas de boîte de jeu.*Réessaie avec la boîte de face/);
    assert.equal((await values()).name, '');
    await scan(() => ({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }));
    assert.match(await text(page, '.scan__note--error'), /Clé d’API refusée par Anthropic/);
  });

  await test('Paramètres : scan « Activé », « Vérifier la clé » interroge l’IA', async () => {
    fake.reply = () => ({ json: { type: 'message', content: [{ type: 'text', text: 'ok' }] } });
    await page.goto(`${S}/#/parametres`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-action="scan-check"]');
    assert.match(await text(page, '[data-role="scan-state"]'), /Activé.*claude-haiku-5-5/s);
    assert.doesNotMatch(await page.content(), /sk-ant-e2e-secret/, 'la clé n’apparaît jamais dans la page');
    await page.click('[data-action="scan-check"]');
    await page.waitForFunction(() => /Clé acceptée/.test(document.querySelector('.toast')?.textContent || ''));
  });

  /* ---------- Cadrage de la boîte (0.6.2) ---------- */
  // Photo-cible : fond rouge, « boîte » bleue de 200 à 800 px sur 1000.
  const target = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 1000;
    const x = c.getContext('2d'); x.fillStyle = '#e11d48'; x.fillRect(0, 0, 1000, 1000);
    x.fillStyle = '#1d4ed8'; x.fillRect(200, 200, 600, 600);
    return c.toDataURL('image/png');
  });
  fs.writeFileSync(`${TMP}/cible.png`, Buffer.from(target.split(',')[1], 'base64'));

  async function openCrop(file) {
    await page.goto(`${S}/#/ajouter`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-role="scan"]:not([hidden])');
    await (await page.$('[data-role="scan-file"]')).uploadFile(file);
    await page.waitForSelector('.modal--crop .crop__frame');
    await page.waitForFunction(() => document.querySelector('.crop__img')?.naturalWidth > 0);
    await sleep(350); // fin de l'animation d'ouverture
  }
  /** Couleurs de l'image aux quatre coins (à 12 px du bord) et au centre. */
  const sample = (dataUrl) => page.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const at = (px, py) => { const [r, g, b] = x.getImageData(px, py, 1, 1).data; return b > 150 && r < 100 ? 'bleu' : r > 150 && b < 120 ? 'rouge' : `${r},${g},${b}`; };
    const w = c.width; const h = c.height;
    return { w, h, colors: [at(12, 12), at(w - 12, 12), at(12, h - 12), at(w - 12, h - 12), at(w >> 1, h >> 1)] };
  }, dataUrl);

  await test('cadrage : un carré centré proposé, seule la zone cadrée part à l’IA et devient la couverture', async () => {
    fake.reply = () => tool({ reconnu: true, propositions: [{ ...WINGSPAN, nom: 'Boîte Bleue' }] });
    fake.seen.length = 0;
    await openCrop(`${TMP}/cible.png`);
    assert.match(await text(page, '.crop__head'), /Cadre la boîte.*Tire les coins autour du jeu/s);
    const initial = await page.$eval('.crop__frame', (f) => [f.style.left, f.style.top, f.style.width, f.style.height].map(parseFloat));
    assert.deepEqual(initial.map((v) => Math.round(v)), [8, 8, 84, 84]);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('crop__frame')), true, 'le cadre a le focus');
    // Au clavier, on serre le cadre exactement sur la boîte bleue (20 % → 80 %).
    for (let i = 0; i < 12; i += 1) await page.keyboard.down('Shift'), await page.keyboard.press('ArrowLeft'), await page.keyboard.press('ArrowUp'), await page.keyboard.up('Shift');
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight'), await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.scan__note--ok');
    assert.equal(await page.$('.modal--crop'), null);
    const sent = `data:image/jpeg;base64,${fake.seen[0].body.messages[0].content[0].source.data}`;
    const got = await sample(sent);
    assert.ok(Math.abs(got.w - 600) <= 2 && Math.abs(got.h - 600) <= 2, `${got.w}×${got.h}`);
    assert.deepEqual(got.colors, ['bleu', 'bleu', 'bleu', 'bleu', 'bleu'], 'rien du fond rouge n’est envoyé');
    const preview = await page.$eval('[data-role="preview"] .cover__img', (i) => i.src);
    assert.equal(preview, sent, 'la couverture est la zone cadrée');
  });

  await test('cadrage au doigt : un coin agrandit jusqu’au bord, l’intérieur déplace, sans sortir de la photo', async () => {
    fake.seen.length = 0;
    await openCrop(`${TMP}/cible.png`);
    const box = async (sel) => page.$eval(sel, (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; });
    const img = await box('.crop__img');
    let f = await box('.crop__frame');
    // Coin bas droit tiré bien au-delà de la photo : le cadre s'arrête au bord.
    await page.mouse.move(f.r - 4, f.b - 4);
    await page.mouse.down();
    await page.mouse.move(f.r + 300, f.b + 300, { steps: 6 });
    await page.mouse.up();
    f = await box('.crop__frame');
    assert.ok(Math.abs(f.r - img.r) < 1.5 && Math.abs(f.b - img.b) < 1.5, 'collé au bord bas droit');
    // Intérieur glissé loin vers le haut à gauche : le cadre s'arrête au coin de la photo.
    await page.mouse.move(f.l + f.w / 2, f.t + f.h / 2);
    await page.mouse.down();
    await page.mouse.move(f.l - 500, f.t - 500, { steps: 6 });
    await page.mouse.up();
    f = await box('.crop__frame');
    assert.ok(Math.abs(f.l - img.l) < 1.5 && Math.abs(f.t - img.t) < 1.5, 'collé au bord haut gauche');
    // Annuler : rien n'est envoyé, la fiche reste vide.
    await page.click('.modal--crop [data-act="cancel"]');
    assert.equal(await page.$('.modal--crop'), null);
    assert.equal(fake.seen.length, 0);
    assert.equal(await text(page, '[data-role="scan-status"]'), '');
    assert.equal((await values()).name, '');
  });

  await test('Échap ferme le cadrage sans rien envoyer ; la page redevient utilisable', async () => {
    fake.seen.length = 0;
    await openCrop(`${TMP}/boite.jpg`);
    assert.equal(await page.$eval('#app', (n) => n.inert), true, 'la page derrière est inactive');
    await page.keyboard.press('Escape');
    assert.equal(await page.$('.modal--crop'), null);
    assert.equal(fake.seen.length, 0);
    assert.equal(await page.$eval('#app', (n) => n.inert), false);
  });

  await test('cadrage sur téléphone : tout tient à l’écran, accessible en clair et en sombre', async () => {
    const problems = [];
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
      await openCrop(`${TMP}/boite.jpg`);
      const fit = await page.evaluate(() => {
        const ok = document.querySelector('.modal--crop [data-act="ok"]').getBoundingClientRect();
        const im = document.querySelector('.crop__img').getBoundingClientRect();
        return { okBottom: ok.bottom, vh: innerHeight, imgW: im.width, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      if (fit.okBottom > fit.vh) problems.push(`${scheme} : bouton Analyser hors de l’écran`);
      if (fit.imgW < 250) problems.push(`${scheme} : photo trop petite (${fit.imgW} px)`);
      if (fit.overflow > 0) problems.push(`${scheme} : la page dépasse`);
      if (scheme === 'light') {
        // Au doigt : le coin haut gauche tiré vers l'intérieur réduit le cadre.
        const before = await page.$eval('.crop__frame', (el) => el.getBoundingClientRect().toJSON());
        await page.touchscreen.touchStart(before.left + 4, before.top + 4);
        await page.touchscreen.touchMove(before.left + 60, before.top + 60);
        await page.touchscreen.touchMove(before.left + 80, before.top + 80);
        await page.touchscreen.touchEnd();
        const after = await page.$eval('.crop__frame', (el) => el.getBoundingClientRect().toJSON());
        if (!(after.width < before.width - 50 && Math.abs(after.right - before.right) < 1.5)) {
          problems.push(`toucher : le coin n’a pas suivi le doigt (${Math.round(before.width)} → ${Math.round(after.width)} px)`);
        }
      }
      await page.addScriptTag({ content: AXE });
      const v = await page.evaluate(async () => (await window.axe.run('.modal--crop', { resultTypes: ['violations'] })).violations
        .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id} (${x.nodes[0].target.join(' ')})`));
      if (v.length) problems.push(`${scheme} : ${v.join(', ')}`);
      await page.keyboard.press('Escape');
    }
    await page.setViewport({ width: 1200, height: 900 });
    await page.evaluate(() => localStorage.setItem('rollup.theme', 'light'));
    assert.deepEqual(problems, []);
  });

  await test('téléphone et accessibilité : panneau de scan et résultats, clair et sombre', async () => {
    const problems = [];
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      for (const reply of [
        () => tool({ reconnu: true, propositions: [WINGSPAN] }),
        () => tool({ reconnu: true, propositions: [{ ...WINGSPAN, nom: 'Wyrmspan', confiance: 'moyenne' }, { ...WINGSPAN, confiance: 'moyenne' }] }),
      ]) {
        await scan(reply);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wide > 0) problems.push(`${scheme} : la page dépasse de ${wide} px`);
        await page.addScriptTag({ content: AXE });
        const v = await page.evaluate(async () => (await window.axe.run('form', { resultTypes: ['violations'] })).violations
          .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id} (${x.nodes[0].target.join(' ')})`));
        if (v.length) problems.push(`${scheme} : ${v.join(', ')}`);
      }
    }
    await page.setViewport({ width: 1200, height: 900 });
    await page.evaluate(() => localStorage.setItem('rollup.theme', 'light'));
    assert.deepEqual(problems, []);
  });

  await ctx.close();
  await stop(srvS);
  anthropic.close();
}

console.log('\nCollection 0.4.0');
{
  const { DatabaseSync } = await import('node:sqlite');
  const { SEED_GAMES } = await import(`${ROOT}/js/seed.js`);
  const C = 'http://127.0.0.1:4104';
  const dirC = `${TMP}/c`;
  fs.rmSync(dirC, { recursive: true, force: true });
  fs.mkdirSync(dirC, { recursive: true });
  const apiC = async (p, init) => (await fetch(`${C}/api/${p}`, init)).json();

  // Images de test produites par Chrome : une couverture 0.3 (JPEG en data URL) et une photo à envoyer.
  const studio = await browser.newPage();
  await studio.goto(`${A}/healthz`);
  const images = await studio.evaluate(() => {
    const draw = (w, h, color) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h);
      x.fillStyle = '#fff'; x.font = 'bold 120px sans-serif'; x.fillText('AZ', 40, 200);
      return c;
    };
    return {
      legacy: draw(600, 600, '#1d4ed8').toDataURL('image/jpeg', 0.78),
      photo: draw(1600, 1200, '#15803d').toDataURL('image/png'),
    };
  });
  await studio.close();
  fs.writeFileSync(`${TMP}/cover.png`, Buffer.from(images.photo.split(',')[1], 'base64'));

  // Base telle que la laisse la 0.3.1 : couverture dans la base, démo sans marque.
  const legacy = new DatabaseSync(`${dirC}/rollup.db`);
  legacy.exec('CREATE TABLE games (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  const ins = legacy.prepare('INSERT INTO games VALUES (?, ?, ?, ?)');
  const old = '2025-11-02T18:00:00.000Z';
  const azul = { id: 'azul', name: 'Azul', image: images.legacy, minPlayers: 2, maxPlayers: 4, duration: 40, category: 'reflexion', complexity: 'facile', description: '', favorite: true, played: true, createdAt: old, updatedAt: old };
  ins.run(azul.id, JSON.stringify(azul), old, old);
  SEED_GAMES.forEach((g, i) => {
    const { demo, ...plain } = g;
    const row = { ...plain, id: `seed-${i}`, image: '', createdAt: old, updatedAt: old };
    ins.run(row.id, JSON.stringify(row), old, old);
  });
  legacy.prepare('INSERT INTO meta VALUES (?, ?)').run('seeded', 'true');
  legacy.close();
  const legacyBytes = JSON.stringify(azul).length;

  let logC = '';
  const srvC = await new Promise((resolve, reject) => {
    const p = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
      cwd: ROOT, env: { ...process.env, PORT: '4104', DATA_DIR: dirC, HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    servers.push(p);
    p.stdout.on('data', (d) => { logC += d; if (logC.includes('est prête')) resolve(p); });
    p.stderr.on('data', (d) => { logC += d; });
    p.on('exit', (c) => reject(new Error(`serveur arrêté (${c}) : ${logC}`)));
  });
  let devC;

  await test('mise à jour depuis la 0.3 : couvertures sorties de la base, jeux de démo reconnus', async () => {
    assert.match(logC, /1 couverture\(s\) rangée\(s\) en fichiers/);
    assert.match(logC, /12 jeu\(x\) de démo marqué\(s\)/);
    assert.match(logC, /copie de la base avant mise à jour : backups\/avant-remplacement\//);
    const res = await fetch(`${C}/api/games`);
    const raw = await res.text();
    const games = JSON.parse(raw);
    const a = games.find((g) => g.id === 'azul');
    assert.match(a.image, /^covers\/[a-f0-9]{32}\.jpg$/);
    assert.equal(a.updatedAt, old, 'la date de modification n’a pas bougé');
    assert.equal(games.filter((g) => g.demo).length, 12);
    assert.ok(raw.length < legacyBytes, `liste ${raw.length} o < ancienne fiche seule ${legacyBytes} o`);

    devC = await device(`${C}/#/bibliotheque`);
    await devC.page.waitForSelector('.demo-banner');
    assert.match(await text(devC.page, '.demo-banner'), /12 jeux de démo/);
    assert.equal((await devC.page.$$('.game-card__demo')).length, 12);
    const loaded = await devC.page.$$eval('.game-card .cover__img', (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).map((i) => i.getAttribute('src')));
    assert.ok(loaded.includes(a.image), 'la couverture d’Azul s’affiche depuis le fichier');
  });

  await test('couverture envoyée depuis le formulaire : rangée en fichier sur le NAS', async () => {
    const { page } = devC;
    await page.goto(`${C}/#/ajouter`, { waitUntil: 'networkidle0' });
    await page.type('#name', 'Cascadia');
    const input = await page.$('input[data-role="file"]');
    await input.uploadFile(`${TMP}/cover.png`);
    await page.waitForFunction(() => document.querySelector('[data-role="preview"] .cover__img')?.src.startsWith('data:image/jpeg'));
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.hash.startsWith('#/jeu/'));
    const id = page.url().split('#/jeu/')[1];
    const saved = await apiC(`games/${id}`);
    assert.match(saved.image, /^covers\/[a-f0-9]{32}\.jpg$/);
    const file = await fetch(`${C}/${saved.image}`);
    assert.equal(file.headers.get('content-type'), 'image/jpeg');
    assert.match(file.headers.get('cache-control'), /immutable/);
    const bytes = (await file.arrayBuffer()).byteLength;
    assert.ok(bytes > 1000 && bytes < 400_000, `${bytes} octets`);
    const inMemory = await page.evaluate(async (gid) => (await import('/js/store.js')).store.getById(gid).image, id);
    assert.equal(inMemory, saved.image, 'le navigateur garde le chemin, pas l’image en texte');
    await page.waitForFunction(() => document.querySelector('.detail__cover .cover__img')?.naturalWidth > 0);
    await page.goto(`${C}/#/jeu/${id}/modifier`, { waitUntil: 'networkidle0' });
    assert.equal(await page.$eval('#image', (n) => n.value), '', 'le champ URL reste vide pour une image envoyée');
  });

  await test('export JSON : les couvertures y sont réintégrées, et la restauration les range à nouveau', async () => {
    const { page } = devC;
    await page.goto(`${C}/#/parametres`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => {
      window.__blobs = [];
      const orig = URL.createObjectURL;
      URL.createObjectURL = (b) => { window.__blobs.push(b); return orig.call(URL, b); };
    });
    await page.click('[data-action="export-json"]');
    await page.waitForFunction(() => window.__blobs.length === 1);
    const result = await page.evaluate(async () => {
      const json = JSON.parse(await window.__blobs[0].text());
      const a = json.games.find((g) => g.name === 'Azul');
      const { store } = await import('/js/store.js');
      const { parseBackup } = await import('/js/io.js');
      const before = store.getById(a.id).image;
      await store.restore(parseBackup(JSON.stringify(json), 'rollup.json'));
      return { embedded: a.image.slice(0, 23), before, after: store.getById(a.id).image };
    });
    assert.equal(result.embedded, 'data:image/jpeg;base64,');
    assert.equal(result.after, result.before, 'même fichier après restauration');
  });

  await test('import BoardGameGeek : jeux possédés ajoutés, jeu déjà présent complété sans être écrasé', async () => {
    fs.writeFileSync(`${TMP}/bgg-collection.csv`, [
      'objectname,objectid,rating,numplays,weight,own,fortrade,want,wanttobuy,wanttoplay,prevowned,preordered,wishlist,comment,avgweight,minplayers,maxplayers,playingtime,yearpublished,itemtype',
      'Les Aventuriers du Rail,9209,8,14,0,1,0,0,0,0,0,0,0,"Le préféré, à 4",1.83,2,5,60,2004,standalone',
      'Terraforming Mars,167791,9,3,0,1,0,0,0,0,0,0,0,,3.26,1,5,120,2016,standalone',
      'Azul,230802,7,0,0,1,0,0,0,0,0,0,0,,1.76,2,4,45,2017,standalone',
      'Terraforming Mars: Prelude,247030,0,0,0,1,0,0,0,0,0,0,0,,2.6,1,5,0,2018,expansion',
      'Brass: Birmingham,224517,0,0,0,0,0,0,0,0,0,0,1,,3.86,2,4,120,2018,standalone',
    ].join('\n'));
    const { page } = devC;
    await page.goto(`${C}/#/parametres`, { waitUntil: 'networkidle0' });
    const before = await apiC('games/azul');
    await (await page.$('input[data-role="bgg-file"]')).uploadFile(`${TMP}/bgg-collection.csv`);
    await page.waitForSelector('#modal-root [data-act="ok"]');
    const msg = await text(page, '#modal-root');
    assert.match(msg, /Importer 3 jeux de BoardGameGeek/);
    assert.match(msg, /2 nouveaux jeux/);
    assert.match(msg, /1 jeu est déjà dans Rollup/);
    assert.match(msg, /1 extension et 1 jeu non possédé est ignoré|1 extension et 1 jeu non possédé sont ignorés/);
    await page.click('#modal-root [data-act="ok"]');
    await page.waitForFunction(() => /jeux ajoutés/.test(document.querySelector('.toast')?.textContent || ''));

    const games = await apiC('games');
    const ticket = games.find((g) => g.name === 'Les Aventuriers du Rail');
    assert.deepEqual(
      { bgg: ticket.bggId, year: ticket.year, cat: ticket.category, cx: ticket.complexity, played: ticket.played, d: ticket.duration },
      { bgg: '9209', year: 2004, cat: 'autres', cx: 'facile', played: true, d: 60 },
    );
    assert.ok(!games.some((g) => g.name.startsWith('Brass') || g.name.includes('Prelude')));
    const after = games.find((g) => g.id === 'azul');
    assert.equal(after.bggId, '230802');
    assert.equal(after.year, 2017);
    assert.equal(after.image, before.image, 'couverture gardée');
    assert.equal(after.category, 'reflexion', 'catégorie gardée');
    assert.equal(after.duration, 40, 'durée gardée');
    assert.ok(fs.readdirSync(`${dirC}/backups/avant-remplacement`).length >= 1, 'sauvegarde faite avant');

    await page.goto(`${C}/#/jeu/${ticket.id}`, { waitUntil: 'networkidle0' });
    assert.equal(await page.$eval('.detail__bgg', (a) => a.href), 'https://boardgamegeek.com/boardgame/9209');
    assert.match(await text(page, 'h1'), /\(2004\)/);
  });

  await test('le même export BGG passé par l’import générique : reconnu, rien en double', async () => {
    const { page } = devC;
    await page.goto(`${C}/#/parametres`, { waitUntil: 'networkidle0' });
    const count = (await apiC('games')).length;
    await (await page.$('input[data-role="import-file"]')).uploadFile(`${TMP}/bgg-collection.csv`);
    await page.waitForFunction(() => /Rien de nouveau/.test(document.querySelector('.toast')?.textContent || ''));
    assert.equal(await page.$('#modal-root .modal'), null);
    assert.equal((await apiC('games')).length, count);
  });

  await test('fiche : année et lien BoardGameGeek saisis à la main, lien invalide refusé', async () => {
    const { page } = devC;
    const cascadia = (await apiC('games')).find((g) => g.name === 'Cascadia');
    await page.goto(`${C}/#/jeu/${cascadia.id}/modifier`, { waitUntil: 'networkidle0' });
    await page.type('#bggId', 'cascadia');
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => !document.querySelector('[data-error="bggId"]').hidden);
    assert.match(page.url(), /modifier$/);
    await page.$eval('#bggId', (n) => { n.value = ''; });
    await page.type('#bggId', 'https://boardgamegeek.com/boardgame/295947/cascadia');
    await page.type('#year', '2021');
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => /#\/jeu\/[^/]+$/.test(location.hash));
    const saved = await apiC(`games/${cascadia.id}`);
    assert.equal(saved.bggId, '295947');
    assert.equal(saved.year, 2021);
    assert.equal(saved.image, cascadia.image, 'la couverture n’a pas bougé');
  });

  await test('retirer les jeux de démo depuis la bibliothèque, avec leurs parties', async () => {
    const { page } = devC;
    await page.goto(`${C}/#/bibliotheque`, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const p = await store.addPlayer('Théo');
      const demo = store.getAll().find((g) => g.demo);
      await store.savePlay({ gameId: demo.id, playerIds: [p.id], winnerIds: [p.id] });
      await store.savePlay({ gameId: 'azul', playerIds: [p.id], winnerIds: [p.id] });
    });
    await page.waitForSelector('.demo-banner [data-action="remove-demo"]');
    await page.click('.demo-banner [data-action="remove-demo"]');
    await page.waitForSelector('#modal-root [data-act="option"]');
    assert.match(await text(page, '#modal-root'), /Retirer 12 jeux de démo/);
    assert.match(await text(page, '#modal-root'), /Retirer aussi la partie enregistrée/);
    assert.equal(await page.$eval('#modal-root [data-act="option"]', (n) => n.checked), true);
    await page.click('#modal-root [data-act="ok"]');
    await page.waitForFunction(() => !document.querySelector('.demo-banner') && document.querySelectorAll('.game-card').length > 0);
    const games = await apiC('games');
    assert.equal(games.filter((g) => g.demo).length, 0);
    assert.deepEqual(games.map((g) => g.name).sort(), ['Azul', 'Cascadia', 'Les Aventuriers du Rail', 'Terraforming Mars']);
    const plays = await apiC('plays');
    assert.equal(plays.length, 1, 'seule la partie d’Azul reste');
    assert.equal(plays[0].gameId, 'azul');
    assert.equal((await page.$$('.game-card__demo')).length, 0);

    // Les Paramètres proposent de nouveau d'installer la démo, marquée.
    await page.goto(`${C}/#/parametres`, { waitUntil: 'networkidle0' });
    await page.click('[data-action="seed"]');
    await page.waitForSelector('[data-action="remove-demo"]');
    assert.equal((await apiC('games')).filter((g) => g.demo).length, 12);
  });

  await test('accessibilité : bibliothèque avec bandeau, fiche BGG et formulaire, clair et sombre', async () => {
    const axeSrc = AXE;
    const ticket = (await apiC('games')).find((g) => g.bggId === '9209');
    const { page } = devC;
    const problems = [];
    for (const scheme of ['light', 'dark']) {
      await page.evaluate((t) => localStorage.setItem('rollup.theme', t), scheme);
      for (const route of ['#/bibliotheque', `#/jeu/${ticket.id}`, `#/jeu/${ticket.id}/modifier`, '#/parametres']) {
        await page.goto(`${C}/${route}`, { waitUntil: 'networkidle0' });
        await page.reload({ waitUntil: 'networkidle0' });
        await sleep(300);
        await page.addScriptTag({ content: axeSrc });
        const v = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
          .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => `${x.id}×${x.nodes.length} (${x.nodes[0].target.join(' ')})`));
        if (v.length) problems.push(`${scheme} ${route} : ${v.join(', ')}`);
      }
    }
    // La fenêtre de retrait de la démo, avec sa case à cocher.
    await page.goto(`${C}/#/bibliotheque`, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      await store.savePlay({ gameId: store.demoGames()[0].id, playerIds: [] });
    });
    await page.waitForSelector('.demo-banner [data-action="remove-demo"]');
    await page.click('.demo-banner [data-action="remove-demo"]');
    await page.waitForSelector('#modal-root [data-act="option"]');
    await sleep(500);
    await page.addScriptTag({ content: axeSrc });
    const modal = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => x.id));
    if (modal.length) problems.push(`fenêtre démo : ${modal.join(', ')}`);
    await page.click('#modal-root [data-act="cancel"]');
    await page.evaluate(() => localStorage.setItem('rollup.theme', 'light'));
    assert.deepEqual(problems, []);
  });

  await test('le conteneur redémarre : couvertures et marques intactes, rien à migrer', async () => {
    const before = await apiC('games');
    await stop(srvC);
    logC = '';
    const again = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
      cwd: ROOT, env: { ...process.env, PORT: '4104', DATA_DIR: dirC, HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    servers.push(again);
    await new Promise((r) => again.stdout.on('data', (d) => { logC += d; if (logC.includes('est prête')) r(); }));
    assert.doesNotMatch(logC, /rangée\(s\) en fichiers|démo marqué|avant mise à jour/);
    const after = await apiC('games');
    assert.deepEqual(after.map((g) => [g.id, g.image, g.demo]).sort(), before.map((g) => [g.id, g.image, g.demo]).sort());
    for (const g of after.filter((x) => x.image.startsWith('covers/'))) {
      assert.equal((await fetch(`${C}/${g.image}`)).status, 200, g.name);
    }
    await devC.ctx.close();
    await stop(again);
  });
}

console.log('\nÉcran d’accueil de l’iPhone (0.6.1)');
await test('nom « Rollup » proposé, icône PNG trouvée partout où l’iPhone la cherche', async () => {
  const { ctx, page } = await device(`${A}/#/`);
  await page.waitForSelector('[data-action="draw"]');
  assert.equal(await page.title(), 'Rollup', 'accueil : le nom proposé est « Rollup »');
  await page.goto(`${A}/#/bibliotheque`, { waitUntil: 'networkidle0' });
  assert.equal(await page.title(), 'Rollup · Ma bibliothèque', 'ailleurs aussi, « Rollup » en tête (lettre R en secours)');
  const head = await page.evaluate(() => ({
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content,
    capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content,
    icon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
  }));
  assert.deepEqual(head, { title: 'Rollup', capable: 'yes', icon: 'assets/icon-180.png' });
  for (const p of ['/assets/icon-180.png', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png']) {
    const res = await fetch(`${A}${p}`);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('content-type'), 'image/png', p);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.readUInt32BE(16), 180, `${p} : 180 px de large`);
  }
  const manifest = await (await fetch(`${A}/manifest.webmanifest`)).json();
  assert.equal(manifest.name, 'Rollup');
  assert.ok(manifest.icons.length >= 3 && manifest.icons.every((i) => i.type === 'image/png'), 'aucune icône SVG, que l’iPhone ne sait pas utiliser');
  await ctx.close();
});

console.log('\nPassage du mode local au NAS');
await test('jeux restés dans le navigateur : transfert proposé puis effectué', async () => {
  const srvB = await startServer(4102, `${TMP}/b`);
  const B = 'http://127.0.0.1:4102';
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  // On simule un navigateur qui a utilisé Rollup 0.1.0 (mode local) à cette adresse.
  await page.goto(`${B}/healthz`);
  await page.evaluate(() => {
    const now = new Date().toISOString();
    localStorage.setItem('rollup.games.v1', JSON.stringify([
      { id: 'l1', name: 'Oath', minPlayers: 1, maxPlayers: 6, duration: 120, category: 'strategie', complexity: 'expert', createdAt: now },
      { id: 'l2', name: 'Codenames', minPlayers: 4, maxPlayers: 8, duration: 15, category: 'ambiance', complexity: 'facile', createdAt: now },
      { id: 'l3', name: 'Azul', minPlayers: 2, maxPlayers: 4, duration: 40, category: 'familial', complexity: 'facile', createdAt: now },
    ]));
    localStorage.setItem('rollup.meta.v1', JSON.stringify({ seeded: true }));
  });
  await page.goto(`${B}/#/`);
  await page.waitForSelector('#modal-root [data-act="ok"]');
  assert.match(await text(page, '#modal-root'), /3 jeux/);
  await page.click('#modal-root [data-act="ok"]');
  await page.waitForFunction(() => document.querySelector('[data-role="total"]')?.textContent === '3');
  const names = (await (await fetch(`${B}/api/games`)).json()).map((g) => g.name).sort();
  assert.deepEqual(names, ['Azul', 'Codenames', 'Oath'], 'les 3 jeux sont sur le NAS, sans la démo');

  // Un autre appareil ouvre ensuite : pas de question, pas de démo.
  const other = await device(`${B}/#/`);
  await other.page.waitForFunction(() => document.querySelector('[data-role="total"]')?.textContent === '3');
  assert.equal(await other.page.$('#modal-root .modal'), null);
  await other.ctx.close();
  await ctx.close();
  await stop(srvB);
});

console.log('\nMode local (sans serveur, python -m http.server)');
await test('sans serveur Rollup, l’appli retombe sur le stockage du navigateur', async () => {
  const py = spawn('python3', ['-m', 'http.server', '4103', '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  await sleep(1200);
  const { ctx, page } = await device('http://127.0.0.1:4103/#/parametres');
  await page.waitForFunction(() => /Mode local/.test(document.querySelector('[data-role="storage"]')?.textContent || ''), { timeout: 8000 });
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('rollup.games.v1') || '[]').length);
  assert.equal(local, 12, 'démo installée dans le navigateur');
  const saved = await page.evaluate(async () => {
    const { store } = await import('/js/store.js');
    const p = await store.addPlayer('Solo');
    await store.savePlay({ gameId: store.getAll()[0].id, playerIds: [p.id], winnerIds: [p.id] });
    return JSON.parse(localStorage.getItem('rollup.plays.v1') || '[]').length;
  });
  assert.equal(saved, 1, 'les parties fonctionnent aussi en mode local');
  await ctx.close();
  py.kill();
});

await browser.close();
for (const s of servers) s.kill();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${ok} test(s) réussi(s), ${fails.length} échec(s).\n`);
if (fails.length) console.log(`Échecs :\n${fails.map((f) => `  - ${f}`).join('\n')}\n`);
process.exit(fails.length ? 1 : 0);
