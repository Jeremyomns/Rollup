/* =============================================================
   ui/crop-dialog.js — Cadrer la boîte sur la photo, avant le scan
   La photo prise avec l'appareil du téléphone s'affiche avec un cadre
   à ajuster autour du jeu (coins, glisser, ou clavier). Seule la zone
   cadrée est envoyée à l'IA, et elle devient la couverture.
   ============================================================= */

import { qs, icons, lockPage, unlockPage } from './dom.js';

/** Plus petit cadre possible, en part de la largeur ou de la hauteur de la photo. */
const MIN = 0.12;
/** Pas du clavier : 2 % de la photo par appui sur une flèche. */
const STEP = 0.02;
/** Image envoyée : 1000 px au plus sur le grand côté, comme une couverture importée. */
const OUT_MAX = 1000;
const QUALITY = 0.85;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Charge la photo (le navigateur applique l'orientation de l'appareil photo). */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cette photo ne peut pas être lue.')); };
    img.src = url;
  });
}

/** Cadre de départ : un carré centré, la forme la plus courante d'une boîte de jeu. */
export function initialRect(width, height) {
  const side = 0.84 * Math.min(width, height);
  const w = side / width;
  const h = side / height;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * Nouveau cadre après un glissement de (dx, dy), en parts de la photo.
 * mode : 'move' (tout le cadre) ou un coin 'nw' | 'ne' | 'sw' | 'se'.
 * Le cadre reste toujours dans la photo et jamais plus petit que MIN.
 */
export function dragRect(mode, from, dx, dy) {
  if (mode === 'move') {
    return { ...from, x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, 1 - from.h) };
  }
  let left = from.x;
  let top = from.y;
  let right = from.x + from.w;
  let bottom = from.y + from.h;
  if (mode.includes('w')) left = clamp(left + dx, 0, right - MIN);
  if (mode.includes('e')) right = clamp(right + dx, left + MIN, 1);
  if (mode.includes('n')) top = clamp(top + dy, 0, bottom - MIN);
  if (mode.includes('s')) bottom = clamp(bottom + dy, top + MIN, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Clavier : flèches pour déplacer ; Maj + flèches pour élargir, rétrécir, allonger, raccourcir. */
export function keyRect(key, shift, r) {
  const d = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[key];
  if (!d) return null;
  return shift ? dragRect('se', r, d[0], d[1]) : dragRect('move', r, d[0], d[1]);
}

/** Découpe la zone cadrée de la photo et la réduit pour l'envoi. */
function cropToDataURL(img, r) {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const sx = Math.round(r.x * W);
  const sy = Math.round(r.y * H);
  const sw = Math.max(1, Math.round(r.w * W));
  const sh = Math.max(1, Math.round(r.h * H));
  const scale = Math.min(1, OUT_MAX / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', QUALITY);
}

/**
 * Ouvre le cadrage de la photo.
 * @returns {Promise<string|null>} la zone cadrée (data URL JPEG), ou null si on annule.
 */
export async function cropPhoto(file) {
  const { img, url } = await loadImage(file);
  let rect = initialRect(img.naturalWidth, img.naturalHeight);

  return new Promise((resolve) => {
    const root = qs('#modal-root');
    root.innerHTML = `
      <div class="modal modal--crop" role="dialog" aria-modal="true" aria-labelledby="crop-title" aria-describedby="crop-help">
        <div class="crop">
          <div class="crop__head">
            <h2 id="crop-title">Cadre la boîte</h2>
            <p id="crop-help">Tire les coins autour du jeu. Seule cette zone est analysée, et devient sa couverture.</p>
          </div>
          <div class="crop__view">
            <div class="crop__stage" data-role="stage">
              <img class="crop__img" src="${url}" alt="" draggable="false">
              <div class="crop__frame" data-role="frame" tabindex="0" role="group"
                   aria-label="Cadre. Flèches : déplacer. Maj et flèches : agrandir ou réduire.">
                <span class="crop__corner crop__corner--nw" data-corner="nw"></span>
                <span class="crop__corner crop__corner--ne" data-corner="ne"></span>
                <span class="crop__corner crop__corner--sw" data-corner="sw"></span>
                <span class="crop__corner crop__corner--se" data-corner="se"></span>
              </div>
            </div>
          </div>
          <div class="crop__actions">
            <button type="button" class="btn btn--ghost" data-act="cancel">Annuler</button>
            <button type="button" class="btn btn--primary" data-act="ok">${icons.sparkle} Analyser</button>
          </div>
        </div>
      </div>`;
    lockPage();

    const stage = qs('[data-role="stage"]', root);
    const frame = qs('[data-role="frame"]', root);
    const photo = qs('.crop__img', root);

    const render = () => {
      frame.style.left = `${rect.x * 100}%`;
      frame.style.top = `${rect.y * 100}%`;
      frame.style.width = `${rect.w * 100}%`;
      frame.style.height = `${rect.h * 100}%`;
    };
    render();

    /* Glisser au doigt ou à la souris : un coin redimensionne, l'intérieur déplace. */
    let drag = null;
    const point = (e) => {
      const b = photo.getBoundingClientRect();
      return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height };
    };
    stage.addEventListener('pointerdown', (e) => {
      const corner = e.target.closest('[data-corner]')?.dataset.corner;
      if (!corner && !e.target.closest('[data-role="frame"]')) return;
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      drag = { mode: corner ?? 'move', start: point(e), from: { ...rect } };
      frame.classList.add('is-dragging');
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = point(e);
      rect = dragRect(drag.mode, drag.from, p.x - drag.start.x, p.y - drag.start.y);
      render();
    });
    const endDrag = () => { drag = null; frame.classList.remove('is-dragging'); };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    function close(value) {
      document.removeEventListener('keydown', onKey, true);
      root.innerHTML = '';
      URL.revokeObjectURL(url);
      unlockPage();
      resolve(value);
    }
    const confirm = () => close(cropToDataURL(img, rect));

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(null); return; }
      if (document.activeElement !== frame) return;
      if (e.key === 'Enter') { e.preventDefault(); confirm(); return; }
      const next = keyRect(e.key, e.shiftKey, rect);
      if (next) { e.preventDefault(); rect = next; render(); }
    }
    document.addEventListener('keydown', onKey, true);

    qs('[data-act="cancel"]', root).addEventListener('click', () => close(null));
    qs('[data-act="ok"]', root).addEventListener('click', confirm);
    frame.focus({ preventScroll: true });
  });
}
