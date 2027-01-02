/* =============================================================
   pages/form.js — Ajouter / modifier un jeu
   ============================================================= */

import { store, StorageFullError } from '../store.js';
import { CATEGORIES, COMPLEXITIES, emptyGame, validateGame, isUploadedCover, bggUrl } from '../model.js';
import { qs, qsa, esc, icons, toast, coverMarkup } from '../ui/dom.js';
import { readImageFile } from '../io.js';
import { navigate } from '../router.js';
import { nameKey } from '../bgg.js';
import { cropPhoto } from '../ui/crop-dialog.js';

export function renderForm(root, params = {}) {
  const editing = Boolean(params.id);
  const game = editing ? store.getById(params.id) : emptyGame();

  if (editing && !game) {
    root.innerHTML = `<div class="panel"><h1>Jeu introuvable</h1>
      <p>Ce jeu n'existe plus dans ta bibliothèque.</p>
      <a class="btn btn--primary" href="#/bibliotheque">Retour à la bibliothèque</a></div>`;
    return;
  }

  // Copie de travail : rien n'est écrit tant que le formulaire n'est pas validé.
  const draft = { ...game };

  root.innerHTML = `
    <a class="back-link" href="${editing ? `#/jeu/${esc(game.id)}` : '#/bibliotheque'}">${icons.back} Retour</a>
    <div class="page-head">
      <div>
        <h1>${editing ? 'Modifier le jeu' : 'Ajouter un jeu'}</h1>
        <p>Les champs marqués d'un astérisque sont obligatoires.</p>
      </div>
    </div>

    <form class="panel" novalidate>
      ${editing ? '' : `
      <section class="scan" data-role="scan" hidden aria-labelledby="scan-title">
        <div class="scan__row">
          <div class="scan__text">
            <b id="scan-title">${icons.sparkle} Scanner la boîte</b>
            <span>Prends la boîte en photo, de face : l’IA reconnaît le jeu et remplit la fiche. Tu vérifies avant d’enregistrer.</span>
          </div>
          <label class="btn btn--accent scan__btn">
            ${icons.camera} Prendre la photo
            <input type="file" accept="image/*" capture="environment" data-role="scan-file" class="visually-hidden">
          </label>
        </div>
        <div class="scan__status" data-role="scan-status" aria-live="polite"></div>
      </section>`}

      <div class="field">
        <label for="name">Nom du jeu *</label>
        <input type="text" id="name" name="name" value="${esc(draft.name)}" maxlength="120" required
               autocomplete="off" placeholder="Ex. Les Cités de Sable">
        <p class="field__error" data-error="name" hidden></p>
      </div>

      <fieldset class="field">
        <span class="field__legend">Couverture du jeu</span>
        <div class="cover-editor">
          <div class="cover-preview" data-role="preview">${coverMarkup(draft.name ? draft : { ...draft, name: draft.name || 'Nouveau jeu' })}</div>
          <div class="cover-editor__fields">
            <label class="visually-hidden" for="image">URL de l'image</label>
            <input type="url" id="image" name="image" value="${esc(isUploadedCover(draft.image) ? '' : draft.image)}"
                   placeholder="https://… (URL de la couverture)">
            <p class="field__error" data-error="image" hidden></p>
            <p class="field__hint">…ou importe un fichier depuis ton appareil (redimensionné automatiquement).</p>
            <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem">
              <label class="btn btn--ghost" style="cursor:pointer">
                ${icons.upload} Choisir un fichier
                <input type="file" accept="image/*" data-role="file" class="visually-hidden">
              </label>
              <button type="button" class="btn btn--ghost" data-action="clear-image" ${draft.image ? '' : 'hidden'}>
                Retirer l'image
              </button>
            </div>
          </div>
        </div>
      </fieldset>

      <div class="grid-3">
        <div class="field">
          <label for="minPlayers">Joueurs minimum *</label>
          <input type="number" id="minPlayers" name="minPlayers" min="1" max="99" step="1" value="${esc(draft.minPlayers)}" required>
          <p class="field__error" data-error="minPlayers" hidden></p>
        </div>
        <div class="field">
          <label for="maxPlayers">Joueurs maximum *</label>
          <input type="number" id="maxPlayers" name="maxPlayers" min="1" max="99" step="1" value="${esc(draft.maxPlayers)}" required>
          <p class="field__error" data-error="maxPlayers" hidden></p>
        </div>
        <div class="field">
          <label for="duration">Durée moyenne (minutes) *</label>
          <input type="number" id="duration" name="duration" min="1" max="6000" step="5" value="${esc(draft.duration)}" required>
          <p class="field__error" data-error="duration" hidden></p>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="category">Catégorie</label>
          <select id="category" name="category">
            ${CATEGORIES.map((c) => `<option value="${c.id}" ${draft.category === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="complexity">Niveau de complexité</label>
          <select id="complexity" name="complexity">
            ${COMPLEXITIES.map((c) => `<option value="${c.id}" ${draft.complexity === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="year">Année de sortie <span class="field__optional">(facultatif)</span></label>
          <input type="text" inputmode="numeric" id="year" name="year" maxlength="4" value="${esc(draft.year ?? '')}" placeholder="Ex. 2019" autocomplete="off">
          <p class="field__error" data-error="year" hidden></p>
        </div>
        <div class="field">
          <label for="bggId">Fiche BoardGameGeek <span class="field__optional">(facultatif)</span></label>
          <input type="text" id="bggId" name="bggId" value="${esc(draft.bggId ? bggUrl(draft.bggId) : '')}"
                 placeholder="https://boardgamegeek.com/boardgame/…" autocomplete="off" spellcheck="false">
          <p class="field__error" data-error="bggId" hidden></p>
        </div>
      </div>

      <div class="field">
        <label for="description">Description ou commentaire personnel</label>
        <textarea id="description" name="description" maxlength="1200"
                  placeholder="Ce que tu en penses, avec qui il passe bien, les règles à relire avant…">${esc(draft.description)}</textarea>
      </div>

      <div class="grid-2">
        <div class="switch-field">
          <label class="switch">
            <input type="checkbox" name="favorite" ${draft.favorite ? 'checked' : ''}>
            <span class="switch__track"></span>
            <span class="switch__label">${icons.star} Jeu favori</span>
          </label>
        </div>
        <div class="switch-field">
          <label class="switch">
            <input type="checkbox" name="played" ${draft.played ? 'checked' : ''} aria-describedby="played-hint">
            <span class="switch__track"></span>
            <span class="switch__label">Déjà joué avant Rollup</span>
          </label>
          <p class="field__hint" id="played-hint" style="margin:.3rem 0 0">Une partie notée dans Rollup compte d’office comme « déjà joué ».</p>
        </div>
      </div>

      <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-top:.5rem">
        <button type="submit" class="btn btn--primary">${icons.check} ${editing ? 'Enregistrer les modifications' : 'Ajouter à ma bibliothèque'}</button>
        <a class="btn btn--ghost" href="${editing ? `#/jeu/${esc(game.id)}` : '#/bibliotheque'}">Annuler</a>
      </div>
    </form>
  `;

  const form = qs('form', root);
  const preview = qs('[data-role="preview"]', root);
  const clearBtn = qs('[data-action="clear-image"]', root);

  /* ---------- Gestion de la couverture ---------- */
  function refreshPreview() {
    preview.innerHTML = coverMarkup({
      name: qs('#name', form).value || 'Nouveau jeu',
      image: draft.image,
    });
    clearBtn.hidden = !draft.image;
  }

  qs('#image', form).addEventListener('input', (e) => {
    draft.image = e.target.value.trim();
    refreshPreview();
  });

  qs('[data-role="file"]', form).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      // Sur le NAS, l'image devient un fichier : on peut la garder plus nette qu'en mode local.
      draft.image = store.isShared ? await readImageFile(file, 1000, 0.85) : await readImageFile(file);
      qs('#image', form).value = '';          // une image importée remplace l'URL
      refreshPreview();
      toast('Image importée et redimensionnée.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  clearBtn.addEventListener('click', () => {
    draft.image = '';
    qs('#image', form).value = '';
    refreshPreview();
  });

  qs('#name', form).addEventListener('input', refreshPreview);

  /* ---------- Scan de la boîte par l'IA (ajout seulement, NAS avec clé configurée) ---------- */
  const scanPanel = qs('[data-role="scan"]', form);
  if (scanPanel) {
    store.scanStatus().then((st) => { if (st.enabled && scanPanel.isConnected) scanPanel.hidden = false; });
    const scanInput = qs('[data-role="scan-file"]', scanPanel);
    const scanStatus = qs('[data-role="scan-status"]', scanPanel);
    let photo = null;

    const setBusy = (busy) => {
      scanPanel.classList.toggle('is-busy', busy);
      scanInput.disabled = busy;
    };
    const note = (html, kind = '') => `<p class="scan__note${kind ? ` scan__note--${kind}` : ''}">${html}</p>`;

    /** Remplit le formulaire avec la fiche proposée ; la photo devient la couverture. */
    function apply(c) {
      const set = (id, value) => {
        const el = qs(`#${id}`, form);
        el.value = value ?? '';
        el.classList.add('is-ai');
      };
      set('name', c.name);
      set('minPlayers', c.minPlayers);
      set('maxPlayers', c.maxPlayers);
      set('duration', c.duration);
      set('category', c.category);
      set('complexity', c.complexity);
      set('year', c.year ?? '');
      if (c.description) set('description', c.description);
      if (!draft.image && photo) {
        draft.image = photo;
        qs('#image', form).value = '';
      }
      refreshPreview();
      showErrors({});

      const sure = c.confidence === 'haute' ? '' : c.confidence === 'moyenne' ? ' (identification probable)' : ' (identification incertaine)';
      const check = c.verify
        ? '<b>Vérifie le nombre de joueurs et la durée</b> : l’IA ne les a pas lus sur la boîte.'
        : 'Jette un œil avant d’enregistrer.';
      const dup = store.getAll().find((g) => nameKey(g.name) === nameKey(c.name));
      scanStatus.innerHTML = note(`${icons.sparkle}<span>Fiche remplie d’après ta photo${sure}. ${check}</span>`, 'ok')
        + (dup ? note(`Tu as déjà « ${esc(dup.name)} » dans ta bibliothèque. <a href="#/jeu/${esc(dup.id)}">Voir sa fiche</a>`, 'warn') : '');
    }

    /** L'IA hésite : on demande lequel (ou confirmation s'il n'y en a qu'un). */
    function ask(candidates) {
      const one = candidates.length === 1;
      const none = one ? 'Non' : candidates.length === 2 ? 'Aucun des deux' : 'Aucun de ceux-là';
      scanStatus.innerHTML = `
        <div class="scan__choices">
          ${note(one ? `C’est bien « ${esc(candidates[0].name)} » ?` : 'C’est lequel ?')}
          <div class="chips" role="group" aria-label="Jeux possibles">
            ${candidates.map((c, i) => `<button type="button" class="chip__label" data-pick="${i}">${one ? 'Oui, c’est lui' : `${esc(c.name)}${c.year ? ` (${c.year})` : ''}`}</button>`).join('')}
            <button type="button" class="chip__label" data-pick="none">${none}</button>
          </div>
        </div>`;
      qsa('[data-pick]', scanStatus).forEach((btn) => btn.addEventListener('click', () => {
        if (btn.dataset.pick === 'none') {
          scanStatus.innerHTML = note('D’accord : remplis la fiche à la main, ou réessaie avec une autre photo.');
          qs('#name', form).focus();
          return;
        }
        apply(candidates[Number(btn.dataset.pick)]);
      }));
      qs('[data-pick]', scanStatus).focus();
    }

    scanInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      // D'abord le cadrage : seule la boîte part à l'IA, et devient la couverture.
      let framed;
      try {
        framed = await cropPhoto(file);
      } catch (err) {
        scanStatus.innerHTML = note(esc(err.message || 'Photo illisible.'), 'error');
        return;
      }
      if (!framed) {
        scanStatus.innerHTML = ''; // annulé : rien n'est envoyé
        return;
      }
      photo = framed;
      setBusy(true);
      scanStatus.innerHTML = note('<span class="spinner" aria-hidden="true"></span><span>Analyse de la photo…</span>');
      try {
        const result = await store.scanBox(photo);
        if (!result.found) {
          scanStatus.innerHTML = note(`${esc(result.reason)} Réessaie avec la boîte de face, bien éclairée, ou remplis la fiche à la main.`, 'warn');
        } else if (result.candidates.length === 1 && result.candidates[0].confidence !== 'faible') {
          apply(result.candidates[0]);
        } else {
          ask(result.candidates);
        }
      } catch (err) {
        scanStatus.innerHTML = note(esc(err.message || 'Analyse impossible.'), 'error');
      } finally {
        setBusy(false);
      }
    });
  }

  /* ---------- Validation ---------- */
  function showErrors(errors) {
    qsa('[data-error]', form).forEach((node) => {
      const field = node.dataset.error;
      const input = qs(`[name="${field}"]`, form);
      const message = errors[field];
      node.textContent = message ?? '';
      node.hidden = !message;
      input?.classList.toggle('is-invalid', Boolean(message));
      if (input) input.setAttribute('aria-invalid', message ? 'true' : 'false');
    });
    const first = Object.keys(errors)[0];
    if (first) qs(`[name="${first}"]`, form)?.focus();
  }

  form.addEventListener('input', (e) => {
    e.target.classList?.remove('is-ai'); // champ rempli par l'IA, puis retouché à la main
    // On efface l'erreur dès que l'utilisateur corrige le champ.
    const name = e.target.name;
    const node = qs(`[data-error="${name}"]`, form);
    if (node && !node.hidden) { node.hidden = true; e.target.classList.remove('is-invalid'); }
  });

  /* ---------- Enregistrement ---------- */
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const payload = {
      ...draft,
      name: data.name,
      image: draft.image,                       // la source d'image fait foi côté brouillon
      minPlayers: data.minPlayers,
      maxPlayers: data.maxPlayers,
      duration: data.duration,
      category: data.category,
      complexity: data.complexity,
      description: data.description,
      favorite: form.querySelector('[name="favorite"]').checked,
      played: form.querySelector('[name="played"]').checked,
      year: data.year,
      bggId: data.bggId,
    };

    const errors = validateGame(payload);
    if (Object.keys(errors).length) {
      showErrors(errors);
      toast('Le formulaire contient des erreurs.', 'error');
      return;
    }
    showErrors({});

    try {
      if (editing) {
        await store.update(game.id, payload);
        toast('Jeu mis à jour.', 'success');
        navigate(`/jeu/${game.id}`);
      } else {
        const created = await store.add(payload);
        toast(`« ${created.name} » ajouté à la bibliothèque.`, 'success');
        navigate(`/jeu/${created.id}`);
      }
    } catch (err) {
      if (err instanceof StorageFullError) toast(err.message, 'error', 6000);
      else { console.error(err); toast(err.message || 'Enregistrement impossible.', 'error', 6000); }
    }
  });
}
