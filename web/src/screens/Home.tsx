// A few figures of what is here. History and scoring join it later.
import { useCallback, useEffect, useState } from "react";

import { api, messageOf } from "../api/client";
import type { Overview } from "../api/types";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";

const FIGURES = [
  ["plays", "Plays"],
  ["games", "Games"],
  ["players", "Players"],
  ["places", "Places"],
] as const;

/** The day as written, never moved into another time zone. */
export function dayWords(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    dateStyle: "long",
    timeZone: "UTC",
  });
}

export function Home() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [problem, setProblem] = useState("");

  const load = useCallback(() => {
    setProblem("");
    api
      .get<Overview>("/overview")
      .then(setOverview, (error: unknown) => setProblem(messageOf(error)));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="page">
      <Heading>Home</Heading>
      <ErrorNote message={problem} />
      {problem ? (
        <div>
          <button type="button" onClick={load}>
            Try again
          </button>
        </div>
      ) : null}
      {overview ? (
        <>
          <dl className="figures">
            {FIGURES.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{overview[key]}</dd>
              </div>
            ))}
          </dl>
          {overview.last_played_on ? (
            <p>Last played on {dayWords(overview.last_played_on)}.</p>
          ) : (
            <p>No plays yet. Importing from BG Stats and scoring arrive in the next version.</p>
          )}
        </>
      ) : null}
    </div>
  );
}
