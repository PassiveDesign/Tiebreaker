// How the figures are counted, on every page that shows some.
export function Definitions() {
  return (
    <details className="block">
      <summary>How this is counted</summary>
      <ul>
        <li>A play marked ignored, or in the bin, counts nowhere.</li>
        <li>A play without a recorded winner counts as played, and not in a win rate.</li>
        <li>Shared wins count for each winner.</li>
        <li>
          In a co-operative game everybody wins or loses: with any winner marked, everybody won;
          with none, everybody lost. Such a play always counts in the win rate.
        </li>
        <li>
          Best and average are over every named person's score. A score of 0 counts; an empty or
          unreadable one does not. In a team each person's own score counts.
        </li>
        <li>Best is the lowest score in a game where the lowest wins.</li>
        <li>
          Nameless players, and seats nobody is named for, count in the number of players only. If
          one of them is the only winner, the named people lost.
        </li>
        <li>One person in two seats of a play has played it once, and won it if either seat won.</li>
        <li>
          Head-to-head counts the plays both sat in. Co-operative ones are left out. A shared win
          counts for both.
        </li>
        <li>
          Times played counts a play for its game, not for its expansions. Most played is ordered by
          plays, then the latest day, then the name.
        </li>
      </ul>
    </details>
  );
}
