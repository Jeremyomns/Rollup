/* =============================================================
   store.js — COUCHE DONNÉES (persistance)
   La logique métier et l'interface ne parlent qu'au `store`.

   Deux adaptateurs, même interface :
   - NAS  : l'API du serveur Rollup (base SQLite), partagée par tous les appareils ;
   - local : LocalStorage, pour ouvrir l'appli sans serveur (python -m http.server).
   Le bon adaptateur est choisi automatiquement au démarrage.
   ============================================================= */

import { normalizeGame } from './model.js';

const GAMES_KEY = 'rollup.games.v1';
const META_KEY = 'rollup.meta.v1';
const MIGRATED_KEY = 'rollup.migrated-to-nas.v1';

/** Erreur « stockage plein » (mode local). */
export class StorageFullError extends Error {
  constructor() {
    super("L'espace de stockage du navigateur est plein. Supprime des images lourdes ou utilise des URLs d'images.");
    this.name = 'StorageFullError';
  }
}

/** Erreur renvoyée par le NAS, ou NAS injoignable. */
export class ServerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ServerError';
  }
}

/* ---------- Adaptateur LocalStorage ---------- */
function readLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    if (err?.name === 'QuotaExceededError' || err?.code === 22) throw new StorageFullError();
    throw err;
  }
}

export function createLocalStorageAdapter() {
  const list = () => {
    const data = readLocal(GAMES_KEY, []);
    return Array.isArray(data) ? data : [];
  };

  return {
    name: 'local',
    shared: false,

    async load() { return list(); },

    async put(game) {
      const games = list();
      const i = games.findIndex((g) => g.id === game.id);
      if (i >= 0) games[i] = game; else games.unshift(game);
      writeLocal(GAMES_KEY, games);
    },

    async remove(id) { writeLocal(GAMES_KEY, list().filter((g) => g.id !== id)); },
    async replaceAll(games) { writeLocal(GAMES_KEY, games); },
    async getMeta() { return readLocal(META_KEY, {}); },
    async setMeta(key, value) { writeLocal(META_KEY, { ...readLocal(META_KEY, {}), [key]: value }); },

    async info() {
      const bytes = new Blob([localStorage.getItem(GAMES_KEY) || '']).size;
      return { storage: 'local', version: null, bytes, limit: 5 * 1024 * 1024, lastBackup: null };
    },
  };
}

/* ---------- Adaptateur NAS (API du serveur) ---------- */
export function createApiAdapter(base = 'api/') {
  async function call(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        cache: 'no-store',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ServerError('Le NAS ne répond pas. Vérifie ta connexion et que le conteneur Rollup tourne.');
    }
    if (!res.ok) {
      let message = `Le NAS a refusé l'opération (erreur ${res.status}).`;
      try { message = (await res.json()).error || message; } catch { /* réponse non JSON */ }
      throw new ServerError(message);
    }
    return res.status === 204 ? null : res.json();
  }

  const one = (id) => `games/${encodeURIComponent(id)}`;

  return {
    name: 'nas',
    shared: true,
    load: () => call('games'),
    put: (game) => call(one(game.id), { method: 'PUT', body: game }),
    remove: (id) => call(one(id), { method: 'DELETE' }),
    replaceAll: (games) => call('games', { method: 'PUT', body: { games } }),
    getMeta: () => call('meta'),
    setMeta: (key, value) => call(`meta/${encodeURIComponent(key)}`, { method: 'PUT', body: { value } }),
    info: () => call('info'),
    backup: () => call('backups', { method: 'POST' }),
  };
}

/** Un serveur Rollup répond-il à cette adresse ? Sinon : mode local. */
export async function detectAdapter() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch('api/info', { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const info = await res.json();
      if (info?.app === 'rollup') return createApiAdapter();
    }
  } catch { /* pas de serveur : mode local */ }
  return createLocalStorageAdapter();
}

/* ---------- Jeux restés dans ce navigateur (avant le passage au NAS) ---------- */
export function legacyLocalGames() {
  const data = readLocal(GAMES_KEY, []);
  return Array.isArray(data) ? data.filter((g) => String(g?.name ?? '').trim()) : [];
}
export const legacyAlreadyHandled = () => Boolean(readLocal(MIGRATED_KEY, false));
export function markLegacyHandled() {
  try { localStorage.setItem(MIGRATED_KEY, 'true'); } catch { /* sans importance */ }
}

/* ---------- Store ---------- */
export function createStore(initialAdapter = null) {
  let adapter = initialAdapter;
  let games = [];
  let meta = {};
  let ready = false;
  const listeners = new Set();

  const notify = () => listeners.forEach((fn) => fn(games));
  const sortByCreation = (list) =>
    [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  return {
    /** Choisit l'adaptateur et charge les données, une seule fois. */
    async init() {
      if (ready) return games;
      if (!adapter) adapter = await detectAdapter();
      games = sortByCreation((await adapter.load()).map(normalizeGame));
      meta = (await adapter.getMeta()) ?? {};
      ready = true;
      return games;
    },

    /** Relit les données (un autre appareil a pu les modifier). */
    async reload({ silent = false } = {}) {
      games = sortByCreation((await adapter.load()).map(normalizeGame));
      meta = (await adapter.getMeta()) ?? {};
      if (!silent) notify();
      return games;
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    get adapterName() { return adapter?.name ?? 'inconnu'; },
    /** Vrai quand la bibliothèque est sur le NAS, commune à tous les appareils. */
    get isShared() { return Boolean(adapter?.shared); },

    getAll() { return games; },
    getById(id) { return games.find((g) => g.id === id) ?? null; },
    count() { return games.length; },

    async add(input) {
      const game = normalizeGame({ ...input, id: null, createdAt: new Date().toISOString() });
      await adapter.put(game);          // on écrit d'abord : en cas d'échec, rien ne change à l'écran
      games = [game, ...games];
      notify();
      return game;
    },

    async update(id, patch) {
      const current = this.getById(id);
      if (!current) throw new Error('Jeu introuvable.');
      const updated = normalizeGame({ ...current, ...patch, id, createdAt: current.createdAt });
      await adapter.put(updated);
      games = games.map((g) => (g.id === id ? updated : g));
      notify();
      return updated;
    },

    async remove(id) {
      await adapter.remove(id);
      games = games.filter((g) => g.id !== id);
      notify();
    },

    async toggleFavorite(id) {
      const g = this.getById(id);
      return g ? this.update(id, { favorite: !g.favorite }) : null;
    },

    async togglePlayed(id) {
      const g = this.getById(id);
      return g ? this.update(id, { played: !g.played }) : null;
    },

    /** Remplace toute la bibliothèque (import « remplacer », vidage). */
    async replaceAll(list) {
      const next = list.map(normalizeGame).filter((g) => g.name);
      await adapter.replaceAll(next);
      games = sortByCreation(next);
      notify();
      return games;
    },

    /**
     * Ajoute une liste sans écraser l'existant. Doublons repérés par nom
     * (sans tenir compte de la casse) et mis à jour.
     */
    async merge(list) {
      // Sur le NAS, on repart de l'état le plus récent pour ne rien écraser
      // de ce qu'un autre appareil aurait ajouté entre-temps.
      if (adapter.shared) await this.reload({ silent: true });

      let next = [...games];
      let added = 0;
      let updated = 0;
      const byName = new Map(next.map((g) => [g.name.toLowerCase(), g]));

      for (const raw of list) {
        const incoming = normalizeGame(raw);
        if (!incoming.name) continue;
        const existing = byName.get(incoming.name.toLowerCase());
        if (existing) {
          const merged = { ...incoming, id: existing.id, createdAt: existing.createdAt };
          next = next.map((g) => (g.id === existing.id ? merged : g));
          byName.set(incoming.name.toLowerCase(), merged);
          updated += 1;
        } else {
          next = [incoming, ...next];
          byName.set(incoming.name.toLowerCase(), incoming);
          added += 1;
        }
      }
      await adapter.replaceAll(next);
      games = sortByCreation(next);
      notify();
      return { added, updated };
    },

    /* ---- Métadonnées (ex. « démo déjà installée ») ---- */
    getMeta(name, fallback = null) {
      return name in meta ? meta[name] : fallback;
    },

    async setMeta(name, value) {
      await adapter.setMeta(name, value);
      meta = { ...meta, [name]: value };
    },

    /** État du stockage pour la page Paramètres. */
    info() { return adapter.info(); },

    /** Sauvegarde immédiate (NAS uniquement). */
    async backup() {
      if (!adapter.backup) throw new Error('Les sauvegardes ne sont disponibles que sur le NAS.');
      return adapter.backup();
    },
  };
}

/** Instance unique utilisée par toute l'application. */
export const store = createStore();
