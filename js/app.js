/* =============================================================
   app.js — Point d'entrée : initialise les données puis lance le routeur
   ============================================================= */

import { store, legacyLocalGames, legacyAlreadyHandled, markLegacyHandled } from './store.js';
import { SEED_GAMES } from './seed.js';
import { startRouter, refresh, currentPath } from './router.js';
import { installCoverFallback, toast, confirmDialog, qs } from './ui/dom.js';

/**
 * Premier lancement d'une bibliothèque vide :
 * - sur le NAS, si ce navigateur contient encore des jeux d'avant, on propose de les transférer ;
 * - sinon, on installe les jeux de démonstration (une seule fois, jamais réinstallés ensuite).
 */
async function firstRun() {
  if (store.count() > 0 || store.getMeta('seeded', false)) return;

  if (store.isShared && !legacyAlreadyHandled()) {
    const legacy = legacyLocalGames();
    if (legacy.length) {
      const transfer = await confirmDialog({
        title: 'Transférer ta bibliothèque sur le NAS ?',
        message: `Ce navigateur contient ${legacy.length} jeu${legacy.length > 1 ? 'x' : ''} enregistré${legacy.length > 1 ? 's' : ''} avant le passage au NAS. Les envoyer sur le NAS pour les retrouver sur tous tes appareils ?`,
        confirmLabel: 'Transférer',
        cancelLabel: 'Partir de zéro',
      });
      markLegacyHandled();
      await store.setMeta('seeded', true);
      if (transfer) {
        await store.replaceAll(legacy);
        toast(`${store.count()} jeu${store.count() > 1 ? 'x' : ''} transféré${store.count() > 1 ? 's' : ''} sur le NAS.`, 'success');
      }
      return;
    }
  }

  await store.merge(SEED_GAMES);
  await store.setMeta('seeded', true);
}

async function bootstrap() {
  installCoverFallback();

  try {
    await store.init();
    await firstRun();
  } catch (err) {
    console.error('[app] initialisation des données impossible :', err);
    toast(err.message || 'Les données n’ont pas pu être chargées.', 'error', 8000);
  }

  startRouter();

  // Toute modification des données redessine les écrans de liste
  // (compteurs de l'accueil, grille de la bibliothèque).
  // Les autres pages gèrent elles-mêmes leur re-rendu après une action.
  store.subscribe(() => {
    const path = currentPath();
    if (path === '/' || path === '/bibliotheque') refresh();
  });

  // Bibliothèque partagée : en revenant sur l'onglet, on récupère ce que
  // les autres appareils ont pu modifier entre-temps.
  if (store.isShared) {
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 3000) return;
      if (qs('#modal-root .modal') || qs('.dice-stage')) return; // pas pendant une confirmation ou un lancer
      last = Date.now();
      store.reload().catch(() => { /* hors ligne : on garde l'affichage actuel */ });
    });
  }
}

if (qs('#app')) bootstrap();
