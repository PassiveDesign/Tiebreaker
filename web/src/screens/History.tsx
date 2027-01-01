// Every play, newest first, searched and filtered. What is chosen stays in the address.
import { useMemo, useSyncExternalStore } from "react";

import { api, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { HistoryItem, Records } from "../api/types";
import { Field } from "../forms/Field";
import { pagesFor, type PageReply } from "../lib/pages";
import { useLink } from "../local/link";
import { parse } from "../lib/scores";
import { count, dayWords } from "../lib/words";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { ServerLink } from "../parts/ServerButton";
import { VirtualList } from "../parts/VirtualList";
import { arrivedByBack, Link, navigate, useRoute } from "../router";

export const FILTERS = ["q", "game_id", "player_id", "place_id", "year", "expansion_id"] as const;

/** The address with one choice changed. */
export function chosen(query: URLSearchParams, name: string, value: string): string {
  const next = new URLSearchParams(query);
  if (value) next.set(name, value);
  else next.delete(name);
  const text = next.toString();
  return text ? `/history?${text}` : "/history";
}

export function peopleWords(item: HistoryItem): string {
  const people = item.players.map((seat) => {
    const score = parse(seat.score_text).total ?? seat.score_text;
    const won = seat.winner && !item.cooperative ? " won" : "";
    return `${seat.name}${score === null ? "" : ` ${score}`}${won}`;
  });
  if (item.cooperative) {
    const together = item.players.some((seat) => seat.winner) ? "Won together" : "Lost together";
    return `${together}: ${people.join(", ")}`;
  }
  return people.join(", ");
}

export function Row({ item }: { item: HistoryItem }) {
  const marks = [
    item.ignored ? "ignored" : "",
    item.online ? "online" : "",
    item.waiting ? "waiting to upload" : "",
  ].filter(Boolean);
  return (
    <Link className="row-link" to={`/plays/${item.id}`}>
      <span className="row-text">
        <span>
          <b>{item.game}</b>
          {marks.length ? <span className="muted"> · {marks.join(", ")}</span> : null}
        </span>
        <span className="muted">
          {dayWords(item.played_on)} · {peopleWords(item)}
          {item.place ? ` · ${item.place}` : ""}
        </span>
      </span>
    </Link>
  );
}

export function History() {
  const { query } = useRoute();
  const records = useLoad<Records>("/records").data;
  const search = new URLSearchParams();
  for (const name of FILTERS) {
    const value = query.get(name);
    if (value) search.set(name, value);
  }
  const key = search.toString();
  const { version } = useLink();
  const pages = useMemo(
    () =>
      pagesFor<HistoryItem>(
        `history?${key}#${version}`,
        (offset, limit, signal) =>
          api.get<PageReply<HistoryItem>>(`/history?offset=${offset}&limit=${limit}&${key}`, signal),
        arrivedByBack(),
      ),
    [key, version],
  );
  useSyncExternalStore(pages.subscribe, () => pages.version);
  // The first page is asked for here, so that there is a total to draw the list from.
  if (pages.total === null && !pages.error) queueMicrotask(() => pages.want(0, 0));

  const set = (name: string, value: string) =>
    navigate(chosen(query, name, value), { replace: true });
  const select = (label: string, name: string, options: [string, string][]) => (
    <Field label={label}>
      {(props) => (
        <select {...props} value={query.get(name) ?? ""} onChange={(e) => set(name, e.target.value)}>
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
  const of = (rows: { id: string; name: string }[]): [string, string][] =>
    rows.map((row) => [row.id, row.name]);

  return (
    <div className="page">
      <Heading>History</Heading>
      <p className="actions">
        <Link to="/past">Record a past play</Link>
        <ServerLink to="/bin">Bin</ServerLink>
      </p>
      <Field label="Search">
        {(props) => (
          <input
            {...props}
            type="search"
            maxLength={100}
            value={query.get("q") ?? ""}
            onChange={(e) => set("q", e.target.value)}
          />
        )}
      </Field>
      <div className="pair">
        {select("Game", "game_id", of(records?.games.filter((g) => g.plays > 0) ?? []))}
        {select(
          "Person",
          "player_id",
          of(records?.players.filter((p) => !p.is_anonymous && p.plays > 0) ?? []),
        )}
        {select("Place", "place_id", of(records?.places ?? []))}
        {select(
          "Year",
          "year",
          (records?.years ?? []).map((year) => [year, year]),
        )}
        {select("Expansion", "expansion_id", of(records?.games.filter((g) => g.as_expansion) ?? []))}
      </div>
      {pages.error ? (
        <>
          <ErrorNote message={messageOf(pages.error)} />
          <div>
            <button type="button" onClick={() => pages.retry()}>
              Try again
            </button>
          </div>
        </>
      ) : null}
      <p role="status">{pages.total === null ? "Loading…" : count(pages.total, "play")}</p>
      {pages.total === 0 ? (
        key ? (
          <div>
            <button type="button" onClick={() => navigate("/history", { replace: true })}>
              Clear the filters
            </button>
          </div>
        ) : (
          <p>
            No plays yet. <Link to="/play">Score a game</Link>
          </p>
        )
      ) : null}
      {pages.total ? (
        <VirtualList pages={pages} label="Plays">
          {(item) => <Row item={item} />}
        </VirtualList>
      ) : null}
    </div>
  );
}
