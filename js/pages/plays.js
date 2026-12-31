/* =============================================================
   pages/plays.js — Parties : historique, classement complet, joueurs
   ============================================================= */

import { store } from '../store.js';
import { uiState } from '../state.js';
import { monthLabel } from '../history.js';
import { qs, esc, icons, toast, confirmDialog, emptyState } from '../ui/dom.js';
import { openPlayDialog } from '../ui/play-dialog.js';
import { playItem, rankingMarkup, periodChips } from '../ui/plays.js';

export function renderPlays(root) {
  root.innerHTML = `
    <div data-role="page">
    <div class="page-head">
      <div>
        <h1>Parties</h1>
        <p data-role="subtitle"></p>
      </div>
      <button type="button" class="btn btn--primary" data-action="log-play">${icons.plus} Noter une partie</button>
    </div>

    <div class="plays-page">
      <section class="plays-page__history" data-role="history" aria-label="Historique des parties"></section>

      <aside class="plays-page__side">
        <section class="panel dash-card">
          <div class="dash-card__head"><h2 class="panel__title">${icons.trophy} Classement</h2></div>
          <div data-role="periods"></div>
          <div data-role="ranking"></div>
        </section>

        <section class="panel dash-card">
          <div class="dash-card__head"><h2 class="panel__title">${icons.users} Joueurs</h2></div>
          <div data-role="players"></div>
          <form class="play-form__add" data-role="add-player" style="margin-top:.8rem">
            <label class="visually-hidden" for="new-player">Nouveau joueur</label>
            <input type="text" id="new-player" maxlength="40" placeholder="Ajouter un joueur…" autocomplete="off">
            <button type="submit" class="btn btn--ghost">${icons.plus} Ajouter</button>
          </form>
        </section>
      </aside>
    </div>
    </div>
  `;

  // Écouteurs posés sur la page, jamais sur #app (partagé par toutes les pages).
  const page = qs('[data-role="page"]', root);
  const historyHost = qs('[data-role="history"]', root);
  const playersHost = qs('[data-role="players"]', root);

  function renderHistory() {
    const plays = store.plays();
    qs('[data-role="subtitle"]', root).textContent = plays.length
      ? `${plays.length} partie${plays.length > 1 ? 's' : ''} notée${plays.length > 1 ? 's' : ''}.`
      : 'Aucune partie notée pour l’instant.';

    if (!plays.length) {
      historyHost.innerHTML = emptyState({
        icon: icons.trophy,
        title: 'Pas encore de partie',
        text: 'Après une partie, appuie sur « On y a joué » depuis le tirage ou la fiche du jeu. Elle apparaîtra ici, et le classement se remplira.',
        actions: `<button type="button" class="btn btn--primary" data-action="log-play">${icons.plus} Noter une partie</button>`,
      });
      return;
    }

    // Regroupement par mois, du plus récent au plus ancien.
    const ctx = { players: store.players(), games: store.getAll(), actions: true };
    const groups = new Map();
    for (const play of plays) {
      const key = play.date.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(play);
    }
    historyHost.innerHTML = [...groups.entries()].map(([key, list]) => `
      <section class="panel plays-month">
        <div class="dash-card__head">
          <h2 class="panel__title">${esc(monthLabel(`${key}-01`))}</h2>
          <span class="field__hint" style="margin:0">${list.length} partie${list.length > 1 ? 's' : ''}</span>
        </div>
        <ul class="plays">${list.map((p) => playItem(p, ctx)).join('')}</ul>
      </section>`).join('');
  }

  function renderSide() {
    qs('[data-role="periods"]', root).innerHTML = periodChips(uiState.rankingPeriod);
    qs('[data-role="ranking"]', root).innerHTML = rankingMarkup({
      plays: store.plays(), players: store.players(), period: uiState.rankingPeriod,
    });

    const players = store.players();
    playersHost.innerHTML = players.length
      ? `<ul class="player-list">${players.map((p) => {
        const n = store.playCountOf(p.id);
        return `
          <li class="player-list__row" data-player="${esc(p.id)}">
            <span class="player-list__name"><b>${esc(p.name)}</b><small>${n} partie${n > 1 ? 's' : ''}</small></span>
            <button type="button" class="icon-btn" data-action="rename" aria-label="Renommer ${esc(p.name)}" title="Renommer">${icons.edit}</button>
            <button type="button" class="icon-btn icon-btn--danger" data-action="remove" ${n ? 'disabled' : ''}
              aria-label="Supprimer ${esc(p.name)}"
              title="${n ? 'Impossible : ce joueur a des parties. Renomme-le si besoin.' : 'Supprimer'}">${icons.trash}</button>
          </li>`;
      }).join('')}</ul>`
      : '<p class="dash-empty">Les joueurs ajoutés en notant une partie apparaîtront ici.</p>';
  }

  /* ---------- Actions ---------- */
  page.addEventListener('click', async (e) => {
    if (e.target.closest('[data-action="log-play"]')) { openPlayDialog(); return; }

    const chip = e.target.closest('[data-period]');
    if (chip) {
      uiState.rankingPeriod = chip.dataset.period;
      renderSide();
      return;
    }

    const playRow = e.target.closest('[data-play]');
    if (playRow && e.target.closest('[data-action="edit-play"]')) {
      const play = store.getPlay(playRow.dataset.play);
      if (play) openPlayDialog({ play });
      return;
    }
    if (playRow && e.target.closest('[data-action="delete-play"]')) {
      const play = store.getPlay(playRow.dataset.play);
      if (!play) return;
      const ok = await confirmDialog({
        title: 'Supprimer cette partie ?',
        message: `La partie de « ${play.gameName || 'ce jeu'} » sera retirée de l’historique et du classement.`,
        confirmLabel: 'Supprimer',
        danger: true,
      });
      if (!ok) return;
      try {
        await store.removePlay(play.id);
        toast('Partie supprimée.', 'success');
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
      return;
    }

    const playerRow = e.target.closest('[data-player]');
    if (playerRow && e.target.closest('[data-action="rename"]')) {
      const player = store.getPlayer(playerRow.dataset.player);
      if (player) startRename(playerRow, player);
      return;
    }
    if (playerRow && e.target.closest('[data-action="remove"]')) {
      const player = store.getPlayer(playerRow.dataset.player);
      if (!player) return;
      const ok = await confirmDialog({
        title: `Supprimer ${player.name} ?`,
        message: 'Ce joueur n’a aucune partie notée. Il disparaîtra de la liste des joueurs.',
        confirmLabel: 'Supprimer',
        danger: true,
      });
      if (!ok) return;
      try {
        await store.removePlayer(player.id);
        toast(`${player.name} supprimé.`, 'success');
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
    }
  });

  /** Renommer sur place : le nom devient un champ, Entrée valide, Échap annule. */
  function startRename(row, player) {
    row.innerHTML = `
      <form class="play-form__add" style="flex:1">
        <label class="visually-hidden" for="rename-${esc(player.id)}">Nouveau nom</label>
        <input type="text" id="rename-${esc(player.id)}" maxlength="40" value="${esc(player.name)}" autocomplete="off">
        <button type="submit" class="btn btn--primary">${icons.check}</button>
      </form>`;
    const input = qs('input', row);
    input.focus();
    input.select();
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') renderSide(); });
    qs('form', row).addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name || name === player.name) { renderSide(); return; }
      try {
        await store.renamePlayer(player.id, name);
        toast(`Renommé en ${name}. L’historique suit.`, 'success');
      } catch (err) {
        toast(err.message, 'error', 6000);
        input.focus();
      }
    });
  }

  qs('[data-role="add-player"]', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = qs('#new-player', root);
    const name = input.value.trim();
    if (!name) return;
    try {
      await store.addPlayer(name);
      toast(`${name} ajouté.`, 'success');
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  });

  renderHistory();
  renderSide();
}
