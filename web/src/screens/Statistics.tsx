// The figures of everything: games, people, and the way to two of them.
import { useLoad } from "../api/load";
import type { OverviewStatistics } from "../api/types";
import { count, dayWords } from "../lib/words";
import { Definitions } from "../parts/Definitions";
import { ErrorNote } from "../parts/ErrorNote";
import { Filters, People, Table, useFiltered, useRecords, withFilters } from "../parts/Figures";
import { Heading } from "../parts/Heading";
import { Link, useRoute } from "../router";

export function Statistics() {
  const { query } = useRoute();
  const records = useRecords();
  const { data, error } = useLoad<OverviewStatistics>(useFiltered("/statistics"));
  return (
    <div className="page">
      <Heading>Statistics</Heading>
      <Filters records={records} />
      <p>
        <Link to={withFilters("/statistics/head-to-head", query)}>Head-to-head</Link>
      </p>
      <ErrorNote message={error?.message} />
      {data ? (
        <>
          <p role="status">{count(data.plays, "play")}</p>
          <section className="block">
            <h2>People</h2>
            <People rows={data.people} />
          </section>
          <section className="block">
            <h2>Games</h2>
            {data.games.length ? (
              <Table label="Games" head={["Game", "Plays", "Last played"]}>
                {data.games.map((game) => (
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
              <p>No games yet.</p>
            )}
          </section>
        </>
      ) : error ? null : (
        <p>Loading…</p>
      )}
      <Definitions />
    </div>
  );
}
