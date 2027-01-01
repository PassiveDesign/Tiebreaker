// What was deleted, until when it is kept, and bringing it back.
import { useState } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { BinItem } from "../api/types";
import { dayWords } from "../lib/words";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { useToast } from "../parts/Toast";
import { Link } from "../router";

export function Bin() {
  const { data, error, reload } = useLoad<{ items: BinItem[] }>("/bin");
  const [problem, setProblem] = useState("");
  const toast = useToast();

  async function bringBack(item: BinItem) {
    setProblem("");
    try {
      await api.post(`/bin/${item.id}/restore`);
      toast({ text: `${item.game} is back in the history` });
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    reload();
  }

  return (
    <div className="page">
      <Heading>Bin</Heading>
      <p>Deleted plays are kept for 30 days.</p>
      <ErrorNote message={error?.message ?? problem} />
      {data?.items.length === 0 ? <p>The bin is empty.</p> : null}
      <ul className="list" aria-label="Deleted plays">
        {data?.items.map((item) => (
          <li key={item.id} className="check-row">
            <Link to={`/plays/${item.id}`}>
              {item.game}, {dayWords(item.played_on)}
            </Link>
            <span className="muted">kept until {dayWords(item.expires_at.slice(0, 10))}</span>
            <button type="button" onClick={() => void bringBack(item)}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
