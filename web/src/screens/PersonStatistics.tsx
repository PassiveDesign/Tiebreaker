// One person: plays, wins and the games played most.
import { useState } from "react";

import { useLoad } from "../api/load";
import type { PersonStatisticsReply } from "../api/types";
import { dayWords, percent } from "../lib/words";
import { Definitions } from "../parts/Definitions";
import { EmptyPage } from "../parts/EmptyPage";
import { Filters, Table, useFiltered, useRecords, withFilters } from "../parts/Figures";
import { Heading } from "../parts/Heading";
import { Link, useRoute } from "../router";

const MOST = 10;

export function PersonStatistics({ id }: { id: string }) {
  const { query } = useRoute();
  const records = useRecords();
  const [all, setAll] = useState(false);
  const { data, error } = useLoad<PersonStatisticsReply>(useFiltered(`/statistics/people/${id}`));
  if (error) {
    return (
      <EmptyPage title="Person statistics">
        <p>{error.message}</p>
        <Link to="/statistics">Go to the statistics</Link>
      </EmptyPage>
    );
  }
  const name = data?.player.name ?? records?.players.find((player) => player.id === id)?.name;
  const games = data ? (all ? data.games : data.games.slice(0, MOST)) : [];
  return (
    <div className="page">
      <Heading>{name ?? "Person statistics"}</Heading>
      <p>
        <Link to={withFilters("/statistics", query)}>All statistics</Link>
      </p>
      <Filters records={records} />
      {data ? (
        <>
          <dl className="facts-list">
            <dt>Plays</dt>
            <dd>{data.plays}</dd>
            <dt>Wins</dt>
            <dd>{data.wins}</dd>
            <dt>Win rate</dt>
            <dd>{percent(data.win_rate, data.wins, data.counted)}</dd>
          </dl>
          <section className="block">
            <h2>Most played</h2>
            {games.length ? (
              <Table label="Most played" head={["Game", "Plays", "Last played"]}>
                {games.map((game) => (
                  <tr key={game.game_id}>
                    <th scope="row">
                      <Link to={withFilters(`/statistics/games/${game.game_id}`, query)}>
                        {game.name}
                      </Link>
                    </th>
                    <td>{game.plays}</td>
                    <td>{dayWords(game.last_played_on)}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <p>No plays.</p>
            )}
            {!all && data.games.length > MOST ? (
              <div>
                <button type="button" onClick={() => setAll(true)}>
                  Show all {data.games.length} games
                </button>
              </div>
            ) : null}
          </section>
        </>
      ) : (
        <p>Loading…</p>
      )}
      <Definitions />
    </div>
  );
}
