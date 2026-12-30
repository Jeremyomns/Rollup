/* =============================================================
   server/db.js — Base SQLite de Rollup + sauvegardes
   Trois collections : jeux, joueurs, parties. Chaque élément est rangé
   tel quel (JSON) ; sa forme est définie une seule fois, dans js/model.js
   et js/history.js, partagés avec le navigateur.
   ============================================================= */

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeGame, COVER_PATH } from '../js/model.js';
import { isSeedName } from '../js/seed.js';
import { normalizePlayer, normalizePlay } from '../js/history.js';
import { createCoverStore } from './covers.js';

/** Collections connues et leur fonction de normalisation. */
export const COLLECTIONS = {
  games: normalizeGame,
  players: normalizePlayer,
  plays: normalizePlay,
};

/** Combien de copies garder dans chaque dossier de sauvegarde. */
const KEEP = { auto: 14, 'avant-remplacement': 10, manuelle: 30 };

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  // Millisecondes incluses : deux sauvegardes dans la même seconde ne s'écrasent pas.
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
};

export function openDatabase(dataDir) {
  const file = path.join(dataDir, 'rollup.db');
  const backupRoot = path.join(dataDir, 'backups');
  const covers = createCoverStore(dataDir);
  const db = new DatabaseSync(file);

  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  for (const table of Object.keys(COLLECTIONS)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id         TEXT PRIMARY KEY,
        data       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  // Révision : un compteur qui change à chaque écriture. Les appareils le consultent
  // (quelques octets) et ne retéléchargent la bibliothèque que s'il a bougé.
  db.exec(`
    CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL);
    INSERT OR IGNORE INTO revision (id, value) VALUES (1, 0);`);

  // Requêtes préparées par collection (les noms de table viennent de COLLECTIONS, jamais de l'extérieur).
  const sql = {};
  for (const table of Object.keys(COLLECTIONS)) {
    sql[table] = {
      all: db.prepare(`SELECT data FROM ${table} ORDER BY created_at DESC`),
      get: db.prepare(`SELECT data, created_at FROM ${table} WHERE id = ?`),
      upsert: db.prepare(`
        INSERT INTO ${table} (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
      remove: db.prepare(`DELETE FROM ${table} WHERE id = ?`),
      clear: db.prepare(`DELETE FROM ${table}`),
      count: db.prepare(`SELECT COUNT(*) AS n FROM ${table}`),
    };
  }
  const metaAll = db.prepare('SELECT key, value FROM meta');
  const metaGet = db.prepare('SELECT value FROM meta WHERE key = ?');
  const metaSet = db.prepare(`
    INSERT INTO meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`);

  const revGet = db.prepare('SELECT value FROM revision WHERE id = 1');
  const revBump = db.prepare('UPDATE revision SET value = value + 1 WHERE id = 1');
  const bump = () => { revBump.run(); };

  /** Avant écriture : une couverture importée (data URL) devient un fichier. */
  const prepare = (coll, raw) => (coll === 'games' && raw && typeof raw === 'object'
    ? { ...raw, image: covers.externalize(raw.image) }
    : raw);

  const known = (coll) => {
    if (!Object.hasOwn(COLLECTIONS, coll)) throw new Error(`Collection inconnue : ${coll}`);
    return sql[coll];
  };

  /** Exécute `fn` dans une transaction : tout ou rien. */
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Copie cohérente de la base dans backups/<kind>, couvertures comprises.
   * Seules les KEEP[kind] copies les plus récentes sont gardées.
   */
  function backup(kind = 'manuelle') {
    const dir = path.join(backupRoot, kind);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `rollup-${stamp()}.db`);
    if (fs.existsSync(target)) fs.rmSync(target);
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    // Les couvertures vont avec : le dossier backups/ se suffit à lui-même pour tout restaurer.
    covers.syncTo(path.join(backupRoot, 'covers'));

    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
    for (const old of files.slice(0, Math.max(files.length - (KEEP[kind] ?? 10), 0))) {
      fs.rmSync(path.join(dir, old), { force: true });
    }
    return target;
  }

  /*
   * Avant toute migration, une copie de la base telle qu'elle est : revenir à la
   * version précédente reste possible (backups/avant-remplacement).
   */
  const legacyRows = sql.games.all.all().map((row) => JSON.parse(row.data));
  const needsMigration = legacyRows.some((g) => String(g.image ?? '').startsWith('data:image/'))
    || (!metaGet.get('_demoMarked') && legacyRows.some((g) => !g.demo && isSeedName(g.name)));
  const preMigrationBackup = needsMigration ? backup('avant-remplacement') : null;

  /**
   * Migration (0.4.0) : les couvertures importées avant cette version sont rangées
   * dans la base sous forme de data URL. On les sort en fichiers, une seule fois.
   * La date de modification des jeux n'est pas touchée.
   */
  let migratedCovers = 0;
  for (const row of sql.games.all.all()) {
    const game = JSON.parse(row.data);
    if (!String(game.image ?? '').startsWith('data:image/')) continue;
    const image = covers.externalize(game.image);
    if (image === game.image) continue;
    const moved = { ...game, image };
    sql.games.upsert.run(moved.id, JSON.stringify(moved), moved.createdAt, moved.updatedAt);
    migratedCovers += 1;
  }
  if (migratedCovers) bump();

  /**
   * Migration (0.4.0) : les jeux de démo installés avant cette version reçoivent leur
   * marque « démo » (ils portent tous des noms inventés). Une seule fois.
   */
  let markedDemo = 0;
  if (!metaGet.get('_demoMarked')) { // « _ » : drapeau interne, jamais renvoyé par /api/meta
    for (const row of sql.games.all.all()) {
      const game = JSON.parse(row.data);
      if (game.demo || !isSeedName(game.name)) continue;
      const marked = { ...game, demo: true };
      sql.games.upsert.run(marked.id, JSON.stringify(marked), marked.createdAt, marked.updatedAt);
      markedDemo += 1;
    }
    metaSet.run('_demoMarked', 'true');
    if (markedDemo) bump();
  }

  /* Couvertures : on recopie celles qui manquent, on range celles qui ne servent plus. */
  const backupCovers = path.join(backupRoot, 'covers');
  const usedCovers = new Set(
    sql.games.all.all()
      .map((row) => String(JSON.parse(row.data).image ?? ''))
      .filter((img) => COVER_PATH.test(img))
      .map((img) => img.slice('covers/'.length)),
  );
  const healedCovers = covers.heal(usedCovers, backupCovers);
  const prunedCovers = covers.prune(usedCovers, backupCovers);

  /** Vide une collection et la remplit avec `list` (éléments invalides et doublons ignorés). */
  function fill(coll, list) {
    const q = known(coll);
    q.clear.run();
    const seen = new Set();
    let n = 0;
    for (const raw of Array.isArray(list) ? list : []) {
      if (!raw || typeof raw !== 'object') continue;
      const item = COLLECTIONS[coll](prepare(coll, raw));
      if ((coll === 'games' || coll === 'players') && !item.name) continue;
      if (coll === 'plays' && !item.gameId && !item.gameName) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      q.upsert.run(item.id, JSON.stringify(item), item.createdAt, item.updatedAt);
      n += 1;
    }
    return n;
  }

  return {
    file,
    dataDir,
    covers,
    /** Ce que le démarrage a fait (affiché dans le journal du conteneur). */
    startup: { migratedCovers, markedDemo, healedCovers, prunedCovers, preMigrationBackup },

    list(coll) {
      return known(coll).all.all().map((row) => JSON.parse(row.data));
    },

    get(coll, id) {
      const row = known(coll).get.get(id);
      return row ? JSON.parse(row.data) : null;
    },

    /** Crée ou met à jour un élément. La date de création d'origine est conservée. */
    put(coll, id, raw) {
      const q = known(coll);
      const existing = q.get.get(id);
      const item = COLLECTIONS[coll](prepare(coll, { ...raw, id, createdAt: existing?.created_at ?? raw.createdAt }));
      q.upsert.run(item.id, JSON.stringify(item), item.createdAt, item.updatedAt);
      bump();
      return item;
    },

    remove(coll, id) {
      const gone = known(coll).remove.run(id).changes > 0;
      if (gone) bump();
      return gone;
    },

    count(coll) {
      return known(coll).count.get().n;
    },

    /** Remplace une collection entière. Atomique. */
    replaceAll(coll, list) {
      return transaction(() => {
        const n = fill(coll, list);
        bump();
        return n;
      });
    },

    /** Restaure une sauvegarde complète (jeux, joueurs, parties) en une seule opération. */
    restore(library) {
      return transaction(() => {
        const counts = {};
        for (const coll of Object.keys(COLLECTIONS)) counts[coll] = fill(coll, library?.[coll]);
        bump();
        return counts;
      });
    },

    getMeta() {
      const meta = {};
      for (const { key, value } of metaAll.all()) {
        if (key.startsWith('_')) continue;
        try { meta[key] = JSON.parse(value); } catch { meta[key] = value; }
      }
      return meta;
    },

    setMeta(key, value) {
      metaSet.run(key, JSON.stringify(value ?? null));
      bump();
    },

    /** Numéro de révision actuel des données. */
    revision() {
      return revGet.get().value;
    },

    /** Taille de la base sur le disque (journal WAL compris). */
    sizeBytes() {
      return [file, `${file}-wal`].reduce((sum, f) => {
        try { return sum + fs.statSync(f).size; } catch { return sum; }
      }, 0);
    },

    /** Base vide ? (aucun jeu, joueur ni partie) */
    isEmpty() {
      return Object.keys(COLLECTIONS).every((c) => this.count(c) === 0);
    },

    /** Copie cohérente de la base (voir plus haut). */
    backup,

    /** Date de la sauvegarde la plus récente, tous dossiers confondus. */
    lastBackup(kind = null) {
      let latest = null;
      const kinds = kind ? [kind] : Object.keys(KEEP);
      for (const k of kinds) {
        const dir = path.join(backupRoot, k);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.db')) continue;
          const t = fs.statSync(path.join(dir, f)).mtime;
          if (!latest || t > latest) latest = t;
        }
      }
      return latest;
    },

    close() {
      db.close();
    },
  };
}
