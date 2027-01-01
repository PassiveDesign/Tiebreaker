// Who the scores say has won, as rules.py does it. Held to web/tests/cases/winners.json.

export interface Rule {
  cooperative?: boolean;
  highest_wins?: boolean;
  no_points?: boolean;
}

export interface Scored {
  total: number | null;
  team?: string | null;
}

/** The positions of the suggested winners, or null when the scores cannot tell. */
export function suggestWinners(game: Rule, entries: readonly Scored[]): number[] | null {
  if (game.cooperative || game.no_points) return null;
  const totals = entries.flatMap((entry) => (entry.total === null ? [] : [entry.total]));
  if (!totals.length) return null;
  const best = (game.highest_wins ?? true) ? Math.max(...totals) : Math.min(...totals);
  const teams = new Set(
    entries.flatMap((entry) => (entry.total === best && entry.team ? [entry.team] : [])),
  );
  return entries.flatMap((entry, position) =>
    entry.total === best || (entry.team && teams.has(entry.team)) ? [position] : [],
  );
}
