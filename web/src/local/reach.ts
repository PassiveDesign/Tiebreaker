// Whether this server answers. Only its own silence means that the connection is lost: a
// failed request, the browser's word or a slow reply only cause the question to be asked.
import { link } from "./link";

const LIMIT = 3000;
/** The browser may report "offline" for the moment a phone changes networks. */
const SETTLE = 250;
const AFTER_EVENT = 600;
const OPEN = 3000;
const AGAIN = 2000;
const WHILE_AWAY = [3000, 5000, 10_000, 15_000];
/** A return this soon after the last one has to be confirmed. */
const WEAK = 60_000;
const CONFIRM = 3000;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** A hotel's sign-in page is not an answer. */
export async function ask(limit = LIMIT): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), limit);
  try {
    const reply = await fetch("/api/health", { cache: "no-store", signal: abort.signal });
    return reply.status === 200 && ((await reply.json()) as { status?: unknown }).status === "ok";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

let asking: Promise<boolean> | null = null;

/** One question at a time, shared by everyone who wants to know. */
export function reachable(): Promise<boolean> {
  asking ??= ask().finally(() => {
    asking = null;
  });
  return asking;
}

/** For a request that had no answer: whether that is because the connection is gone. */
export async function lost(): Promise<boolean> {
  if (link.get().state === "offline") return true;
  if (await reachable()) return false;
  link.set("offline");
  return true;
}

let returned = -Infinity;

/** The server is in reach again. */
export function cameBack(): void {
  returned = Date.now();
}

/** Whether to come back: one answer, or two when the connection has just been unsteady. */
export async function steady(): Promise<boolean> {
  if (!(await reachable())) return false;
  if (Date.now() - returned >= WEAK) return true;
  await pause(CONFIRM);
  return reachable();
}

/**
 * Keep an eye on a request that is open. When the server stops answering while it waits,
 * `end` is called. Returns how to stop.
 */
export function guard(end: () => void): () => void {
  // Asked while away, as when trying to come back: it has its own time limit.
  if (link.get().state === "offline") return () => {};
  let over = false;
  let timer: ReturnType<typeof setTimeout>;
  const later = () => {
    timer = setTimeout(() => void check(), OPEN);
  };
  async function check(): Promise<void> {
    if (link.get().state !== "offline") {
      const first = await reachable();
      if (over) return;
      if (first) return later();
      await pause(AGAIN);
      if (over) return;
      const second = await reachable();
      if (over) return;
      if (second) return later();
      link.set("offline");
    }
    end();
  }
  later();
  return () => {
    over = true;
    clearTimeout(timer);
  };
}

/**
 * Notice the connection going and coming. `back` is called when the server can be used,
 * or the page is looked at again while nothing was wrong. Returns how to stop.
 */
export function watch({ back }: { back: () => void }): () => void {
  let stopped = false;
  let trying = false;
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;
  const visible = () => document.visibilityState === "visible";
  const away = () => link.get().state === "offline";

  async function attempt(): Promise<void> {
    if (trying || !visible()) return;
    trying = true;
    const yes = await steady();
    trying = false;
    if (yes && !stopped && visible()) back();
  }

  function wait(): void {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || !away()) return;
    const delay = WHILE_AWAY[Math.min(turn, WHILE_AWAY.length - 1)];
    timer = setTimeout(async () => {
      turn += 1;
      await attempt();
      wait();
    }, delay);
  }

  let was = link.get().state;
  const unsubscribe = link.subscribe(() => {
    const state = link.get().state;
    if (state === was) return;
    was = state;
    turn = 0;
    wait();
  });

  const wake = () => {
    if (!visible()) return;
    if (away()) void attempt();
    else back();
  };
  const dropped = () => {
    clearTimeout(settling);
    settling = setTimeout(async () => {
      if (navigator.onLine) return;
      if (!(await ask(AFTER_EVENT)) && !stopped) link.set("offline");
    }, SETTLE);
  };
  window.addEventListener("online", wake);
  window.addEventListener("offline", dropped);
  document.addEventListener("visibilitychange", wake);
  wait();

  return () => {
    stopped = true;
    unsubscribe();
    clearTimeout(timer);
    clearTimeout(settling);
    window.removeEventListener("online", wake);
    window.removeEventListener("offline", dropped);
    document.removeEventListener("visibilitychange", wake);
  };
}
