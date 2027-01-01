// Games in progress, kept on this phone until the server has the play.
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
}

const key = (user: string) => `tiebreaker.games.v1.${user}`;

// Where storage is refused, the games live here for as long as the app is open.
const memory = new Map<string, Game[]>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function usable(entry: unknown): entry is Game {
  const game = entry as Game | null;
  return (
    typeof game?.id === "string" &&
    typeof game.timer?.sum === "number" &&
    typeof game.draft?.game_id === "string" &&
    Array.isArray(game.draft.expansions) &&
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

/** The games in progress, oldest first. A damaged entry is passed over. */
export function games(user: string): Game[] {
  const held = memory.get(user);
  if (held) return held;
  try {
    const found: unknown = JSON.parse(storage()?.getItem(key(user)) ?? "[]");
    return Array.isArray(found) ? found.filter(usable) : [];
  } catch {
    return [];
  }
}

function write(user: string, next: Game[]): boolean {
  try {
    const store = storage();
    if (!store) throw new Error("no storage");
    store.setItem(key(user), JSON.stringify(next));
    memory.delete(user);
    return true;
  } catch {
    memory.set(user, next);
    return false;
  }
}

export const game = (user: string, id: string): Game | undefined =>
  games(user).find((found) => found.id === id);

/** False when it could not be stored, so that closing the app would lose it. */
export function keep(user: string, changed: Game): boolean {
  const others = games(user);
  const next = others.some((found) => found.id === changed.id)
    ? others.map((found) => (found.id === changed.id ? changed : found))
    : [...others, changed];
  return write(user, next);
}

export function discard(user: string, id: string): void {
  write(
    user,
    games(user).filter((found) => found.id !== id),
  );
}

export function forgetMemory(): void {
  memory.clear();
}

export const elapsed = (timer: Timer, now: number): number =>
  timer.sum + (timer.since === null ? 0 : Math.max(0, now - timer.since));

export const minutes = (timer: Timer, now: number): number =>
  Math.floor(elapsed(timer, now) / 60_000);
