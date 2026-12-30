/* =============================================================
   app.js — Point d'entrée : initialise les données puis lance le routeur
   ============================================================= */

import { store, legacyLocalGames, legacyAlreadyHandled, markLegacyHandled } from './store.js';
import { SEED_GAMES, isSeedName } from './seed.js';
import { startRouter, refresh, currentPath } from './router.js';
import { installCoverFallback, installModalKeyboard, installClamps, toast, confirmDialog, qs } from './ui/dom.js';
import { initTheme } from './ui/theme.js';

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

/**
 * Mode local : les jeux de démo installés avant la 0.4.0 reçoivent leur marque « démo »
 * (sur le NAS, le serveur s'en charge au démarrage).
 */
async function markLocalDemo() {
  if (store.isShared || store.getMeta('demoMarked', false)) return;
  for (const game of store.getAll()) {
    if (!game.demo && isSeedName(game.name)) await store.update(game.id, { demo: true });
  }
  await store.setMeta('demoMarked', true);
}

async function bootstrap() {
  installCoverFallback();
  installModalKeyboard();
  installClamps();
  initTheme(qs('[data-action="theme"]'));

  try {
    await store.init();
    await firstRun();
    await markLocalDemo();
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
    if (path === '/' || path === '/bibliotheque' || path === '/parties') refresh();
  });

  // Bibliothèque partagée : on récupère ce que les autres appareils ont modifié
  // en revenant sur l'onglet, en changeant de page, et toutes les 30 s à l'écran.
  if (store.isShared) {
    let last = Date.now();
    const freshen = (minDelay) => {
      if (document.visibilityState !== 'visible' || Date.now() - last < minDelay) return;
      if (qs('#modal-root .modal') || qs('.dice-stage')) return; // pas pendant une saisie ou un lancer
      last = Date.now();
      store.reload().catch(() => { /* hors ligne : on garde l'affichage actuel */ });
    };
    document.addEventListener('visibilitychange', () => freshen(3000));
    window.addEventListener('hashchange', () => freshen(3000));
    setInterval(() => freshen(25000), 30000);
  }
}

if (qs('#app')) bootstrap();
