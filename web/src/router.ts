// A small router over the History API, with the scroll position of `main` restored.
import {
  createElement,
  useMemo,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
} from "react";

export interface Route {
  path: string;
  query: URLSearchParams;
}

export function parseRoute(url: string): Route {
  const [path = "", query = ""] = url.split("?", 2);
  return { path: path.replace(/\/+$/, "") || "/", query: new URLSearchParams(query) };
}

/** The values of `:name` parts, or null when the path does not fit the pattern. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const wanted = pattern.split("/");
  const given = path.split("/");
  if (wanted.length !== given.length) return null;
  const found: Record<string, string> = {};
  for (let index = 0; index < wanted.length; index++) {
    const part = wanted[index]!;
    const value = given[index]!;
    if (part.startsWith(":") && value) {
      try {
        found[part.slice(1)] = decodeURIComponent(value);
      } catch {
        return null;
      }
    } else if (part !== value) return null;
  }
  return found;
}

const listeners = new Set<() => void>();
const positions = new Map<number, number>();
let entry = 0;
let newest = 0;
let back = false;
let shown = ""; // the path on screen
let moved = false; // another path was opened, and no heading has taken the focus for it

const current = () => window.location.pathname + window.location.search;
const scroller = () => document.querySelector("main");

function remember(): void {
  positions.set(entry, scroller()?.scrollTop ?? 0);
}

const pathNow = () => parseRoute(window.location.pathname).path;

function changed(): void {
  shown = pathNow();
  for (const listener of listeners) listener();
}

/** Scroll once the page is tall enough, giving up after about a second. */
function scrollTo(top: number): void {
  let tries = 60;
  const step = () => {
    const main = scroller();
    if (!main) return;
    main.scrollTop = top;
    if (Math.abs(main.scrollTop - top) > 1 && tries-- > 0) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === current()) return;
  back = false;
  if (options.replace) {
    window.history.replaceState({ entry }, "", to);
  } else {
    remember();
    entry = ++newest;
    const before = pathNow();
    window.history.pushState({ entry }, "", to);
    if (pathNow() !== before) moved = true;
    scrollTo(0);
  }
  changed();
}

/** Whether this page was reached with the browser's back or forward button. */
export function arrivedByBack(): boolean {
  return back;
}

/** Whether a page was just opened from another, for its heading to take the focus. Once. */
export function takeFocus(): boolean {
  const was = moved;
  moved = false;
  return was;
}

/** A heading that had the focus is going: the next one takes it. */
export function passFocus(): void {
  moved = true;
}

export function onPopState(state: unknown): void {
  remember();
  if (pathNow() !== shown) moved = true;
  entry = (state as { entry?: number } | null)?.entry ?? 0;
  back = true;
  changed();
  scrollTo(positions.get(entry) ?? 0);
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    shown = pathNow();
    window.addEventListener("popstate", popState);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("popstate", popState);
  };
}

function popState(event: PopStateEvent): void {
  onPopState(event.state);
}

export function useRoute(): Route {
  const url = useSyncExternalStore(subscribe, current, () => "/");
  return useMemo(() => parseRoute(url), [url]);
}

/** A real link that changes the page without loading it again. */
export function Link({
  to,
  onClick,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return createElement("a", {
    ...rest,
    href: to,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey;
      if (event.defaultPrevented || !plain) return;
      event.preventDefault();
      navigate(to);
    },
  });
}
