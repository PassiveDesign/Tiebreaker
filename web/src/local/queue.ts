// Things recorded on this phone, kept until the server confirms each one (hard problem 7).
import { ApiError } from "../api/client";
import type { Addition, AdditionResult } from "../api/types";
import type { Db, Problem, Queued } from "./db";

export type NewEntry = Pick<Queued, "id" | "type" | "data" | "user_id" | "label" | "game">;

export type Post = (entries: Addition[]) => Promise<{ results: AdditionResult[] }>;

export const MAX_ENTRIES = 50;
export const MAX_CHARACTERS = 500_000;

/** The server refuses a lone surrogate, so none is ever queued. */
function clean(value: unknown): unknown {
  if (typeof value === "string") return value.replace(/[\ud800-\udfff]/gu, "\ufffd");
  if (Array.isArray(value)) return value.map(clean);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
  }
  return value;
}

/** The time as the server writes it. */
export const stamp = (moment: Date = new Date()): string =>
  moment.toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Returns once the entry is on the disk. The same ID replaces what was there. With
 * `dropGame` the game in progress of that id goes in the same transaction: at no moment is
 * it in neither place.
 */
export async function enqueue(db: Db, entry: NewEntry, dropGame?: string): Promise<void> {
  const tx = db.transaction(["queue", "games"], "readwrite", { durability: "strict" });
  const queue = tx.objectStore("queue");
  const before = await queue.index("id").get(entry.id);
  const queued: Queued = {
    ...entry,
    data: clean(entry.data) as Queued["data"],
    label: clean(entry.label) as string,
    queued_at: before?.queued_at ?? stamp(),
    state: "waiting",
    problem: null,
    ...(before ? { order: before.order } : {}),
    ...(before?.tried ? { tried: true } : {}),
  };
  try {
    await queue.put(queued);
    if (dropGame !== undefined) await tx.objectStore("games").delete(dropGame);
    await tx.done;
  } catch (error) {
    // Both writes or neither.
    tx.done.catch(() => {});
    try {
      tx.abort();
    } catch {
      // It has ended by itself.
    }
    throw error;
  }
}

/** Everything queued, in the order it was added. */
export function queued(db: Db): Promise<Queued[]> {
  return db.getAll("queue");
}

async function change(db: Db, id: string, changes: Partial<Queued>): Promise<void> {
  const tx = db.transaction("queue", "readwrite");
  const entry = await tx.store.index("id").get(id);
  if (entry) await tx.store.put({ ...entry, ...changes });
  await tx.done;
}

export function retry(db: Db, id: string): Promise<void> {
  return change(db, id, { state: "waiting", problem: null });
}

/** Only for a person pressing Discard: nothing else drops an unsent entry. */
export async function discard(db: Db, id: string): Promise<void> {
  const tx = db.transaction("queue", "readwrite");
  const key = await tx.store.index("id").getKey(id);
  if (key !== undefined) await tx.store.delete(key);
  await tx.done;
}

/**
 * Put a refused play back among the games in progress, to be repaired, and take it out of
 * the queue. False when there is none to open.
 */
export async function reopen(db: Db, id: string): Promise<boolean> {
  const tx = db.transaction(["queue", "games"], "readwrite", { durability: "strict" });
  const queue = tx.objectStore("queue");
  const entry = await queue.index("id").get(id);
  const found = !!entry && entry.state === "refused" && entry.type === "play" && !!entry.game;
  if (found) {
    await tx
      .objectStore("games")
      .put({ id: entry.id, user_id: entry.user_id, saved_at: Date.now(), data: entry.game });
    await queue.delete(entry.order!);
  }
  await tx.done;
  return found;
}

/** The ids a play names: its game, place, people and expansions. */
export function needs(entry: Pick<Queued, "type" | "data">): string[] {
  if (entry.type !== "play") return [];
  const { game_id, place_id, players, expansions } = entry.data as {
    game_id?: unknown;
    place_id?: unknown;
    players?: { player_id?: unknown }[];
    expansions?: unknown[];
  };
  return [
    game_id,
    place_id,
    ...(players ?? []).map((seat) => seat.player_id),
    ...(expansions ?? []),
  ].filter((id): id is string => typeof id === "string");
}

/**
 * After the server says to start again, it may be a restored one, without what was sent
 * since its backup. Sending again is safe: the server knows each by its ID.
 */
export async function resend(db: Db): Promise<boolean> {
  const tx = db.transaction("queue", "readwrite");
  const sent = (await tx.store.getAll()).filter((entry) => entry.state === "sent");
  for (const entry of sent) await tx.store.put({ ...entry, state: "waiting" });
  await tx.done;
  return sent.length > 0;
}

/** Call only after a download that started once these were confirmed has finished. */
export async function forgetSent(db: Db, ids: readonly string[]): Promise<void> {
  const tx = db.transaction("queue", "readwrite");
  for (const id of ids) {
    const entry = await tx.store.index("id").get(id);
    if (entry?.state === "sent") await tx.store.delete(entry.order!);
  }
  await tx.done;
}

const wire = ({ type, id, data }: Queued): Addition => ({ type, id, data });

const waitsFor = (entry: Queued, blocked: ReadonlySet<string>) =>
  needs(entry).some((id) => blocked.has(id));

/** The next request: up to the limits, leaving out what waits for a record. */
function batch(pending: Queued[], blocked: ReadonlySet<string>): Queued[] {
  const chosen: Queued[] = [];
  let size = 0;
  for (const entry of pending) {
    if (waitsFor(entry, blocked)) continue;
    size += JSON.stringify(wire(entry)).length;
    if (chosen.length && (chosen.length >= MAX_ENTRIES || size > MAX_CHARACTERS)) break;
    chosen.push(entry);
  }
  return chosen;
}

const tooMuch = (error: unknown): error is ApiError =>
  error instanceof ApiError && (error.status === 413 || error.status === 422);

/**
 * Send one person's waiting entries: records first, then the plays that may name them. An
 * entry changes state only when the server says so; a request that fails as a whole changes
 * nothing and is thrown.
 */
export async function send(db: Db, userId: string, post: Post): Promise<void> {
  const all = await queued(db);
  const mine = all.filter((entry) => entry.user_id === userId && entry.state === "waiting");
  let pending = [
    ...mine.filter((entry) => entry.type !== "play"),
    ...mine.filter((entry) => entry.type === "play"),
  ];
  const blocked = new Set(
    all.filter((entry) => entry.type !== "play" && entry.state === "refused").map((e) => e.id),
  );

  async function settle(entry: Queued, result: AdditionResult | undefined): Promise<void> {
    if (result?.status === "added" || result?.status === "already") {
      await change(db, entry.id, { state: "sent", problem: null });
      return;
    }
    if (result?.status === "refused") {
      const problem: Problem = {
        code: result.code ?? "refused",
        message: result.message ?? "The server would not take it",
        errors: result.errors,
      };
      await change(db, entry.id, { state: "refused", problem });
    }
    // Refused or failed: the plays that name it wait for it.
    if (entry.type !== "play") blocked.add(entry.id);
  }

  async function deliver(entries: Queued[]): Promise<void> {
    // Written before the request leaves: a reply that is lost must not hide that it did.
    for (const entry of entries) await change(db, entry.id, { tried: true });
    const { results } = await post(entries.map(wire));
    for (const entry of entries) {
      await settle(
        entry,
        results.find((result) => result.id === entry.id),
      );
    }
  }

  for (;;) {
    const entries = batch(pending, blocked);
    if (!entries.length) return;
    pending = pending.filter((entry) => !entries.includes(entry));
    try {
      await deliver(entries);
    } catch (error) {
      if (!tooMuch(error)) throw error;
      // One of them spoils the request: find it by sending each alone.
      for (const entry of entries) {
        if (waitsFor(entry, blocked)) continue;
        try {
          await deliver([entry]);
        } catch (alone) {
          if (!tooMuch(alone)) throw alone;
          await settle(entry, {
            id: entry.id,
            status: "refused",
            code: alone.code,
            message: alone.message,
            errors: alone.errors,
            possible_duplicates: [],
          });
        }
      }
    }
  }
}
