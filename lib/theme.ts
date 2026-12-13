const THEME_KEY = "nexo_theme";
const ACCENT_KEY = "nexo_accent";

export type Theme = "system" | "light" | "dark" | "nebula" | "emerald" | "matrix" | "amethyst" | "slate";
export type AccentColor = "cyan" | "blue" | "purple" | "green" | "gold" | "pink";

const THEMES: Theme[] = ["system", "light", "dark", "nebula", "emerald", "matrix", "amethyst", "slate"];
const ACCENTS: AccentColor[] = ["cyan", "blue", "purple", "green", "gold", "pink"];
let systemListener: MediaQueryList | null = null;
let systemListenerHandler: ((event: MediaQueryListEvent) => void) | null = null;

export function getStoredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  const stored = localStorage.getItem(THEME_KEY);
  return THEMES.includes(stored as Theme) ? (stored as Theme) : "dark";
}

export function getStoredAccent(): AccentColor {
  if (typeof window === "undefined") return "cyan";
  const stored = localStorage.getItem(ACCENT_KEY);
  return ACCENTS.includes(stored as AccentColor) ? (stored as AccentColor) : "cyan";
}

function applyColorScheme(root: HTMLElement, theme: Theme) {
  root.classList.remove("light", "dark", "theme-nebula", "theme-emerald", "theme-matrix", "theme-amethyst", "theme-slate");
  if (theme === "system") {
    root.classList.add(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  } else if (theme === "light") {
    root.classList.add("light");
  } else if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.add("dark", `theme-${theme}`);
  }
}

export function applyTheme(theme: Theme, accent: AccentColor = getStoredAccent()) {
  if (typeof window === "undefined") return;
  const root = document.documentElement;
  applyColorScheme(root, theme);
  for (const color of ACCENTS) root.classList.remove(`accent-${color}`);
  root.classList.add(`accent-${ACCENTS.includes(accent) ? accent : "cyan"}`);
  localStorage.setItem(THEME_KEY, theme);
  localStorage.setItem(ACCENT_KEY, ACCENTS.includes(accent) ? accent : "cyan");

  if (systemListener && systemListenerHandler) {
    systemListener.removeEventListener("change", systemListenerHandler);
    systemListener = null;
    systemListenerHandler = null;
  }
  if (theme === "system") {
    systemListener = window.matchMedia("(prefers-color-scheme: dark)");
    systemListenerHandler = () => applyColorScheme(root, "system");
    systemListener.addEventListener("change", systemListenerHandler);
  }
}

export function toggleTheme(): Theme {
  const current = getStoredTheme();
  const next: Theme = current === "light" ? "dark" : "light";
  applyTheme(next);
  return next;
}
