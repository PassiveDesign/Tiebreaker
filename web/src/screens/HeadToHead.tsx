// Two people: who wins when both sit down.
import { useLoad } from "../api/load";
import type { HeadToHeadReply } from "../api/types";
import { Field } from "../forms/Field";
import { count } from "../lib/words";
import { Definitions } from "../parts/Definitions";
import { ErrorNote } from "../parts/ErrorNote";
import { Filters, useRecords, withFilters } from "../parts/Figures";
import { Heading } from "../parts/Heading";
import { Link, navigate, useRoute } from "../router";

export function leftOut(number: number): string {
  if (!number) return "";
  return number === 1
    ? "1 co-operative play is left out"
    : `${number} co-operative plays are left out`;
}

export function Result({ data }: { data: HeadToHeadReply }) {
  return (
    <section className="block" aria-label="Result">
      <p role="status">{count(data.counted, "play")} with a result</p>
      <dl className="facts-list">
        <dt>Won by {data.a.name}</dt>
        <dd>{data.a_wins}</dd>
        <dt>Won by {data.b.name}</dt>
        <dd>{data.b_wins}</dd>
        <dt>Shared, counted for both</dt>
        <dd>{data.shared}</dd>
        <dt>Neither won</dt>
        <dd>{data.neither}</dd>
        <dt>No recorded winner</dt>
        <dd>{data.without_winner}</dd>
      </dl>
      {data.co_operative_left_out ? <p>{leftOut(data.co_operative_left_out)}.</p> : null}
    </section>
  );
}

export function HeadToHead() {
  const { query } = useRoute();
  const records = useRecords();
  const a = query.get("a") ?? "";
  const b = query.get("b") ?? "";
  const game = query.get("game_id") ?? "";
  const people = records?.players.filter((player) => !player.is_anonymous) ?? [];

  const select = (label: string, name: string, rows: { id: string; name: string }[]) => (
    <Field label={label}>
      {(props) => (
        <select
          {...props}
          value={query.get(name) ?? ""}
          onChange={(event) => {
            const more = { a, b, game_id: game, [name]: event.target.value };
            navigate(withFilters("/statistics/head-to-head", query, more), { replace: true });
          }}
        >
          <option value="">{name === "game_id" ? "Any" : "Choose"}</option>
          {rows.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <div className="page">
      <Heading>Head-to-head</Heading>
      <p>
        <Link to={withFilters("/statistics", query)}>All statistics</Link>
      </p>
      <div className="pair">
        {select("First person", "a", people)}
        {select("Second person", "b", people)}
        {select("Game", "game_id", records?.games.filter((item) => item.plays > 0) ?? [])}
      </div>
      <Filters records={records} />
      {!a || !b ? <p>Choose two people.</p> : null}
      {a && b && a === b ? <p>Choose two different people.</p> : null}
      {a && b && a !== b ? (
        <Chosen path={withFilters("/statistics/head-to-head", query, { a, b, game_id: game })} />
      ) : null}
      <Definitions />
    </div>
  );
}

function Chosen({ path }: { path: string }) {
  const { data, error } = useLoad<HeadToHeadReply>(path);
  if (error) return <ErrorNote message={error.message} />;
  return data ? <Result data={data} /> : <p>Loading…</p>;
}
