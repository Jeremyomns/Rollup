/* =============================================================
   server/db.js — Base SQLite de la bibliothèque + sauvegardes
   Chaque jeu est rangé tel quel (JSON) : la forme d'un jeu est définie
   une seule fois, dans js/model.js, partagé avec le navigateur.
   ============================================================= */

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeGame } from '../js/model.js';

/** Combien de copies garder dans chaque dossier de sauvegarde. */
const KEEP = { auto: 14, 'avant-remplacement': 10, manuelle: 30 };

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function openDatabase(dataDir) {
  const file = path.join(dataDir, 'rollup.db');
  const backupRoot = path.join(dataDir, 'backups');
  const db = new DatabaseSync(file);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS games (
      id         TEXT PRIMARY KEY,
      data       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const sql = {
    all: db.prepare('SELECT data FROM games ORDER BY created_at DESC'),
    get: db.prepare('SELECT data, created_at FROM games WHERE id = ?'),
    upsert: db.prepare(`
      INSERT INTO games (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
    remove: db.prepare('DELETE FROM games WHERE id = ?'),
    clear: db.prepare('DELETE FROM games'),
    count: db.prepare('SELECT COUNT(*) AS n FROM games'),
    metaAll: db.prepare('SELECT key, value FROM meta'),
    metaSet: db.prepare(`
      INSERT INTO meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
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

  function write(raw, keepCreatedAt) {
    const game = normalizeGame({ ...raw, createdAt: keepCreatedAt ?? raw.createdAt });
    sql.upsert.run(game.id, JSON.stringify(game), game.createdAt, game.updatedAt);
    return game;
  }

  return {
    file,

    listGames() {
      return sql.all.all().map((row) => JSON.parse(row.data));
    },

    getGame(id) {
      const row = sql.get.get(id);
      return row ? JSON.parse(row.data) : null;
    },

    /** Crée ou met à jour un jeu. La date de création d'origine est conservée. */
    putGame(id, raw) {
      const existing = sql.get.get(id);
      return write({ ...raw, id }, existing?.created_at);
    },

    deleteGame(id) {
      return sql.remove.run(id).changes > 0;
    },

    /** Remplace toute la bibliothèque (import, vidage). Atomique. */
    replaceAll(list) {
      return transaction(() => {
        sql.clear.run();
        const seen = new Set();
        let n = 0;
        for (const raw of list) {
          if (!String(raw?.name ?? '').trim()) continue;
          const game = normalizeGame(raw);
          if (seen.has(game.id)) continue;
          seen.add(game.id);
          sql.upsert.run(game.id, JSON.stringify(game), game.createdAt, game.updatedAt);
          n += 1;
        }
        return n;
      });
    },

    count() {
      return sql.count.get().n;
    },

    getMeta() {
      const meta = {};
      for (const { key, value } of sql.metaAll.all()) {
        try { meta[key] = JSON.parse(value); } catch { meta[key] = value; }
      }
      return meta;
    },

    setMeta(key, value) {
      sql.metaSet.run(key, JSON.stringify(value ?? null));
    },

    /** Taille de la base sur le disque (journal WAL compris). */
    sizeBytes() {
      return [file, `${file}-wal`].reduce((sum, f) => {
        try { return sum + fs.statSync(f).size; } catch { return sum; }
      }, 0);
    },

    /**
     * Copie cohérente de la base dans backups/<kind>/, puis ménage :
     * seules les KEEP[kind] copies les plus récentes sont gardées.
     */
    backup(kind = 'manuelle') {
      const dir = path.join(backupRoot, kind);
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, `rollup-${stamp()}.db`);
      if (fs.existsSync(target)) fs.rmSync(target);
      db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);

      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
      for (const old of files.slice(0, Math.max(files.length - (KEEP[kind] ?? 10), 0))) {
        fs.rmSync(path.join(dir, old), { force: true });
      }
      return target;
    },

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
