// How the backups stand, and "Back up now".
import { useEffect, useState } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { BackupStatus } from "../api/types";
import { count } from "../lib/words";
import { Link } from "../router";
import { ErrorNote } from "./ErrorNote";

const GUIDE = "https://github.com/PassiveDesign/Tiebreaker/blob/main/docs/BACKUP.md";

/** "28 Dec, 03:30", in the zone given or the phone's own. */
export function moment(text: string, zone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  try {
    return new Intl.DateTimeFormat("en-AU", { ...options, timeZone: zone }).format(new Date(text));
  } catch {
    // A zone this browser has never heard of.
    return new Intl.DateTimeFormat("en-AU", options).format(new Date(text));
  }
}

export function size(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1e3)} kB`;
}

/** What Home says when something is wrong with the backups, or "". */
export function attentionWords(status: BackupStatus, now = Date.now()): string {
  if (status.attention === "failed") return "The last backup failed";
  if (status.attention === "none") return "There is no backup yet";
  if (status.attention === "old" && status.last) {
    const days = Math.floor((now - Date.parse(status.last.made_at)) / 86_400_000);
    return `The last good backup is ${days} days old`;
  }
  return "";
}

export function BackupLine() {
  const { data } = useLoad<BackupStatus>("/backups");
  const words = data?.attention ? attentionWords(data) : "";
  return words ? (
    <p>
      <Link to="/settings">{words}</Link>
    </p>
  ) : null;
}

export function BackupsView({ status, onNow }: { status: BackupStatus; onNow: () => void }) {
  const { last, problem, damaged, running } = status;
  return (
    <>
      <dl className="facts-list">
        <dt>Last good backup</dt>
        <dd>
          {last
            ? `${moment(last.made_at)} · ${size(last.bytes)} · ${count(last.plays, "play")}, ` +
              count(last.games, "game")
            : "None yet"}
        </dd>
        <dt>Kept</dt>
        <dd>{status.kept}</dd>
        <dt>Next</dt>
        <dd>
          {moment(status.next_at, status.time_zone)} ({status.time_zone})
        </dd>
      </dl>
      {problem ? (
        <ErrorNote message={`The backup on ${moment(problem.at)} failed: ${problem.message}`} />
      ) : null}
      {damaged.length ? <p>Damaged and not counted: {damaged.join(", ")}</p> : null}
      <div className="actions">
        <button type="button" disabled={running} onClick={onNow}>
          {running ? "Backing up…" : "Back up now"}
        </button>
      </div>
    </>
  );
}

export function Backups() {
  const { data, error, reload } = useLoad<BackupStatus>("/backups");
  const [problem, setProblem] = useState("");
  const running = data?.running;

  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(reload, 2000);
    return () => clearTimeout(timer);
  }, [running, data, reload]);

  async function backUp() {
    setProblem("");
    try {
      await api.post("/backups");
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    reload();
  }

  return (
    <section className="block" aria-label="Backups">
      <h2>Backups</h2>
      <ErrorNote message={error ? error.message : problem} />
      {data ? <BackupsView status={data} onNow={() => void backUp()} /> : null}
      <p className="muted">
        Backups are on the same disk as your data. Copy them somewhere else too:{" "}
        <a href={GUIDE} target="_blank" rel="noopener noreferrer">
          how to back up and restore
        </a>
      </p>
    </section>
  );
}
