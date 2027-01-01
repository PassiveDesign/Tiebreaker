// Downloading the collection. A download that fails, is cut off or comes back empty leaves
// the copy that was there (hard problem 7).
import { ApiError } from "../api/client";
import type { Change, SyncPage } from "../api/types";
import { generationRange, meta, setMeta, type Current, type Db, type Staging } from "./db";

export type FetchPage = (since: string) => Promise<unknown>;

/** Items stored and items still to come, during a full download. */
export type Progress = (received: number, remaining: number) => void;

const isChange = (value: unknown): value is Change => {
  const item = value as Change | null;
  return (
    typeof item === "object" &&
    item !== null &&
    typeof item.seq === "number" &&
    typeof item.type === "string" &&
    typeof item.id === "string" &&
    typeof item.version === "number" &&
    (item.op === "delete" || (item.op === "upsert" && typeof item.data === "object" && !!item.data))
  );
};

function checked(page: unknown, since: string): SyncPage {
  const reply = page as SyncPage | null;
  if (
    !reply ||
    !Array.isArray(reply.changes) ||
    !reply.changes.every(isChange) ||
    typeof reply.next !== "string" ||
    typeof reply.has_more !== "boolean" ||
    (reply.has_more && reply.next === since)
  ) {
    throw new Error("The download was not understood");
  }
  return reply;
}

/**
 * Apply one page and its cursor together. False, and nothing written, when the stored
 * cursor is no longer the one asked with: another tab got there first.
 */
async function apply(
  db: Db,
  slot: "current" | "staging",
  generation: number,
  since: string,
  page: SyncPage,
): Promise<boolean> {
  const tx = db.transaction(["meta", "records"], "readwrite");
  const state = tx.objectStore("meta");
  const records = tx.objectStore("records");
  const held = (await state.get(slot)) as Current | Staging | undefined;
  if (!held || held.generation !== generation || held.cursor !== since) {
    await tx.done;
    return false;
  }
  for (const change of page.changes) {
    const before = await records.get([generation, change.type, change.id]);
    // A deletion of something this phone never had says nothing.
    if (change.op === "delete" && !before) continue;
    await records.put({
      generation,
      type: change.type,
      id: change.id,
      first: before?.first ?? change.seq,
      version: change.version,
      data: change.op === "delete" ? null : change.data,
    });
  }
  const next =
    "received" in held
      ? { ...held, cursor: page.next, received: held.received + page.changes.length }
      : { ...held, cursor: page.next };
  await state.put(next, slot);
  await tx.done;
  return true;
}

async function startStaging(db: Db): Promise<void> {
  const tx = db.transaction(["meta", "records"], "readwrite");
  const state = tx.objectStore("meta");
  const current = (await state.get("current")) as Current | undefined;
  const old = (await state.get("staging")) as Staging | undefined;
  const generation = Math.max(current?.generation ?? 0, old?.generation ?? 0) + 1;
  if (old) await tx.objectStore("records").delete(generationRange(old.generation));
  await tx.objectStore("records").delete(generationRange(generation));
  await state.put({ generation, cursor: "0", received: 0 }, "staging");
  await tx.done;
}

/** Make the finished download the current copy, or throw it away when it is empty. */
async function swap(db: Db, userId: string, now: string): Promise<void> {
  const tx = db.transaction(["meta", "records"], "readwrite");
  const state = tx.objectStore("meta");
  const records = tx.objectStore("records");
  const staging = (await state.get("staging")) as Staging | undefined;
  if (!staging) {
    await tx.done;
    return;
  }
  const { generation, cursor } = staging;
  // The feed always holds the signed-in person. Without them this is not the collection.
  const me = await records.get([generation, "user", userId]);
  const current = (await state.get("current")) as Current | undefined;
  await state.delete("staging");
  if (me?.data) {
    await state.put({ generation, cursor, synced_at: now }, "current");
    if (current) await records.delete(generationRange(current.generation));
    await tx.done;
    return;
  }
  await records.delete(generationRange(generation));
  await tx.done;
  throw new Error("The server sent an empty collection");
}

const gone = (error: unknown) => error instanceof ApiError && error.status === 410;

/**
 * Bring the copy up to date. False when another tab is doing the same and got ahead.
 * Anything thrown leaves the current copy as it was, apart from whole pages applied to it.
 */
export async function download(
  db: Db,
  fetchPage: FetchPage,
  userId: string,
  onProgress: Progress = () => {},
  onRestart: () => Promise<void> = async () => {},
): Promise<boolean> {
  let restarted = false;
  for (;;) {
    // A download already begun beside the copy is finished first.
    let staging = await meta(db, "staging");
    const current = await meta(db, "current");
    if (!staging && !current) {
      await startStaging(db);
      staging = await meta(db, "staging");
    }
    const slot = staging ? "staging" : "current";
    const { generation, cursor } = (staging ?? current)!;
    let page: SyncPage;
    try {
      page = checked(await fetchPage(cursor), cursor);
    } catch (error) {
      if (!gone(error)) throw error;
      if (slot === "staging") {
        if (restarted) throw error;
        restarted = true;
      }
      await onRestart();
      // The current copy is left alone while a new one is downloaded.
      await startStaging(db);
      continue;
    }
    if (!(await apply(db, slot, generation, cursor, page))) return false;
    if (slot === "staging") {
      onProgress((await meta(db, "staging"))?.received ?? 0, page.remaining ?? 0);
    }
    if (page.has_more) continue;
    const now = new Date().toISOString();
    if (slot === "staging") await swap(db, userId, now);
    else await setMeta(db, "current", { ...(await meta(db, "current"))!, synced_at: now });
    return true;
  }
}
