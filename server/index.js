/* =============================================================
   server/index.js — Démarrage de Rollup
   Variables : PORT (3000), DATA_DIR (/data), HOST (0.0.0.0)
   ============================================================= */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { scannerFromEnv } from './scan.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const DAY = 24 * 60 * 60 * 1000;

/** Message clair si le dossier de données est absent ou non inscriptible. */
function checkDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const probe = path.join(DATA_DIR, '.ecriture-test');
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe);
    return true;
  } catch (err) {
    const uid = process.getuid?.();
    const gid = process.getgid?.();
    let owner = null;
    try {
      const st = fs.statSync(DATA_DIR);
      owner = `${st.uid}:${st.gid}`;
    } catch { /* dossier absent */ }

    console.error('');
    console.error('Rollup ne peut pas démarrer : impossible d\'écrire dans le dossier de données.');
    if (!owner) {
      console.error(`Le dossier ${DATA_DIR} n'existe pas dans le conteneur.`);
      console.error('Crée le dossier docker/rollup/data sur le NAS, vérifie la ligne « volumes » du projet, puis redéploie.');
    } else {
      console.error(`Le conteneur tourne avec l'utilisateur ${uid}:${gid}, mais le dossier appartient à ${owner}.`);
      console.error('Dans la configuration du projet, remplace la ligne « user » par :');
      console.error(`    user: "${owner}"`);
      console.error('puis redéploie.');
    }
    console.error(`(détail : ${err.code || err.message})`);
    console.error('');
    return false;
  }
}

if (!checkDataDir()) {
  // On laisse le temps au message d'être lu dans le journal avant le redémarrage.
  setTimeout(() => process.exit(1), 5000);
} else {
  const db = openDatabase(DATA_DIR);
  const done = db.startup;
  if (done.preMigrationBackup) console.log(`[rollup] copie de la base avant mise à jour : ${path.relative(DATA_DIR, done.preMigrationBackup)}`);
  if (done.migratedCovers) console.log(`[rollup] ${done.migratedCovers} couverture(s) rangée(s) en fichiers dans data/covers`);
  if (done.markedDemo) console.log(`[rollup] ${done.markedDemo} jeu(x) de démo marqué(s)`);
  if (done.healedCovers) console.log(`[rollup] ${done.healedCovers} couverture(s) recopiée(s) depuis backups/covers`);
  if (done.prunedCovers) console.log(`[rollup] ${done.prunedCovers} couverture(s) inutilisée(s) rangée(s) (une copie reste dans backups/covers)`);

  /** Sauvegarde quotidienne : au démarrage si la dernière date de plus de 20 h, puis chaque heure on vérifie. */
  const autoBackup = () => {
    try {
      if (db.isEmpty()) return;
      const last = db.lastBackup('auto');
      if (!last || Date.now() - last.getTime() > DAY - 4 * 60 * 60 * 1000) {
        const file = db.backup('auto');
        console.log(`[rollup] sauvegarde automatique : ${path.relative(DATA_DIR, file)}`);
      }
    } catch (err) {
      console.error('[rollup] sauvegarde automatique impossible :', err.message);
    }
  };
  autoBackup();
  const timer = setInterval(autoBackup, 60 * 60 * 1000);
  timer.unref();

  const scanner = scannerFromEnv();
  console.log(scanner.enabled
    ? `[rollup] scan des boîtes activé (modèle ${scanner.model})`
    : '[rollup] scan des boîtes désactivé (pas de ANTHROPIC_API_KEY)');
  const server = http.createServer(createApp({ db, staticDir: root, version, scanner }));
  server.requestTimeout = 60_000;

  server.listen(PORT, HOST, () => {
    console.log(`Rollup ${version} est prête sur le port ${PORT} (${db.count('games')} jeux, ${db.count('plays')} parties, données dans ${DATA_DIR})`);
  });

  const stop = (signal) => {
    console.log(`[rollup] arrêt (${signal})`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
