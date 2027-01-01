// Two people on "main" and on "work", their sessions kept, and an invented export on "main".
import { mkdirSync } from "node:fs";
import { request, type APIRequestContext } from "@playwright/test";

import { firstPlayer, invented } from "./export";
import { folder, passphrase, reply, state, url, workFirst, workSecond, type Server } from "./helpers";

interface Person {
  context: APIRequestContext;
  id: string;
  headers: Record<string, string>;
}

async function twoPeople(server: Server, code: string): Promise<[Person, Person]> {
  const first = await request.newContext({ baseURL: url(server) });
  const made = await reply(
    await first.post("/api/v1/setup", {
      headers: { "X-Tiebreaker-CSRF": "1" },
      data: { code, username: "first", display_name: "First", password: passphrase() },
    }),
    "setup",
  );
  const headers = { "X-Tiebreaker-CSRF": made.csrf_token as string };
  await reply(
    await first.post("/api/v1/users", {
      headers,
      data: { username: "second", display_name: "Second", password: passphrase() },
    }),
    "adding a person",
  );
  const second = await request.newContext({ baseURL: url(server) });
  const signed = await reply(
    await second.post("/api/v1/session", {
      headers: { "X-Tiebreaker-CSRF": "1" },
      data: { username: "second", password: passphrase() },
    }),
    "signing in",
  );
  return [
    { context: first, id: made.user.id, headers },
    {
      context: second,
      id: signed.user.id,
      headers: { "X-Tiebreaker-CSRF": signed.csrf_token as string },
    },
  ];
}

export default async function globalSetup(): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const [first] = await twoPeople("main", process.env.E2E_MAIN_CODE!);
  const { context, headers } = first;
  const text = JSON.stringify(invented);
  const preview = await reply(
    await context.post("/api/v1/imports/preview", { headers, data: { text } }),
    "the preview",
  );
  await reply(
    await context.post("/api/v1/imports", {
      headers,
      data: { text, digest: preview.digest, logins: { [first.id]: firstPlayer } },
    }),
    "the import",
  );
  await context.storageState({ path: state });

  const [one, two] = await twoPeople("work", process.env.E2E_WORK_CODE!);
  await one.context.storageState({ path: workFirst });
  await two.context.storageState({ path: workSecond });
}
