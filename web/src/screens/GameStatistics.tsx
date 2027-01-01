// One game: how often, how well, and who wins it.
import { useLoad } from "../api/load";
import type { GameStatisticsReply } from "../api/types";
import { dayWords, decimal } from "../lib/words";
import { Definitions } from "../parts/Definitions";
import { EmptyPage } from "../parts/EmptyPage";
import { Filters, People, useFiltered, useRecords, withFilters } from "../parts/Figures";
import { Heading } from "../parts/Heading";
import { Link, useRoute } from "../router";

export function GameStatistics({ id }: { id: string }) {
  const { query } = useRoute();
  const records = useRecords();
  const { data, error } = useLoad<GameStatisticsReply>(useFiltered(`/statistics/games/${id}`));
  if (error) {
    return (
      <EmptyPage title="Game statistics">
        <p>{error.message}</p>
        <Link to="/statistics">Go to the statistics</Link>
      </EmptyPage>
    );
  }
  const name = data?.game.name ?? records?.games.find((game) => game.id === id)?.name;
  return (
    <div className="page">
      <Heading>{name ?? "Game statistics"}</Heading>
      <p>
        <Link to={withFilters("/statistics", query)}>All statistics</Link>
      </p>
      <Filters records={records} />
      {data ? (
        <>
          <dl className="facts-list">
            <dt>Times played</dt>
            <dd>{data.plays}</dd>
            <dt>Last played</dt>
            <dd>{data.last_played_on ? dayWords(data.last_played_on) : "–"}</dd>
            <dt>Best score</dt>
            <dd>{data.best ?? "–"}</dd>
            <dt>Average score</dt>
            <dd>{decimal(data.average)}</dd>
          </dl>
          <People rows={data.people} />
        </>
      ) : (
        <p>Loading…</p>
      )}
      <Definitions />
    </div>
  );
}
