// Record a play from another day: no live part. Also repairs a play the server refused.
import { useState } from "react";

import { useLoad } from "../api/load";
import type { Records } from "../api/types";
import { PlayForm } from "../forms/PlayForm";
import { useSave } from "../forms/useSave";
import { newId } from "../lib/id";
import { emptyDraft, newBody } from "../lib/playform";
import { dayWords } from "../lib/words";
import { save as saveEntry } from "../local/add";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { discard, useGame, type Game } from "../play/drafts";
import { navigate, useRoute } from "../router";
import { useSession } from "../session";

function Recording({
  records,
  reload,
  opened,
}: {
  records: Records;
  reload: () => void;
  opened: Game | null;
}) {
  const { user } = useSession();
  const [id] = useState(() => opened?.id ?? newId());
  const [draft, setDraft] = useState(() => opened?.draft ?? emptyDraft());
  const { busy, problem, save } = useSave([]);
  const found = records.games.find((game) => game.id === draft.game_id);
  const rule = found ?? draft.rule ?? {};
  // A game scored at the table keeps its own times.
  const live = opened && !opened.past && opened.finished_at !== undefined ? opened : null;

  const send = async () => {
    const times = live
      ? { entered: live.finished_at!, started: live.started_at }
      : { entered: Date.now() };
    const name = found?.name ?? draft.game_name ?? "A game";
    const game: Game = {
      ...(opened ?? {
        id,
        timer: { since: null, sum: 0 },
        hidden: false,
        started_at: times.entered,
        past: true,
      }),
      draft: { ...draft, game_name: name },
    };
    await saveEntry(
      {
        id,
        type: "play",
        user_id: user.id,
        label: `${name} · ${dayWords(draft.played_on)}`,
        data: newBody(id, draft, rule, times),
        game,
      },
      opened ? id : undefined,
    );
    if (opened) await discard(user.id, id);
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
  const { user } = useSession();
  const { query } = useRoute();
  const id = query.get("game");
  const records = useLoad<Records>("/records");
  const opened = useGame(user.id, id ?? "");
  const ready = records.data && (!id || opened !== undefined);
  return (
    <div className="page">
      <Heading>Record a past play</Heading>
      <ErrorNote message={records.error?.message} />
      {ready ? (
        <Recording records={records.data!} reload={records.reload} opened={opened ?? null} />
      ) : (
        <p>Loading…</p>
      )}
    </div>
  );
}
