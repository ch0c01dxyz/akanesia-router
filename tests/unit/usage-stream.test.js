import { expect, it, vi } from "vitest";

vi.mock("@/lib/db/index.js", async () => ({
  statsEmitter: new (await import("node:events")).EventEmitter(),
  getUsageStats: vi.fn(async () => ({ totalRequests: 1 })),
  getActiveRequests: vi.fn(async () => ({ activeRequests: [] })),
  getActiveProviders: () => [],
}));

import { getActiveRequests, getUsageStats, statsEmitter } from "@/lib/db/index.js";
import { GET } from "../../src/app/api/usage/stream/route.js";

it("shares statistics reads across subscribers and cleans up on cancellation", async () => {
  const readers = await Promise.all(Array.from({ length: 3 }, async () => (await GET()).body.getReader()));
  try {
    for (const reader of readers) {
      await reader.read(); // Activity snapshot
      await reader.read(); // Initial totals
    }
    expect(statsEmitter.listenerCount("update")).toBe(3);
    getUsageStats.mockClear();

    statsEmitter.emit("update");
    for (const reader of readers) {
      await reader.read(); // Lightweight update
      await reader.read(); // Recomputed totals
    }
    expect(getActiveRequests).toHaveBeenCalledTimes(1);
    expect(getUsageStats).toHaveBeenCalledTimes(1);
  } finally {
    await Promise.all(readers.map((reader) => reader.cancel()));
  }
  expect(statsEmitter.listenerCount("update")).toBe(0);
  expect(statsEmitter.listenerCount("activity")).toBe(0);
});
