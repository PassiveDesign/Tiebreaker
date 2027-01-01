// Games in progress, the way to score another, a few figures and the latest plays.
import { useLoad } from "../api/load";
import { useLink } from "../local/link";
import { useSync, type Status } from "../local/sync";
import type { HistoryItem, Overview, Records } from "../api/types";
import { dayWords } from "../lib/words";
import { BackupLine } from "../parts/Backups";
import { ErrorNote } from "../parts/ErrorNote";
import { ServerLink } from "../parts/ServerButton";
import { TwiceLine } from "../parts/TwiceLine";
import { Heading } from "../parts/Heading";
import { useGames } from "../play/drafts";
import { Link } from "../router";
import { useSession } from "../session";
import { Row } from "./History";

const FIGURES = [
  ["plays", "Plays"],
  ["games", "Games"],
  ["players", "Players"],
  ["places", "Places"],
] as const;

/** Where the phone stands with the server, in a few words. */
export function syncWords(status: Status, online: boolean): string {
  if (status.progress || status.busy) return "Copying…";
  if (status.waiting) return `${status.waiting} waiting to upload`;
  return status.upToDate && online ? "Up to date" : "";
}

export function Home() {
  const { user } = useSession();
  const overview = useLoad<Overview>("/overview");
  const latest = useLoad<{ items: HistoryItem[] }>("/history?limit=5");
  const records = useLoad<Records>("/records").data;
  const held = useGames(user.id)?.games ?? [];
  const data = overview.data;
  const words = syncWords(useSync(), useLink().state === "online");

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
      <TwiceLine />
      {words ? (
        <p>
          <Link to="/waiting">{words}</Link>
        </p>
      ) : null}
      {held.length ? (
        <section className="block">
          <h2>Games in progress</h2>
          <ul className="list">
            {held.map((game) => (
              <li key={game.id} className="check-row">
                <Link to={game.past ? `/past?game=${game.id}` : `/play/${game.id}`}>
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
              No plays yet. <ServerLink to="/import">Import from BG Stats</ServerLink>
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
