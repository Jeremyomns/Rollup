/* =============================================================
   history.js — LOGIQUE MÉTIER des parties et des joueurs
   Normalisation, validation, classement, dates relatives.
   Aucune dépendance au DOM ni au stockage : partagé avec le serveur.
   ============================================================= */

/* ---------- Référentiels ---------- */

export const PERIODS = [
  { id: 'month', label: 'Ce mois' },
  { id: 'year', label: 'Cette année' },
  { id: 'all', label: 'Depuis toujours' },
];

export const MODES = { versus: 'versus', coop: 'coop' };
export const PLAYER_NAME_MAX = 40;
const MAX_PLAYERS_PER_PLAY = 20;

/* ---------- Outils ---------- */

function newId(prefix) {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Date du jour au format AAAA-MM-JJ, dans le fuseau local (pas en UTC). */
export function todayISO(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const isISODate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
};

/** Nombre de jours entiers entre deux dates AAAA-MM-JJ (b − a). */
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** Nom propre : espaces superflus retirés. */
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const nameKey = (s) => cleanName(s).toLocaleLowerCase('fr');

/* ---------- Joueurs ---------- */

export function normalizePlayer(input = {}) {
  const now = new Date().toISOString();
  return {
    id: input.id || newId('p'),
    name: cleanName(input.name).slice(0, PLAYER_NAME_MAX),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
}

/**
 * @param {Object} input        joueur à valider
 * @param {Array}  existing     joueurs déjà enregistrés (pour l'unicité du nom)
 */
export function validatePlayer(input, existing = []) {
  const errors = {};
  const name = cleanName(input?.name);
  if (!name) errors.name = 'Indique un prénom ou un surnom.';
  else if (name.length > PLAYER_NAME_MAX) errors.name = `${PLAYER_NAME_MAX} caractères maximum.`;
  else if (existing.some((p) => p.id !== input.id && nameKey(p.name) === nameKey(name))) {
    errors.name = `« ${name} » existe déjà.`;
  }
  return errors;
}

export function sortPlayers(players) {
  return [...players].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
}

/* ---------- Parties ---------- */

/**
 * Forme d'une partie :
 * { id, gameId, gameName, date: 'AAAA-MM-JJ', playerIds: [],
 *   mode: 'versus' | 'coop',
 *   winnerIds: [],              // versus : gagnant(s), plusieurs en cas d'égalité, vide = non noté
 *   coopResult: 'win' | 'loss' | null,
 *   scores: { [playerId]: nombre },   // facultatif
 *   createdAt, updatedAt }
 * Le nom du jeu est recopié : l'historique reste lisible même si le jeu est supprimé.
 */
export function normalizePlay(input = {}) {
  const now = new Date().toISOString();
  const playerIds = [...new Set((Array.isArray(input.playerIds) ? input.playerIds : [])
    .map(String).filter(Boolean))].slice(0, MAX_PLAYERS_PER_PLAY);
  const mode = input.mode === MODES.coop ? MODES.coop : MODES.versus;

  const winnerIds = mode === MODES.versus
    ? [...new Set((Array.isArray(input.winnerIds) ? input.winnerIds : []).map(String))]
      .filter((id) => playerIds.includes(id))
    : [];

  const scores = {};
  if (input.scores && typeof input.scores === 'object') {
    for (const id of playerIds) {
      const raw = input.scores[id];
      if (raw === '' || raw === null || raw === undefined) continue;
      const n = Number(raw);
      if (Number.isFinite(n)) scores[id] = Math.round(n * 100) / 100;
    }
  }

  return {
    id: input.id || newId('j'),
    gameId: String(input.gameId ?? ''),
    gameName: cleanName(input.gameName).slice(0, 120),
    date: isISODate(input.date) ? input.date : todayISO(),
    playerIds,
    mode,
    winnerIds,
    coopResult: mode === MODES.coop && ['win', 'loss'].includes(input.coopResult) ? input.coopResult : null,
    scores,
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
}

export function validatePlay(input, now = new Date()) {
  const errors = {};
  if (!String(input?.gameId ?? '').trim() && !cleanName(input?.gameName)) {
    errors.game = 'Choisis le jeu auquel vous avez joué.';
  }
  if (!isISODate(input?.date)) {
    errors.date = 'Date invalide.';
  } else if (daysBetween(todayISO(now), input.date) > 1) {
    // Un jour de marge : le serveur et le téléphone n'ont pas forcément le même fuseau.
    errors.date = 'La date ne peut pas être dans le futur.';
  }
  const players = Array.isArray(input?.playerIds) ? input.playerIds : [];
  if (players.length > MAX_PLAYERS_PER_PLAY) errors.playerIds = `${MAX_PLAYERS_PER_PLAY} joueurs maximum.`;
  const winners = Array.isArray(input?.winnerIds) ? input.winnerIds : [];
  if (winners.some((id) => !players.includes(id))) errors.winnerIds = 'Le gagnant doit faire partie des joueurs.';
  if (input?.coopResult && !['win', 'loss'].includes(input.coopResult)) errors.coopResult = 'Résultat inconnu.';
  return errors;
}

/** Plus récente d'abord : par date de partie, puis par heure d'enregistrement. */
export function sortPlays(plays) {
  return [...plays].sort((a, b) =>
    b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Joueurs de la dernière partie : pré-cochés pour la suivante (souvent la même bande). */
export function lastPlayerIds(plays) {
  return sortPlays(plays)[0]?.playerIds ?? [];
}

/** Si des points sont saisis mais pas de gagnant, le meilleur score l'emporte (égalité possible). */
export function winnersFromScores(play) {
  const entries = Object.entries(play.scores ?? {});
  if (!entries.length) return [];
  const best = Math.max(...entries.map(([, v]) => v));
  return entries.filter(([, v]) => v === best).map(([id]) => id);
}

/* ---------- Périodes et statistiques ---------- */

export function inPeriod(play, period, now = new Date()) {
  if (period === 'all') return true;
  const today = todayISO(now);
  if (period === 'year') return play.date.slice(0, 4) === today.slice(0, 4);
  if (period === 'month') return play.date.slice(0, 7) === today.slice(0, 7);
  return true;
}

/**
 * Classement des joueurs sur une période.
 * - « Victoires » et « taux » ne portent que sur les parties en compétition dont le
 *   gagnant a été noté : une partie sans résultat ne fait baisser personne.
 * - Les coopératives comptent dans les parties jouées, et à part (victoires collectives).
 * Tri : victoires, puis taux de victoire, puis nombre de parties, puis nom.
 */
export function computeRanking(plays, players, { period = 'all', now = new Date() } = {}) {
  const byId = new Map(players.map((p) => [p.id, p]));
  const stats = new Map();
  const row = (id) => {
    if (!stats.has(id)) {
      stats.set(id, { player: byId.get(id), plays: 0, decided: 0, wins: 0, coopPlays: 0, coopWins: 0, lastDate: null });
    }
    return stats.get(id);
  };

  for (const play of plays) {
    if (!inPeriod(play, period, now)) continue;
    for (const id of play.playerIds) {
      if (!byId.has(id)) continue;
      const s = row(id);
      s.plays += 1;
      if (!s.lastDate || play.date > s.lastDate) s.lastDate = play.date;
      if (play.mode === MODES.coop) {
        s.coopPlays += 1;
        if (play.coopResult === 'win') s.coopWins += 1;
      } else if (play.winnerIds.length) {
        s.decided += 1;
        if (play.winnerIds.includes(id)) s.wins += 1;
      }
    }
  }

  const list = [...stats.values()].map((s) => ({ ...s, winRate: s.decided ? s.wins / s.decided : 0 }));
  list.sort((a, b) =>
    b.wins - a.wins
    || b.winRate - a.winRate
    || b.plays - a.plays
    || a.player.name.localeCompare(b.player.name, 'fr', { sensitivity: 'base' }));

  // Rang partagé en cas d'égalité parfaite (victoires et taux) : 1, 1, 3…
  let rank = 0;
  return list.map((s, i) => {
    const prev = list[i - 1];
    if (!prev || prev.wins !== s.wins || prev.winRate !== s.winRate) rank = i + 1;
    return { ...s, rank };
  });
}

/** Nombre de parties et date de la dernière, pour un jeu. */
export function gameHistory(plays, gameId) {
  const own = sortPlays(plays.filter((p) => p.gameId === gameId));
  return { count: own.length, lastDate: own[0]?.date ?? null, plays: own };
}

/* ---------- « Déjà joué » et tirage (0.5.0) ---------- */

/** Date de la dernière partie notée de chaque jeu : Map(gameId → 'AAAA-MM-JJ'). */
export function lastPlayedByGame(plays) {
  const last = new Map();
  for (const p of plays) {
    if (!last.has(p.gameId) || p.date > last.get(p.gameId)) last.set(p.gameId, p.date);
  }
  return last;
}

/**
 * Un jeu est « déjà joué » s'il a une partie notée dans Rollup,
 * ou si sa case « Déjà joué avant Rollup » est cochée.
 */
export const hasBeenPlayed = (game, last) => Boolean(game.played || last.has(game.id));

/**
 * Poids d'un jeu dans le tirage qui favorise les jeux oubliés.
 * Joué aujourd'hui : 1 ; puis +1 tous les 45 jours, jusqu'à 5 (6 mois et plus).
 * Jamais joué : 5. Joué avant Rollup sans partie notée : 4 (ancienneté inconnue).
 * Aucun poids n'est nul : tous les jeux restent possibles.
 */
export const DRAW_WEIGHT = { min: 1, max: 5, daysPerStep: 45, playedBeforeRollup: 4 };

export function drawWeight(game, lastDate, now = new Date()) {
  if (!lastDate) return game.played ? DRAW_WEIGHT.playedBeforeRollup : DRAW_WEIGHT.max;
  const days = Math.max(0, daysBetween(lastDate, todayISO(now)));
  return Math.min(DRAW_WEIGHT.max, DRAW_WEIGHT.min + days / DRAW_WEIGHT.daysPerStep);
}

/**
 * Tirage parmi une liste déjà filtrée. Avec `weighted`, chaque jeu a une chance
 * proportionnelle à son poids ; sinon, même chance pour tous.
 * `excludeId` évite de ressortir deux fois de suite le même jeu (sauf s'il est seul).
 */
export function pickGame(candidates, {
  weighted = false, last = new Map(), excludeId = null, now = new Date(), random = Math.random,
} = {}) {
  if (!candidates.length) return null;
  const pool = excludeId && candidates.length > 1 ? candidates.filter((g) => g.id !== excludeId) : candidates;
  if (!weighted) return pool[Math.floor(random() * pool.length)];
  const weights = pool.map((g) => drawWeight(g, last.get(g.id), now));
  let target = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i += 1) {
    target -= weights[i];
    if (target < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/* ---------- Statistiques d'un jeu ---------- */

/**
 * Chiffres d'un jeu tirés de son historique.
 * @returns {{ count, versus, coop, coopWins, lastDate, avgPlayers, champions, topWins, best }}
 *   champions : joueurs les plus titrés (plusieurs en cas d'égalité), topWins leur nombre de victoires ;
 *   best : meilleur score { score, player, date } ou null.
 */
export function gameStats(plays, gameId, players) {
  const byId = new Map(players.map((p) => [p.id, p]));
  const own = plays.filter((p) => p.gameId === gameId);
  const wins = new Map();
  let best = null;
  let seats = 0;
  let counted = 0;
  let coop = 0;
  let coopWins = 0;
  let lastDate = null;

  for (const play of own) {
    if (!lastDate || play.date > lastDate) lastDate = play.date;
    if (play.playerIds.length) { seats += play.playerIds.length; counted += 1; }
    if (play.mode === MODES.coop) {
      coop += 1;
      if (play.coopResult === 'win') coopWins += 1;
      continue;
    }
    for (const id of play.winnerIds) {
      if (byId.has(id)) wins.set(id, (wins.get(id) ?? 0) + 1);
    }
    for (const [id, score] of Object.entries(play.scores ?? {})) {
      const n = Number(score);
      if (!byId.has(id) || !Number.isFinite(n)) continue;
      if (!best || n > best.score || (n === best.score && play.date < best.date)) {
        best = { score: n, player: byId.get(id), date: play.date };
      }
    }
  }

  const topWins = Math.max(0, ...wins.values());
  const champions = topWins
    ? [...wins.entries()].filter(([, n]) => n === topWins).map(([id]) => byId.get(id))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
    : [];

  return {
    count: own.length,
    versus: own.length - coop,
    coop,
    coopWins,
    lastDate,
    avgPlayers: counted ? seats / counted : null,
    champions,
    topWins,
    best,
  };
}

/* ---------- Dates lisibles ---------- */

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « 12 mars 2026 » */
export function formatDate(iso) {
  if (!isISODate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d === 1 ? '1er' : d} ${MONTHS[m - 1]} ${y}`;
}

/** « mars 2026 », pour regrouper l'historique par mois. */
export function monthLabel(iso) {
  const [y, m] = iso.split('-').map(Number);
  const label = `${MONTHS[m - 1]} ${y}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** « aujourd'hui », « hier », « il y a 3 jours », « il y a 2 mois »… */
export function relativeDay(iso, now = new Date()) {
  if (!isISODate(iso)) return '';
  const days = daysBetween(iso, todayISO(now));
  if (days <= 0) return 'aujourd’hui';
  if (days === 1) return 'hier';
  if (days < 7) return `il y a ${days} jours`;
  if (days < 30) {
    const w = Math.floor(days / 7);
    return `il y a ${w} semaine${w > 1 ? 's' : ''}`;
  }
  if (days < 365) return `il y a ${Math.floor(days / 30)} mois`;
  const y = Math.floor(days / 365);
  return `il y a ${y} an${y > 1 ? 's' : ''}`;
}
