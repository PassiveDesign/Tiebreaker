// Saving a play, or a new game, guest or place: always into the queue on the phone, and sent
// at once when the server is in reach.
import { api, ApiError } from "../api/client";
import type { AdditionResult } from "../api/types";
import { askToKeep, database, heldAccount } from "./copy";
import { link } from "./link";
import { enqueue, queued, type NewEntry } from "./queue";
import { countQueue, flush, run } from "./sync";

/** How long saving waits for the server before saying that the upload waits. */
const PATIENCE = 6000;

const refusal = (code: string | null, message: string | null, errors: AdditionResult["errors"]) =>
  new ApiError(422, code ?? "refused", message ?? "That could not be added", errors);

/** Where the browser keeps no database: straight to the server, or an error to show. */
async function post(entry: NewEntry): Promise<"added"> {
  const { type, id, data } = entry;
  const { results } = await api.post<{ results: AdditionResult[] }>(
    "/sync/additions",
    { user_id: entry.user_id, sent_at: new Date().toISOString(), entries: [{ type, id, data }] },
    { wait: PATIENCE },
  );
  const result = results[0]!;
  if (result.status === "added" || result.status === "already") return "added";
  if (result.status === "failed") {
    throw new ApiError(500, "failed", result.message ?? "That could not be added");
  }
  throw refusal(result.code, result.message, result.errors);
}

const pause = () => new Promise<void>((done) => setTimeout(done, PATIENCE));

/**
 * "added" when the server has it, "waiting" when it is on this phone only. Either way the
 * same entry with the same IDs is what is sent, however often it has to be tried. With
 * `dropGame` the game in progress goes as the entry is written.
 */
export async function save(entry: NewEntry, dropGame?: string): Promise<"added" | "waiting"> {
  const db = await database();
  if (!db) return post(entry);
  await enqueue(db, entry, dropGame);
  askToKeep();
  if (link.get().state === "online") await Promise.race([flush(), pause()]);
  await countQueue();
  link.bump();
  const left = (await queued(db)).find((held) => held.id === entry.id);
  // It stays under "Waiting to upload", and the form says why.
  if (left?.state === "refused" && left.problem) {
    const { code, message, errors } = left.problem;
    throw refusal(code, message, errors);
  }
  if (left && left.state !== "sent") return "waiting";
  void run();
  return "added";
}

/** A record made on the spot: with a copy to show it, nothing waits for the server. */
export async function saveRecord(entry: NewEntry): Promise<"added" | "waiting"> {
  const db = await database();
  if (!db || !(await heldAccount())) return save(entry);
  await enqueue(db, entry);
  askToKeep();
  await countQueue();
  link.bump();
  void run();
  return "waiting";
}
