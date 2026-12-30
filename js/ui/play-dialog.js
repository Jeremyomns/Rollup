/* =============================================================
   ui/play-dialog.js — Fenêtre « On y a joué » (noter / modifier une partie)
   Pensée pour être remplie en quelques touches :
   - les joueurs de la dernière partie sont pré-cochés ;
   - un nouveau joueur s'ajoute sans quitter la fenêtre ;
   - le mode coopératif est proposé d'office pour les jeux coopératifs ;
   - les points sont facultatifs et repliés.
   ============================================================= */

import { store } from '../store.js';
import { lastPlayerIds, todayISO, MODES } from '../history.js';
import { qs, qsa, esc, icons, toast, coverMarkup, lockPage, unlockPage } from './dom.js';

/**
 * @param {Object} opts
 * @param {string} [opts.gameId]  jeu présélectionné (depuis le tirage ou la fiche)
 * @param {Object} [opts.play]    partie existante à modifier
 * @returns {Promise<Object|null>} la partie enregistrée, ou null si annulé
 */
export function openPlayDialog({ gameId = null, play = null } = {}) {
  return new Promise((resolve) => {
    const root = qs('#modal-root');
    const editing = Boolean(play);
    const playerIds = new Set(store.players().map((p) => p.id));

    /* ---------- État de la saisie ---------- */
    const state = {
      gameId: play?.gameId ?? gameId ?? '',
      gameName: play?.gameName ?? '',
      date: play?.date ?? todayISO(),
      players: new Set((play?.playerIds ?? lastPlayerIds(store.plays())).filter((id) => playerIds.has(id))),
      mode: play?.mode ?? null,
      winners: new Set(play?.winnerIds ?? []),
      coopResult: play?.coopResult ?? null,
      scores: { ...(play?.scores ?? {}) },
      scoresOpen: Boolean(play && Object.keys(play.scores ?? {}).length),
    };
    const gameOf = () => store.getById(state.gameId);
    // Mode par défaut : coopératif si le jeu est rangé en « Coopération ».
    if (!state.mode) state.mode = gameOf()?.category === 'cooperation' ? MODES.coop : MODES.versus;
    const gameFixed = editing || Boolean(gameId);

    /* ---------- Rendu ---------- */
    function gameBlock() {
      if (gameFixed) {
        const game = gameOf();
        const name = game?.name ?? state.gameName ?? 'Jeu supprimé';
        return `
          <div class="play-form__game">
            <div class="play-form__thumb">${coverMarkup(game ?? { name, image: '' })}</div>
            <div><span class="field__hint" style="margin:0">Jeu</span><b>${esc(name)}</b></div>
          </div>`;
      }
      const games = [...store.getAll()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
      return `
        <div class="field">
          <label for="play-game">Jeu</label>
          <select id="play-game" required>
            <option value="">Choisis le jeu…</option>
            ${games.map((g) => `<option value="${esc(g.id)}" ${g.id === state.gameId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
          </select>
        </div>`;
    }

    function playersBlock() {
      const players = store.players();
      const chips = players.map((p) => `
        <button type="button" class="chip__label ${state.players.has(p.id) ? 'is-on' : ''}"
          data-player="${esc(p.id)}" aria-pressed="${state.players.has(p.id)}">${esc(p.name)}</button>`).join('');
      return `
        <fieldset class="field">
          <span class="field__legend">Qui a joué ?</span>
          ${players.length ? `<div class="chips">${chips}</div>` : `
            <p class="field__hint" style="margin:0 0 .5rem">Ajoute les joueurs de la soirée, toi compris. Ils seront mémorisés pour les prochaines fois.</p>`}
          <div class="play-form__add">
            <label class="visually-hidden" for="play-new-player">Nouveau joueur</label>
            <input type="text" id="play-new-player" maxlength="40" placeholder="Ajouter un joueur…" autocomplete="off" enterkeyhint="done">
            <button type="button" class="btn btn--ghost" data-action="add-player">${icons.plus} Ajouter</button>
          </div>
        </fieldset>`;
    }

    function resultBlock() {
      const toggle = `
        <label class="switch field" style="margin-bottom:.8rem">
          <input type="checkbox" data-role="coop" ${state.mode === MODES.coop ? 'checked' : ''}>
          <span class="switch__track"></span>
          <span class="switch__label">Partie coopérative</span>
        </label>`;

      if (state.mode === MODES.coop) {
        const opt = (value, label) => `<button type="button" class="chip__label ${state.coopResult === value ? 'is-on' : ''}"
          data-coop="${value}" aria-pressed="${state.coopResult === value}">${label}</button>`;
        return `${toggle}
          <fieldset class="field">
            <span class="field__legend">Résultat</span>
            <div class="chips">${opt('win', `${icons.trophy} Victoire collective`)}${opt('loss', 'Défaite')}</div>
          </fieldset>`;
      }

      const selected = store.players().filter((p) => state.players.has(p.id));
      return `${toggle}
        <fieldset class="field">
          <span class="field__legend">Qui a gagné ?</span>
          ${selected.length ? `
            <div class="chips">${selected.map((p) => `
              <button type="button" class="chip__label chip__label--win ${state.winners.has(p.id) ? 'is-on' : ''}"
                data-winner="${esc(p.id)}" aria-pressed="${state.winners.has(p.id)}">${icons.trophy}${esc(p.name)}</button>`).join('')}
            </div>
            <p class="field__hint">Facultatif. En cas d’égalité, choisis plusieurs gagnants.</p>`
            : '<p class="field__hint" style="margin:0">Coche d’abord les joueurs.</p>'}
        </fieldset>`;
    }

    function scoresBlock() {
      const selected = store.players().filter((p) => state.players.has(p.id));
      if (!selected.length) return '';
      return `
        <details class="play-form__scores" ${state.scoresOpen ? 'open' : ''}>
          <summary>Points (facultatif)</summary>
          <div class="play-form__score-grid">
            ${selected.map((p) => `
              <label class="play-form__score">
                <span>${esc(p.name)}</span>
                <input type="number" inputmode="decimal" step="any" data-score="${esc(p.id)}" value="${esc(state.scores[p.id] ?? '')}">
              </label>`).join('')}
          </div>
          ${state.mode === MODES.versus ? '<p class="field__hint">Sans gagnant choisi, le meilleur score l’emporte.</p>' : ''}
        </details>`;
    }

    function render({ focus } = {}) {
      root.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="play-title">
          <form class="modal__box modal__box--wide play-form" novalidate>
            <h2 id="play-title">${editing ? 'Modifier la partie' : 'On y a joué !'}</h2>
            ${gameBlock()}
            <div class="field">
              <label for="play-date">Date</label>
              <input type="date" id="play-date" value="${esc(state.date)}" max="${todayISO()}" required>
            </div>
            ${playersBlock()}
            ${resultBlock()}
            ${scoresBlock()}
            <p class="field__error" data-role="error" hidden></p>
            <div class="modal__actions">
              <button type="button" class="btn btn--ghost" data-action="cancel">Annuler</button>
              <button type="submit" class="btn btn--primary">${icons.check} Enregistrer</button>
            </div>
          </form>
        </div>`;
      bind();
      if (focus) qs(focus, root)?.focus();
    }

    /* ---------- Interactions ---------- */
    function close(value) {
      document.removeEventListener('keydown', onKey);
      root.innerHTML = '';
      unlockPage();
      resolve(value);
    }
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);

    async function addPlayer() {
      const input = qs('#play-new-player', root);
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      try {
        const player = await store.addPlayer(name);
        state.players.add(player.id);
        render({ focus: '#play-new-player' });
      } catch (err) {
        showError(err.message);
      }
    }

    function showError(message) {
      const node = qs('[data-role="error"]', root);
      node.textContent = message;
      node.hidden = !message;
    }

    function bind() {
      const form = qs('form', root);

      qs('.modal', root).addEventListener('click', (e) => { if (e.target.classList.contains('modal')) close(null); });
      qs('[data-action="cancel"]', root).addEventListener('click', () => close(null));

      qs('#play-game', root)?.addEventListener('change', (e) => {
        state.gameId = e.target.value;
        // Le mode suit le jeu choisi, tant qu'on n'a rien décidé d'autre.
        state.mode = gameOf()?.category === 'cooperation' ? MODES.coop : MODES.versus;
        render();
      });
      qs('#play-date', root).addEventListener('change', (e) => { state.date = e.target.value; });

      form.addEventListener('click', (e) => {
        const playerBtn = e.target.closest('[data-player]');
        if (playerBtn) {
          const id = playerBtn.dataset.player;
          if (state.players.has(id)) {
            state.players.delete(id);
            state.winners.delete(id);
            delete state.scores[id];
          } else {
            state.players.add(id);
          }
          render();
          return;
        }
        const winnerBtn = e.target.closest('[data-winner]');
        if (winnerBtn) {
          const id = winnerBtn.dataset.winner;
          state.winners.has(id) ? state.winners.delete(id) : state.winners.add(id);
          render();
          return;
        }
        const coopBtn = e.target.closest('[data-coop]');
        if (coopBtn) {
          state.coopResult = state.coopResult === coopBtn.dataset.coop ? null : coopBtn.dataset.coop;
          render();
          return;
        }
        if (e.target.closest('[data-action="add-player"]')) addPlayer();
      });

      qs('[data-role="coop"]', root).addEventListener('change', (e) => {
        state.mode = e.target.checked ? MODES.coop : MODES.versus;
        render();
      });

      qs('#play-new-player', root).addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addPlayer(); }
      });

      qsa('[data-score]', root).forEach((input) => {
        input.addEventListener('input', () => { state.scores[input.dataset.score] = input.value; });
      });
      qs('.play-form__scores', root)?.addEventListener('toggle', (e) => { state.scoresOpen = e.currentTarget.open; });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.gameId && !state.gameName) { showError('Choisis le jeu auquel vous avez joué.'); return; }
        const submit = qs('button[type="submit"]', form);
        submit.disabled = true;
        try {
          const saved = await store.savePlay({
            id: play?.id,
            gameId: state.gameId,
            gameName: state.gameName,
            date: state.date,
            playerIds: [...state.players],
            mode: state.mode,
            winnerIds: state.mode === MODES.versus ? [...state.winners] : [],
            coopResult: state.mode === MODES.coop ? state.coopResult : null,
            scores: state.scores,
          });
          toast(editing ? 'Partie modifiée.' : 'Partie enregistrée.', 'success');
          close(saved);
        } catch (err) {
          showError(err.message || 'Enregistrement impossible.');
          submit.disabled = false;
        }
      });
    }

    lockPage();
    render({ focus: store.players().length ? 'button[type="submit"]' : '#play-new-player' });
  });
}
