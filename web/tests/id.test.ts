import { describe, expect, it } from "vitest";

import { newId } from "../src/lib/id";

describe("ids", () => {
  it("are version 4 uuids and do not repeat", () => {
    const made = new Set(Array.from({ length: 100 }, newId));
    expect(made.size).toBe(100);
    for (const id of made) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
