/* =============================================================
   ui/dom.js — Briques d'interface réutilisables
   Échappement HTML, icônes, badges, couvertures, toasts, modale.
   ============================================================= */

import { categoryLabel, complexityLabel, durationLabel, playersLabel } from '../model.js';

/* ---------- Sélecteurs courts ---------- */
export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** Échappe toute donnée utilisateur insérée en HTML (anti-injection). */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ---------- Icônes (SVG inline) ---------- */
export const icons = {
  dice: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m3.5 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4m7 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4m-3.5-3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 17.3-5.2 3 1.4-5.9-4.5-4 6-.5L12 4.3l2.3 5.6 6 .5-4.5 4 1.4 5.9z"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7m7 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6M9 13c-3.3 0-6 1.8-6 4v2h12v-2c0-2.2-2.7-4-6-4m7 .2c1.9.5 3 1.9 3 3.8v2h3v-2c0-1.9-1.8-3.4-4.4-3.7z"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m1 4v5.3l4 2.4-.8 1.3L11 13V7z"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4a6 6 0 1 0 3.7 10.7l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0 0 10 4m0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l1 2h4v2H4V5h4zM6 8h12l-1 12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.2 16.4 3.8l3.8 3.8L6.8 21H3zM18 2.2l2.6 2.6-1.5 1.5-2.6-2.6z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 4 12l7 7 1.4-1.4L7.8 13H20v-2H7.8l4.6-4.6z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  empty: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1m2 3v8h12V8zm2 2h3v4H8z"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v9l3.5-3.5 1.4 1.4L12 16 6.1 9.9l1.4-1.4L11 12zM5 18h14v2H5z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 6.1 9.1l1.4 1.4L11 7v9h2V7l3.5 3.5 1.4-1.4zM5 18h14v2H5z"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v2h3v3a4 4 0 0 1-3.7 4 5 5 0 0 1-3.3 2.9V18h3v2H8v-2h3v-3.1A5 5 0 0 1 7.7 12 4 4 0 0 1 4 8V5h3zM6 7v1a2 2 0 0 0 1 1.7V7zm11 0v2.7A2 2 0 0 0 18 8V7z"/></svg>',
  history: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9L9 12H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3m-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10m-1-5h2v3h-2zm0 17h2v3h-2zM2 11h3v2H2zm17 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zm12.1-12.1 2.1-2.1 1.4 1.4-2.1 2.1z"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.6 2.6a9.5 9.5 0 1 0 6.8 15.6A8 8 0 0 1 14.6 2.6"/></svg>',
  contrast: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 2v16a8 8 0 0 1 0-16"/></svg>',
  external: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14zM5 5h6v2H5v12h12v-6h2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>',
  camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l1.8 2H20a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3.2L9 3zm3 4.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9L12 2zm7 11l.9 2.6 2.6.9-2.6.9L19 20l-.9-2.6-2.6-.9 2.6-.9L19 13zM5 14l.7 1.8 1.8.7-1.8.7L5 19l-.7-1.8L2.5 16.5l1.8-.7L5 14z"/></svg>',
};

/* ---------- Couverture ---------- */

/** Teinte stable déduite du nom, pour les couvertures de remplacement. */
function hueFromName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 360;
  return hash;
}

/** Initiales du jeu : « Les Cités de Sable » → « LC » */
function initials(name) {
  return name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-ZÉÈÀÂÎÔÛ]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';
}

/** Dégradé déterministe servant de couverture de remplacement. */
function fallbackStyle(name) {
  const hue = hueFromName(name);
  return `background:linear-gradient(135deg,hsl(${hue} 70% 58%),hsl(${(hue + 42) % 360} 75% 48%))`;
}

/**
 * Couverture du jeu, toujours visible en entier quel que soit son format
 * (boîte carrée, portrait ou paysage) : l'image est centrée sans être rognée,
 * et l'espace restant est rempli par la même image, agrandie et floutée.
 * Sans image : dégradé avec les initiales du jeu.
 */
export function coverMarkup(game) {
  if (game.image) {
    const src = esc(game.image);
    // Si l'image ne charge pas (URL morte), installCoverFallback() remplace tout le bloc.
    return `<div class="cover" data-initials="${esc(initials(game.name))}" data-fallback-style="${esc(fallbackStyle(game.name))}">
              <img class="cover__backdrop" src="${src}" alt="" aria-hidden="true" loading="lazy" decoding="async">
              <img class="cover__img cover-img" src="${src}" alt="Couverture de ${esc(game.name)}" loading="lazy" decoding="async">
            </div>`;
  }
  return `<div class="cover-fallback" role="img" aria-label="Pas de couverture pour ${esc(game.name)}"
            style="${fallbackStyle(game.name)}">${esc(initials(game.name))}</div>`;
}

/**
 * Remplace les couvertures cassées par le dégradé d'initiales.
 * Écouteur unique en phase de capture (les erreurs d'image ne remontent pas).
 */
export function installCoverFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      const block = img.closest('.cover');
      if (!block || !block.isConnected) return;
      const label = block.querySelector('.cover__img')?.alt || 'Couverture indisponible';
      const div = document.createElement('div');
      div.className = 'cover-fallback';
      div.setAttribute('role', 'img');
      div.setAttribute('aria-label', label);
      div.setAttribute('style', block.dataset.fallbackStyle || '');
      div.textContent = block.dataset.initials || '?';
      block.replaceWith(div);
    },
    true
  );
}

/* ---------- Texte long replié (« Afficher plus ») ---------- */
let clampSeq = 0;

/**
 * Texte limité à quelques lignes. Le bouton « Afficher plus » n'apparaît que
 * si le texte dépasse vraiment : il est mesuré une fois affiché, puis à chaque
 * changement de largeur (rotation du téléphone, fenêtre redimensionnée).
 */
export function clampedText(text, { lines = 4, className = '' } = {}) {
  clampSeq += 1;
  const id = `clamp-${clampSeq}`;
  return `
    <div class="clamp ${esc(className)}" data-clamp>
      <p class="clamp__text" id="${id}" style="--clamp-lines:${Number(lines) || 4}">${esc(text)}</p>
      <button type="button" class="clamp__toggle" data-action="toggle-clamp"
              aria-expanded="false" aria-controls="${id}" hidden>Afficher plus</button>
    </div>`;
}

/** Montre le bouton seulement quand le texte replié est coupé. */
function fitClamp(block) {
  if (block.classList.contains('is-open')) return; // déplié : le bouton reste, pour replier
  const text = block.querySelector('.clamp__text');
  const toggle = block.querySelector('.clamp__toggle');
  if (text && toggle) toggle.hidden = text.scrollHeight <= text.clientHeight + 1;
}

const clampObserver = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => entries.forEach((e) => {
    const block = e.target.closest('[data-clamp]');
    if (block) fitClamp(block);
  }))
  : null;
const observed = new Set();

/** À appeler après avoir inséré un ou plusieurs textes repliés dans la page. */
export function fitClamps(root = document) {
  for (const el of observed) {
    if (!el.isConnected) { clampObserver?.unobserve(el); observed.delete(el); }
  }
  root.querySelectorAll('[data-clamp]').forEach((block) => {
    fitClamp(block);
    const text = block.querySelector('.clamp__text');
    if (clampObserver && text && !observed.has(text)) { clampObserver.observe(text); observed.add(text); }
  });
}

/** Écouteur unique : déplier / replier. */
export function installClamps() {
  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-action="toggle-clamp"]');
    if (!toggle) return;
    const block = toggle.closest('[data-clamp]');
    const open = !block.classList.contains('is-open');
    block.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Afficher moins' : 'Afficher plus';
    if (!open) fitClamp(block);
  });
}

/* ---------- Badges ---------- */
export const badgeCategory = (game) =>
  `<span class="badge badge--${esc(game.category)}">${esc(categoryLabel(game.category))}</span>`;

export const badgePlayers = (game) =>
  `<span class="badge">${icons.users}${esc(playersLabel(game))}</span>`;

export const badgeDuration = (game) =>
  `<span class="badge">${icons.clock}${esc(durationLabel(game.duration))}</span>`;

export const badgeComplexity = (game) =>
  `<span class="badge badge--outline">${esc(complexityLabel(game.complexity))}</span>`;

/* ---------- Toasts ---------- */
export function toast(message, type = 'info', duration = 3200) {
  const zone = qs('#toast-zone');
  if (!zone) return;
  const node = document.createElement('div');
  node.className = `toast toast--${type}`;
  node.textContent = message;
  zone.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 200);
  }, duration);
}

/* ---------- Fenêtres : clavier et focus ---------- */

const PAGE_PARTS = ['.skip-link', '.app-header', '#app', '.tabbar'];
let focusBeforeModal = null;

/**
 * Pendant qu'une fenêtre est ouverte, le reste de la page devient inactif (`inert`) :
 * ni la souris, ni le clavier, ni un lecteur d'écran n'y accèdent.
 */
export function lockPage() {
  if (!focusBeforeModal) focusBeforeModal = document.activeElement;
  PAGE_PARTS.forEach((sel) => qs(sel)?.setAttribute('inert', ''));
}

/** Réactive la page et rend le focus à l'élément qui avait ouvert la fenêtre. */
export function unlockPage() {
  PAGE_PARTS.forEach((sel) => qs(sel)?.removeAttribute('inert'));
  const previous = focusBeforeModal;
  focusBeforeModal = null;
  if (previous?.isConnected) { previous.focus(); return; }
  // La page a pu être redessinée entre-temps (une partie enregistrée, par exemple) :
  // on retrouve le bouton équivalent par son action.
  const action = previous?.dataset?.action;
  const twin = action ? qs(`#app [data-action="${CSS.escape(action)}"], .app-header [data-action="${CSS.escape(action)}"]`) : null;
  (twin ?? qs('#app'))?.focus();
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Tab et Maj+Tab tournent à l'intérieur de la fenêtre ouverte, sans en sortir. */
export function installModalKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const modal = qs('#modal-root .modal');
    if (!modal) return;
    const items = qsa(FOCUSABLE, modal).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    const inside = modal.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  });
}

/* ---------- Modale de confirmation ---------- */
export function confirmDialog({
  title,
  message,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  danger = false,
  option = null, // { label, checked } : case à cocher ; la promesse renvoie alors { option } ou false
}) {
  return new Promise((resolve) => {
    const root = qs('#modal-root');
    root.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal__box">
          <h2 id="modal-title" style="font-size:1.15rem">${esc(title)}</h2>
          <p style="margin:0;color:var(--text-soft)">${esc(message)}</p>
          ${option ? `
          <label class="switch modal__option">
            <input type="checkbox" data-act="option" ${option.checked ? 'checked' : ''}>
            <span class="switch__track" aria-hidden="true"></span>
            <span class="switch__label">${esc(option.label)}</span>
          </label>` : ''}
          <div class="modal__actions">
            <button type="button" class="btn btn--ghost" data-act="cancel">${esc(cancelLabel)}</button>
            <button type="button" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-act="ok">${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>`;

    const close = (value) => {
      document.removeEventListener('keydown', onKey);
      root.innerHTML = '';
      unlockPage();
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };

    qs('[data-act="ok"]', root).addEventListener('click', () => close(
      option ? { option: qs('[data-act="option"]', root).checked } : true,
    ));
    qs('[data-act="cancel"]', root).addEventListener('click', () => close(false));
    qs('.modal', root).addEventListener('click', (e) => { if (e.target.classList.contains('modal')) close(false); });
    document.addEventListener('keydown', onKey);
    lockPage();
    qs('[data-act="ok"]', root).focus();
  });
}

/* ---------- État vide ---------- */
export function emptyState({ title, text, actions = '', icon = icons.empty }) {
  return `
    <div class="empty">
      ${icon}
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
      ${actions ? `<div class="empty__actions">${actions}</div>` : ''}
    </div>`;
}
