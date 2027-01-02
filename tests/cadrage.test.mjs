/* =============================================================
   tests/cadrage.test.mjs — 0.6.2 : cadre de la photo avant le scan
   Lancement : npm test
   ============================================================= */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialRect, dragRect, keyRect } from '../js/ui/crop-dialog.js';

const near = (a, b) => Math.abs(a - b) < 1e-9;
const inside = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9;

test('cadre de départ : un carré centré, 84 % du petit côté', () => {
  const portrait = initialRect(3024, 4032); // photo d'iPhone tenu droit
  assert.ok(near(portrait.w * 3024, portrait.h * 4032), 'carré en pixels');
  assert.ok(near(portrait.w, 0.84));
  assert.ok(near(portrait.x, 0.08));
  assert.ok(near(portrait.y + portrait.h / 2, 0.5), 'centré');
  const paysage = initialRect(4000, 3000);
  assert.ok(near(paysage.h, 0.84) && near(paysage.w * 4000, paysage.h * 3000));
});

test('glisser l’intérieur déplace le cadre, sans jamais sortir de la photo', () => {
  const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  assert.deepEqual(dragRect('move', r, 0.1, -0.05), { x: 0.30000000000000004, y: 0.15000000000000002, w: 0.5, h: 0.5 });
  const far = dragRect('move', r, 5, 5);
  assert.ok(near(far.x, 0.5) && near(far.y, 0.5) && inside(far));
  const back = dragRect('move', r, -5, -5);
  assert.deepEqual([back.x, back.y], [0, 0]);
});

test('tirer un coin redimensionne ; le cadre reste dans la photo et garde une taille minimale', () => {
  const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  const se = dragRect('se', r, 0.1, 0.2);
  assert.ok(near(se.w, 0.6) && near(se.h, 0.7) && near(se.x, 0.2));
  const nw = dragRect('nw', r, -0.5, -0.5);
  assert.ok(near(nw.x, 0) && near(nw.y, 0) && near(nw.w, 0.7) && inside(nw), 'bloqué au bord');
  const tiny = dragRect('ne', r, -0.9, 0.9);
  assert.ok(tiny.w >= 0.12 - 1e-9 && tiny.h >= 0.12 - 1e-9 && inside(tiny), 'jamais plus petit que 12 %');
  const out = dragRect('se', r, 2, 2);
  assert.ok(near(out.x + out.w, 1) && near(out.y + out.h, 1));
});

test('clavier : flèches pour déplacer, Maj + flèches pour redimensionner, autres touches ignorées', () => {
  const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  assert.ok(near(keyRect('ArrowRight', false, r).x, 0.22));
  assert.ok(near(keyRect('ArrowUp', false, r).y, 0.18));
  const wider = keyRect('ArrowRight', true, r);
  assert.ok(near(wider.w, 0.52) && near(wider.x, 0.2), 'Maj + droite élargit, le coin haut gauche ne bouge pas');
  assert.ok(near(keyRect('ArrowUp', true, r).h, 0.48));
  assert.equal(keyRect('a', false, r), null);
});
