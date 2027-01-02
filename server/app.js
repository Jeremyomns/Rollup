/* =============================================================
   server/app.js — Gestionnaire HTTP : API de la bibliothèque
   et fichiers de l'interface. Aucune dépendance externe.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { validateGame } from '../js/model.js';
import { validatePlayer, validatePlay } from '../js/history.js';
import { COLLECTIONS } from './db.js';
import { COVER_MIME } from './covers.js';
import { ScanError } from './scan.js';

/** Taille maximale d'une requête (une couverture importée arrive en data URL, avant d'être rangée en fichier). */
export const BODY_LIMIT = 16 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

/** Seuls ces fichiers et dossiers sont servis : jamais server/, data/, package.json… */
const PUBLIC_FILES = new Set(['/index.html', '/manifest.webmanifest']);
const PUBLIC_DIRS = ['/css/', '/js/', '/assets/'];
/**
 * Adresses que l'iPhone essaie d'office à la racine du site pour l'icône d'écran d'accueil,
 * en plus de celle indiquée dans la page : on y sert l'icône de 180 px.
 */
const ALIASES = {
  '/apple-touch-icon.png': '/assets/icon-180.png',
  '/apple-touch-icon-precomposed.png': '/assets/icon-180.png',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
};

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/* ---------- Compression ---------- */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg\+xml)/;
const MIN_COMPRESS = 1024; // en dessous, l'en-tête gzip coûte plus qu'il ne fait gagner

const acceptsGzip = (req) => /\bgzip\b/.test(String(req?.headers?.['accept-encoding'] ?? ''));

/**
 * Envoie un corps, compressé en gzip quand le navigateur l'accepte et que ça vaut la peine.
 * `gzipped` permet de fournir une version déjà compressée (fichiers mis en cache).
 */
function send(res, status, headers, body, gzipped = null) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
  const type = headers['Content-Type'] ?? '';
  const out = { ...headers, Vary: 'Accept-Encoding' };
  let payload = buf;
  if (COMPRESSIBLE.test(type) && buf.length >= MIN_COMPRESS && acceptsGzip(res.req)) {
    payload = gzipped ?? zlib.gzipSync(buf, { level: 6 });
    out['Content-Encoding'] = 'gzip';
  }
  if (res.revisionOf && status < 400) out['X-Rollup-Revision'] = String(res.revisionOf());
  if (status === 204 || status === 304) {
    res.writeHead(status, out);
    res.end();
    return;
  }
  out['Content-Length'] = payload.length;
  res.writeHead(status, out);
  res.end(res.req?.method === 'HEAD' ? undefined : payload);
}

function sendJSON(res, status, payload) {
  send(res, status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }, payload === undefined ? '' : JSON.stringify(payload));
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > BODY_LIMIT) {
      reject(new HttpError(413, 'Requête trop volumineuse (16 Mo maximum). Utilise des URLs plutôt que des images importées.'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        failed = true;
        reject(new HttpError(413, 'Requête trop volumineuse (16 Mo maximum).'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) { resolve(undefined); return; }
      try { resolve(JSON.parse(text)); }
      catch { reject(new HttpError(400, 'Contenu JSON invalide.')); }
    });
    req.on('error', reject);
  });
}

/* ---------- Fichiers de l'interface ---------- */
function serveStatic(req, res, staticDir, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch { return false; }
  // Après décodage, « %2e%2e/ » devient « ../ » : on normalise AVANT de vérifier la liste blanche.
  rel = path.posix.normalize(rel);
  rel = ALIASES[rel] ?? rel;

  const allowed = PUBLIC_FILES.has(rel) || PUBLIC_DIRS.some((d) => rel.startsWith(d));
  if (!allowed || rel.includes('\0')) return false;

  const root = path.resolve(staticDir);
  const file = path.resolve(root, `.${rel}`);
  if (!file.startsWith(root + path.sep)) return false; // pas de « ../ »

  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;

  const ext = path.extname(file).toLowerCase();
  const isAsset = ['.svg', '.png', '.jpg', '.jpeg', '.webp', '.ico'].includes(ext);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    // Interface : toujours revalidée, une mise à jour se voit immédiatement.
    'Cache-Control': isAsset ? 'public, max-age=2592000' : 'no-cache',
    ETag: etag,
  };

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ...headers, Vary: 'Accept-Encoding' });
    res.end();
    return true;
  }
  const cached = fileCache.get(file);
  const entry = cached?.etag === etag ? cached : { etag, body: fs.readFileSync(file), gz: null };
  if (!entry.gz && COMPRESSIBLE.test(headers['Content-Type']) && entry.body.length >= MIN_COMPRESS) {
    entry.gz = zlib.gzipSync(entry.body, { level: 9 }); // compressé une fois, servi ensuite depuis la mémoire
  }
  fileCache.set(file, entry);
  send(res, 200, headers, entry.body, entry.gz);
  return true;
}

/* ---------- Couvertures (data/covers) ---------- */
function serveCover(req, res, db, name) {
  const file = db.covers.resolve(name);
  let stat;
  try { stat = file && fs.statSync(file); } catch { stat = null; }
  if (!stat?.isFile()) {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end('Couverture introuvable.\n');
  }
  // Le nom est l'empreinte du contenu : un même nom désigne toujours la même image.
  const etag = `"${name}"`;
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': COVER_MIME[path.extname(name).slice(1)],
    'Content-Length': stat.size,
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
  };
  if (req.headers['if-none-match'] === etag) {
    delete headers['Content-Length'];
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/** Fichiers de l'interface gardés en mémoire (une trentaine, quelques centaines de Ko en tout). */
const fileCache = new Map();

/* ---------- API ---------- */

/** Validation propre à chaque collection, avant écriture. */
function validate(coll, body, db) {
  if (coll === 'games') return validateGame(body);
  if (coll === 'players') return validatePlayer(body, db.list('players'));
  if (coll === 'plays') return validatePlay(body);
  return {};
}

async function handleApi(req, res, ctx, pathname) {
  const { db, version } = ctx;
  let parts;
  try {
    parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new HttpError(400, 'Adresse invalide.');
  }
  const [resource, id] = parts;
  const method = req.method;

  // Toute écriture renvoie la nouvelle révision (en-tête X-Rollup-Revision) : l'appareil
  // qui écrit sait ainsi qu'il n'a rien à relire, si personne d'autre n'a écrit entre-temps.
  if (method !== 'GET' && method !== 'HEAD') res.revisionOf = () => db.revision();

  /* Scan de la boîte par l'IA : la photo passe par le NAS, la clé y reste. */
  if (resource === 'scan') {
    const scanner = ctx.scanner;
    if (!scanner?.enabled) {
      throw new HttpError(503, 'Scan désactivé : ajoute ANTHROPIC_API_KEY dans la configuration du NAS.');
    }
    try {
      if (parts.length === 1 && method === 'POST') {
        const body = await readJSON(req);
        const result = await scanner.scan(body?.image);
        (ctx.log ?? console.log)(`[rollup] scan : ${result.found ? `« ${result.candidates[0].name} »` : 'aucun jeu reconnu'} (${result.ms} ms)`);
        return sendJSON(res, 200, result);
      }
      if (parts.length === 2 && id === 'check' && method === 'POST') {
        return sendJSON(res, 200, await scanner.check());
      }
    } catch (err) {
      if (err instanceof ScanError) throw new HttpError(err.status, err.message);
      throw err;
    }
    throw new HttpError(405, 'Méthode non autorisée.');
  }

  if (resource === 'revision' && parts.length === 1 && method === 'GET') {
    return sendJSON(res, 200, { revision: db.revision() });
  }

  if (resource === 'info' && parts.length === 1 && method === 'GET') {
    return sendJSON(res, 200, {
      app: 'rollup',
      version,
      revision: db.revision(),
      storage: 'sqlite',
      games: db.count('games'),
      players: db.count('players'),
      plays: db.count('plays'),
      bytes: db.sizeBytes(),
      lastBackup: db.lastBackup()?.toISOString() ?? null,
      // Scan des boîtes : actif seulement si la clé est configurée (jamais renvoyée).
      scan: { enabled: Boolean(ctx.scanner?.enabled), model: ctx.scanner?.enabled ? ctx.scanner.model : null },
    });
  }

  /* Restauration complète : jeux + joueurs + parties, d'un seul bloc. */
  if (resource === 'library' && parts.length === 1) {
    if (method !== 'PUT') throw new HttpError(405, 'Méthode non autorisée.');
    const body = await readJSON(req);
    if (!body || typeof body !== 'object' || !Array.isArray(body.games)) {
      throw new HttpError(400, 'Sauvegarde attendue : { "games": [...], "players": [...], "plays": [...] }.');
    }
    if (!db.isEmpty()) db.backup('avant-remplacement');
    return sendJSON(res, 200, db.restore(body));
  }

  if (Object.hasOwn(COLLECTIONS, resource) && parts.length === 1) {
    if (method === 'GET') return sendJSON(res, 200, db.list(resource));
    if (method === 'PUT') {
      const body = await readJSON(req);
      const list = Array.isArray(body) ? body : (body?.items ?? body?.[resource]);
      if (!Array.isArray(list)) throw new HttpError(400, `Liste attendue : { "${resource}": [...] }.`);
      // Opération destructrice : copie de sécurité juste avant.
      if (db.count(resource) > 0) db.backup('avant-remplacement');
      return sendJSON(res, 200, { count: db.replaceAll(resource, list) });
    }
    throw new HttpError(405, 'Méthode non autorisée.');
  }

  if (Object.hasOwn(COLLECTIONS, resource) && parts.length === 2) {
    if (method === 'GET') {
      const item = db.get(resource, id);
      if (!item) throw new HttpError(404, 'Élément introuvable.');
      return sendJSON(res, 200, item);
    }
    if (method === 'PUT') {
      const body = await readJSON(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Objet attendu.');
      const errors = validate(resource, { ...body, id }, db);
      if (Object.keys(errors).length) {
        const status = resource === 'players' && /existe déjà/.test(errors.name ?? '') ? 409 : 400;
        throw new HttpError(status, Object.values(errors)[0], { fields: errors });
      }
      return sendJSON(res, 200, db.put(resource, id, body));
    }
    if (method === 'DELETE') {
      if (resource === 'players') {
        const used = db.list('plays').filter((p) => p.playerIds.includes(id)).length;
        if (used) {
          throw new HttpError(409, `Ce joueur figure dans ${used} partie${used > 1 ? 's' : ''} : renomme-le plutôt que de le supprimer.`, { plays: used });
        }
      }
      if (!db.remove(resource, id)) throw new HttpError(404, 'Élément introuvable.');
      return send(res, 204, SECURITY_HEADERS, '');
    }
    throw new HttpError(405, 'Méthode non autorisée.');
  }

  if (resource === 'meta') {
    if (parts.length === 1 && method === 'GET') return sendJSON(res, 200, db.getMeta());
    if (parts.length === 2 && method === 'PUT') {
      if (!/^[a-z][a-z0-9_-]{0,40}$/i.test(id)) throw new HttpError(400, 'Clé invalide.');
      const body = await readJSON(req);
      db.setMeta(id, body?.value ?? null);
      return sendJSON(res, 200, { key: id, value: body?.value ?? null });
    }
    throw new HttpError(405, 'Méthode non autorisée.');
  }

  if (resource === 'backups' && parts.length === 1 && method === 'POST') {
    const file = db.backup('manuelle');
    return sendJSON(res, 201, { file: path.basename(file), at: new Date().toISOString() });
  }

  throw new HttpError(404, 'Adresse inconnue.');
}

/**
 * @param {{ db: ReturnType<typeof import('./db.js').openDatabase>, staticDir: string, version: string, log?: Function }} ctx
 */
export function createApp(ctx) {
  const log = ctx.log ?? console.error;

  return async function handler(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      return sendJSON(res, 400, { error: 'Adresse invalide.' });
    }

    try {
      if (pathname === '/healthz') {
        ctx.db.count('games'); // vérifie aussi que la base répond
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('ok\n');
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return await handleApi(req, res, ctx, pathname);
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/covers/')) {
        return serveCover(req, res, ctx.db, pathname.slice('/covers/'.length));
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, ctx.staticDir, pathname)) return;

      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Page introuvable.\n');
    } catch (err) {
      if (err instanceof HttpError) {
        if (!res.headersSent) sendJSON(res, err.status, { error: err.message, ...err.extra });
        if (err.status === 413) req.destroy?.();
        return;
      }
      log('[rollup] erreur :', err);
      if (!res.headersSent) sendJSON(res, 500, { error: 'Erreur interne du serveur. Consulte le journal du conteneur.' });
    }
  };
}
