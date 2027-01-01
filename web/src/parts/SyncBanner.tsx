// What the person should know about the connection, under the top bar of every page.
import type { ReactNode } from "react";

import { useLink } from "../local/link";
import { useSync } from "../local/sync";
import { Link } from "../router";
import { useSession } from "../session";
import { useUpdate } from "../worker";

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** The time, with the day when it was not today. */
export function when(moment: string): string {
  const then = new Date(moment);
  const today = then.toDateString() === new Date().toDateString();
  return today ? clock.format(then) : `${date.format(then)}, ${clock.format(then)}`;
}

/** One notice, the first that applies. */
export function SyncBanner() {
  const { signInAgain } = useSession();
  const { state } = useLink();
  const { progress, refused, syncedAt } = useSync();
  const update = useUpdate();

  let words: ReactNode = null;
  let action: ReactNode = null;
  if (state === "expired") {
    words = "Your session has ended";
    action = (
      <button type="button" onClick={signInAgain}>
        Sign in
      </button>
    );
  } else if (state === "offline") {
    words = syncedAt
      ? `Offline. Showing the copy from ${when(syncedAt)}`
      : "Offline. This phone has no copy yet";
  } else if (progress) {
    words = `Copying to this phone: ${progress.done} of ${progress.total}`;
    action = <progress value={progress.done} max={progress.total} aria-label="Copying" />;
  } else if (refused) {
    words = (
      <Link to="/waiting">
        {refused} {refused === 1 ? "was" : "were"} not accepted
      </Link>
    );
  } else if (update) {
    words = "A new version is ready";
    action = (
      <button type="button" onClick={update}>
        Reload
      </button>
    );
  }
  if (!words) return null;
  return (
    <div className="sync-line" role="status">
      <span>{words}</span>
      {action}
    </div>
  );
}
