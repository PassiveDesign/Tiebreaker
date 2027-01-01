// Which sheet a new play is scored on: the usual one, another, or a plain total. The layout is
// copied into the play, so that editing the sheet changes no game in progress.
import { useEffect } from "react";

import { useLoad } from "../api/load";
import type { Sheet } from "../api/types";
import type { DraftSheet } from "../lib/playform";
import { Link } from "../router";

export function asDraft(sheet: Sheet): DraftSheet {
  const latest = sheet.versions.reduce((a, b) => (b.number > a.number ? b : a));
  return { sheet_id: sheet.id, version_id: latest.id, name: sheet.name, layout: latest.layout };
}

interface Props {
  value: DraftSheet | null | undefined;
  /** The sheet of the play being played again. */
  prefer?: string;
  onChange: (sheet: DraftSheet | null) => void;
}

function Choosing({ game, value, prefer, onChange }: Props & { game: string }) {
  const { data, error } = useLoad<{ sheets?: Sheet[] }>(`/sheets?game_id=${game}`);
  const sheets = data?.sheets ?? [];
  const answered = !!data || !!error;

  useEffect(() => {
    if (value !== undefined || !answered) return;
    const wanted =
      sheets.find((sheet) => sheet.id === prefer) ?? sheets.find((sheet) => sheet.is_usual);
    onChange(wanted ? asDraft(wanted) : null);
  }, [value, answered]);

  const manage = (
    <p>
      <Link to={`/games/${game}/sheets`}>Score sheets of this game</Link>
    </p>
  );
  if (!sheets.length && !value) return manage;
  const known = sheets.some((sheet) => sheet.id === value?.sheet_id);
  return (
    <fieldset className="block">
      <legend>Score sheet</legend>
      {sheets.map((sheet) => (
        <label key={sheet.id} className="check-row">
          <input
            type="radio"
            name="sheet"
            checked={value?.sheet_id === sheet.id}
            onChange={() => onChange(asDraft(sheet))}
          />
          {sheet.name}
          {sheet.is_usual ? <span className="muted">usual</span> : null}
        </label>
      ))}
      {value && !known ? (
        <label className="check-row">
          <input type="radio" name="sheet" checked readOnly />
          {value.name}
        </label>
      ) : null}
      <label className="check-row">
        <input type="radio" name="sheet" checked={value === null} onChange={() => onChange(null)} />
        Plain total
      </label>
      {manage}
    </fieldset>
  );
}

export function SheetChoice({ game, ...props }: Props & { game: string | null }) {
  return game ? <Choosing key={game} game={game} {...props} /> : null;
}
