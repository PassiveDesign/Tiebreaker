// The one database of this phone, and who its copy is for.
import { forgetCopy, meta, open, setMeta, type Account, type Db } from "./db";

let opened: Promise<Db | null> | undefined;
let held = false;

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
}

/** For tests: close the database so that the next call opens it anew. */
export async function closeCopy(): Promise<void> {
  (await opened)?.close();
  opened = undefined;
  held = false;
}
