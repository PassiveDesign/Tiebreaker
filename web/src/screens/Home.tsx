// Games in progress, the way to score another, a few figures and the latest plays.
import { useLoad } from "../api/load";
import type { HistoryItem, Overview, Records } from "../api/types";
import { dayWords } from "../lib/words";
import { BackupLine } from "../parts/Backups";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { games } from "../play/drafts";
import { Link } from "../router";
import { useSession } from "../session";
import { Row } from "./History";

const FIGURES = [
  ["plays", "Plays"],
  ["games", "Games"],
  ["players", "Players"],
  ["places", "Places"],
] as const;

export function Home() {
  const { user } = useSession();
  const overview = useLoad<Overview>("/overview");
  const latest = useLoad<{ items: HistoryItem[] }>("/history?limit=5");
  const records = useLoad<Records>("/records").data;
  const held = games(user.id);
  const data = overview.data;

  return (
    <div className="page">
      <Heading>Home</Heading>
      <ErrorNote message={overview.error?.message} />
      {overview.error ? (
        <div>
          <button type="button" onClick={overview.reload}>
            Try again
          </button>
        </div>
      ) : null}
      <BackupLine />
      {held.length ? (
        <section className="block">
          <h2>Games in progress</h2>
          <ul className="list">
            {held.map((game) => (
              <li key={game.id} className="check-row">
                <Link to={`/play/${game.id}`}>
                  Continue{" "}
                  {records?.games.find((item) => item.id === game.draft.game_id)?.name ?? "a game"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="actions">
        <Link to="/play">Score a game</Link>
        <Link to="/past">Record a past play</Link>
      </p>
      {data ? (
        <>
          <dl className="figures">
            {FIGURES.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{data[key]}</dd>
              </div>
            ))}
          </dl>
          {data.last_played_on ? (
            <p>Last played on {dayWords(data.last_played_on)}.</p>
          ) : (
            <p>
              No plays yet. <Link to="/import">Import from BG Stats</Link>
            </p>
          )}
        </>
      ) : null}
      {latest.data?.items.length ? (
        <section className="block">
          <h2>Latest plays</h2>
          <ul className="list" aria-label="Latest plays">
            {latest.data.items.map((item) => (
              <li key={item.id}>
                <Row item={item} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
