/* =============================================================
   ui/demo.js — Retrait des jeux de démonstration (un clic)
   Utilisé par la bibliothèque (bandeau) et par les Paramètres.
   ============================================================= */

import { store } from '../store.js';
import { uiState } from '../state.js';
import { toast, confirmDialog, esc, icons } from './dom.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Bandeau affiché en haut de la bibliothèque tant que des jeux de démo y sont. */
export function demoBannerMarkup() {
  const n = store.demoGames().length;
  if (!n) return '';
  return `
    <div class="demo-banner" role="note">
      <p><b>${esc(plural(n, 'jeu de démo', 'jeux de démo'))}</b> ${n > 1 ? 'sont' : 'est'} encore là pour essayer l'appli.
        Tes propres jeux ne seront pas touchés.</p>
      <button type="button" class="btn btn--ghost btn--sm" data-action="remove-demo">${icons.trash} Retirer les jeux de démo</button>
    </div>`;
}

/**
 * Demande confirmation puis retire les jeux de démo.
 * Les parties enregistrées sur ces jeux : retirées aussi si on le coche (coché par défaut).
 */
export async function removeDemoFlow(onDone) {
  const games = store.demoGames();
  if (!games.length) return;
  const plays = store.demoPlays().length;
  const answer = await confirmDialog({
    title: `Retirer ${plural(games.length, 'jeu de démo', 'jeux de démo')} ?`,
    message: `Ils disparaissent de la bibliothèque, sur tous tes appareils.${store.isShared ? ' Une sauvegarde est faite juste avant sur le NAS.' : ''}`,
    confirmLabel: 'Retirer',
    ...(plays ? {
      option: {
        label: `Retirer aussi ${plays > 1 ? `les ${plays} parties enregistrées` : 'la partie enregistrée'} sur ${games.length > 1 ? 'ces jeux' : 'ce jeu'}`,
        checked: true,
      },
    } : {}),
  });
  if (!answer) return;
  try {
    const done = await store.removeDemo({ withPlays: Boolean(answer.option) });
    if (games.some((g) => g.id === uiState.lastDrawId)) uiState.lastDrawId = null;
    toast(`${plural(done.games, 'jeu de démo retiré', 'jeux de démo retirés')}${done.plays ? `, ${plural(done.plays, 'partie', 'parties')} aussi` : ''}.`, 'success');
    onDone?.();
  } catch (err) {
    toast(err.message, 'error', 6000);
  }
}
