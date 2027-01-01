// Two people correct one play. The second is refused, sees both values, and chooses.
import { expect, test } from "@playwright/test";

import { heading, serverOf, unique, url, workFirst, workSecond } from "./helpers";

test.use({ baseURL: url("work"), storageState: workFirst });

for (const choice of ["Keep theirs", "Use mine"]) {
  test(`a stale change, then "${choice}"`, async ({ page, browser, viewport }) => {
    const server = serverOf(page);
    const game = await server.game(unique("Stale Game"));
    const one = await server.player(unique("Stale One"));
    const made = await server.play(game.id, [[one.id, "10"]]);
    const notes = async () => (await server.get(`/plays/${made.id}`)).play.comments;

    const other = await browser.newContext({
      baseURL: url("work"),
      storageState: workSecond,
      viewport,
    });
    const theirs = await other.newPage();
    for (const opened of [page, theirs]) {
      await opened.goto(`/plays/${made.id}/edit`);
      await expect(opened.getByLabel("Notes")).toBeVisible();
    }
    await theirs.getByLabel("Notes").fill("Theirs");
    await theirs.getByRole("button", { name: "Save" }).click();
    await heading(theirs, game.name);
    await other.close();

    await page.getByLabel("Notes").fill("Mine");
    await page.getByRole("button", { name: "Save" }).click();
    const dialog = page.getByRole("dialog", { name: "Someone else changed this first" });
    await expect(dialog).toContainText("Theirs");
    await expect(dialog).toContainText("Mine");
    expect(await notes()).toBe("Theirs");

    await dialog.getByRole("button", { name: choice }).click();
    await expect(dialog).toHaveCount(0);
    if (choice === "Keep theirs") {
      await expect(page.getByLabel("Notes")).toHaveValue("Theirs");
      expect(await notes()).toBe("Theirs");
    } else {
      await heading(page, game.name);
      expect(await notes()).toBe("Mine");
    }
  });
}
