import { useState } from "react";

import { ApiError, messageOf, type FieldError } from "../api/client";
import type { PlayReply } from "../api/types";
import { fieldErrors } from "./errors";

export interface Conflict {
  field: string;
  current: unknown;
  yours: unknown;
}

type Current = { version: number; deleted_at: string | null };

export interface Stale {
  conflicts: Conflict[];
  current: PlayReply;
  deleted: boolean;
  useMine: () => void;
}

/** Send a form: keep its errors, and hold both values when someone else saved first. */
export function useSave(fields: readonly string[]) {
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState("");
  const [stale, setStale] = useState<Stale | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(version: number, send: (version: number) => Promise<void>): Promise<void> {
    setBusy(true);
    setErrors([]);
    setProblem("");
    setStale(null);
    try {
      await send(version);
    } catch (error) {
      if (error instanceof ApiError && error.code === "stale_version") {
        const current = (error.extra.current as { play: Current }).play;
        setStale({
          conflicts: (error.extra.conflicts ?? []) as Conflict[],
          current: error.extra.current as PlayReply,
          deleted: current.deleted_at !== null,
          useMine: () => void save(current.version, send),
        });
      } else if (error instanceof ApiError) {
        const found = fieldErrors(error);
        setErrors(found.errors);
        setProblem(found.rest(fields));
      } else setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return { errors, problem, stale, busy, save, setProblem, setErrors, dismiss: () => setStale(null) };
}
