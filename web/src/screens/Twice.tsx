// Two plays that may be one game: a person says which it is. Nothing is settled by itself.
import { useState } from "react";

import { api, ApiError, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { Pair } from "../api/types";
import { seatName } from "../lib/playform";
import { dayWords, fold } from "../lib/words";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton } from "../parts/ServerButton";
import { useToast } from "../parts/Toast";
import { Link } from "../router";
import { useSession } from "../session";

type Side = Pair["plays"][number];

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** When it was played at the table, or when it was typed in. */
export function timeOf({ play }: Side): string {
  if (play.started_at && play.finished_at) {
    const at = (moment: string) => clock.format(new Date(moment));
    return `${at(play.started_at)} to ${at(play.finished_at)}`;
  }
  return play.entered_at ? `typed in at ${play.entered_at.slice(11, 16)}` : "not said";
}

/** People and games that the two plays name alike but keep as two records. */
export function twoRecords([a, b]: readonly Side[]): string[] {
  const named = (side: Side) => [
    [side.play.game_id, side.names.games[side.play.game_id] ?? ""],
    ...side.play.players.flatMap((seat) =>
      seat.player_id === null ? [] : [[seat.player_id, side.names.players[seat.player_id] ?? ""]],
    ),
  ] as [string, string][];
  const first = named(a!);
  return named(b!).flatMap(([id, name]) =>
    first.some(([other, theirs]) => other !== id && fold(theirs) === fold(name)) ? [name] : [],
  );
}

export function Twice() {
  const { data, error, reload } = useLoad<{ pairs: Pair[] }>("/duplicates");
  const { users } = useSession();
  const [problem, setProblem] = useState("");
  const toast = useToast();

  async function send(pair: Pair, body: object): Promise<boolean> {
    setProblem("");
    try {
      await api.post(`/duplicates/${pair.id}`, { version: pair.version, ...body });
      return true;
    } catch (failure) {
      setProblem(
        failure instanceof ApiError && failure.code === "stale_version"
          ? "Somebody changed this first. Look again."
          : messageOf(failure),
      );
      return false;
    } finally {
      reload();
    }
  }

  async function keepOne(pair: Pair, kept: Side) {
    const other = pair.plays.find((side) => side !== kept)!;
    if (await send(pair, { keep: kept.play.id, other_version: other.play.version })) {
      toast({
        text: "The other is in the bin",
        undo: async () => {
          await api.post(`/bin/${other.play.id}/restore`);
          reload();
        },
      });
    }
  }

  const who = (side: Side) =>
    users.find((user) => user.id === side.recorded_by)?.display_name ?? "Somebody";

  return (
    <div className="page">
      <Heading>Two plays may be one game</Heading>
      <ErrorNote message={error?.message ?? problem} />
      <NeedsConnection />
      {data && !data.pairs.length ? <p>There is nothing to choose.</p> : null}
      {data?.pairs.map((pair) => {
        const alike = twoRecords(pair.plays);
        return (
          <section key={pair.id} className="block">
            <h2>
              {pair.plays[0]!.names.games[pair.plays[0]!.play.game_id]},{" "}
              {dayWords(pair.plays[0]!.play.played_on)}
            </h2>
            <div className="pair">
              {pair.plays.map((side, at) => (
                <div key={side.play.id} className="seat" role="group" aria-label={`Play ${at + 1}`}>
                  <ul className="list">
                    {side.play.players.map((seat) => (
                      <li key={seat.id}>
                        {[
                          seatName(side, seat),
                          seat.score_text ?? "no score",
                          seat.winner ? "won" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </li>
                    ))}
                  </ul>
                  <dl className="facts-list">
                    <dt>Time</dt>
                    <dd>{timeOf(side)}</dd>
                    <dt>Notes</dt>
                    <dd>{side.play.comments || "None"}</dd>
                    <dt>Recorded by</dt>
                    <dd>{who(side)}</dd>
                  </dl>
                  <Link to={`/plays/${side.play.id}`}>Open play {at + 1}</Link>
                  <ServerButton onClick={() => void keepOne(pair, side)}>
                    Keep this one
                  </ServerButton>
                  <p className="muted">The other goes to the bin for 30 days.</p>
                </div>
              ))}
            </div>
            {alike.length ? (
              <p>
                {alike.join(", ")}: there are two records of this.{" "}
                <Link to="/records">Join them under games, players and places</Link>
              </p>
            ) : null}
            <div>
              <ServerButton onClick={() => void send(pair, { keep: "both" })}>
                Keep both: two games
              </ServerButton>
            </div>
          </section>
        );
      })}
    </div>
  );
}
