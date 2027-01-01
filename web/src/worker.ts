// The service worker: registering it, and offering a new version of the app.
import { useSyncExternalStore } from "react";

let apply: (() => void) | null = null;
const listeners = new Set<() => void>();

function offer(worker: ServiceWorker): void {
  apply = () => {
    navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), {
      once: true,
    });
    worker.postMessage("update");
  };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Reloads into the new version, or null when there is none waiting. Never by itself. */
export function useUpdate(): (() => void) | null {
  return useSyncExternalStore(
    subscribe,
    () => apply,
    () => null,
  );
}

async function register(): Promise<void> {
  const registration = await navigator.serviceWorker.register("/sw.js", {
    updateViaCache: "none",
  });
  // Where workers are blocked there is no registration. `ready` would never resolve.
  if (!registration) return;
  const waiting = () => {
    // Without a controller this is the first install, not a new version.
    if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
  };
  waiting();
  registration.addEventListener("updatefound", () => {
    registration.installing?.addEventListener("statechange", waiting);
  });
}

export function registerWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => void register().catch(() => {}));
}
