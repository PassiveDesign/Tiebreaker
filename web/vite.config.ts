import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Write `sw.js` with the list of everything built, and a name that changes with it. */
function serviceWorker(): Plugin {
  let root = "";
  let out = "";
  return {
    name: "service-worker",
    apply: "build",
    configResolved(config) {
      root = config.root;
      out = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(out, join(entry.parentPath, entry.name)).split(sep).join("/"))
        .filter((name) => name !== "sw.js")
        .sort();
      const hash = createHash("sha256");
      for (const name of files) hash.update(`${name}\n`).update(readFileSync(join(out, name)));
      const addresses = files.map((name) => (name === "index.html" ? "/" : `/${name}`));
      let worker = readFileSync(join(root, "worker/sw.js"), "utf8");
      for (const [mark, value] of [
        ['"__VERSION__"', JSON.stringify(hash.digest("hex").slice(0, 16))],
        ["__FILES__;", `${JSON.stringify(addresses)};`],
      ] as const) {
        if (!worker.includes(mark)) this.error(`worker/sw.js has no ${mark}`);
        worker = worker.replace(mark, () => value);
      }
      writeFileSync(join(out, "sw.js"), worker);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // The content policy allows no data: URLs, so fonts stay files.
  build: { assetsInlineLimit: 0 },
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node" },
});
