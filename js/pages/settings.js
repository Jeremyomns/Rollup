/* =============================================================
   pages/settings.js — Paramètres : sauvegarde, import, données de démo
   ============================================================= */

import { store, StorageFullError, legacyLocalGames, markLegacyHandled } from '../store.js';
import { SEED_GAMES } from '../seed.js';
import { uiState, resetFilters } from '../state.js';
import { qs, esc, icons, toast, confirmDialog } from '../ui/dom.js';
import { toJSON, toCSV, downloadText, timestampedName, parseImport, parseBackup, readTextFile } from '../io.js';
import { navigate } from '../router.js';

export function renderSettings(root) {
  const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('fr-FR')} Ko`;
  const dateTime = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

  /** Panneau « Stockage », rempli dès que le serveur (ou le navigateur) a répondu. */
  async function fillStorage() {
    const host = qs('[data-role="storage"]', root);
    if (!host) return;
    try {
      const info = await store.info();
      if (store.isShared) {
        host.innerHTML = `
          <p style="margin:0 0 .6rem"><b>Bibliothèque sur le NAS</b>, commune à tous les appareils qui ouvrent cette adresse.</p>
          <p class="field__hint" style="margin:0 0 1rem">
            ${info.games} jeu${info.games > 1 ? 'x' : ''} · base de ${kb(info.bytes)} ·
            ${info.lastBackup ? `dernière sauvegarde le ${esc(dateTime(info.lastBackup))}` : 'aucune sauvegarde pour l’instant'}.<br>
            Une sauvegarde est faite automatiquement chaque jour, et juste avant chaque import ou vidage,
            dans le dossier <code>docker/rollup/data/backups</code> du NAS.
          </p>
          <div class="settings-row">
            <div class="settings-row__text">
              <b>Sauvegarder maintenant</b>
              <span>Copie immédiate de la base dans <code>backups/manuelle</code>, par exemple avant un gros changement.</span>
            </div>
            <button type="button" class="btn btn--ghost" data-action="backup">${icons.download} Sauvegarder</button>
          </div>`;
        qs('[data-action="backup"]', host).addEventListener('click', async (e) => {
          e.currentTarget.disabled = true;
          try {
            const { file } = await store.backup();
            toast(`Sauvegarde créée : ${file}`, 'success', 5000);
            fillStorage();
          } catch (err) {
            toast(err.message, 'error', 6000);
            e.currentTarget.disabled = false;
          }
        });
      } else {
        const ratio = Math.min(info.bytes / info.limit, 1);
        const pct = Math.round(ratio * 100);
        const cls = ratio > 0.9 ? 'meter__fill--full' : ratio > 0.7 ? 'meter__fill--warn' : '';
        host.innerHTML = `
          <p style="margin:0 0 .6rem"><b>Mode local</b> : la bibliothèque est enregistrée dans ce navigateur, sur cet appareil uniquement.</p>
          <p class="field__hint" style="margin-bottom:.4rem">${kb(info.bytes)} utilisés sur ~${Math.round(info.limit / 1024 / 1024)} Mo disponibles (${pct} %)</p>
          <div class="meter" style="margin-bottom:1rem"><div class="meter__fill ${cls}" style="width:${Math.max(pct, 2)}%"></div></div>
          <p class="field__hint" style="margin-bottom:1rem">
            Pense à exporter régulièrement en JSON. Installée sur le NAS, l'appli passe automatiquement en bibliothèque partagée.
          </p>`;
      }
      const version = qs('[data-role="version"]', root);
      if (version) version.textContent = info.version ? `Rollup ${info.version}` : 'Rollup (version locale)';
    } catch (err) {
      host.innerHTML = `<p class="field__error">${esc(err.message)}</p>`;
    }
  }

  /** Jeux restés dans ce navigateur depuis l'époque du mode local. */
  function legacyMarkup() {
    if (!store.isShared) return '';
    const legacy = legacyLocalGames();
    if (!legacy.length) return '';
    return `
      <section class="panel" data-role="legacy">
        <div class="panel__head"><h2 class="panel__title">Jeux restés dans ce navigateur</h2></div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>${legacy.length} jeu${legacy.length > 1 ? 'x' : ''} d'avant le passage au NAS</b>
            <span>Les ajouter à la bibliothèque du NAS (un jeu déjà présent sous le même nom est mis à jour, pas dupliqué),
              ou effacer cette ancienne copie de ce navigateur.</span>
          </div>
          <div style="display:flex;gap:.5rem;flex-wrap:wrap">
            <button type="button" class="btn btn--primary" data-action="legacy-merge">Ajouter au NAS</button>
            <button type="button" class="btn btn--ghost" data-action="legacy-forget">Effacer de ce navigateur</button>
          </div>
        </div>
      </section>`;
  }

  function render() {
    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Paramètres</h1>
          <p>Sauvegarde, restauration et gestion de tes données.</p>
        </div>
      </div>

      <section class="panel">
        <div class="panel__head"><h2 class="panel__title">Sauvegarder ma bibliothèque</h2></div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>Export JSON</b>
            <span>Sauvegarde complète et fidèle : jeux (images comprises), joueurs et historique des parties.</span>
          </div>
          <button type="button" class="btn btn--primary" data-action="export-json">${icons.download} Exporter en JSON</button>
        </div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>Export CSV</b>
            <span>Lisible dans Excel, Numbers ou Google Sheets pour retravailler la liste.</span>
          </div>
          <button type="button" class="btn btn--ghost" data-action="export-csv">${icons.download} Exporter en CSV</button>
        </div>
      </section>

      <section class="panel">
        <div class="panel__head"><h2 class="panel__title">Importer des jeux</h2></div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>Fichier JSON ou CSV</b>
            <span>Colonnes reconnues : nom, image, joueurs min/max, durée, catégorie, complexité, description, favori, joué.</span>
          </div>
          <label class="btn btn--primary" style="cursor:pointer">
            ${icons.upload} Choisir un fichier
            <input type="file" accept=".json,.csv,.txt,application/json,text/csv" data-role="import-file" class="visually-hidden">
          </label>
        </div>
        <p class="field__hint">Au moment de l'import, tu choisis d'ajouter à la bibliothèque existante ou de la remplacer.</p>
      </section>

      <section class="panel">
        <div class="panel__head"><h2 class="panel__title">Données de démonstration</h2></div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>${SEED_GAMES.length} jeux fictifs</b>
            <span>Couvrent toutes les catégories, complexités et durées : pratique pour tester les filtres et le tirage.</span>
          </div>
          <button type="button" class="btn btn--ghost" data-action="seed">Installer les jeux de démo</button>
        </div>
      </section>

      ${legacyMarkup()}

      <section class="panel">
        <div class="panel__head">
          <h2 class="panel__title">Stockage</h2>
          <span class="field__hint" data-role="version"></span>
        </div>
        <div data-role="storage"><p class="field__hint">Lecture de l'état du stockage…</p></div>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>Vider la bibliothèque</b>
            <span>${store.isShared
              ? 'Supprime tous les jeux du NAS, pour tous tes appareils. L’historique des parties est conservé. Une sauvegarde est faite juste avant.'
              : 'Supprime tous les jeux enregistrés dans ce navigateur. Irréversible.'}</span>
          </div>
          <button type="button" class="btn btn--danger" data-action="wipe">${icons.trash} Tout supprimer</button>
        </div>
      </section>
    `;
    bind();
    fillStorage();
  }

  function bind() {
    qs('[data-action="export-json"]', root).addEventListener('click', () => {
      if (!store.count()) { toast('Rien à exporter : la bibliothèque est vide.', 'error'); return; }
      downloadText(timestampedName('rollup', 'json'), toJSON(store.getAll(), { players: store.players(), plays: store.plays() }), 'application/json;charset=utf-8');
      toast('Export JSON téléchargé.', 'success');
    });

    qs('[data-action="export-csv"]', root).addEventListener('click', () => {
      if (!store.count()) { toast('Rien à exporter : la bibliothèque est vide.', 'error'); return; }
      downloadText(timestampedName('rollup', 'csv'), toCSV(store.getAll()), 'text/csv;charset=utf-8');
      toast('Export CSV téléchargé.', 'success');
    });

    qs('[data-role="import-file"]', root).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      try {
        const text = await readTextFile(file);
        const games = parseImport(text, file.name);
        const backup = parseBackup(text, file.name);

        // Sauvegarde complète (avec l'historique) : restaurer tout, ou n'ajouter que les jeux.
        if (backup && (backup.plays.length || backup.players.length)) {
          const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
          const restoreAll = await confirmDialog({
            title: 'Sauvegarde complète détectée',
            message: `${backup.games.length} jeu${backup.games.length > 1 ? 'x' : ''}, ${plural(backup.players.length, 'joueur')} et ${plural(backup.plays.length, 'partie')}. « Tout restaurer » remplace ta bibliothèque et ton historique actuels (une copie est faite avant sur le NAS). « Ajouter les jeux » n'importe que les jeux.`,
            confirmLabel: 'Tout restaurer',
            cancelLabel: 'Ajouter les jeux',
          });
          if (restoreAll) {
            const counts = await store.restore(backup);
            toast(`Restauré : ${counts.games} jeux, ${counts.players} joueurs, ${counts.plays} parties.`, 'success', 5000);
            resetFilters();
            uiState.lastDrawId = null;
            render();
            return;
          }
          const { added, updated } = await store.merge(games);
          toast(`${added} ajouté${added > 1 ? 's' : ''}, ${updated} mis à jour.`, 'success');
          resetFilters();
          render();
          return;
        }

        let mode = 'merge';
        if (store.count()) {
          const replace = await confirmDialog({
            title: `${games.length} jeu${games.length > 1 ? 'x' : ''} détecté${games.length > 1 ? 's' : ''}`,
            message: `Ta bibliothèque contient déjà ${store.count()} jeu${store.count() > 1 ? 'x' : ''}. Remplacer toute la bibliothèque, ou ajouter ces jeux aux existants ?`,
            confirmLabel: 'Remplacer',
            cancelLabel: 'Ajouter',
          });
          mode = replace ? 'replace' : 'merge';
        }

        if (mode === 'replace') {
          await store.replaceAll(games);
          toast(`Bibliothèque remplacée : ${games.length} jeu${games.length > 1 ? 'x' : ''} importé${games.length > 1 ? 's' : ''}.`, 'success');
        } else {
          const { added, updated } = await store.merge(games);
          toast(`${added} ajouté${added > 1 ? 's' : ''}, ${updated} mis à jour.`, 'success');
        }
        resetFilters();
        uiState.lastDrawId = null;
        render();
      } catch (err) {
        if (err instanceof StorageFullError) toast(err.message, 'error', 6000);
        else toast(err.message || 'Import impossible.', 'error', 5000);
      }
    });

    qs('[data-action="seed"]', root).addEventListener('click', async () => {
      try {
        const { added, updated } = await store.merge(SEED_GAMES);
        await store.setMeta('seeded', true);
        toast(`Démo installée : ${added} jeu${added > 1 ? 'x' : ''} ajouté${added > 1 ? 's' : ''}${updated ? `, ${updated} mis à jour` : ''}.`, 'success');
        render();
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
    });

    qs('[data-action="legacy-merge"]', root)?.addEventListener('click', async () => {
      try {
        const { added, updated } = await store.merge(legacyLocalGames());
        markLegacyHandled();
        toast(`${added} ajouté${added > 1 ? 's' : ''} au NAS, ${updated} mis à jour.`, 'success');
        render();
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
    });

    qs('[data-action="legacy-forget"]', root)?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Effacer l’ancienne copie ?',
        message: 'Les jeux enregistrés dans ce navigateur avant le passage au NAS seront effacés de cet appareil. La bibliothèque du NAS n’est pas touchée.',
        confirmLabel: 'Effacer',
        danger: true,
      });
      if (!ok) return;
      try { localStorage.removeItem('rollup.games.v1'); } catch { /* sans importance */ }
      markLegacyHandled();
      toast('Ancienne copie effacée de ce navigateur.', 'success');
      render();
    });

    qs('[data-action="wipe"]', root).addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Vider la bibliothèque ?',
        message: store.isShared
          ? `Les ${store.count()} jeux seront supprimés du NAS, pour tous tes appareils. Une sauvegarde est faite juste avant dans docker/rollup/data/backups.`
          : `Les ${store.count()} jeux enregistrés seront définitivement supprimés de ce navigateur. Exporte une sauvegarde avant si besoin.`,
        confirmLabel: 'Tout supprimer',
        danger: true,
      });
      if (!ok) return;
      try {
        await store.replaceAll([]);
        await store.setMeta('seeded', true); // on ne réinstalle pas la démo automatiquement
      } catch (err) {
        toast(err.message, 'error', 6000);
        return;
      }
      resetFilters();
      uiState.lastDrawId = null;
      toast('Bibliothèque vidée.', 'success');
      navigate('/');
    });
  }

  render();
}
