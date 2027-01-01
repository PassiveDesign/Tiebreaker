// Record a play from another day: no live part.
import { useState } from "react";

import { api } from "../api/client";
import { useLoad } from "../api/load";
import type { Records } from "../api/types";
import { PlayForm } from "../forms/PlayForm";
import { useSave } from "../forms/useSave";
import { newId } from "../lib/id";
import { emptyDraft, newBody } from "../lib/playform";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { navigate } from "../router";

function Recording({ records, reload }: { records: Records; reload: () => void }) {
  const [id] = useState(newId);
  const [draft, setDraft] = useState(emptyDraft);
  const { busy, problem, save } = useSave([]);
  const rule = records.games.find((game) => game.id === draft.game_id) ?? {};
  const send = async () => {
    await api.post("/plays", newBody(id, draft, rule));
    navigate(`/plays/${id}`, { replace: true });
  };
  return (
    <PlayForm
      draft={draft}
      onChange={setDraft}
      records={records}
      reload={reload}
      fresh
      busy={busy}
      problem={problem}
      action="Record the play"
      onSave={() => void save(0, send)}
    />
  );
}

export function PastPlay() {
  const records = useLoad<Records>("/records");
  return (
    <div className="page">
      <Heading>Record a past play</Heading>
      <ErrorNote message={records.error?.message} />
      {records.data ? (
        <Recording records={records.data} reload={records.reload} />
      ) : (
        <p>Loading…</p>
      )}
    </div>
  );
}
