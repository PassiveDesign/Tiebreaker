import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // The content policy allows no data: URLs, so fonts stay files.
  build: { assetsInlineLimit: 0 },
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node" },
});
