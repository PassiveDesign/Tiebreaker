// The one database of this phone, and who its copy is for.
import type { Local } from "../api/client";
import { answer, HANDLED } from "./answers";
import { currentRecords, forgetCopy, meta, open, setMeta, type Account, type Db } from "./db";
import { queued } from "./queue";
import { snapshot, type Snapshot } from "./snapshot";

let opened: Promise<Db | null> | undefined;
let held = false;
let kept: { key: string; snapshot: Snapshot } | undefined;

export const database = (): Promise<Db | null> =>
  (opened ??= open("tiebreaker", () => {
    opened = undefined;
  }));

/** Whether there was a complete copy when last looked. */
export const holding = (): boolean => held;

/** Who the copy was made for. It counts only with a complete copy. */
export async function heldAccount(): Promise<Account | undefined> {
  const db = await database();
  const account = db && (await meta(db, "current")) ? await meta(db, "account") : undefined;
  held = !!account;
  return account;
}

export async function saveAccount(account: Account): Promise<void> {
  const db = await database();
  if (!db) return;
  await setMeta(db, "account", account);
  await heldAccount();
}

/** Ask the browser not to clear what is kept. It may say no. */
export function askToKeep(): void {
  if (typeof navigator !== "undefined") void navigator.storage?.persist?.().catch(() => {});
}

/** Delete the copy, on signing out. The queue and the games in progress stay. */
export async function forget(): Promise<void> {
  const db = await database();
  if (db) await forgetCopy(db);
  held = false;
  kept = undefined;
}

/** The copy with the queue over it, built again only when either changed. */
export async function current(): Promise<Snapshot | undefined> {
  const db = await database();
  const state = db && (await meta(db, "current"));
  if (!db || !state) return undefined;
  const queue = await queued(db);
  const key = JSON.stringify([state.generation, state.cursor, queue]);
  if (kept?.key !== key) {
    const records = await currentRecords(db);
    if (!records) return undefined;
    kept = { key, snapshot: snapshot(records, queue) };
  }
  return kept.snapshot;
}

export const local: Local = {
  handles: (path) => HANDLED.test(path),
  ready: async () => !!(await heldAccount()),
  async read(path) {
    const account = await heldAccount();
    const copy = account && (await current());
    return copy ? answer(path, copy, account) : undefined;
  },
  async waits(path) {
    const account = await heldAccount();
    const db = account && (await database());
    if (!db) return false;
    // What is sent the server has; what is refused stays until a person acts.
    const waiting = new Set(
      (await queued(db))
        .filter((entry) => entry.state === "waiting" && entry.user_id === account.user.id)
        .map((entry) => entry.id),
    );
    if (!waiting.size) return false;
    if (/^\/(records|overview|history|statistics)([/?]|$)/.test(path)) return true;
    const named = /^\/plays\/([^/?]+)$/.exec(path) ?? /^\/sheets\?game_id=([^&]+)$/.exec(path);
    return !!named && waiting.has(named[1]!);
  },
};

/** For tests: close the database so that the next call opens it anew. */
export async function closeCopy(): Promise<void> {
  (await opened)?.close();
  opened = undefined;
  held = false;
  kept = undefined;
}
