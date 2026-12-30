/* =============================================================
   bgg.js — Import de la collection BoardGameGeek (export CSV)
   Sur BGG : Collection › Download › « owned ». Le fichier reçu
   (colonnes objectname, objectid, minplayers…) est reconnu tel quel.
   Partagé avec les tests : aucune dépendance au navigateur.
   ============================================================= */

import { parseCSV, slug } from './io.js';

/** Poids BGG (1 léger → 5 lourd) vers les trois niveaux de Rollup. */
export function weightToComplexity(weight) {
  const w = Number(weight);
  if (!Number.isFinite(w) || w <= 0) return 'intermediaire'; // pas de vote : le niveau du milieu
  if (w < 2) return 'facile';
  if (w < 3) return 'intermediaire';
  return 'expert';
}

const num = (v) => {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/** Clé de comparaison des noms : sans casse, accents ni ponctuation. */
export const nameKey = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Lit un export de collection BGG.
 * @returns {null | { games: object[], skipped: { expansions: number, notOwned: number } }}
 *          null si le fichier n'est pas un export BGG.
 */
export function parseBGGExport(text) {
  const rows = parseCSV(String(text ?? '').trim());
  if (!rows.length) return null;
  const headers = rows[0].map(slug);
  if (!headers.includes('objectname') || !headers.includes('objectid')) return null;

  const at = Object.fromEntries(headers.map((h, i) => [h, i]));
  const col = (row, name) => (name in at ? String(row[at[name]] ?? '').trim() : '');
  const hasOwn = 'own' in at;

  const games = [];
  const skipped = { expansions: 0, notOwned: 0 };
  const seen = new Set();

  for (const row of rows.slice(1)) {
    const name = col(row, 'objectname');
    const bggId = col(row, 'objectid').replace(/\D/g, '');
    if (!name) continue;
    if (col(row, 'itemtype').toLowerCase() === 'expansion' || /expansion/i.test(col(row, 'subtype'))) {
      skipped.expansions += 1;
      continue;
    }
    if (hasOwn && col(row, 'own') !== '1') { // liste de souhaits, ancien jeu, simple note…
      skipped.notOwned += 1;
      continue;
    }
    if (bggId && seen.has(bggId)) continue; // même jeu en plusieurs exemplaires
    if (bggId) seen.add(bggId);

    const min = num(col(row, 'minplayers'));
    const max = num(col(row, 'maxplayers'));
    const time = num(col(row, 'playingtime')) || num(col(row, 'maxplaytime')) || num(col(row, 'minplaytime'));
    games.push({
      name,
      bggId,
      year: num(col(row, 'yearpublished')) || null,
      minPlayers: min || 1,
      maxPlayers: Math.max(max || min || 1, min || 1),
      duration: time || 30,
      complexity: weightToComplexity(num(col(row, 'avgweight')) || num(col(row, 'weight'))),
      category: 'autres', // l'export BGG ne donne pas les catégories
      played: num(col(row, 'numplays')) > 0,
      description: col(row, 'comment'),
    });
  }
  return { games, skipped };
}

/**
 * Fusionne une collection BGG avec la bibliothèque, sans rien écraser.
 * Un jeu déjà présent (même identifiant BGG, ou même nom) n'est que complété :
 * lien BGG, année, description vide, « déjà joué » si BGG compte des parties.
 * @returns {{ games: object[], added: number, completed: number, unchanged: number }}
 */
export function mergeBGG(existing, incoming) {
  const byBgg = new Map(existing.filter((g) => g.bggId).map((g) => [g.bggId, g]));
  const byName = new Map(existing.map((g) => [nameKey(g.name), g]));
  const patched = new Map();
  const added = [];
  const addedKeys = new Set();
  let completed = 0;
  let unchanged = 0;

  for (const inc of incoming) {
    const key = nameKey(inc.name);
    if ((inc.bggId && addedKeys.has(`#${inc.bggId}`)) || addedKeys.has(key)) continue;
    const match = (inc.bggId && byBgg.get(inc.bggId)) || byName.get(key);
    if (!match) {
      added.push(inc);
      addedKeys.add(key);
      if (inc.bggId) addedKeys.add(`#${inc.bggId}`);
      continue;
    }
    const current = patched.get(match.id) ?? match;
    const patch = {};
    if (!current.bggId && inc.bggId) patch.bggId = inc.bggId;
    if (!current.year && inc.year) patch.year = inc.year;
    if (!current.description && inc.description) patch.description = inc.description;
    if (!current.played && inc.played) patch.played = true;
    if (Object.keys(patch).length) {
      patched.set(match.id, { ...current, ...patch });
      completed += 1;
    } else {
      unchanged += 1;
    }
  }

  return {
    games: [...added, ...existing.map((g) => patched.get(g.id) ?? g)],
    added: added.length,
    completed,
    unchanged,
  };
}
