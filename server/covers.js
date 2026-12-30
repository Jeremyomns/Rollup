/* =============================================================
   server/covers.js — Couvertures rangées en fichiers
   Une image importée arrive en « data URL » (texte base64 dans le jeu).
   Le serveur l'écrit dans data/covers/<empreinte>.<ext> et ne garde que
   ce chemin dans la base : listes légères, images mises en cache par le
   navigateur, et une même image n'est jamais stockée deux fois.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Formats convertis en fichiers. Le SVG reste en ligne : servi seul, il pourrait exécuter du script. */
const RASTER = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
export const COVER_FILE = /^[a-f0-9]{32}\.(jpg|png|webp|gif)$/;
export const COVER_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

/** Taille maximale d'une couverture (après décodage). */
const MAX_BYTES = 8 * 1024 * 1024;

/** Signatures de fichier : on vérifie que le contenu est bien l'image annoncée. */
function looksLike(ext, buf) {
  if (ext === 'jpg') return buf[0] === 0xff && buf[1] === 0xd8;
  if (ext === 'png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'gif') return buf.subarray(0, 3).toString('ascii') === 'GIF';
  if (ext === 'webp') return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}

export function createCoverStore(dataDir) {
  const dir = path.join(dataDir, 'covers');

  return {
    dir,

    /**
     * Range une data URL en fichier et renvoie son chemin (« covers/… »).
     * Renvoie la valeur d'origine si ce n'est pas une image à convertir.
     */
    externalize(image) {
      // Lien absolu vers une couverture de ce NAS (export CSV réimporté) : on retrouve le fichier.
      const own = /^https?:\/\/[^/]+\/covers\/([a-f0-9]{32}\.(?:jpg|png|webp|gif))$/i.exec(String(image ?? ''));
      if (own && fs.existsSync(path.join(dir, own[1].toLowerCase()))) return `covers/${own[1].toLowerCase()}`;

      const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(image ?? ''));
      if (!m) return image;
      const ext = RASTER[m[1].toLowerCase()];
      if (!ext) return image;
      const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
      if (!buf.length || buf.length > MAX_BYTES || !looksLike(ext, buf)) return image;

      const name = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32)}.${ext}`;
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) {
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${file}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, file); // écriture atomique : jamais de fichier à moitié écrit
      }
      return `covers/${name}`;
    },

    /** Chemin du fichier sur le disque, ou null si le nom n'est pas valide. */
    resolve(name) {
      return COVER_FILE.test(name) ? path.join(dir, name) : null;
    },

    /**
     * Démarrage : une couverture utilisée mais absente (base restaurée à la main
     * depuis backups/) est recopiée depuis le dossier des sauvegardes.
     */
    heal(names, backupCovers) {
      let healed = 0;
      for (const name of names) {
        if (!COVER_FILE.test(name) || fs.existsSync(path.join(dir, name))) continue;
        const saved = path.join(backupCovers, name);
        if (!fs.existsSync(saved)) continue;
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(saved, path.join(dir, name));
        healed += 1;
      }
      return healed;
    },

    /**
     * Démarrage : range les couvertures qui ne servent plus (jeu supprimé, image remplacée).
     * Seulement celles dont une copie existe dans les sauvegardes : rien n'est jamais perdu.
     */
    prune(used, backupCovers) {
      if (!fs.existsSync(dir)) return 0;
      let removed = 0;
      for (const name of fs.readdirSync(dir)) {
        if (!COVER_FILE.test(name) || used.has(name)) continue;
        if (!fs.existsSync(path.join(backupCovers, name))) continue;
        fs.rmSync(path.join(dir, name), { force: true });
        removed += 1;
      }
      return removed;
    },

    /**
     * Copie dans `target` les couvertures qui n'y sont pas encore.
     * Les noms sont des empreintes du contenu : un fichier présent est forcément identique.
     */
    syncTo(target) {
      if (!fs.existsSync(dir)) return 0;
      fs.mkdirSync(target, { recursive: true });
      let copied = 0;
      for (const name of fs.readdirSync(dir)) {
        if (!COVER_FILE.test(name)) continue;
        const dest = path.join(target, name);
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(path.join(dir, name), dest);
          copied += 1;
        }
      }
      return copied;
    },
  };
}
