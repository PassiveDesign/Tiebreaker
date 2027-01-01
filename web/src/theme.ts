export type Choice = "system" | "light" | "dark";
export type Mode = "light" | "dark";

const KEY = "tiebreaker.theme";
const LIGHT = "(prefers-color-scheme: light)";

export function getChoice(): Choice {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

export function resolveMode(choice: Choice, prefersLight: boolean): Mode {
  if (choice !== "system") return choice;
  return prefersLight ? "light" : "dark";
}

export function applyTheme(): void {
  const root = document.documentElement;
  const mode = resolveMode(getChoice(), window.matchMedia(LIGHT).matches);
  root.dataset.accent = "violet";
  root.dataset.mode = mode;
  // The browser's own bar takes the colour of the top bar.
  const pane = getComputedStyle(root).getPropertyValue("--pane").trim();
  if (pane) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", pane);
}

export function setChoice(choice: Choice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Private windows may refuse storage; the choice then lasts until reload.
  }
  applyTheme();
}

/** Follow the system while the choice is "system". */
export function watchTheme(): void {
  applyTheme();
  window.matchMedia(LIGHT).addEventListener("change", applyTheme);
}
