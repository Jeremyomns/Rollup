/* =============================================================
   ui/plays.js — Affichage des parties et du classement
   Utilisé par l'accueil (dashboard), la page Parties et la fiche d'un jeu.
   ============================================================= */

import { esc, icons, coverMarkup } from './dom.js';
import { PERIODS, formatDate, relativeDay, computeRanking } from '../history.js';

/** Liste des joueurs d'une partie, gagnant(s) mis en avant. */
function peopleMarkup(play, playerById) {
  const names = play.playerIds.map((id) => {
    const p = playerById.get(id);
    const name = esc(p?.name ?? 'Joueur supprimé');
    const score = play.scores?.[id];
    const scoreText = score !== undefined ? ` <span class="play__score">${esc(score)}</span>` : '';
    if (play.mode === 'versus' && play.winnerIds.includes(id)) {
      return `<span class="play__winner" title="Gagnant">${icons.trophy}${name}${scoreText}</span>`;
    }
    return `<span>${name}${scoreText}</span>`;
  });

  let result = '';
  if (play.mode === 'coop') {
    result = play.coopResult === 'win'
      ? '<span class="badge badge--win">Victoire collective</span>'
      : play.coopResult === 'loss'
        ? '<span class="badge badge--loss">Défaite</span>'
        : '<span class="badge">Coopératif</span>';
  }

  if (!names.length && !result) return '<span class="play__muted">Joueurs non notés</span>';
  return `${names.join('<span class="play__sep" aria-hidden="true">·</span>')} ${result}`;
}

/**
 * Une partie.
 * @param {Object} play
 * @param {Object} ctx  { players, games, showGame = true, actions = false }
 */
export function playItem(play, { players, games, showGame = true, actions = false }) {
  const playerById = new Map(players.map((p) => [p.id, p]));
  const game = games.find((g) => g.id === play.gameId);
  const name = game?.name ?? play.gameName ?? 'Jeu supprimé';
  const title = game
    ? `<a class="play__game" href="#/jeu/${esc(game.id)}">${esc(name)}</a>`
    : `<span class="play__game">${esc(name)}</span>`;

  return `
    <li class="play" data-play="${esc(play.id)}">
      ${showGame ? `<div class="play__thumb">${coverMarkup(game ?? { name, image: '' })}</div>` : ''}
      <div class="play__body">
        <div class="play__top">
          ${showGame ? title : `<span class="play__game">${esc(formatDate(play.date))}</span>`}
          <time class="play__date" datetime="${esc(play.date)}" title="${esc(formatDate(play.date))}">${esc(relativeDay(play.date))}</time>
        </div>
        <div class="play__people">${peopleMarkup(play, playerById)}</div>
      </div>
      ${actions ? `
        <div class="play__actions">
          <button type="button" class="icon-btn" data-action="edit-play" aria-label="Modifier cette partie" title="Modifier">${icons.edit}</button>
          <button type="button" class="icon-btn icon-btn--danger" data-action="delete-play" aria-label="Supprimer cette partie" title="Supprimer">${icons.trash}</button>
        </div>` : ''}
    </li>`;
}

export function playList(plays, ctx) {
  return `<ul class="plays">${plays.map((p) => playItem(p, ctx)).join('')}</ul>`;
}

/* ---------- Classement ---------- */

/** Puces de choix de période. */
export function periodChips(current) {
  return `<div class="chips chips--small" role="group" aria-label="Période du classement">
    ${PERIODS.map((p) => `<button type="button" class="chip__label ${p.id === current ? 'is-on' : ''}"
       data-period="${p.id}" aria-pressed="${p.id === current}">${esc(p.label)}</button>`).join('')}
  </div>`;
}

const percent = (x) => `${Math.round(x * 100)} %`;

/**
 * Tableau du classement.
 * @param {Object} opts  { plays, players, period, limit }
 */
export function rankingMarkup({ plays, players, period = 'all', limit = Infinity }) {
  const ranking = computeRanking(plays, players, { period });
  if (!ranking.length) {
    const label = PERIODS.find((p) => p.id === period)?.label.toLowerCase() ?? '';
    return `<p class="dash-empty">${period === 'all'
      ? 'Le classement apparaîtra dès la première partie notée avec ses joueurs.'
      : `Aucune partie notée ${label === 'ce mois' ? 'ce mois-ci' : label === 'cette année' ? 'cette année' : ''}.`}</p>`;
  }

  const shown = ranking.slice(0, limit);
  // Même nombre de victoires mais rangs différents : c'est le pourcentage qui a départagé.
  const tieBroken = shown.some((r, i) => i > 0 && r.wins === shown[i - 1].wins && r.rank !== shown[i - 1].rank);

  return `<ol class="ranking">
    ${shown.map((r) => {
      const medal = r.rank <= 3 ? ` ranking__rank--${r.rank}` : '';
      return `
        <li class="ranking__row">
          <span class="ranking__rank${medal}" aria-label="Rang ${r.rank}">${r.rank}</span>
          <span class="ranking__who">
            <b>${esc(r.player.name)}</b>
            <small>${r.plays} partie${r.plays > 1 ? 's' : ''}${r.decided ? ` · ${percent(r.winRate)} de victoires` : ''}</small>
          </span>
          <span class="ranking__wins" title="Victoires">${icons.trophy}${r.wins}</span>
        </li>`;
    }).join('')}
  </ol>
  ${tieBroken ? '<p class="ranking__note">À victoires égales, le meilleur pourcentage de victoires passe devant.</p>' : ''}`;
}
