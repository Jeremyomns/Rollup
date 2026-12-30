/* =============================================================
   ui/theme.js — Mode clair / sombre
   « auto » suit le réglage du téléphone ou de l'ordinateur ;
   le bouton de l'en-tête permet de forcer clair ou sombre.
   Le choix est propre à chaque appareil (gardé dans le navigateur).
   Le script en tête de index.html applique le thème avant l'affichage
   pour éviter un éclair blanc au chargement en mode sombre.
   ============================================================= */

import { icons } from './dom.js';

const KEY = 'rollup.theme';
const ORDER = ['auto', 'light', 'dark'];
const LABELS = { auto: 'automatique (comme l’appareil)', light: 'clair', dark: 'sombre' };
const ICONS = { auto: icons.contrast, light: icons.sun, dark: icons.moon };
const THEME_COLOR = { light: '#4F46E5', dark: '#0E1120' };

const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');

export function currentTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    return ORDER.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/** Palette réellement affichée : « light » ou « dark ». */
export function resolvedScheme(theme = currentTheme()) {
  if (theme === 'auto') return media?.matches ? 'dark' : 'light';
  return theme;
}

export function applyTheme(theme) {
  const html = document.documentElement;
  const scheme = resolvedScheme(theme);
  html.dataset.theme = theme;
  html.dataset.scheme = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[scheme]);
}

function renderButton(button, theme) {
  button.innerHTML = ICONS[theme];
  const label = `Thème : ${LABELS[theme]}. Cliquer pour changer.`;
  button.setAttribute('aria-label', label);
  button.title = label;
}

/** Branche le bouton de l'en-tête et suit les changements du système. */
export function initTheme(button) {
  let theme = currentTheme();
  applyTheme(theme);
  if (button) renderButton(button, theme);

  button?.addEventListener('click', () => {
    theme = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    try { localStorage.setItem(KEY, theme); } catch { /* préférence non gardée, sans gravité */ }
    applyTheme(theme);
    renderButton(button, theme);
  });

  // En « auto », bascule en direct si l'appareil passe en mode sombre (le soir, par exemple).
  media?.addEventListener?.('change', () => {
    if (theme === 'auto') applyTheme('auto');
  });
}
