// What the statistics pages share: the filters, the table of people and the way between them.
import type { ReactNode } from "react";

import { useLoad } from "../api/load";
import type { PersonRow, Records } from "../api/types";
import { Field } from "../forms/Field";
import { percent } from "../lib/words";
import { Link, navigate, useRoute } from "../router";

/** An address with the year and place that are chosen. */
export function withFilters(
  path: string,
  query: URLSearchParams,
  more: Record<string, string> = {},
): string {
  const next = new URLSearchParams();
  for (const name of ["year", "place_id"]) {
    const value = query.get(name);
    if (value) next.set(name, value);
  }
  for (const [name, value] of Object.entries(more)) if (value) next.set(name, value);
  const text = next.toString();
  return text ? `${path}?${text}` : path;
}

/** The filters as the server takes them. */
export function useFiltered(path: string): string {
  const { query } = useRoute();
  return withFilters(path, query);
}

export function Filters({ records }: { records: Records | undefined }) {
  const { path, query } = useRoute();
  const select = (label: string, name: string, options: [string, string][]) => (
    <Field label={label}>
      {(props) => (
        <select
          {...props}
          value={query.get(name) ?? ""}
          onChange={(event) => {
            const next = new URLSearchParams(query);
            if (event.target.value) next.set(name, event.target.value);
            else next.delete(name);
            const text = next.toString();
            navigate(text ? `${path}?${text}` : path, { replace: true });
          }}
        >
          <option value="">Any</option>
          {options.map(([value, words]) => (
            <option key={value} value={value}>
              {words}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  return (
    <div className="pair">
      {select("Year", "year", (records?.years ?? []).map((year) => [year, year]))}
      {select(
        "Place",
        "place_id",
        (records?.places ?? []).map((place) => [place.id, place.name]),
      )}
    </div>
  );
}

export function Table({
  label,
  head,
  children,
}: {
  label: string;
  head: string[];
  children: ReactNode;
}) {
  return (
    // A table wider than the screen is scrolled, so the keyboard must reach it.
    <div className="table-box" role="region" aria-label={label} tabIndex={0}>
      <table className="figures-table">
        <caption className="visually-hidden">{label}</caption>
        <thead>
          <tr>
            {head.map((words) => (
              <th key={words} scope="col">
                {words}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function People({ rows }: { rows: PersonRow[] }) {
  const { query } = useRoute();
  if (!rows.length) return <p>Nobody yet.</p>;
  return (
    <Table label="People" head={["Person", "Plays", "Win rate"]}>
      {rows.map((row) => (
        <tr key={row.player_id}>
          <th scope="row">
            <Link to={withFilters(`/statistics/people/${row.player_id}`, query)}>{row.name}</Link>
          </th>
          <td>{row.plays}</td>
          <td>{percent(row.win_rate, row.wins, row.counted)}</td>
        </tr>
      ))}
    </Table>
  );
}

export function useRecords(): Records | undefined {
  return useLoad<Records>("/records").data;
}
