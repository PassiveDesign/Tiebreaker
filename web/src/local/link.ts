// Whether the server is in reach, and when screens should look again.
import { useSyncExternalStore } from "react";

export type LinkState = "online" | "offline" | "expired";

export interface Link {
  state: LinkState;
  version: number; // screens load again when it changes
}

const FIRST: Link = { state: "online", version: 0 };
let now = FIRST;
const listeners = new Set<() => void>();

function change(next: Link): void {
  now = next;
  for (const listener of listeners) listener();
}

export const link = {
  get: (): Link => now,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  set(state: LinkState): void {
    if (state !== now.state) change({ state, version: now.version + 1 });
  },
  /** Something screens show has changed. */
  bump(): void {
    change({ ...now, version: now.version + 1 });
  },
  reset(): void {
    change(FIRST);
  },
};

export function useLink(): Link {
  // The same for rendering to a string, which the unit tests do.
  return useSyncExternalStore(link.subscribe, link.get, link.get);
}
