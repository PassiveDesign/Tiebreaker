// The score sheets of one game: build, change, mark the usual one, copy to another game.
import { useState } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { Records, Sheet } from "../api/types";
import { count } from "../lib/words";
import { Dialog } from "../parts/Dialog";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { Picker } from "../parts/Picker";
import { NeedsConnection, ServerButton, ServerLink } from "../parts/ServerButton";
import { asDraft } from "../parts/SheetChoice";
import { Link, navigate } from "../router";

export function Sheets({ game }: { game: string }) {
  const sheets = useLoad<{ sheets: Sheet[] }>(`/sheets?game_id=${game}`);
  const records = useLoad<Records>("/records").data;
  const [copying, setCopying] = useState<Sheet | null>(null);
  const [problem, setProblem] = useState("");
  const name = records?.games.find((item) => item.id === game)?.name;
  const found = sheets.data?.sheets;

  async function usual(sheet: Sheet) {
    setProblem("");
    try {
      await api.patch(`/sheets/${sheet.id}`, { version: sheet.version, is_usual: true });
    } catch (error) {
      setProblem(messageOf(error));
    }
    sheets.reload();
  }

  async function copy(sheet: Sheet, into: string) {
    setProblem("");
    setCopying(null);
    const { layout } = asDraft(sheet);
    try {
      await api.post("/sheets", { game_id: into, name: sheet.name, layout });
      navigate(`/games/${into}/sheets`);
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  return (
    <div className="page">
      <Heading>{name ? `Score sheets of ${name}` : "Score sheets"}</Heading>
      <ErrorNote message={sheets.error?.message ?? problem} />
      <NeedsConnection />
      <p className="actions">
        <ServerLink to={`/sheets/new?game=${game}`}>New sheet</ServerLink>
        <Link to="/records">All games</Link>
      </p>
      {found && !found.length ? <p>This game has no score sheet yet.</p> : null}
      <ul className="list" aria-label="Sheets">
        {found?.map((sheet) => {
          const { layout } = asDraft(sheet);
          const lines = layout.sections.reduce((sum, section) => sum + section.rows.length, 0);
          return (
            <li key={sheet.id} className="block">
              <p className="check-row">
                <b>{sheet.name}</b>
                <span className="muted">
                  {[count(lines, "line"), sheet.is_usual ? "usual" : ""].filter(Boolean).join(" · ")}
                </span>
              </p>
              <div className="actions">
                <ServerLink to={`/sheets/${sheet.id}/edit`}>Edit</ServerLink>
                {sheet.is_usual ? null : (
                  <ServerButton onClick={() => void usual(sheet)}>Make usual</ServerButton>
                )}
                <ServerButton onClick={() => setCopying(sheet)}>Copy to another game</ServerButton>
              </div>
            </li>
          );
        })}
      </ul>
      {copying && records ? (
        <Dialog title={`Copy ${copying.name}`} onClose={() => setCopying(null)}>
          <Picker
            label="Game to copy to"
            items={records.games.filter((item) => item.id !== game)}
            onPick={(item) => void copy(copying, item.id)}
          />
          <div className="dialog-actions">
            <button type="button" onClick={() => setCopying(null)}>
              Cancel
            </button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
