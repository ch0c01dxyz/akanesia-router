import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchMock = vi.fn();
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: (...args) => fetchMock(...args),
}));

import { fetchAntigravityQuota } from "../../open-sse/services/usage/shared.js";

const DAILY = "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels";
const PROD = "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels";

describe("Antigravity quota host fallback (daily → production)", () => {
  beforeEach(() => fetchMock.mockReset());

  it("daily success: no production call", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const r = await fetchAntigravityQuota(DAILY, { method: "POST" });
    expect(r.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(DAILY);
  });

  it("daily 500: retries production host", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("err", { status: 500 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const r = await fetchAntigravityQuota(DAILY, { method: "POST" });
    expect(r.ok).toBe(true);
    expect(fetchMock.mock.calls[1][0]).toBe(PROD);
  });

  it("daily network error: retries production; 401 does not", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    expect((await fetchAntigravityQuota(DAILY, {})).ok).toBe(true);

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response("no", { status: 401 }));
    expect((await fetchAntigravityQuota(DAILY, {})).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
