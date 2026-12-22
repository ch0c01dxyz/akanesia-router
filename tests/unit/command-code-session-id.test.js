import { describe, it, expect, vi, afterEach } from "vitest";
import { CommandCodeOmniExecutor } from "../../open-sse/executors/command-code.js";
import {
  commandCodeSessionId,
  providerConversationParams,
} from "../../open-sse/executors/command-code/sessionId.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function stubFetch() {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, opts) => {
      calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
      return new Response(JSON.stringify({ id: "x", choices: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    })
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("Command Code Provider API session header", () => {
  it("sends CommandCode-Session-Id on chat completions, stable across turns", async () => {
    const calls = stubFetch();
    const ex = new CommandCodeOmniExecutor();
    const creds = { apiKey: "k1", connectionId: "conn-1" };
    const turn1 = {
      model: "deepseek/deepseek-v4.1-flash",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
    };
    const turn2 = {
      ...turn1,
      messages: [
        ...turn1.messages,
        { role: "assistant", content: "hi" },
        { role: "user", content: "again" },
      ],
    };
    await ex.execute({ model: turn1.model, body: turn1, stream: false, credentials: creds });
    await ex.execute({ model: turn1.model, body: turn2, stream: false, credentials: creds });
    expect(calls[0].url).toContain("/provider/v1/chat/completions");
    expect(calls[0].headers["CommandCode-Session-Id"]).toMatch(UUID_RE);
    expect(calls[1].headers["CommandCode-Session-Id"]).toBe(
      calls[0].headers["CommandCode-Session-Id"]
    );
  });

  it("sends the header on the responses endpoint too", async () => {
    const calls = stubFetch();
    const ex = new CommandCodeOmniExecutor();
    await ex.execute({
      model: "gpt-6-luna",
      body: { model: "gpt-6-luna", input: "hello", instructions: "sys" },
      stream: false,
      credentials: { apiKey: "k1", connectionId: "conn-1" },
    });
    expect(calls[0].url).toContain("/provider/v1/responses");
    expect(calls[0].headers["CommandCode-Session-Id"]).toMatch(UUID_RE);
  });

  it("different conversation or tenant gets a different id; key never leaks", () => {
    const body = { messages: [{ role: "user", content: "hello" }] };
    const a = commandCodeSessionId({ body, tenantKey: "conn-1" });
    const b = commandCodeSessionId({
      body: { messages: [{ role: "user", content: "other" }] },
      tenantKey: "conn-1",
    });
    const c = commandCodeSessionId({ body, tenantKey: "conn-2" });
    expect(a).toMatch(UUID_RE);
    expect(b).not.toBe(a);
    expect(c).not.toBe(a);
  });

  it("reuses an explicit client UUID session; hashes non-UUID sessions", () => {
    const uuid = "123e4567-e89b-42d3-a456-426614174000";
    expect(
      commandCodeSessionId({ body: { prompt_cache_key: uuid }, tenantKey: "t" })
    ).toBe(uuid);
    expect(
      commandCodeSessionId({
        body: {},
        clientHeaders: { "CommandCode-Session-Id": uuid.toUpperCase() },
        tenantKey: "t",
      })
    ).toBe(uuid);
    const hashed = commandCodeSessionId({
      body: { prompt_cache_key: "my-session" },
      tenantKey: "t",
    });
    expect(hashed).toMatch(UUID_RE);
    expect(hashed).not.toContain("my-session");
  });

  it("custom connection header overrides the derived id", async () => {
    const calls = stubFetch();
    const ex = new CommandCodeOmniExecutor();
    await ex.execute({
      model: "gpt-6-luna",
      body: { messages: [{ role: "user", content: "hi" }] },
      stream: false,
      credentials: { apiKey: "k1" },
      upstreamExtraHeaders: { "CommandCode-Session-Id": "operator-set" },
    });
    expect(calls[0].headers["CommandCode-Session-Id"]).toBe("operator-set");
  });

  it("strips repeated / differently-cased own prefixes from the wire model", async () => {
    const calls = stubFetch();
    const ex = new CommandCodeOmniExecutor();
    await ex.execute({
      model: "cmd/cmd/claude-opus-5",
      body: { model: "CMD/claude-opus-5", messages: [{ role: "user", content: "hi" }] },
      stream: false,
      credentials: { apiKey: "k1" },
    });
    expect(calls[0].body.model).toBe("claude-opus-5");
  });

  it("providerConversationParams normalizes messages/system/input shapes", () => {
    expect(
      providerConversationParams({
        system: "top",
        messages: [
          { role: "system", content: "inner" },
          { role: "user", content: "hi" },
        ],
      }).system
    ).toBe("inner\n\ntop");
    const r = providerConversationParams({ instructions: "ins", input: "hi" });
    expect(r.system).toBe("ins");
    expect(r.messages).toEqual([{ role: "user", content: "hi" }]);
  });
});
