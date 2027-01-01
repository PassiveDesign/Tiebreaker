// @vitest-environment jsdom
// What opens for each reply of the server.
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../src/app";
import { drawing } from "./drawn";

const user = { id: "u1", username: "first", display_name: "First", is_admin: true, version: 1 };
const overview = { plays: 0, games: 0, players: 0, places: 0, last_played_on: null };

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(() => {
  page.done();
  vi.unstubAllGlobals();
});

function server(replies: Record<string, [number, unknown]>) {
  vi.stubGlobal("fetch", async (url: string) => {
    const [status, body] = replies[url] ?? [500, {}];
    return new Response(JSON.stringify(body), { status });
  });
}

const heading = () => page.box.querySelector("h1")?.textContent;
const signedOut: [number, unknown] = [401, { detail: { code: "not_signed_in", message: "x" } }];

describe("starting up", () => {
  it("asks for the first account", async () => {
    server({ "/api/v1/session": signedOut, "/api/v1/setup": [200, { needed: true }] });
    await page.draw(createElement(App));
    await vi.waitFor(() => expect(heading()).toBe("Create the first account"));
  });

  it("asks who is there", async () => {
    server({ "/api/v1/session": signedOut, "/api/v1/setup": [200, { needed: false }] });
    await page.draw(createElement(App));
    await vi.waitFor(() => expect(heading()).toBe("Sign in"));
  });

  it("opens Home for somebody signed in", async () => {
    server({
      "/api/v1/session": [200, { user, csrf_token: "t" }],
      "/api/v1/users": [200, [user]],
      "/api/health": [200, { status: "ok", version: "0.1.0" }],
      "/api/v1/overview": [200, overview],
    });
    await page.draw(createElement(App));
    await vi.waitFor(() => expect(heading()).toBe("Home"));
    expect(page.box.querySelectorAll('nav[aria-label="Pages"]').length).toBe(2);
  });

  it("says when the server did not answer, with a way to try again", async () => {
    server({});
    await page.draw(createElement(App));
    await vi.waitFor(() => expect(heading()).toBe("Tiebreaker did not answer"));
    expect(page.box.querySelector("button")?.textContent).toBe("Try again");
  });
});
