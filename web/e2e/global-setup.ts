// Two people on "main", the first one's session kept, and an invented export imported.
import { mkdirSync } from "node:fs";
import { request, type APIResponse } from "@playwright/test";

import { firstPlayer, invented } from "./export";
import { folder, passphrase, state, url } from "./helpers";

async function reply(response: APIResponse, what: string): Promise<any> {
  if (!response.ok()) throw new Error(`${what} answered ${response.status()}`);
  return response.json();
}

export default async function globalSetup(): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const first = await request.newContext({ baseURL: url("main") });
  const made = await reply(
    await first.post("/api/v1/setup", {
      headers: { "X-Tiebreaker-CSRF": "1" },
      data: {
        code: process.env.E2E_MAIN_CODE,
        username: "first",
        display_name: "First",
        password: passphrase(),
      },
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
  const text = JSON.stringify(invented);
  const preview = await reply(
    await first.post("/api/v1/imports/preview", { headers, data: { text } }),
    "the preview",
  );
  await reply(
    await first.post("/api/v1/imports", {
      headers,
      data: { text, digest: preview.digest, logins: { [made.user.id]: firstPlayer } },
    }),
    "the import",
  );
  await first.storageState({ path: state });
  await first.dispose();
}
