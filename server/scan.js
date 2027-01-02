/* =============================================================
   server/scan.js — Reconnaître un jeu sur la photo de sa boîte
   Le navigateur envoie la photo au NAS ; le NAS l'envoie à l'API
   Claude d'Anthropic avec la clé ANTHROPIC_API_KEY, qui ne quitte
   jamais le NAS. Réponse : une fiche de jeu à vérifier avant
   d'enregistrer. Aucune dépendance : fetch de Node.
   ============================================================= */

import { CATEGORIES, COMPLEXITIES, normalizeGame } from '../js/model.js';

/** Modèle par défaut : le plus économique qui lit les images. */
export const DEFAULT_MODEL = 'claude-haiku-5-5';

/** Taille maximale d'une photo acceptée (après décodage). */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export class ScanError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------- Ce que l'on demande à l'IA ---------- */

const SYSTEM = [
  'Tu identifies des jeux de société à partir d’une photo de leur boîte, pour remplir la fiche d’une collection personnelle.',
  'Réponds uniquement avec l’outil fiche_jeu.',
  'N’invente rien : si la photo ne montre pas un jeu de société que tu reconnais, mets reconnu à false et explique pourquoi dans raison.',
  'Le nombre de joueurs, la durée et l’âge sont souvent imprimés sur la boîte : lis-les quand ils sont visibles plutôt que de les déduire.',
  'Garde le nom écrit sur la boîte (par exemple l’édition française) ; si tu hésites entre plusieurs jeux, propose-les du plus au moins probable.',
].join(' ');

const CATEGORY_HELP = [
  'strategie : jeux de gestion, de développement ou de conquête (Catan, Terraforming Mars)',
  'cooperation : tous les joueurs ensemble contre le jeu (Pandemic, L’Île interdite)',
  'ambiance : jeux de groupe rapides, de bluff, de rapidité ou de rire (Codenames, Dixit, Skull)',
  'reflexion : jeux abstraits, casse-têtes, placement de tuiles (Azul, Patchwork)',
  'familial : jeux accessibles pour tous les âges (Les Aventuriers du Rail, Carcassonne)',
  'cartes : jeux joués surtout avec des cartes (Love Letter, The Mind)',
  'autres : si aucune ne convient',
].join(' ; ');

export const TOOL = {
  name: 'fiche_jeu',
  description: 'Renvoie la fiche du jeu de société visible sur la photo.',
  input_schema: {
    type: 'object',
    properties: {
      reconnu: { type: 'boolean', description: 'true si la photo montre un jeu de société que tu identifies.' },
      raison: { type: 'string', description: 'Si reconnu vaut false : pourquoi, en une courte phrase en français.' },
      propositions: {
        type: 'array',
        maxItems: 3,
        description: 'Le jeu reconnu ; si tu hésites, jusqu’à 3 jeux possibles, du plus au moins probable. Vide si non reconnu.',
        items: {
          type: 'object',
          properties: {
            nom: { type: 'string', description: 'Nom du jeu tel qu’écrit sur la boîte.' },
            annee: { type: 'integer', description: 'Année de sortie, ou 0 si tu ne la connais pas.' },
            joueurs_min: { type: 'integer' },
            joueurs_max: { type: 'integer' },
            duree_minutes: { type: 'integer', description: 'Durée moyenne d’une partie, en minutes.' },
            categorie: { type: 'string', enum: CATEGORIES.map((c) => c.id), description: CATEGORY_HELP },
            complexite: {
              type: 'string',
              enum: COMPLEXITIES.map((c) => c.id),
              description: 'facile : règles expliquées en quelques minutes ; intermediaire : un peu de pratique ; expert : jeu exigeant (poids BGG au-delà de 3).',
            },
            description: { type: 'string', description: 'Une ou deux phrases en français qui présentent le jeu, sans superlatifs.' },
            confiance: { type: 'string', enum: ['haute', 'moyenne', 'faible'], description: 'Confiance dans l’identification du jeu.' },
            chiffres_surs: { type: 'boolean', description: 'true si le nombre de joueurs et la durée sont lus sur la boîte ou bien connus.' },
          },
          required: ['nom', 'joueurs_min', 'joueurs_max', 'duree_minutes', 'categorie', 'complexite', 'confiance'],
        },
      },
    },
    required: ['reconnu', 'propositions'],
  },
};

/* ---------- Lecture de la réponse ---------- */

const clampText = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Fiche proposée par l'IA → champs de Rollup, bornés comme n'importe quel jeu. */
export function toCandidate(p) {
  const g = normalizeGame({
    name: clampText(p?.nom, 120),
    minPlayers: p?.joueurs_min,
    maxPlayers: p?.joueurs_max,
    duration: p?.duree_minutes,
    category: CATEGORIES.some((c) => c.id === p?.categorie) ? p.categorie : 'autres',
    complexity: COMPLEXITIES.some((c) => c.id === p?.complexite) ? p.complexite : 'intermediaire',
    description: clampText(p?.description, 400),
    year: p?.annee,
  });
  return {
    name: g.name,
    year: g.year,
    minPlayers: g.minPlayers,
    maxPlayers: g.maxPlayers,
    duration: g.duration,
    category: g.category,
    complexity: g.complexity,
    description: g.description,
    confidence: ['haute', 'moyenne', 'faible'].includes(p?.confiance) ? p.confiance : 'faible',
    verify: p?.chiffres_surs !== true, // chiffres à vérifier, sauf si l'IA les a lus sur la boîte
  };
}

/** Réponse de l'outil → { found, reason, candidates } */
export function readToolAnswer(input) {
  const candidates = (Array.isArray(input?.propositions) ? input.propositions : [])
    .slice(0, 3)
    .map(toCandidate)
    .filter((c) => c.name);
  const found = input?.reconnu === true && candidates.length > 0;
  return {
    found,
    reason: found ? '' : clampText(input?.raison, 200) || 'Aucun jeu reconnu sur cette photo.',
    candidates: found ? candidates : [],
  };
}

/* ---------- Le service ---------- */

/**
 * @param {Object} o
 * @param {string} [o.apiKey]    clé Anthropic (absente : scan désactivé)
 * @param {string} [o.model]
 * @param {string} [o.baseUrl]   adresse de l'API (les tests la remplacent par un faux serveur)
 * @param {number} [o.perHour]   nombre maximal d'appels par heure (Rollup n'a pas de mot de passe)
 * @param {number} [o.timeoutMs]
 */
export function createScanner({
  apiKey = '', model = DEFAULT_MODEL, baseUrl = 'https://api.anthropic.com',
  perHour = 30, timeoutMs = 45_000, fetchImpl = fetch, now = () => Date.now(),
} = {}) {
  const enabled = Boolean(String(apiKey).trim());
  const calls = [];

  function takeSlot() {
    const t = now();
    while (calls.length && calls[0] <= t - 3_600_000) calls.shift();
    if (calls.length >= perHour) {
      throw new ScanError(429, `Limite de ${perHour} scans par heure atteinte. Réessaie un peu plus tard.`);
    }
    calls.push(t);
  }

  async function ask(body) {
    if (!enabled) {
      throw new ScanError(503, 'Scan désactivé : ajoute ANTHROPIC_API_KEY dans la configuration du NAS.');
    }
    takeSlot();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': String(apiKey).trim(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({ model, ...body }),
        signal: controller.signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw new ScanError(504, 'L’IA n’a pas répondu à temps. Réessaie.');
      throw new ScanError(502, 'Le NAS n’arrive pas à joindre l’IA (api.anthropic.com) : vérifie sa connexion à Internet.');
    } finally {
      clearTimeout(timer);
    }

    let data = null;
    try { data = await res.json(); } catch { /* réponse non JSON */ }
    if (!res.ok) {
      const detail = clampText(data?.error?.message, 200);
      if (res.status === 401 || res.status === 403) {
        throw new ScanError(502, 'Clé d’API refusée par Anthropic : vérifie ANTHROPIC_API_KEY dans la configuration du NAS.');
      }
      if (res.status === 429) throw new ScanError(503, 'Limite d’usage atteinte chez Anthropic : réessaie dans une minute.');
      if (res.status >= 500) throw new ScanError(503, 'L’IA est momentanément surchargée : réessaie dans un instant.');
      throw new ScanError(502, `Requête refusée par l’IA${detail ? ` : ${detail}` : ''}.`);
    }
    return data;
  }

  return {
    enabled,
    model,

    /** Reconnaît le jeu sur une photo (data URL). */
    async scan(image) {
      const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(image ?? ''));
      if (!m || !IMAGE_TYPES.includes(m[1].toLowerCase())) {
        throw new ScanError(400, 'Envoie une photo (JPEG, PNG, WebP ou GIF).');
      }
      const data = m[2].replace(/\s/g, '');
      if (Buffer.byteLength(data, 'base64') > MAX_IMAGE_BYTES) {
        throw new ScanError(413, 'Photo trop lourde pour l’analyse (5 Mo maximum).');
      }
      const started = now();
      const answer = await ask({
        max_tokens: 1024,
        system: SYSTEM,
        tools: [TOOL],
        tool_choice: { type: 'tool', name: TOOL.name },
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: m[1].toLowerCase(), data } },
            { type: 'text', text: 'Quel est ce jeu ? Remplis sa fiche.' },
          ],
        }],
      });
      const tool = (answer?.content ?? []).find((b) => b?.type === 'tool_use' && b?.name === TOOL.name);
      if (!tool) throw new ScanError(502, 'Réponse inattendue de l’IA. Réessaie.');
      return { ...readToolAnswer(tool.input), model, ms: now() - started };
    },

    /** Vérifie la clé avec une requête minuscule (Paramètres → « Vérifier »). */
    async check() {
      await ask({ max_tokens: 5, messages: [{ role: 'user', content: 'Réponds « ok ».' }] });
      return { ok: true, model };
    },
  };
}

/** Service configuré par l'environnement du conteneur. */
export function scannerFromEnv(env = process.env) {
  return createScanner({
    apiKey: env.ANTHROPIC_API_KEY ?? '',
    model: env.ROLLUP_SCAN_MODEL || DEFAULT_MODEL,
    baseUrl: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    perHour: Number(env.ROLLUP_SCAN_PER_HOUR) > 0 ? Number(env.ROLLUP_SCAN_PER_HOUR) : 30,
  });
}
