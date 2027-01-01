// Upload what was recorded here, then download what changed. Runs while the app is open:
// nothing is promised in the background.
import { useSyncExternalStore } from "react";

import { api, ApiError, messageOf, onWrite, setCsrf } from "../api/client";
import type { AdditionResult, User } from "../api/types";
import { askToKeep, database, heldAccount, holding, saveAccount } from "./copy";
import { meta, type Db } from "./db";
import { download } from "./feed";
import { link } from "./link";
import { forgetSent, queued, resend, send } from "./queue";
import { cameBack, reachable, watch } from "./reach";

export interface Status {
  busy: boolean;
  upToDate: boolean;
  error: string;
  progress: { done: number; total: number } | null; // of the first download
  syncedAt: string;
  waiting: number; // queued and not yet confirmed
  refused: number;
}

const IDLE: Status = {
  busy: false,
  upToDate: false,
  error: "",
  progress: null,
  syncedAt: "",
  waiting: 0,
  refused: 0,
};
let status = IDLE;
const listeners = new Set<() => void>();

function report(changes: Partial<Status>): void {
  status = { ...status, ...changes };
  for (const listener of listeners) listener();
}

export const syncStatus = {
  get: (): Status => status,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reset: () => report(IDLE),
};

export function useSync(): Status {
  return useSyncExternalStore(syncStatus.subscribe, syncStatus.get, () => IDLE);
}

/** Read the queue again, for the counts shown. */
export async function countQueue(): Promise<void> {
  const db = await database();
  if (!db) return;
  const entries = await queued(db);
  report({
    waiting: entries.filter((entry) => entry.state === "waiting").length,
    refused: entries.filter((entry) => entry.state === "refused").length,
    syncedAt: (await meta(db, "current"))?.synced_at ?? "",
  });
}

/** A new token for this session, then everything waiting goes up. Who is signed in. */
async function upload(db: Db): Promise<User> {
  await countQueue();
  const session = await api.fetch<{ user: User; csrf_token: string }>("/session", { wait: 5000 });
  setCsrf(session.csrf_token);
  const user = session.user;

  const before = (await queued(db)).filter((entry) => entry.state === "waiting").length;
  await send(db, user.id, (entries) =>
    api.post<{ results: AdditionResult[] }>(
      "/sync/additions",
      // The clock as the request leaves: the server measures how far it is out by this.
      { user_id: user.id, sent_at: new Date().toISOString(), entries },
      { quiet: true, wait: 30_000 },
    ),
  );
  // Only now: a page showing a queued record must not ask the server too early.
  const away = link.get().state === "offline";
  link.set("online");
  if (away) cameBack();
  await countQueue();
  if (status.waiting < before) link.bump();
  return user;
}

async function appVersion(): Promise<string> {
  const reply = await fetch("/api/health");
  return ((await reply.json()) as { version: string }).version;
}

async function once(db: Db): Promise<void> {
  if (link.get().state !== "online" && !(await reachable())) return;
  const user = await upload(db);
  const sent = (await queued(db)).filter((entry) => entry.state === "sent").map((e) => e.id);
  const first = !(await meta(db, "current"));
  const held = (await meta(db, "current"))?.cursor;
  const complete = await download(
    db,
    (since) => api.fetch(`/sync?since=${encodeURIComponent(since)}&limit=500`, { wait: 30_000 }),
    user.id,
    (done, remaining) => report({ progress: { done, total: done + remaining } }),
    async () => {
      // What was sent may be missing from the server now: it goes again in another run.
      if (await resend(db)) again = true;
    },
  );
  report({ progress: null });
  if (!complete) return;
  if (first) askToKeep();
  const [users, version] = await Promise.all([api.fetch<User[]>("/users"), appVersion()]);
  await saveAccount({ user, users, version });
  await forgetSent(db, sent);
  await countQueue();
  // Screens that read the copy look again when it changed.
  if ((await meta(db, "current"))?.cursor !== held) link.bump();
  report({ upToDate: link.get().state === "online" });
}

/** What a failed run or upload says about the connection and the session. */
async function failed(error: unknown): Promise<void> {
  report({ progress: null });
  if (error instanceof ApiError && error.status === 401) {
    await heldAccount();
    if (holding()) link.set("expired");
  } else if (error instanceof ApiError && error.status === 0) {
    // A lost connection is already known. This is a server that was only too slow.
    if (link.get().state === "online") report({ error: error.message });
  } else {
    report({ error: error instanceof Error ? error.message : messageOf(error) });
  }
}

let tail: Promise<unknown> = Promise.resolve();

/** Run `work` with no sync going on, here or in another tab. */
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = tail.then(async () => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks ? ((await locks.request("tiebreaker-sync", work)) as T) : work();
  });
  tail = next.catch(() => {});
  return next;
}

async function guarded(): Promise<void> {
  const db = await database();
  if (!db) return;
  report({ busy: true, upToDate: false, error: "" });
  try {
    await once(db);
  } catch (error) {
    await failed(error);
  }
  await countQueue();
  report({ busy: false });
}

/** Upload only, for something just saved. */
export function flush(): Promise<void> {
  return exclusive(async () => {
    const db = await database();
    if (!db) return;
    try {
      await upload(db);
    } catch (error) {
      await failed(error);
      await countQueue();
    }
  });
}

let running: Promise<void> | null = null;
let again = false;

/** Upload and download, one at a time. A call during a run brings one more run after it. */
export function run(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await exclusive(guarded);
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

const AFTER_WRITE = 500;
const WHILE_WAITING = 30_000;

/** Sync now and whenever there may be something to do. Returns how to stop. */
export function startSync(): () => void {
  let soon: number | undefined;
  const stopWatching = watch({ back: () => void run() });
  // Something still to upload, or a sync that failed. Not while the server is away.
  const every = window.setInterval(() => {
    const due = status.waiting > 0 || status.error !== "";
    if (due && link.get().state === "online" && document.visibilityState === "visible") {
      void run();
    }
  }, WHILE_WAITING);
  const stopWrites = onWrite(() => {
    window.clearTimeout(soon);
    soon = window.setTimeout(() => void run(), AFTER_WRITE);
  });
  void run();
  return () => {
    stopWrites();
    stopWatching();
    window.clearInterval(every);
    window.clearTimeout(soon);
  };
}
