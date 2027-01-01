// Games in progress, kept on this phone until the server has the play.
import { useEffect, useState } from "react";

import { database } from "../local/copy";
import type { Db, KeptGame } from "../local/db";
import { useLink } from "../local/link";
import type { PlayDraft } from "../lib/playform";

export interface Timer {
  /** When it was started, or null while it stands. */
  since: number | null;
  /** What had run before that, in milliseconds. */
  sum: number;
}

export interface Game {
  /** Also the play's id, made here so that sending twice adds once. */
  id: string;
  draft: PlayDraft;
  timer: Timer;
  hidden: boolean;
  /** The minutes were typed by the person, so the timer no longer sets them. */
  typed_minutes?: boolean;
  started_at: number;
  /** When Save was pressed. */
  finished_at?: number;
  /** A play of another day, typed in: it has no live times. */
  past?: boolean;
}

/** What was stored under a person's name and this version cannot open. */
export interface Unreadable {
  id: string;
}

export interface Kept {
  games: Game[];
  unreadable: Unreadable[];
}

const oldKey = (user: string) => `tiebreaker.games.v1.${user}`;

// Where storage is refused, the games live here for as long as the app is open.
const memory = new Map<string, KeptGame>();

function usable(entry: unknown): entry is Game {
  const game = entry as Game | null;
  return (
    typeof game?.id === "string" &&
    typeof game.timer?.sum === "number" &&
    typeof game.draft?.game_id === "string" &&
    Array.isArray(game.draft.expansions) &&
    (!game.draft.sheet || game.draft.sheet.layout?.format === 1) &&
    Array.isArray(game.draft.seats) &&
    game.draft.seats.every(
      (seat) =>
        typeof seat?.key === "string" &&
        typeof seat.name === "string" &&
        typeof seat.score === "string" &&
        typeof seat.team === "string" &&
        typeof seat.role === "string",
    )
  );
}

let tail: Promise<unknown> = Promise.resolve();
let writes = 0;

/** One write or read after another, in the order they were asked for. */
function serially<T>(work: () => Promise<T>): Promise<T> {
  const next = tail.then(work);
  tail = next.catch(() => {});
  return next;
}

/** Until everything asked for so far is stored. */
export const settled = (): Promise<void> => serially(async () => {});

/** What version 0.2.0 kept in `localStorage`, as records. */
function old(user: string): KeptGame[] {
  try {
    const found: unknown = JSON.parse(window.localStorage.getItem(oldKey(user)) ?? "[]");
    if (!Array.isArray(found)) return [];
    return found.map((entry: unknown, at) => {
      const id = (entry as { id?: unknown } | null)?.id;
      return {
        id: typeof id === "string" ? id : `v1-${user}-${at}`,
        user_id: user,
        saved_at: Date.now(),
        data: entry,
      };
    });
  } catch {
    return [];
  }
}

/** The old key goes only after every game is in the database. */
async function moveOver(db: Db, user: string): Promise<void> {
  const found = old(user);
  if (!found.length) return;
  const tx = db.transaction("games", "readwrite", { durability: "strict" });
  for (const record of found) {
    if (!(await tx.store.get(record.id))) await tx.store.put(record);
  }
  await tx.done;
  window.localStorage.removeItem(oldKey(user));
}

async function records(user: string): Promise<KeptGame[]> {
  const found = new Map<string, KeptGame>();
  try {
    const db = await database();
    if (!db) throw new Error("no database");
    // A move that fails leaves the old key, and is tried again at the next read.
    await moveOver(db, user).catch(() => {});
    for (const record of await db.getAllFromIndex("games", "user_id", user)) {
      found.set(record.id, record);
    }
  } catch {
    // Only what is in memory, and what an older version left.
  }
  for (const record of old(user)) if (!found.has(record.id)) found.set(record.id, record);
  for (const record of memory.values()) if (record.user_id === user) found.set(record.id, record);
  return [...found.values()];
}

/** The games in progress, oldest first. */
export function games(user: string): Promise<Kept> {
  return serially(async () => {
    const kept: Kept = { games: [], unreadable: [] };
    for (const record of await records(user)) {
      if (usable(record.data)) kept.games.push(record.data);
      else kept.unreadable.push({ id: record.id });
    }
    kept.games.sort((a, b) => a.started_at - b.started_at);
    return kept;
  });
}

export const game = async (user: string, id: string): Promise<Game | undefined> =>
  (await games(user)).games.find((found) => found.id === id);

/** False when it could not be stored, so that closing the app would lose it. */
export function keep(user: string, changed: Game): Promise<boolean> {
  writes += 1;
  const record = { id: changed.id, user_id: user, saved_at: Date.now(), data: changed };
  return serially(async () => {
    try {
      const db = await database();
      if (!db) throw new Error("no database");
      await db.transaction("games", "readwrite", { durability: "strict" }).store.put(record);
      memory.delete(changed.id);
      return true;
    } catch {
      memory.set(changed.id, record);
      return false;
    }
  });
}

const listeners = new Set<() => void>();

export async function discard(user: string, id: string): Promise<void> {
  writes += 1;
  await serially(async () => {
    memory.delete(id);
    await (await database())?.delete("games", id);
    const left = old(user).filter((record) => record.id !== id);
    if (left.length) {
      window.localStorage.setItem(oldKey(user), JSON.stringify(left.map((record) => record.data)));
    } else {
      window.localStorage.removeItem(oldKey(user));
    }
  }).catch(() => {});
  for (const listener of listeners) listener();
}

export function forgetMemory(): void {
  memory.clear();
}

/** Read on mount, on becoming visible again, and when what the phone holds changes. */
function useRead<T>(read: () => Promise<T>, key: string, take: (found: T) => void): void {
  const { version } = useLink();
  useEffect(() => {
    let gone = false;
    const look = () => {
      const at = writes;
      void read().then((found) => {
        // Something was written meanwhile: what was read is behind.
        if (!gone && at === writes) take(found);
      });
    };
    const shown = () => {
      if (document.visibilityState === "visible") look();
    };
    look();
    listeners.add(look);
    document.addEventListener("visibilitychange", shown);
    return () => {
      gone = true;
      listeners.delete(look);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [key, version]);
}

/** Undefined until they were read. */
export function useGames(user: string): Kept | undefined {
  const [found, setFound] = useState<Kept>();
  useRead(() => games(user), user, setFound);
  return found;
}

/**
 * One game: undefined while reading, null when there is none. One that was found stays, also
 * when it has just been saved and is gone from the store.
 */
export function useGame(user: string, id: string): Game | null | undefined {
  const [found, setFound] = useState<{ id: string; game: Game | null }>();
  useRead(
    () => game(user, id),
    `${user} ${id}`,
    (read) =>
      setFound((now) => (!read && now?.id === id && now.game ? now : { id, game: read ?? null })),
  );
  return found?.id === id ? found.game : undefined;
}

export const elapsed = (timer: Timer, now: number): number =>
  timer.sum + (timer.since === null ? 0 : Math.max(0, now - timer.since));

export const minutes = (timer: Timer, now: number): number =>
  Math.floor(elapsed(timer, now) / 60_000);
