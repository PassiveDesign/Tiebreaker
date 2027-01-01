// A few figures of what is here. History and scoring join it later.
import { useCallback, useEffect, useState } from "react";

import { api, messageOf } from "../api/client";
import type { Overview } from "../api/types";
import { ErrorNote } from "../parts/ErrorNote";
import { dayWords } from "../lib/words";
import { Heading } from "../parts/Heading";

const FIGURES = [
  ["plays", "Plays"],
  ["games", "Games"],
  ["players", "Players"],
  ["places", "Places"],
] as const;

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
