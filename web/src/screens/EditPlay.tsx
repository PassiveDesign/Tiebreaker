// Correct a play, from the version it was opened at.
import { useRef, useState } from "react";

import { api, ApiError } from "../api/client";
import { useLoad } from "../api/load";
import type { PlayReply, Records } from "../api/types";
import { PlayForm } from "../forms/PlayForm";
import { useSave } from "../forms/useSave";
import { correctionBody, draftOf } from "../lib/playform";
import { EmptyPage } from "../parts/EmptyPage";
import { Heading } from "../parts/Heading";
import { NeedsConnection, useOnline } from "../parts/ServerButton";
import { StaleDialog } from "../parts/StaleDialog";
import { Link, navigate } from "../router";

function Editing({
  opened,
  records,
  reload,
}: {
  opened: PlayReply;
  records: Records;
  reload: () => void;
}) {
  const { id } = opened.play;
  // What was typed is kept until the person chooses, whatever the server holds.
  const [base, setBase] = useState(opened);
  const [draft, setDraft] = useState(() => draftOf(opened));
  const { stale, busy, problem, save, dismiss } = useSave([]);
  const online = useOnline();

  /** The seats the server had when it last refused a save. */
  const theirs = useRef<Set<string> | null>(null);

  const send = async (version: number) => {
    const game = records.games.find((item) => item.id === draft.game_id);
    const body = correctionBody(version, draft, game);
    // A seat the other person removed goes as a new one.
    const held = theirs.current;
    const players = body.players.map((seat) =>
      held && seat.seat_id && !held.has(seat.seat_id) ? { ...seat, seat_id: null } : seat,
    );
    try {
      await api.put(`/plays/${id}`, { ...body, players });
    } catch (error) {
      if (error instanceof ApiError && error.code === "stale_version") {
        const current = error.extra.current as PlayReply;
        theirs.current = new Set(current.play.players.map((seat) => seat.id));
      }
      throw error;
    }
    navigate(`/plays/${id}`, { replace: true });
  };

  return (
    <>
      <NeedsConnection />
      <PlayForm
        draft={draft}
        onChange={setDraft}
        records={records}
        reload={reload}
        fresh={false}
        busy={busy}
        offline={!online}
        problem={problem}
        action="Save"
        onSave={() => void save(base.play.version, send)}
      >
        <Link to={`/plays/${id}`}>Cancel</Link>
      </PlayForm>
      {stale ? (
        <StaleDialog
          stale={stale}
          records={records}
          onKeep={() => {
            setBase(stale.current);
            setDraft(draftOf(stale.current));
            dismiss();
          }}
          onClose={dismiss}
        />
      ) : null}
    </>
  );
}

export function EditPlay({ id }: { id: string }) {
  const play = useLoad<PlayReply>(`/plays/${id}`);
  const records = useLoad<Records>("/records");
  const failed = play.error ?? records.error;
  if (failed) {
    return (
      <EmptyPage title="Correct a play">
        <p>{failed.message}</p>
        <Link to="/history">Go to the history</Link>
      </EmptyPage>
    );
  }
  return (
    <div className="page">
      <Heading>Correct a play</Heading>
      {play.data && records.data ? (
        <Editing opened={play.data} records={records.data} reload={records.reload} />
      ) : (
        <p>Loading…</p>
      )}
    </div>
  );
}
