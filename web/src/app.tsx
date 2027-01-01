import { Fragment, type ReactNode } from "react";

import { EmptyPage } from "./parts/EmptyPage";
import { SyncBanner } from "./parts/SyncBanner";
import { ToastProvider } from "./parts/Toast";
import { Link, match, useRoute } from "./router";
import { Bin } from "./screens/Bin";
import { EditPlay } from "./screens/EditPlay";
import { EditSheet } from "./screens/EditSheet";
import { GameStatistics } from "./screens/GameStatistics";
import { HeadToHead } from "./screens/HeadToHead";
import { History } from "./screens/History";
import { Home } from "./screens/Home";
import { Import } from "./screens/Import";
import { PastPlay } from "./screens/PastPlay";
import { PersonStatistics } from "./screens/PersonStatistics";
import { Play } from "./screens/Play";
import { Records } from "./screens/Records";
import { Score } from "./screens/Score";
import { Statistics } from "./screens/Statistics";
import { Twice } from "./screens/Twice";
import { PlayPage } from "./screens/PlayPage";
import { Settings } from "./screens/Settings";
import { Sheets } from "./screens/Sheets";
import { Setup } from "./screens/Setup";
import { SignIn } from "./screens/SignIn";
import { Waiting } from "./screens/Waiting";
import { SessionGate, type Gate } from "./session";

/** Each tab, with the addresses under it. */
const PAGES: readonly [to: string, label: string, under: readonly string[]][] = [
  ["/", "Home", []],
  ["/play", "Play", ["/past"]],
  ["/history", "History", ["/plays", "/bin", "/twice"]],
  ["/statistics", "Statistics", ["/statistics"]],
  ["/settings", "Settings", ["/import", "/records", "/waiting", "/games", "/sheets"]],
];

export function tabOf(path: string): string | undefined {
  return PAGES.find(
    ([to, , under]) =>
      path === to || under.some((start) => path === start || path.startsWith(`${start}/`)),
  )?.[0];
}

function Links({ path }: { path: string }) {
  const current = tabOf(path);
  return PAGES.map(([to, label]) => (
    <Link key={to} to={to} aria-current={current === to ? "page" : undefined}>
      {label}
    </Link>
  ));
}

/** The three rows of the page: top bar, the view and the bottom tabs. */
export function Frame({
  path,
  banner,
  children,
}: {
  path?: string;
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="top">
        <span className="logo">
          Tie<span>breaker</span>
        </span>
        {path === undefined ? null : (
          <nav className="top-links" aria-label="Pages">
            <Links path={path} />
          </nav>
        )}
      </header>
      <main>
        {banner}
        {children}
      </main>
      {path === undefined ? null : (
        <nav className="bottom-tabs" aria-label="Pages">
          <Links path={path} />
        </nav>
      )}
    </>
  );
}

type Screen = (found: Record<string, string>) => ReactNode;

const SCREENS: readonly [string, Screen][] = [
  ["/", () => <Home />],
  ["/play", () => <Play />],
  ["/play/:id", ({ id }) => <Score id={id!} />],
  ["/past", () => <PastPlay />],
  ["/history", () => <History />],
  ["/plays/:id", ({ id }) => <PlayPage id={id!} />],
  ["/plays/:id/edit", ({ id }) => <EditPlay id={id!} />],
  ["/bin", () => <Bin />],
  ["/statistics", () => <Statistics />],
  ["/statistics/games/:id", ({ id }) => <GameStatistics id={id!} />],
  ["/statistics/people/:id", ({ id }) => <PersonStatistics id={id!} />],
  ["/statistics/head-to-head", () => <HeadToHead />],
  ["/settings", () => <Settings />],
  ["/import", () => <Import />],
  ["/records", () => <Records />],
  ["/waiting", () => <Waiting />],
  ["/twice", () => <Twice />],
  ["/games/:id/sheets", ({ id }) => <Sheets game={id!} />],
  ["/sheets/new", () => <EditSheet id={null} />],
  ["/sheets/:id/edit", ({ id }) => <EditSheet id={id!} />],
];

function screen(path: string): ReactNode {
  for (const [pattern, draw] of SCREENS) {
    const found = match(pattern, path);
    if (found) return draw(found);
  }
  return (
    <EmptyPage title="There is nothing here">
      <Link to="/">Go to the home page</Link>
    </EmptyPage>
  );
}

export function SignedOut({ gate }: { gate: Gate }) {
  const { state } = gate;
  return (
    <Frame>
      {state.at === "loading" ? <EmptyPage title="Loading…" /> : null}
      {state.at === "failed" ? (
        <EmptyPage title="Tiebreaker did not answer">
          <p>{state.message}</p>
          <div>
            <button type="button" onClick={gate.retry}>
              Try again
            </button>
          </div>
        </EmptyPage>
      ) : null}
      {state.at === "setup" ? <Setup gate={gate} /> : null}
      {state.at === "signed-out" ? <SignIn gate={gate} /> : null}
    </Frame>
  );
}

function Pages() {
  const { path } = useRoute();
  return (
    <Frame path={path} banner={<SyncBanner />}>
      {/* Another page is always mounted anew, so that its heading can take the focus. */}
      <Fragment key={path}>{screen(path)}</Fragment>
    </Frame>
  );
}

export function App() {
  return (
    <ToastProvider>
      <SessionGate signedOutView={(gate) => <SignedOut gate={gate} />}>
        <Pages />
      </SessionGate>
    </ToastProvider>
  );
}
