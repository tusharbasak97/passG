import { getString, setString } from "../utils/storage";

export type ThemeId = "deep-void" | "oled" | "terminal" | "light";

export const THEME_STORAGE_KEY = "passg_theme_v2";
const VALID_THEMES: readonly ThemeId[] = ["deep-void", "oled", "terminal", "light"];

const THEME_META_COLORS: Record<ThemeId, string> = {
  "deep-void": "#0d1226",
  oled: "#04060c",
  terminal: "#091810",
  light: "#f6f7fb",
};

export function loadSavedTheme(): ThemeId {
  const saved = getString(THEME_STORAGE_KEY, "deep-void") as ThemeId;
  return VALID_THEMES.includes(saved) ? saved : "deep-void";
}

export function applyTheme(theme: ThemeId, animate = true): void {
  const next: ThemeId = VALID_THEMES.includes(theme) ? theme : "deep-void";
  const commit = () => {
    document.documentElement.dataset.theme = next;
    setString(THEME_STORAGE_KEY, next);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", THEME_META_COLORS[next]);
    }
    const themeSelect = document.getElementById("themeSelect") as HTMLSelectElement | null;
    if (themeSelect && themeSelect.value !== next) {
      themeSelect.value = next;
    }
  };

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (animate && !reducedMotion && typeof document.startViewTransition === "function") {
    document.startViewTransition(commit);
  } else {
    commit();
  }
}
