import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** No rule is switched off. Serious and critical findings fail; lesser ones are printed. */
export async function check(page: Page, where: string): Promise<string[]> {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const found = violations.map(
    (v) =>
      `${where}: ${v.impact} ${v.id} on ${v.nodes.map((node) => node.target.join(" ")).join(", ")}`,
  );
  for (const line of found) console.log(`AXE ${line}`);
  return found.filter((line) => /: (serious|critical) /.test(line));
}

/** One heading, a name for the tab, and nothing sideways on a narrow screen or in large text. */
export async function shape(page: Page, where: string): Promise<string[]> {
  const faults: string[] = [];
  const headings = await page.getByRole("heading", { level: 1 }).count();
  if (headings !== 1) faults.push(`${where}: ${headings} h1 headings`);
  const title = await page.title();
  if (!title.endsWith("Tiebreaker")) faults.push(`${where}: the page is titled ${title}`);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: size.height });
  for (const text of ["100%", "200%"]) {
    const wider = await page.evaluate((text) => {
      document.documentElement.style.fontSize = text;
      const main = document.querySelector("main")!;
      return Math.max(
        main.scrollWidth - main.clientWidth,
        document.documentElement.scrollWidth - window.innerWidth,
      );
    }, text);
    if (wider > 0) faults.push(`${where}: ${wider} px sideways at 320 px, text at ${text}`);
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  return faults;
}
