/* =============================================================
   pages/detail.js — Fiche détaillée d'un jeu
   ============================================================= */

import { store } from '../store.js';
import { playersLabel, durationLabel, categoryLabel, complexityLabel, acceptsPlayers, bggUrl } from '../model.js';
import { uiState } from '../state.js';
import { qs, esc, icons, toast, confirmDialog, coverMarkup, badgeCategory, badgeComplexity } from '../ui/dom.js';
import { navigate } from '../router.js';
import { gameHistory, gameStats, relativeDay, formatDate } from '../history.js';
import { openPlayDialog } from '../ui/play-dialog.js';
import { playList } from '../ui/plays.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const number = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const names = (list) => (list.length > 2
  ? `${list.slice(0, -1).map((p) => p.name).join(', ')} et ${list.at(-1).name}`
  : list.map((p) => p.name).join(' et '));

/** Chiffres du jeu : seulement ceux que l'historique permet de donner. */
function statsMarkup(st) {
  const tiles = [
    ['Parties', String(st.count), st.coop && st.versus ? `dont ${st.coop} en coopératif` : ''],
    ['Dernière partie', relativeDay(st.lastDate), formatDate(st.lastDate)],
  ];
  if (st.champions.length) {
    tiles.push([st.champions.length > 1 ? 'Les plus titrés' : 'Le plus titré', names(st.champions), plural(st.topWins, 'victoire')]);
  }
  if (st.best) tiles.push(['Score le plus haut', number(st.best.score), `${st.best.player.name} · ${formatDate(st.best.date)}`]);
  if (st.avgPlayers) tiles.push(['Joueurs en moyenne', number(st.avgPlayers), '']);
  if (st.coop) tiles.push(['Victoires collectives', `${st.coopWins} sur ${st.coop}`, st.coopWins ? `${Math.round((st.coopWins / st.coop) * 100)} %` : '']);
  return `
    <dl class="game-stats">
      ${tiles.map(([label, value, note]) => `
        <div class="game-stats__tile">
          <dt>${esc(label)}</dt>
          <dd><b>${esc(value)}</b>${note ? `<small>${esc(note)}</small>` : ''}</dd>
        </div>`).join('')}
    </dl>`;
}

export function renderDetail(root, params) {
  const game = store.getById(params.id);

  if (!game) {
    root.innerHTML = `
      <div class="panel">
        <h1>Jeu introuvable</h1>
        <p>Ce jeu n'est plus dans ta bibliothèque (il a peut-être été supprimé).</p>
        <a class="btn btn--primary" href="#/bibliotheque">Retour à la bibliothèque</a>
      </div>`;
    return;
  }

  const history = gameHistory(store.plays(), game.id);
  const stats = gameStats(store.plays(), game.id, store.players());
  // « Déjà joué » : une partie notée suffit ; sans partie notée, la case « avant Rollup » décide.
  const played = store.isPlayed(game);
  const current = uiState.filters.players;
  const compatible = acceptsPlayers(game, current);

  root.innerHTML = `
    <a class="back-link" href="#/bibliotheque">${icons.back} Ma bibliothèque</a>

    <div class="panel detail">
      <div class="detail__cover">${coverMarkup(game)}</div>

      <div>
        <div class="detail__badges">
          ${badgeCategory(game)}
          ${badgeComplexity(game)}
          ${game.favorite ? `<span class="badge badge--accent">${icons.star} Favori</span>` : ''}
          <span class="badge ${played ? '' : 'badge--outline'}">${played ? 'Déjà joué' : 'Jamais joué'}</span>
          ${game.demo ? '<span class="badge badge--outline" title="Jeu inventé, installé pour découvrir l’appli">Démo</span>' : ''}
          ${current !== null && !compatible ? `<span class="badge badge--outline">Incompatible avec ${current} joueur${current > 1 ? 's' : ''}</span>` : ''}
        </div>

        <h1 style="margin-bottom:.2rem">${esc(game.name)}${game.year ? ` <span class="detail__year">(${game.year})</span>` : ''}</h1>
        <p style="color:var(--text-faint);font-size:.85rem">
          ${game.bggId ? `<a class="detail__bgg" href="${esc(bggUrl(game.bggId))}" target="_blank" rel="noopener">Voir sur BoardGameGeek ${icons.external}</a> · ` : ''}Ajouté le ${esc(new Date(game.createdAt).toLocaleDateString('fr-FR'))}
          ${game.updatedAt && game.updatedAt !== game.createdAt
            ? ` · modifié le ${esc(new Date(game.updatedAt).toLocaleDateString('fr-FR'))}` : ''}
        </p>

        <div class="detail__facts">
          <div class="detail__fact"><span>Joueurs</span><b>${esc(playersLabel(game))}</b></div>
          <div class="detail__fact"><span>Durée moyenne</span><b>${esc(durationLabel(game.duration))}</b></div>
          <div class="detail__fact"><span>Catégorie</span><b>${esc(categoryLabel(game.category))}</b></div>
          <div class="detail__fact"><span>Complexité</span><b>${esc(complexityLabel(game.complexity))}</b></div>
        </div>

        ${game.description
          ? `<div class="detail__note">${esc(game.description)}</div>`
          : '<p style="color:var(--text-faint)">Aucun commentaire personnel pour ce jeu.</p>'}

        <div class="detail__actions">
          <button type="button" class="btn btn--accent" data-action="log-play">${icons.check} On y a joué</button>
          <a class="btn btn--primary" href="#/jeu/${esc(game.id)}/modifier">${icons.edit} Modifier</a>
          <button type="button" class="btn btn--ghost" data-action="favorite">
            ${icons.star} ${game.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          </button>
          ${history.count ? '' : `
          <button type="button" class="btn btn--ghost" data-action="played"
                  title="Pour un jeu déjà joué avant Rollup. Une partie notée compte d’office.">
            ${icons.check} Marquer comme ${game.played ? 'jamais joué' : 'déjà joué'}
          </button>`}
          <button type="button" class="btn btn--danger" data-action="delete">${icons.trash} Supprimer</button>
        </div>
      </div>
    </div>

    <section class="panel dash-card" data-role="game-history">
      <div class="dash-card__head">
        <h2 class="panel__title">${icons.history} Parties de ce jeu</h2>
        ${history.count ? '' : '<span class="field__hint" style="margin:0">Jamais noté</span>'}
      </div>
      ${history.count ? statsMarkup(stats) : ''}
      ${history.count
        ? playList(history.plays.slice(0, 8), { players: store.players(), games: store.getAll(), showGame: false })
        : '<p class="dash-empty">Aucune partie notée pour ce jeu. Appuie sur « On y a joué » après votre prochaine partie.</p>'}
      ${history.count > 8 ? '<p style="margin:.8rem 0 0"><a href="#/parties">Voir tout l’historique</a></p>' : ''}
    </section>
  `;

  /* ---------- Actions ---------- */
  /** Exécute une action ; en cas d'échec (NAS injoignable…), message clair. */
  const safely = (fn) => async () => {
    try { await fn(); } catch (err) { toast(err.message || 'Action impossible.', 'error', 6000); }
  };

  qs('[data-action="log-play"]', root).addEventListener('click', async () => {
    const saved = await openPlayDialog({ gameId: game.id });
    if (saved) renderDetail(root, params);
  });

  qs('[data-action="favorite"]', root).addEventListener('click', safely(async () => {
    const updated = await store.toggleFavorite(game.id);
    toast(updated.favorite ? 'Ajouté aux favoris.' : 'Retiré des favoris.', 'success');
    renderDetail(root, params); // re-rendu local pour refléter le changement
  }));

  qs('[data-action="played"]', root)?.addEventListener('click', safely(async () => {
    const updated = await store.togglePlayed(game.id);
    toast(updated.played ? 'Marqué comme déjà joué.' : 'Marqué comme jamais joué.', 'success');
    renderDetail(root, params);
  }));

  qs('[data-action="delete"]', root).addEventListener('click', safely(async () => {
    const ok = await confirmDialog({
      title: 'Supprimer ce jeu ?',
      message: `« ${game.name} » sera définitivement retiré de ta bibliothèque. Cette action est irréversible.`,
      confirmLabel: 'Supprimer',
      danger: true,
    });
    if (!ok) return;
    await store.remove(game.id);
    if (uiState.lastDrawId === game.id) uiState.lastDrawId = null;
    toast('Jeu supprimé.', 'success');
    navigate('/bibliotheque');
  }));
}
