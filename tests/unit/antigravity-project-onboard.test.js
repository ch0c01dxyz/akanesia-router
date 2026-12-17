import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getProjectIdForConnection,
  invalidateProjectId,
} from "../../open-sse/services/projectId.js";

// Akun yang belum pernah masuk IDE Antigravity tidak punya project Cloud Code:
// loadCodeAssist menolak/kosong, dan onboardUser yang membuatkan project-nya.
// Port upstream 1b08e9ad: onboarding jalan walau loadCodeAssist gagal, body
// memakai tier_id, dan kegagalan discovery di-backoff 5 menit per koneksi.

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

describe("Antigravity project discovery onboarding", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.ONBOARD_MAX_ATTEMPTS = "1";
    process.env.ONBOARD_RETRY_DELAY_MS = "1";
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.ONBOARD_MAX_ATTEMPTS;
    delete process.env.ONBOARD_RETRY_DELAY_MS;
  });

  it("onboards when loadCodeAssist is refused and reads the project from the operation", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("loadCodeAssist")) return jsonRes({ error: "forbidden" }, 403);
      return jsonRes({ done: true, response: { cloudaicompanionProject: { id: "proj-onboarded" } } });
    });

    const projectId = await getProjectIdForConnection("conn-onboard-ok", "token", "antigravity");

    expect(projectId).toBe("proj-onboarded");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const onboardBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(onboardBody.tier_id).toBe("legacy-tier");
    expect(onboardBody.tierId).toBeUndefined();
  });

  it("backs off after a failed discovery instead of polling again on the next request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("loadCodeAssist")) {
        return jsonRes({ allowedTiers: [{ id: "free-tier", isDefault: true }] });
      }
      return jsonRes({ done: true, response: {} });
    });

    expect(await getProjectIdForConnection("conn-onboard-fail", "token", "antigravity")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Tier dari allowedTiers diteruskan sebagai tier_id.
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).tier_id).toBe("free-tier");

    // Request berikutnya langsung null tanpa fetch baru (backoff).
    expect(await getProjectIdForConnection("conn-onboard-fail", "token", "antigravity")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Invalidasi eksplisit membersihkan backoff.
    invalidateProjectId("conn-onboard-fail");
    expect(await getProjectIdForConnection("conn-onboard-fail", "token", "antigravity")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
