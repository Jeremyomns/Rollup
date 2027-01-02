/* =============================================================
   pages/settings.js — Paramètres : sauvegarde, import (fichier ou
   BoardGameGeek), données de démo
   ============================================================= */

import { store, StorageFullError, legacyLocalGames, markLegacyHandled } from '../store.js';
import { SEED_GAMES } from '../seed.js';
import { uiState, resetFilters } from '../state.js';
import { qs, esc, icons, toast, confirmDialog } from '../ui/dom.js';
import { toJSON, toCSV, downloadText, timestampedName, parseImport, parseBackup, readTextFile, inlineCovers } from '../io.js';
import { parseBGGExport, mergeBGG } from '../bgg.js';
import { navigate } from '../router.js';
import { removeDemoFlow } from '../ui/demo.js';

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

  const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

  /** Panneau « Données de démonstration » : retirer celles en place, ou les installer. */
  function demoMarkup() {
    const demo = store.demoGames();
    if (demo.length) {
      return `
        <div class="settings-row">
          <div class="settings-row__text">
            <b>${plural(demo.length, 'jeu de démo', 'jeux de démo')} dans ta bibliothèque</b>
            <span>Des jeux inventés, marqués « Démo », installés pour découvrir l'appli. Tes propres jeux ne sont pas touchés.</span>
          </div>
          <button type="button" class="btn btn--primary" data-action="remove-demo">${icons.trash} Retirer les jeux de démo</button>
        </div>`;
    }
    return `
      <div class="settings-row">
        <div class="settings-row__text">
          <b>${SEED_GAMES.length} jeux fictifs</b>
          <span>Couvrent toutes les catégories, complexités et durées : pratique pour tester les filtres et le tirage. Retirables en un clic.</span>
        </div>
        <button type="button" class="btn btn--ghost" data-action="seed">Installer les jeux de démo</button>
      </div>`;
  }

  function render() {
    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Paramètres</h1>
          <p>Tirage au sort, sauvegarde, restauration et gestion de tes données.</p>
        </div>
      </div>

      <section class="panel">
        <div class="panel__head"><h2 class="panel__title">Tirage au sort</h2></div>
        <label class="switch settings-switch">
          <input type="checkbox" data-role="weighted-draw" ${store.weightedDraw() ? 'checked' : ''} aria-describedby="weighted-hint">
          <span class="switch__track" aria-hidden="true"></span>
          <span class="switch__label"><b>Favoriser les jeux pas sortis depuis longtemps</b></span>
        </label>
        <p class="field__hint" id="weighted-hint">
          Un jeu joué hier garde une chance, mais un jeu oublié depuis six mois ou jamais joué en a cinq fois plus.
          Désactivé, tous les jeux ont la même chance.${store.isShared ? ' Réglage commun à tous tes appareils.' : ''}
        </p>
      </section>

      ${store.isShared ? `
      <section class="panel" data-role="scan-panel">
        <div class="panel__head"><h2 class="panel__title">Scan des boîtes par l’IA</h2></div>
        <div data-role="scan-state"><p class="field__hint">Lecture de l’état du scan…</p></div>
      </section>` : ''}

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
            <span>Colonnes reconnues : nom, image, joueurs min/max, durée, catégorie, complexité, description, favori, joué, année, lien BGG. Un export BoardGameGeek est aussi reconnu.</span>
          </div>
          <label class="btn btn--primary" style="cursor:pointer">
            ${icons.upload} Choisir un fichier
            <input type="file" accept=".json,.csv,.txt,application/json,text/csv" data-role="import-file" class="visually-hidden">
          </label>
        </div>
        <p class="field__hint">Au moment de l'import, tu choisis d'ajouter à la bibliothèque existante ou de la remplacer.</p>
      </section>

      <section class="panel" id="bgg">
        <div class="panel__head"><h2 class="panel__title">Importer ma collection BoardGameGeek</h2></div>
        <ol class="steps">
          <li>Sur <a href="https://boardgamegeek.com" target="_blank" rel="noopener">boardgamegeek.com</a>, connecte-toi et ouvre ta collection (menu de ton pseudo › <b>Collection</b>).</li>
          <li>À côté de <b>Download</b>, clique sur <b>owned</b>. BGG t'envoie un lien vers le fichier dans ta messagerie GeekMail.</li>
          <li>Télécharge le fichier <code>.csv</code> reçu, puis choisis-le ici.</li>
        </ol>
        <div class="settings-row">
          <div class="settings-row__text">
            <b>Jeux possédés, sans les extensions</b>
            <span>Nombre de joueurs, durée, complexité (d'après le poids BGG), année et lien vers la fiche BGG.
              Un jeu déjà présent est seulement complété, jamais écrasé.</span>
          </div>
          <label class="btn btn--primary" style="cursor:pointer">
            ${icons.upload} Choisir le fichier BGG
            <input type="file" accept=".csv,text/csv" data-role="bgg-file" class="visually-hidden">
          </label>
        </div>
        <p class="field__hint">L'export de BGG ne contient ni les couvertures ni les catégories : les jeux importés arrivent dans « Autres », à classer au fil de l'eau.</p>
      </section>

      <section class="panel">
        <div class="panel__head"><h2 class="panel__title">Données de démonstration</h2></div>
        ${demoMarkup()}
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
    /* Scan des boîtes : activé si la clé est dans la configuration du NAS. */
    const scanState = qs('[data-role="scan-state"]', root);
    if (scanState) {
      store.scanStatus({ refresh: true }).then((st) => {
        if (!scanState.isConnected) return;
        scanState.innerHTML = st.enabled
          ? `
            <div class="settings-row">
              <div class="settings-row__text">
                <b>Activé</b>
                <span>Dans « Ajouter un jeu », le bouton <i>Prendre la photo</i> remplit la fiche. La photo est envoyée à Anthropic pour l’analyse
                  (modèle ${esc(st.model)}, facturé à l’usage sur ton compte), 30 scans par heure au plus.</span>
              </div>
              <button type="button" class="btn btn--ghost" data-action="scan-check">${icons.check} Vérifier la clé</button>
            </div>`
          : `
            <div class="settings-row">
              <div class="settings-row__text">
                <b>Désactivé</b>
                <span>Pour l’activer : crée une clé d’API sur <a href="https://platform.claude.com" target="_blank" rel="noopener">platform.claude.com</a>
                  (facturation à l’usage, indépendante de ton abonnement Claude). Puis dans UGOS : Docker › Projet › rollup › Configuration Compose,
                  ajoute sous <code>environment:</code> la ligne ci-dessous avec ta clé, et redéploie. La clé reste sur le NAS.</span>
              </div>
            </div>
            <pre class="code-line">      ANTHROPIC_API_KEY: "sk-ant-…"</pre>`;
        qs('[data-action="scan-check"]', scanState)?.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            await store.checkScan();
            toast('Clé acceptée par Anthropic : le scan est prêt.', 'success');
          } catch (err) {
            toast(err.message || 'Vérification impossible.', 'error', 7000);
          } finally {
            btn.disabled = false;
          }
        });
      });
    }

    qs('[data-role="weighted-draw"]', root).addEventListener('change', async (e) => {
      const on = e.target.checked;
      try {
        await store.setMeta('weightedDraw', on);
        toast(on ? 'Les jeux oubliés sortiront plus souvent.' : 'Tirage au hasard pur : même chance pour tous.', 'success');
      } catch (err) {
        e.target.checked = !on;
        toast(err.message || 'Réglage non enregistré.', 'error', 6000);
      }
    });

    qs('[data-action="export-json"]', root).addEventListener('click', async (e) => {
      if (!store.count()) { toast('Rien à exporter : la bibliothèque est vide.', 'error'); return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        // Les couvertures rangées sur le NAS sont réintégrées : le fichier se suffit à lui-même.
        const games = await inlineCovers(store.getAll());
        downloadText(timestampedName('rollup', 'json'), toJSON(games, { players: store.players(), plays: store.plays() }), 'application/json;charset=utf-8');
        toast('Export JSON téléchargé, couvertures comprises.', 'success');
      } catch (err) {
        toast(err.message || 'Export impossible.', 'error', 6000);
      } finally {
        btn.disabled = false;
      }
    });

    qs('[data-action="export-csv"]', root).addEventListener('click', () => {
      if (!store.count()) { toast('Rien à exporter : la bibliothèque est vide.', 'error'); return; }
      downloadText(timestampedName('rollup', 'csv'), toCSV(store.getAll(), ',', location.href), 'text/csv;charset=utf-8');
      toast('Export CSV téléchargé.', 'success');
    });

    /** Import d'un export BoardGameGeek (depuis son panneau ou l'import générique). */
    async function importBGG(parsed) {
      const { games, skipped } = parsed;
      if (!games.length) {
        toast('Aucun jeu possédé dans ce fichier BGG (extensions et listes de souhaits sont ignorées).', 'error', 6000);
        return;
      }
      const preview = mergeBGG(store.getAll(), games);
      if (!preview.added && !preview.completed) {
        toast(`Rien de nouveau : les ${plural(games.length, 'jeu', 'jeux')} de ce fichier sont déjà dans ta bibliothèque.`, 'success', 6000);
        return;
      }
      const ignored = [
        skipped.expansions ? plural(skipped.expansions, 'extension') : '',
        skipped.notOwned ? plural(skipped.notOwned, 'jeu non possédé', 'jeux non possédés') : '',
      ].filter(Boolean).join(' et ');
      const known = preview.completed + preview.unchanged;
      const ok = await confirmDialog({
        title: `Importer ${plural(games.length, 'jeu', 'jeux')} de BoardGameGeek ?`,
        message: [
          `${plural(preview.added, 'nouveau jeu', 'nouveaux jeux')} à ajouter.`,
          known ? `${plural(known, 'jeu est', 'jeux sont')} déjà dans Rollup : ${known > 1 ? 'ils sont complétés' : 'il est complété'} (lien BGG, année) sans rien écraser.` : '',
          ignored ? `${ignored} ${skipped.expansions + skipped.notOwned > 1 ? 'sont ignorés' : 'est ignoré'}.` : '',
          store.isShared ? 'Une sauvegarde est faite juste avant sur le NAS.' : '',
        ].filter(Boolean).join(' '),
        confirmLabel: 'Importer',
      });
      if (!ok) return;
      const done = await store.mergeWith((current) => mergeBGG(current, games));
      toast(`${plural(done.added, 'jeu ajouté', 'jeux ajoutés')}${done.completed ? `, ${plural(done.completed, 'complété', 'complétés')}` : ''}. Leur catégorie est à choisir : BGG ne la fournit pas.`, 'success', 7000);
      resetFilters();
      uiState.lastDrawId = null;
      render();
    }

    qs('[data-role="bgg-file"]', root).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = parseBGGExport(await readTextFile(file));
        if (!parsed) {
          toast('Ce fichier ne ressemble pas à un export de collection BoardGameGeek (colonnes objectname et objectid attendues).', 'error', 7000);
          return;
        }
        await importBGG(parsed);
      } catch (err) {
        toast(err.message || 'Import impossible.', 'error', 6000);
      }
    });

    qs('[data-role="import-file"]', root).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      try {
        const text = await readTextFile(file);
        // Un export BoardGameGeek choisi ici est reconnu et suit son propre import.
        const bgg = parseBGGExport(text);
        if (bgg) { await importBGG(bgg); return; }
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

    qs('[data-action="remove-demo"]', root)?.addEventListener('click', () => removeDemoFlow(render));

    qs('[data-action="seed"]', root)?.addEventListener('click', async () => {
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
