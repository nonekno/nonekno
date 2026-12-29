/**
 * Themes built from four colors:
 *   light  – paper (background in light mode, text in dark mode)
 *   mid    – secondary tone (muted text, secondary accents)
 *   accent – highlight (primary buttons, selection, focus)
 *   dark   – ink (background in dark mode, text in light mode)
 * Every CSS variable the UI uses is derived from these, for light and dark mode,
 * with contrast adjusted automatically so text stays readable.
 */
import { useSyncExternalStore } from 'react';

export interface ThemeColors {
  light: string;
  mid: string;
  accent: string;
  dark: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  colors: ThemeColors;
}

export const PRESETS: ThemePreset[] = [
  { id: 'ember', name: 'Ember', colors: { light: '#e9d9ca', mid: '#4d6080', accent: '#c2081d', dark: '#141414' } },
  { id: 'emerald', name: 'Emerald', colors: { light: '#e6e8ec', mid: '#8b93a3', accent: '#10b981', dark: '#0f1115' } },
  { id: 'ocean', name: 'Ocean', colors: { light: '#dde8f0', mid: '#5b7083', accent: '#2f80ed', dark: '#0d1b2a' } },
  { id: 'plum', name: 'Plum', colors: { light: '#efe3ef', mid: '#7a6585', accent: '#c2389e', dark: '#1a1220' } },
  { id: 'moss', name: 'Moss', colors: { light: '#f1ede4', mid: '#5f6f52', accent: '#c9822b', dark: '#1b1d17' } },
];

export type Mode = 'system' | 'light' | 'dark';

interface Settings {
  theme: string; // preset id or 'custom'
  custom: ThemeColors;
  mode: Mode;
}

const KEY = 'nk-theme';
const DEFAULTS: Settings = { theme: 'ember', custom: { ...PRESETS[0].colors }, mode: 'system' };

let settings: Settings = load();
const listeners = new Set<() => void>();
const media = window.matchMedia('(prefers-color-scheme: dark)');

function load(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      theme: typeof s.theme === 'string' ? s.theme : DEFAULTS.theme,
      custom: isColors(s.custom) ? s.custom : DEFAULTS.custom,
      mode: ['system', 'light', 'dark'].includes(s.mode) ? s.mode : DEFAULTS.mode,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function isColors(c: any): c is ThemeColors {
  return c && ['light', 'mid', 'accent', 'dark'].every((k) => typeof c[k] === 'string' && /^#[0-9a-f]{6}$/i.test(c[k]));
}

function update(p: Partial<Settings>) {
  settings = { ...settings, ...p };
  localStorage.setItem(KEY, JSON.stringify(settings));
  applyTheme();
  for (const l of listeners) l();
}

export const getThemeSettings = () => settings;
export const setTheme = (theme: string) => update({ theme });
export const setCustomColors = (custom: ThemeColors) => update({ custom, theme: 'custom' });
export const setMode = (mode: Mode) => update({ mode });

export function effectiveMode(): 'light' | 'dark' {
  return settings.mode === 'system' ? (media.matches ? 'dark' : 'light') : settings.mode;
}

export function currentColors(): ThemeColors {
  if (settings.theme === 'custom') return settings.custom;
  return (PRESETS.find((p) => p.id === settings.theme) ?? PRESETS[0]).colors;
}

/** Re-render on theme/mode changes. */
export function useTheme() {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => settings,
  );
  return { settings, mode: effectiveMode() };
}

// --- color math -----------------------------------------------------------------

type RGB = [number, number, number];

function hex(c: string): RGB {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
}

/** Mix a toward b by t (0..1). */
export function mix(a: string, b: string, t: number): string {
  const x = hex(a);
  const y = hex(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

function alpha(c: string, a: number): string {
  const [r, g, b] = hex(c);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function luminance(c: string): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hex(c);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Move fg toward `toward` until it reaches `min` contrast against bg. */
function ensure(fg: string, bg: string, toward: string, min: number): string {
  let c = fg;
  for (let t = 0.08; contrast(c, bg) < min && t <= 1; t += 0.08) c = mix(fg, toward, t);
  return c;
}

const DANGER = { dark: '#ef5350', light: '#c62828' };
const KIND = { image: '#38bdf8', video: '#a78bfa', audio: '#f472b6', pdf: '#f87171' };

/** All CSS variables for a palette in a mode. */
export function themeVars(c: ThemeColors, mode: 'light' | 'dark'): Record<string, string> {
  const dark = mode === 'dark';
  const bg = dark ? c.dark : c.light;
  const text = dark ? c.light : c.dark;
  const panel = dark ? mix(c.dark, c.light, 0.05) : mix(c.light, '#ffffff', 0.45);
  const fill = c.accent;
  const onAccent = contrast(c.light, fill) >= contrast(c.dark, fill) ? c.light : c.dark;
  const accent = ensure(c.accent, bg, text, 3);
  const kinds = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [`--k-${k}`, ensure(v, panel, text, 3)]));
  return {
    '--bg': bg,
    '--panel': panel,
    '--panel2': dark ? mix(c.dark, c.light, 0.1) : mix(c.light, c.dark, 0.06),
    '--line': dark ? mix(c.dark, c.light, 0.16) : mix(c.light, c.dark, 0.15),
    '--text': text,
    '--muted': ensure(dark ? mix(c.mid, c.light, 0.35) : c.mid, bg, text, 4.5),
    '--accent': accent,
    '--accent-fill': fill,
    '--accent-hover': mix(fill, c.dark, 0.14),
    '--on-accent': onAccent,
    '--accent-soft': alpha(accent, dark ? 0.14 : 0.12),
    '--accent-line': alpha(accent, 0.38),
    '--sel': alpha(fill, dark ? 0.24 : 0.2),
    '--mid': ensure(c.mid, bg, text, 3),
    // Solid "block" surfaces (selected profile, chips): the mid color as a fill.
    '--mid-fill': c.mid,
    '--on-mid': contrast(c.light, c.mid) >= contrast(c.dark, c.mid) ? c.light : c.dark,
    '--panel3': dark ? mix(c.dark, c.light, 0.16) : mix(c.light, c.dark, 0.12),
    '--danger': DANGER[mode],
    '--warn': ensure(dark ? '#f5b942' : '#a15c00', bg, text, 4.5),
    '--k-folder': accent,
    '--k-text': ensure(c.mid, panel, text, 3),
    ...kinds,
  };
}

export function applyTheme(): void {
  const mode = effectiveMode();
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(currentColors(), mode))) root.style.setProperty(k, v);
  root.style.colorScheme = mode;
  root.dataset.mode = mode;
  setFavicon(currentColors().accent);
}

/** Tab icon: a padlock in the theme's primary (accent) color. */
function setFavicon(color: string): void {
  const c = encodeURIComponent(color);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect x='3' y='10' width='18' height='12' rx='2' fill='${c}'/><path d='M7 10V7a5 5 0 0 1 10 0v3' stroke='${c}' stroke-width='2.5' fill='none'/></svg>`;
  let link = document.querySelector<HTMLLinkElement>('link[rel=icon]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = 'data:image/svg+xml,' + svg.replace(/</g, '%3C').replace(/>/g, '%3E');
}

media.addEventListener('change', () => {
  if (settings.mode === 'system') {
    applyTheme();
    for (const l of listeners) l();
  }
});

applyTheme();
