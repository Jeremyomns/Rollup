/* =============================================================
   store.js — COUCHE DONNÉES (persistance)
   La logique métier et l'interface ne parlent qu'au `store`.

   Trois collections : jeux (`games`), joueurs (`players`), parties (`plays`).
   Deux adaptateurs, même interface :
   - NAS  : l'API du serveur Rollup (base SQLite), partagée par tous les appareils ;
   - local : LocalStorage, pour ouvrir l'appli sans serveur (python -m http.server).
   Le bon adaptateur est choisi automatiquement au démarrage.
   ============================================================= */

import { normalizeGame } from './model.js';
import { normalizePlayer, validatePlayer, normalizePlay, validatePlay, sortPlayers, sortPlays, winnersFromScores, lastPlayedByGame, hasBeenPlayed } from './history.js';

const KEYS = {
  games: 'rollup.games.v1',
  players: 'rollup.players.v1',
  plays: 'rollup.plays.v1',
};
const META_KEY = 'rollup.meta.v1';
const MIGRATED_KEY = 'rollup.migrated-to-nas.v1';
const COLLECTIONS = Object.keys(KEYS);
const NORMALIZE = { games: normalizeGame, players: normalizePlayer, plays: normalizePlay };

/** Erreur « stockage plein » (mode local). */
export class StorageFullError extends Error {
  constructor() {
    super("L'espace de stockage du navigateur est plein. Supprime des images lourdes ou utilise des URLs d'images.");
    this.name = 'StorageFullError';
  }
}

/** Erreur renvoyée par le NAS, ou NAS injoignable. */
export class ServerError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ServerError';
    this.status = status;
  }
}

/** Supprimer un élément déjà supprimé (par un autre appareil) n'est pas une erreur. */
const alreadyGone = (err) => err instanceof ServerError && err.status === 404;
async function removeQuietly(adapter, coll, id) {
  try { await adapter.remove(coll, id); } catch (err) { if (!alreadyGone(err)) throw err; }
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
  const list = (coll) => {
    const data = readLocal(KEYS[coll], []);
    return Array.isArray(data) ? data : [];
  };

  return {
    name: 'local',
    shared: false,

    async list(coll) { return list(coll); },

    async put(coll, item) {
      const items = list(coll);
      const i = items.findIndex((x) => x.id === item.id);
      if (i >= 0) items[i] = item; else items.unshift(item);
      writeLocal(KEYS[coll], items);
    },

    async remove(coll, id) { writeLocal(KEYS[coll], list(coll).filter((x) => x.id !== id)); },
    async replaceAll(coll, items) { writeLocal(KEYS[coll], items); },
    async restore(library) { for (const coll of COLLECTIONS) writeLocal(KEYS[coll], library[coll] ?? []); },
    async getMeta() { return readLocal(META_KEY, {}); },
    async setMeta(key, value) { writeLocal(META_KEY, { ...readLocal(META_KEY, {}), [key]: value }); },

    async info() {
      const bytes = COLLECTIONS.reduce((sum, c) => sum + new Blob([localStorage.getItem(KEYS[c]) || '']).size, 0);
      return { storage: 'local', version: null, bytes, limit: 5 * 1024 * 1024, lastBackup: null };
    },
  };
}

/* ---------- Adaptateur NAS (API du serveur) ---------- */
export function createApiAdapter(base = 'api/') {
  /** Révision du serveur à laquelle correspondent les données en mémoire (null = inconnue). */
  let known = null;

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
      throw new ServerError(message, res.status);
    }
    // Notre propre écriture fait avancer la révision d'exactement 1 : on la suit, pour ne pas
    // tout relire juste après. Un saut plus grand = un autre appareil a écrit : on relira.
    const rev = Number(res.headers.get('X-Rollup-Revision'));
    if (method !== 'GET' && Number.isFinite(rev) && known !== null && rev === known + 1) known = rev;
    return res.status === 204 ? null : res.json();
  }

  const one = (coll, id) => `${coll}/${encodeURIComponent(id)}`;

  return {
    name: 'nas',
    shared: true,
    list: (coll) => call(coll),
    put: (coll, item) => call(one(coll, item.id), { method: 'PUT', body: item }),
    remove: (coll, id) => call(one(coll, id), { method: 'DELETE' }),
    replaceAll: (coll, items) => call(coll, { method: 'PUT', body: { [coll]: items } }),
    restore: (library) => call('library', { method: 'PUT', body: library }),
    getMeta: () => call('meta'),
    setMeta: (key, value) => call(`meta/${encodeURIComponent(key)}`, { method: 'PUT', body: { value } }),
    info: () => call('info'),
    backup: () => call('backups', { method: 'POST' }),
    /** Scan de la boîte : la photo part au NAS, qui interroge l'IA avec sa propre clé. */
    scan: (image) => call('scan', { method: 'POST', body: { image } }),
    scanCheck: () => call('scan/check', { method: 'POST', body: {} }),
    /** Révision actuelle du serveur : quelques octets, à comparer avant de tout relire. */
    revision: async () => (await call('revision')).revision,
    get knownRevision() { return known; },
    setKnownRevision(rev) { known = rev; },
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
  const data = readLocal(KEYS.games, []);
  return Array.isArray(data) ? data.filter((g) => String(g?.name ?? '').trim()) : [];
}
export const legacyAlreadyHandled = () => Boolean(readLocal(MIGRATED_KEY, false));
export function markLegacyHandled() {
  try { localStorage.setItem(MIGRATED_KEY, 'true'); } catch { /* sans importance */ }
}

/* ---------- Store ---------- */
export function createStore(initialAdapter = null) {
  let adapter = initialAdapter;
  const data = { games: [], players: [], plays: [] };
  let meta = {};
  let ready = false;
  const listeners = new Set();

  const notify = () => listeners.forEach((fn) => fn(data));
  const byCreation = (list) =>
    [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  async function loadAll() {
    // Révision lue AVANT les listes : si un autre appareil écrit pendant la lecture,
    // la révision gardée sera plus ancienne que les données, et la prochaine vérification relira.
    const rev = adapter.revision ? await adapter.revision() : null;
    const [games, players, plays, m] = await Promise.all([
      adapter.list('games'), adapter.list('players'), adapter.list('plays'), adapter.getMeta(),
    ]);
    data.games = byCreation((games ?? []).map(normalizeGame));
    data.players = sortPlayers((players ?? []).map(normalizePlayer));
    data.plays = sortPlays((plays ?? []).map(normalizePlay));
    meta = m ?? {};
    if (rev !== null) adapter.setKnownRevision(rev);
  }

  /** Empreinte légère des données : nombre d'éléments et dernière modification. */
  function signature() {
    return COLLECTIONS.map((c) => `${data[c].length}:${data[c].reduce((m, x) => (x.updatedAt > m ? x.updatedAt : m), '')}`)
      .join('|') + `|${JSON.stringify(meta)}`;
  }

  /**
   * Écrit un jeu et garde la version renvoyée par le NAS : une couverture importée
   * y devient un fichier (« covers/… »), plus légère à garder en mémoire et à renvoyer.
   */
  async function putGame(game) {
    const saved = await adapter.put('games', game);
    return saved?.id === game.id ? normalizeGame(saved) : game;
  }

  /**
   * Après une écriture en bloc : sur le NAS, on relit la version enregistrée
   * (couvertures rangées en fichiers) ; en local, `local()` met la mémoire à jour.
   */
  async function settle(local) {
    if (adapter.shared) await loadAll();
    else local();
  }

  /** Disponibilité du scan par l'IA (lue dans /api/info). */
  let scanInfo = null;

  /** Date de la dernière partie de chaque jeu, recalculée seulement si l'historique a changé. */
  let lastCache = { plays: null, map: new Map() };
  function lastPlayed() {
    if (lastCache.plays !== data.plays) lastCache = { plays: data.plays, map: lastPlayedByGame(data.plays) };
    return lastCache.map;
  }

  /** Ajoute ou remplace un élément en mémoire, après écriture réussie. */
  function keep(coll, item) {
    const others = data[coll].filter((x) => x.id !== item.id);
    if (coll === 'games') data.games = byCreation([item, ...others]);
    if (coll === 'players') data.players = sortPlayers([...others, item]);
    if (coll === 'plays') data.plays = sortPlays([item, ...others]);
  }

  return {
    /** Choisit l'adaptateur et charge les données, une seule fois. */
    async init() {
      if (ready) return data.games;
      if (!adapter) adapter = await detectAdapter();
      await loadAll();
      ready = true;
      return data.games;
    },

    /**
     * Relit les données (un autre appareil a pu les modifier).
     * Ne redessine que si quelque chose a réellement changé.
     * @returns {Promise<boolean>} vrai si les données ont changé
     */
    async reload({ silent = false } = {}) {
      // Sur le NAS : rien n'a changé depuis la dernière lecture ? Alors rien à télécharger.
      if (adapter.revision && adapter.knownRevision !== null) {
        const rev = await adapter.revision();
        if (rev === adapter.knownRevision) return false;
      }
      const before = signature();
      await loadAll();
      const changed = signature() !== before;
      if (changed && !silent) notify();
      return changed;
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    get adapterName() { return adapter?.name ?? 'inconnu'; },
    /** Vrai quand la bibliothèque est sur le NAS, commune à tous les appareils. */
    get isShared() { return Boolean(adapter?.shared); },

    /* ================= Jeux ================= */
    getAll() { return data.games; },
    getById(id) { return data.games.find((g) => g.id === id) ?? null; },
    count() { return data.games.length; },

    async add(input) {
      const draft = normalizeGame({ ...input, id: null, createdAt: new Date().toISOString() });
      const game = await putGame(draft);  // on écrit d'abord : en cas d'échec, rien ne change à l'écran
      keep('games', game);
      notify();
      return game;
    },

    async update(id, patch) {
      const current = this.getById(id);
      if (!current) throw new Error('Jeu introuvable.');
      const updated = await putGame(normalizeGame({ ...current, ...patch, id, createdAt: current.createdAt }));
      keep('games', updated);
      notify();
      return updated;
    },

    async remove(id) {
      await removeQuietly(adapter, 'games', id);
      data.games = data.games.filter((g) => g.id !== id);
      notify();
    },

    async toggleFavorite(id) {
      const g = this.getById(id);
      return g ? this.update(id, { favorite: !g.favorite }) : null;
    },

    /* ----- « Déjà joué », d'après l'historique (0.5.0) ----- */
    /** Map(gameId → date de la dernière partie notée). */
    lastPlayed,
    /** Date de la dernière partie notée d'un jeu, ou null. */
    lastPlayedOf(id) { return lastPlayed().get(id) ?? null; },
    /** Déjà joué : une partie notée, ou la case « Déjà joué avant Rollup ». */
    isPlayed(game) { return hasBeenPlayed(game, lastPlayed()); },
    /** Même règle, prête à passer aux filtres. */
    isPlayedFn() { const last = lastPlayed(); return (game) => hasBeenPlayed(game, last); },
    /** Tirage qui favorise les jeux oubliés (réglage de la bibliothèque, actif d'office). */
    weightedDraw() { return this.getMeta('weightedDraw', true) !== false; },

    /** Case « Déjà joué avant Rollup » (les parties notées comptent d'office). */
    async togglePlayed(id) {
      const g = this.getById(id);
      return g ? this.update(id, { played: !g.played }) : null;
    },

    /** Remplace tous les jeux (import « remplacer », vidage). L'historique est conservé. */
    async replaceAll(list) {
      const next = list.map(normalizeGame).filter((g) => g.name);
      await adapter.replaceAll('games', next);
      await settle(() => { data.games = byCreation(next); });
      notify();
      return data.games;
    },

    /**
     * Ajoute des jeux sans écraser l'existant. Doublons repérés par nom
     * (sans tenir compte de la casse) et mis à jour.
     */
    async merge(list) {
      // Sur le NAS, on repart de l'état le plus récent pour ne rien écraser
      // de ce qu'un autre appareil aurait ajouté entre-temps.
      if (adapter.shared) await this.reload({ silent: true });

      let next = [...data.games];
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
      await adapter.replaceAll('games', next);
      await settle(() => { data.games = byCreation(next); });
      notify();
      return { added, updated };
    },

    /**
     * Applique `fn(jeux actuels) → nouvelle liste` en partant de l'état le plus récent
     * (import BoardGameGeek). Sur le NAS, une copie de sécurité est faite avant.
     */
    async mergeWith(fn) {
      if (adapter.shared) await this.reload({ silent: true });
      const result = fn(data.games);
      const next = result.games.map(normalizeGame).filter((g) => g.name);
      await adapter.replaceAll('games', next);
      await settle(() => { data.games = byCreation(next); });
      notify();
      return result;
    },

    /* ----- Jeux de démonstration ----- */
    demoGames() { return data.games.filter((g) => g.demo); },

    /** Parties enregistrées sur les jeux de démo. */
    demoPlays() {
      const ids = new Set(this.demoGames().map((g) => g.id));
      return data.plays.filter((p) => ids.has(p.gameId));
    },

    /**
     * Retire les jeux de démo en une fois (et, si demandé, leurs parties).
     * Les vrais jeux et le reste de l'historique ne sont pas touchés.
     */
    async removeDemo({ withPlays = false } = {}) {
      if (adapter.shared) await this.reload({ silent: true });
      const demoIds = new Set(this.demoGames().map((g) => g.id));
      if (!demoIds.size) return { games: 0, plays: 0 };
      const keptGames = data.games.filter((g) => !demoIds.has(g.id));
      const keptPlays = withPlays ? data.plays.filter((p) => !demoIds.has(p.gameId)) : data.plays;
      const removedPlays = data.plays.length - keptPlays.length;
      if (removedPlays) await adapter.replaceAll('plays', keptPlays);
      await adapter.replaceAll('games', keptGames);
      await settle(() => {
        data.games = byCreation(keptGames);
        data.plays = sortPlays(keptPlays);
      });
      notify();
      return { games: demoIds.size, plays: removedPlays };
    },

    /** Restaure une sauvegarde complète (jeux, joueurs, parties). */
    async restore(library) {
      const next = {
        games: (library.games ?? []).map(normalizeGame).filter((g) => g.name),
        players: (library.players ?? []).map(normalizePlayer).filter((p) => p.name),
        plays: (library.plays ?? []).map(normalizePlay).filter((p) => p.gameId || p.gameName),
      };
      await adapter.restore(next);
      await settle(() => {
        data.games = byCreation(next.games);
        data.players = sortPlayers(next.players);
        data.plays = sortPlays(next.plays);
      });
      notify();
      return { games: next.games.length, players: next.players.length, plays: next.plays.length };
    },

    /* ================= Joueurs ================= */
    players() { return data.players; },
    getPlayer(id) { return data.players.find((p) => p.id === id) ?? null; },

    async addPlayer(name) {
      const player = normalizePlayer({ name });
      const errors = validatePlayer(player, data.players);
      if (errors.name) throw new Error(errors.name);
      await adapter.put('players', player);
      keep('players', player);
      notify();
      return player;
    },

    async renamePlayer(id, name) {
      const current = this.getPlayer(id);
      if (!current) throw new Error('Joueur introuvable.');
      const updated = normalizePlayer({ ...current, name });
      const errors = validatePlayer(updated, data.players);
      if (errors.name) throw new Error(errors.name);
      await adapter.put('players', updated);
      keep('players', updated);
      notify();
      return updated;
    },

    /** Nombre de parties d'un joueur (un joueur qui a joué ne peut pas être supprimé). */
    playCountOf(id) {
      return data.plays.filter((p) => p.playerIds.includes(id)).length;
    },

    async removePlayer(id) {
      const used = this.playCountOf(id);
      if (used) throw new Error(`Ce joueur figure dans ${used} partie${used > 1 ? 's' : ''} : renomme-le plutôt.`);
      await removeQuietly(adapter, 'players', id);
      data.players = data.players.filter((p) => p.id !== id);
      notify();
    },

    /* ================= Parties ================= */
    plays() { return data.plays; },
    getPlay(id) { return data.plays.find((p) => p.id === id) ?? null; },

    /**
     * Enregistre une partie (nouvelle si pas d'id). Le nom du jeu est recopié,
     * le gagnant déduit des points s'il n'a pas été choisi, et le jeu passe en « déjà joué ».
     */
    async savePlay(input) {
      const game = this.getById(input.gameId);
      const current = input.id ? this.getPlay(input.id) : null;
      let play = normalizePlay({
        ...current,
        ...input,
        gameName: game?.name ?? input.gameName ?? current?.gameName,
        createdAt: current?.createdAt,
      });
      if (play.mode === 'versus' && !play.winnerIds.length) {
        play = { ...play, winnerIds: winnersFromScores(play) };
      }
      const errors = validatePlay(play);
      if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);

      await adapter.put('plays', play);
      keep('plays', play);
      // « Déjà joué » se déduit désormais des parties : la case du jeu n'est plus touchée.
      notify();
      return play;
    },

    async removePlay(id) {
      await removeQuietly(adapter, 'plays', id);
      data.plays = data.plays.filter((p) => p.id !== id);
      notify();
    },

    /* ================= Métadonnées ================= */
    getMeta(name, fallback = null) {
      return name in meta ? meta[name] : fallback;
    },

    async setMeta(name, value) {
      await adapter.setMeta(name, value);
      meta = { ...meta, [name]: value };
    },

    /** État du stockage pour la page Paramètres. */
    info() { return adapter.info(); },

    /* ----- Scan de la boîte par l'IA (0.6.0) ----- */
    /**
     * Le scan est-il disponible ? Seulement sur le NAS, et si la clé y est configurée.
     * Réponse gardée une minute : le formulaire ne redemande pas à chaque ouverture.
     */
    async scanStatus({ refresh = false } = {}) {
      if (!adapter.scan) return { enabled: false, model: null, local: true };
      if (!refresh && scanInfo && Date.now() - scanInfo.at < 60_000) return scanInfo.value;
      try {
        const value = (await adapter.info()).scan ?? { enabled: false, model: null };
        scanInfo = { at: Date.now(), value };
        return value;
      } catch {
        return { enabled: false, model: null };
      }
    },
    /** Photo (data URL) → { found, reason, candidates[] } */
    scanBox(image) { return adapter.scan(image); },
    checkScan() { return adapter.scanCheck(); },

    /** Sauvegarde immédiate (NAS uniquement). */
    async backup() {
      if (!adapter.backup) throw new Error('Les sauvegardes ne sont disponibles que sur le NAS.');
      return adapter.backup();
    },
  };
}

/** Instance unique utilisée par toute l'application. */
export const store = createStore();
