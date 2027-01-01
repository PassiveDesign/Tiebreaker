// One play, with everything that is known of it.
import { useState } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { PlayReply, Records } from "../api/types";
import { correctionBody, draftOf, seatName } from "../lib/playform";
import { dayWords } from "../lib/words";
import { Confirm } from "../parts/Confirm";
import { EmptyPage } from "../parts/EmptyPage";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton, ServerLink } from "../parts/ServerButton";
import { SheetView } from "../parts/SheetView";
import { useToast } from "../parts/Toast";
import { TwiceLine } from "../parts/TwiceLine";
import { Link, navigate } from "../router";

export function PlayPage({ id }: { id: string }) {
  const { data, error, reload } = useLoad<PlayReply>(`/plays/${id}`);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const toast = useToast();
  const records = useLoad<Records>("/records");

  if (error || !data) {
    return (
      <EmptyPage title={error ? "A play" : "Loading…"}>
        {error ? (
          <>
            <p>{error.message}</p>
            <Link to="/history">Go to the history</Link>
          </>
        ) : null}
      </EmptyPage>
    );
  }
  const { play, names } = data;
  const game = names.games[play.game_id] ?? "A game";

  async function ignore() {
    setProblem("");
    const draft = draftOf(data!);
    try {
      await api.put(`/plays/${id}`, correctionBody(play.version, { ...draft, ignored: !play.ignored }));
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    reload();
  }

  async function remove() {
    await api.remove(`/plays/${id}?version=${play.version}`);
    toast({
      text: "Play deleted",
      undo: async () => {
        await api.post(`/bin/${id}/restore`);
        navigate(`/plays/${id}`);
      },
    });
    navigate("/history", { replace: true });
  }

  const restore = () =>
    api.post(`/bin/${id}/restore`).then(reload, (failure) => setProblem(messageOf(failure)));

  return (
    <div className="page">
      <Heading>{game}</Heading>
      {play.deleted_at ? (
        <div className="check-row">
          <span>This play is in the bin.</span>
          <ServerButton onClick={() => void restore()}>Bring back</ServerButton>
        </div>
      ) : null}
      {play.ignored ? <p>Ignored: it counts nowhere.</p> : null}
      <TwiceLine play={id} />
      {play.waiting ? <p>Waiting to upload. It can be corrected once it has arrived.</p> : null}
      <dl className="facts-list">
        <dt>Day</dt>
        <dd>{dayWords(play.played_on)}</dd>
        <dt>Place</dt>
        <dd>{(play.place_id && names.places[play.place_id]) || "Not said"}</dd>
        <dt>Time taken</dt>
        <dd>{play.duration_minutes ? `${play.duration_minutes} minutes` : "Not said"}</dd>
        <dt>Expansions</dt>
        <dd>{play.expansions.map((item) => names.games[item.game_id]).join(", ") || "None"}</dd>
        <dt>Notes</dt>
        <dd>{play.comments || "None"}</dd>
        {play.winner_note ? (
          <>
            <dt>Why that winner</dt>
            <dd>{play.winner_note}</dd>
          </>
        ) : null}
        {play.online ? (
          <>
            <dt>Played</dt>
            <dd>Online</dd>
          </>
        ) : null}
      </dl>
      <ul className="list" aria-label="People">
        {play.players.map((seat) => (
          <li key={seat.id} className="check-row">
            <b>{seatName(data, seat)}</b>
            <span>
              {seat.score_text === null
                ? "no score"
                : seat.score_total === null || String(seat.score_total) === seat.score_text
                  ? seat.score_text
                  : `${seat.score_total} (${seat.score_text})`}
            </span>
            <span className="muted">
              {[
                seat.winner ? "won" : "",
                seat.team ? `team ${seat.team}` : "",
                seat.role ?? "",
                seat.start_player ? "started" : "",
                seat.new_to_game ? "new to the game" : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      <SheetView reply={data} games={records.data?.games ?? []} />
      <ErrorNote message={problem} />
      {play.waiting ? (
        <div className="actions">
          <Link to={`/play?again=${id}`}>Play again</Link>
        </div>
      ) : play.deleted_at ? null : (
        <>
          <NeedsConnection />
          <div className="actions">
            <ServerLink to={`/plays/${id}/edit`}>Correct</ServerLink>
            <Link to={`/play?again=${id}`}>Play again</Link>
            <ServerButton onClick={() => void ignore()}>
              {play.ignored ? "Count again" : "Ignore"}
            </ServerButton>
            <ServerButton className="danger-quiet" onClick={() => setAsking(true)}>
              Delete
            </ServerButton>
          </div>
        </>
      )}
      {asking ? (
        <Confirm
          title="Delete this play?"
          message={`${game}, ${dayWords(play.played_on)}. It stays in the bin for 30 days.`}
          action="Delete play"
          onConfirm={remove}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </div>
  );
}
