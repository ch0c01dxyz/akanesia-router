import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

// Kilo membaca daftar provider dari ~/.config/kilo/kilo.jsonc; entri
// auth.json type "api-key" lama tidak di-decode Kilo (Omni 434fb33ea5).
const { POST, DELETE } = await import("@/app/api/cli-tools/kilo-settings/route.js");

let home;
let prevHome;

function req(body) {
  return new Request("http://localhost/api/cli-tools/kilo-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const configPath = () => path.join(home, ".config", "kilo", "kilo.jsonc");
const authPath = () => path.join(home, ".local", "share", "kilo", "auth.json");

beforeEach(async () => {
  prevHome = process.env.HOME;
  home = await fs.mkdtemp(path.join(os.tmpdir(), "kilo-home-"));
  process.env.HOME = home;
});

afterEach(async () => {
  process.env.HOME = prevHome;
  await fs.rm(home, { recursive: true, force: true });
});

describe("kilo-settings menulis provider ke kilo.jsonc", () => {
  it("POST menulis provider 9router + kredensial type api, mempertahankan key lain", async () => {
    await fs.mkdir(path.dirname(configPath()), { recursive: true });
    await fs.writeFile(configPath(), JSON.stringify({ theme: "dark", provider: { lain: { npm: "x" } } }));

    const res = await POST(req({ baseUrl: "http://127.0.0.1:20127", apiKey: "sk-test", model: "cc/model-a" }));
    expect(res.status).toBe(200);

    const config = JSON.parse(await fs.readFile(configPath(), "utf-8"));
    expect(config.theme).toBe("dark");
    expect(config.provider.lain).toEqual({ npm: "x" });
    expect(config.provider["9router"].npm).toBe("@ai-sdk/openai-compatible");
    expect(config.provider["9router"].options.baseURL).toBe("http://127.0.0.1:20127/v1");
    expect(config.provider["9router"].models["cc/model-a"]).toEqual({ name: "cc/model-a" });

    const auth = JSON.parse(await fs.readFile(authPath(), "utf-8"));
    expect(auth["9router"]).toEqual({ type: "api", key: "sk-test" });
    expect(auth["openai-compatible"]).toBeUndefined();
  });

  it("POST menolak 409 dan tidak menimpa kilo.jsonc tak ter-parse", async () => {
    await fs.mkdir(path.dirname(configPath()), { recursive: true });
    const original = '{ // komentar user\n  "provider": {}\n}';
    await fs.writeFile(configPath(), original);

    const res = await POST(req({ baseUrl: "http://127.0.0.1:20127", apiKey: "sk-test", model: "m" }));
    expect(res.status).toBe(409);
    expect(await fs.readFile(configPath(), "utf-8")).toBe(original);
    await expect(fs.access(authPath())).rejects.toThrow();
  });

  it("DELETE mencabut provider dari kilo.jsonc dan auth.json", async () => {
    await POST(req({ baseUrl: "http://127.0.0.1:20127", apiKey: "sk-test", model: "m" }));
    const res = await DELETE();
    expect(res.status).toBe(200);
    const config = JSON.parse(await fs.readFile(configPath(), "utf-8"));
    expect(config.provider["9router"]).toBeUndefined();
    const auth = JSON.parse(await fs.readFile(authPath(), "utf-8"));
    expect(auth["9router"]).toBeUndefined();
  });
});
