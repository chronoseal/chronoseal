export type Theme = "light" | "dark";

/** Reads the stored theme; the older "graphite" value means dark. */
export function parseTheme(v: string | undefined | null): Theme {
  return v === "dark" || v === "graphite" ? "dark" : "light";
}

/** Sets the theme on the page and in the cs_theme cookie the server reads. */
export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.cookie = `cs_theme=${t}; Max-Age=${365 * 86400}; Path=/; SameSite=Lax; Secure`;
  window.dispatchEvent(new CustomEvent("cs-theme", { detail: t }));
}

export const currentTheme = (): Theme => parseTheme(document.documentElement.dataset.theme);
