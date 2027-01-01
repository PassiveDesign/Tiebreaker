// A phone: a browser with a folder of its own, which can be closed, killed and opened again,
// with the worker allowed and a way to the server that can be taken away.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chromium,
  expect,
  firefox,
  request,
  type BrowserContext,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { menu, passphrase, reply, serverOf, url, workFirst, workSecond } from "./helpers";
import { line } from "./line";

export type Who = "first" | "second";

const stateOf = (who: Who) => (who === "first" ? workFirst : workSecond);

/** The server as somebody else sees it, apart from the browser under test. */
export async function server(who: Who = "first") {
  const context = await request.newContext({ baseURL: url("work"), storageState: stateOf(who) });
  return { ...serverOf({ request: context }), dispose: () => context.dispose() };
}

async function ownSession(who: Who) {
  const context = await request.newContext({ baseURL: url("work") });
  await reply(
    await context.post("/api/v1/session", {
      headers: { "X-Tiebreaker-CSRF": "1" },
      data: { username: who, password: passphrase() },
    }),
    "signing in",
  );
  const { cookies } = await context.storageState();
  await context.dispose();
  return cookies;
}

/**
 * `own` signs in afresh, so that ending that session touches no other test. `target` stands
 * between the phone's line and the server, when a test needs something there.
 */
export async function phone(
  info: TestInfo,
  who: Who = "first",
  options: { own?: boolean; target?: string } = {},
) {
  const folder = mkdtempSync(join(tmpdir(), "tiebreaker-phone-"));
  const cookies = options.own
    ? await ownSession(who)
    : JSON.parse(readFileSync(stateOf(who), "utf8")).cookies;
  const engine = info.project.use.browserName === "firefox" ? firefox : chromium;
  // The phone's own way to the server, which the test can take away.
  const wire = await line(options.target ?? url("work"));
  let context: BrowserContext | undefined;

  async function close(): Promise<void> {
    await context?.close();
    context = undefined;
  }

  return {
    line: wire,
    cookies,
    /** Open the browser on the same folder. */
    async start(start: { offline?: boolean } = {}): Promise<Page> {
      if (start.offline) await wire.cut();
      context = await engine.launchPersistentContext(folder, {
        baseURL: wire.url,
        viewport: info.project.use.viewport,
        hasTouch: info.project.use.hasTouch,
        serviceWorkers: "allow",
      });
      // A killed browser may not have written its cookie down yet.
      await context.addCookies(cookies);
      return context.pages()[0] ?? context.newPage();
    },
    close,
    /** As a dead battery: nothing of the browser gets to finish. */
    async kill(): Promise<void> {
      const gone = new Promise((done) => context!.once("close", done));
      execFileSync("pkill", ["-9", "-f", folder]);
      await gone;
      context = undefined;
      // The locks a browser leaves behind when it is killed.
      for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
        rmSync(join(folder, name), { force: true });
      }
      for (const name of ["lock", ".parentlock"]) rmSync(join(folder, name), { force: true });
    },
    async done(): Promise<void> {
      await close();
      await wire.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/** The copy is complete and current. */
export async function upToDate(page: Page): Promise<void> {
  await expect(page.getByText("Up to date", { exact: true })).toBeVisible({ timeout: 60_000 });
}

/** On the home page, synced, and with the worker in charge. */
export async function settled(page: Page): Promise<void> {
  await page.goto("/");
  await upToDate(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** Back to Home by its link, once what waited has arrived. */
export async function arrived(page: Page): Promise<void> {
  await menu(page, "Home").click();
  await upToDate(page);
}
