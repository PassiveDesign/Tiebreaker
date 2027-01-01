import { useCallback, useEffect, useState } from "react";

import { useLink } from "../local/link";
import { api, ApiError, messageOf } from "./client";

export interface Loaded<T> {
  data: T | undefined;
  error: ApiError | undefined;
  reload: () => void;
}

/**
 * Fetch a path, again when it changes, on `reload`, and when the connection or what the phone
 * holds changes. A late reply is ignored.
 */
export function useLoad<T>(path: string): Loaded<T> {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError }>({ path });
  const [turn, setTurn] = useState(0);
  const { version } = useLink();
  useEffect(() => {
    const abort = new AbortController();
    api.get<T>(path, abort.signal).then(
      (data) => {
        if (!abort.signal.aborted) setState({ path, data });
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        const known = error instanceof ApiError ? error : new ApiError(0, "error", messageOf(error));
        // What is already shown stays when the server cannot be asked again.
        setState((now) =>
          known.status === 0 && now.path === path && now.data !== undefined
            ? now
            : { path, error: known },
        );
      },
    );
    return () => abort.abort();
  }, [path, turn, version]);
  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const fresh = state.path === path ? state : undefined;
  return { data: fresh?.data, error: fresh?.error, reload };
}
