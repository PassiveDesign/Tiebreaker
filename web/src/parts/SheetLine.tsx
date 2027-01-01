// The name of a line as both the pad and the filled sheet show it: its colour and what is
// special about it, in words.
import type { GameRecord, SheetRow } from "../api/types";
import { chip } from "../lib/colours";

type Named = Pick<GameRecord, "id" | "name" | "bgg_id">;

/** What a line is, said in words. */
export function marks(row: SheetRow, games: readonly Named[]): string[] {
  const named = [
    ...row.show_with_expansions.map((id) => games.find((game) => game.bgg_id === id)?.name),
    ...(row.show_with_games ?? []).map((id) => games.find((game) => game.id === id)?.name),
  ].map((name) => name ?? "an expansion");
  return [
    row.negative ? "− counts against" : "",
    row.is_extra ? "extra" : "",
    named.length ? `with ${named.join(" or ")}` : "",
  ].filter(Boolean);
}

export function LineName({
  label,
  row,
  games,
}: {
  label: string;
  row: SheetRow;
  games: readonly Named[];
}) {
  const colours = chip(row.color, row.text_color);
  const said = marks(row, games);
  return (
    <p className="line-name">
      <b className={colours ? "chip" : undefined} style={colours ?? undefined}>
        {label || "Line"}
      </b>
      {said.length ? <span className="muted">{said.join(" · ")}</span> : null}
    </p>
  );
}
