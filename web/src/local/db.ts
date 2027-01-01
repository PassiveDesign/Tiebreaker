// What the phone keeps: a copy of the household's records, the things waiting to upload and
// the games in progress.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

import type { FieldError } from "../api/client";
import type { AdditionType, User } from "../api/types";

/** The complete copy that screens read. */
export interface Current {
  generation: number;
  cursor: string;
  synced_at: string;
}

/** A full download on its way, beside the current copy. */
export interface Staging {
  generation: number;
  cursor: string;
  received: number;
}

/** Who was signed in, and what a screen needs that is not in the feed. */
export interface Account {
  user: User;
  users: User[];
  version: string;
}

interface Meta {
  current: Current;
  staging: Staging;
  account: Account;
}

export interface Stored {
  generation: number;
  type: string;
  id: string;
  /** The feed number of the record's first item. It stands for the server's row order. */
  first: number;
  version: number;
  data: Record<string, unknown> | null; // null once deleted, kept so that `first` survives
}

export interface Problem {
  code: string;
  message: string;
  errors: FieldError[];
}

export interface Queued {
  order?: number;
  id: string;
  type: AdditionType;
  data: Record<string, unknown>;
  user_id: string; // who added it: only their session may send it
  label: string;
  queued_at: string;
  state: "waiting" | "refused" | "sent";
  /** Set just before the first attempt to send it: it may be on the server since. */
  tried?: boolean;
  problem: Problem | null;
  /** Of a play: the game as it was scored, so that a refused one can be opened again. */
  game?: unknown;
}

/** A game in progress. */
export interface KeptGame {
  id: string;
  user_id: string;
  saved_at: number;
  data: unknown;
}

interface Schema extends DBSchema {
  meta: { key: keyof Meta; value: Meta[keyof Meta] };
  records: { key: [number, string, string]; value: Stored };
  queue: { key: number; value: Queued; indexes: { id: string } };
  games: { key: string; value: KeptGame; indexes: { user_id: string } };
}

export type Db = IDBPDatabase<Schema>;

/**
 * The database, or null where there is none: the app then works online only. `gone` is told
 * when a newer version of the app takes the database away.
 */
export async function open(name = "tiebreaker", gone: () => void = () => {}): Promise<Db | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db: Db = await openDB<Schema>(name, 1, {
      upgrade(fresh) {
        fresh.createObjectStore("meta");
        fresh.createObjectStore("records", { keyPath: ["generation", "type", "id"] });
        const queue = fresh.createObjectStore("queue", { keyPath: "order", autoIncrement: true });
        queue.createIndex("id", "id", { unique: true });
        const games = fresh.createObjectStore("games", { keyPath: "id" });
        games.createIndex("user_id", "user_id");
      },
      // A newer version of the app wants to change the database: get out of its way.
      blocking() {
        db.close();
        gone();
      },
    });
    return db;
  } catch {
    return null;
  }
}

export async function meta<Name extends keyof Meta>(
  db: Db,
  name: Name,
): Promise<Meta[Name] | undefined> {
  return (await db.get("meta", name)) as Meta[Name] | undefined;
}

export async function setMeta<Name extends keyof Meta>(
  db: Db,
  name: Name,
  value: Meta[Name],
): Promise<void> {
  await db.put("meta", value, name);
}

/** Every record of one copy. Arrays sort after strings, so `[n, []]` ends it. */
export const generationRange = (generation: number): IDBKeyRange =>
  IDBKeyRange.bound([generation], [generation, []]);

/** The records of the complete copy, or undefined when there is none yet. */
export async function currentRecords(db: Db): Promise<Stored[] | undefined> {
  const tx = db.transaction(["meta", "records"]);
  const current = (await tx.objectStore("meta").get("current")) as Current | undefined;
  if (!current) return undefined;
  return tx.objectStore("records").getAll(generationRange(current.generation));
}

/** Delete the copy and who it belonged to. The queue and the games in progress stay. */
export async function forgetCopy(db: Db): Promise<void> {
  const tx = db.transaction(["meta", "records"], "readwrite");
  await tx.objectStore("meta").clear();
  await tx.objectStore("records").clear();
  await tx.done;
}
