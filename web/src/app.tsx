import { Fragment, type ReactNode } from "react";

import { EmptyPage } from "./parts/EmptyPage";
import { Link, useRoute } from "./router";
import { Home } from "./screens/Home";
import { Settings } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { SignIn } from "./screens/SignIn";
import { SessionGate, type Gate } from "./session";

const PAGES = [
  ["/", "Home"],
  ["/settings", "Settings"],
] as const;

function Links({ path }: { path: string }) {
  return PAGES.map(([to, label]) => (
    <Link key={to} to={to} aria-current={path === to ? "page" : undefined}>
      {label}
    </Link>
  ));
}

/** The three rows of the page: top bar, the view and the bottom tabs. */
export function Frame({ path, children }: { path?: string; children: ReactNode }) {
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
      <main>{children}</main>
      {path === undefined ? null : (
        <nav className="bottom-tabs" aria-label="Pages">
          <Links path={path} />
        </nav>
      )}
    </>
  );
}

function screen(path: string): ReactNode {
  if (path === "/") return <Home />;
  if (path === "/settings") return <Settings />;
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
    <Frame path={path}>
      {/* Another page is always mounted anew, so that its heading can take the focus. */}
      <Fragment key={path}>{screen(path)}</Fragment>
    </Frame>
  );
}

export function App() {
  return (
    <SessionGate signedOutView={(gate) => <SignedOut gate={gate} />}>
      <Pages />
    </SessionGate>
  );
}
