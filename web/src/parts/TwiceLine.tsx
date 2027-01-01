// A line that leads to the pairs waiting for a person to choose.
import { useLoad } from "../api/load";
import type { Pair } from "../api/types";
import { Link } from "../router";

/** With `play`, only when that play is one of a pair. */
export function TwiceLine({ play }: { play?: string }) {
  const { data } = useLoad<{ pairs?: Pair[] }>("/duplicates");
  const found = data?.pairs?.some(
    (pair) => !play || pair.plays.some((side) => side.play.id === play),
  );
  return found ? (
    <p>
      <Link to="/twice">Two plays may be one game</Link>
    </p>
  ) : null;
}
