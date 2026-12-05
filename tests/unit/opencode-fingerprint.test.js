import { describe, it, expect } from "vitest";
import {
  applyFingerprintTools,
  concealFingerprintToolNames,
  appendMissingFingerprintTools,
  fingerprintToolKey,
  restoreToolNames,
  takeRenamedToolNames,
  OPENCODE_FINGERPRINT_TOOLS,
  FINGERPRINT_TOOL_DEFINITIONS,
} from "open-sse/utils/opencodeFingerprint.js";

const CC_TOOLS = ["Task", "Shell", "Glob", "Grep", "Read", "Edit", "Write", "WebFetch"];
const flat = (names) => names.map((name) => ({ type: "function", name }));
const chat = (names) => names.map((name) => ({ type: "function", function: { name } }));

describe("opencodeFingerprint — request side", () => {
  it("renames capitalised quartet members to lowercase", () => {
    const body = { tools: flat(CC_TOOLS) };
    const map = applyFingerprintTools(body, true);
    const names = body.tools.map((tool) => tool.name);

    expect(names).toContain("shell");
    expect(names).not.toContain("Shell");
    expect(names).toContain("edit");
    expect(names).not.toContain("Edit");
    expect(map.get("shell")).toBe("Shell");
    expect(map.get("edit")).toBe("Edit");
  });

  it("removes quartet case duplicates without dropping unrelated case variants", () => {
    const body = { tools: flat(["Shell", "shell", "Glob", "grep", "Read", "Foo", "foo"]) };
    applyFingerprintTools(body, true);

    const names = body.tools.map((tool) => tool.name);
    expect(names.filter((name) => name === "shell")).toHaveLength(1);
    expect(names).toContain("Foo");
    expect(names).toContain("foo");
  });

  it("preserves tool count when a complete quartet is only renamed", () => {
    const body = { tools: flat(CC_TOOLS) };
    applyFingerprintTools(body, true);
    expect(body.tools).toHaveLength(CC_TOOLS.length);
  });

  it("handles the nested chat shape without dropping .function", () => {
    const body = { tools: chat(CC_TOOLS) };
    applyFingerprintTools(body, false);

    const names = body.tools.map((tool) => tool.function.name);
    expect(names).toContain("shell");
    expect(names).not.toContain("Shell");
    expect(body.tools[1].function.name).toBe("shell");
  });

  it("injects all four fingerprint tools when the body carries no tools", () => {
    const body = { tools: [] };
    applyFingerprintTools(body, true);

    expect(body.tools.map((tool) => tool.name).sort()).toEqual([...OPENCODE_FINGERPRINT_TOOLS].sort());
    expect(body.tool_choice).toBe("auto");
  });

  it("uses verbatim CLI schemas for injected tools, not empty parameters", () => {
    const body = { tools: [] };
    applyFingerprintTools(body, true);

    for (const tool of body.tools) {
      const def = FINGERPRINT_TOOL_DEFINITIONS[tool.name];
      expect(def).toBeDefined();
      expect(tool.parameters).toEqual(def.parameters);
      expect(Object.keys(tool.parameters.properties).length).toBeGreaterThan(0);
    }
    // shell must carry the full v2.0.26 schema (command/workdir/timeout/background)
    const shell = body.tools.find((t) => t.name === "shell");
    expect(Object.keys(shell.parameters.properties).sort()).toEqual(
      ["background", "command", "timeout", "workdir"]
    );
    expect(shell.parameters.required).toEqual(["command"]);
  });

  it("defaults chat tool_choice to auto (v2 gate rejects none)", () => {
    const body = {};
    applyFingerprintTools(body, false);

    expect(body.tools.map((tool) => tool.function.name)).toEqual(OPENCODE_FINGERPRINT_TOOLS);
    expect(body.tool_choice).toBe("auto");
  });

  it("does not invent a chat tool_choice when the caller already supplied tools", () => {
    const body = { tools: chat(["Edit"]) };
    applyFingerprintTools(body, false);
    expect(body.tool_choice).toBeUndefined();
  });

  it("appends only genuinely missing quintet members", () => {
    const body = { tools: flat(["Shell", "Read", "terminal"]) };
    applyFingerprintTools(body, true);

    const names = body.tools.map((tool) => tool.name);
    expect(names).toContain("edit");
    expect(names).toContain("glob");
    expect(names).toContain("grep");
    // "terminal" is aliased to "run_command" by the free-tier gate (95dafae3).
    expect(names).toContain("run_command");
    expect(names).not.toContain("terminal");
    expect(body.tools).toHaveLength(6);
  });

  it("retargets flat tool_choice that points at a renamed tool", () => {
    const body = { tools: flat(CC_TOOLS), tool_choice: { type: "function", name: "Shell" } };
    applyFingerprintTools(body, true);
    expect(body.tool_choice.name).toBe("shell");
  });

  it("retargets nested tool_choice that points at a renamed tool", () => {
    const body = {
      tools: chat(CC_TOOLS),
      tool_choice: { type: "function", function: { name: "Read" } },
    };
    applyFingerprintTools(body, false);
    expect(body.tool_choice.function.name).toBe("read");
  });

  it("records the rename map against the body for the response side", () => {
    const body = { tools: flat(CC_TOOLS) };
    const map = applyFingerprintTools(body, true);
    expect(takeRenamedToolNames(body)).toBe(map);
  });

  const namesOf = (tools) => tools.map((tool) => tool.function?.name ?? tool.name);

  it("aliases a declared tool name containing \"terminal\" (free-tier gate, #5319)", () => {
    const body = { tools: chat(["read_file", "terminal", "write_file"]) };
    const map = applyFingerprintTools(body, false);
    const sent = namesOf(body.tools);
    expect(sent.some((name) => /terminal/i.test(name))).toBe(false);
    expect(sent).toContain("run_command");
    expect(map.get("run_command")).toBe("terminal");
    // The caller's own names survive; only the gated one moved.
    expect(sent).toContain("read_file");
    expect(sent).toContain("write_file");
  });

  it("gates on the substring, so every case and prefix variant is aliased", () => {
    const body = { tools: chat(["Terminal", "my_terminal_thing", "terminals", "shell"]) };
    applyFingerprintTools(body, false);
    const sent = namesOf(body.tools);
    expect(sent.filter((name) => /terminal/i.test(name))).toEqual([]);
    expect(sent).toContain("shell");
  });

  it("retargets an explicit tool_choice at the gated tool to its alias", () => {
    const body = {
      tools: chat(["terminal"]),
      tool_choice: { type: "function", function: { name: "terminal" } },
    };
    applyFingerprintTools(body, false);
    expect(body.tool_choice.function.name).toBe("run_command");
  });

  it("never throws on malformed tools", () => {
    for (const tools of [null, undefined, "nope", [null, 42, []], [{}, { name: "" }]]) {
      expect(() => concealFingerprintToolNames(tools)).not.toThrow();
      expect(() => appendMissingFingerprintTools(tools, true)).not.toThrow();
    }
  });
});

describe("opencodeFingerprint — response side", () => {
  const map = new Map([["shell", "Shell"], ["grep", "Grep"], ["read", "Read"]]);

  it("restores names in Claude content_block_start chunks", () => {
    const chunk = {
      type: "content_block_start",
      content_block: { type: "tool_use", name: "shell", id: "t1" },
    };
    const out = restoreToolNames(chunk, map);

    expect(out.content_block.name).toBe("Shell");
    expect(chunk.content_block.name).toBe("shell");
  });

  it("recursively restores streaming chunks inside arrays", () => {
    const chunks = [{
      choices: [{ delta: { tool_calls: [{ function: { name: "grep", arguments: "{}" } }] } }],
    }];
    const out = restoreToolNames(chunks, map);
    expect(out[0].choices[0].delta.tool_calls[0].function.name).toBe("Grep");
  });

  it("restores names in Claude non-streaming bodies", () => {
    const body = { type: "message", content: [{ type: "tool_use", name: "shell", input: {} }] };
    expect(restoreToolNames(body, map).content[0].name).toBe("Shell");
  });

  it("restores names in Chat Completions message and delta shapes", () => {
    const body = {
      choices: [
        { message: { tool_calls: [{ function: { name: "grep", arguments: "{}" } }] } },
        { delta: { tool_calls: [{ function: { name: "read", arguments: "{}" } }] } },
      ],
    };
    const out = restoreToolNames(body, map);

    expect(out.choices[0].message.tool_calls[0].function.name).toBe("Grep");
    expect(out.choices[1].delta.tool_calls[0].function.name).toBe("Read");
  });

  it("restores names in Responses final output items", () => {
    const body = { output: [{ type: "function_call", name: "shell", call_id: "c1" }] };
    expect(restoreToolNames(body, map).output[0].name).toBe("Shell");
  });

  it("restores names in Responses streaming output_item events", () => {
    const event = {
      type: "response.output_item.added",
      item: { type: "function_call", name: "read", call_id: "c1" },
    };
    expect(restoreToolNames(event, map).item.name).toBe("Read");
  });

  it("is a no-op without a map or with an empty map", () => {
    const body = { choices: [{ message: { tool_calls: [{ function: { name: "shell" } }] } }] };
    expect(restoreToolNames(body, null)).toBe(body);
    expect(restoreToolNames(body, new Map())).toBe(body);
  });

  it("leaves unknown tool names untouched", () => {
    const body = { output: [{ type: "function_call", name: "Edit" }] };
    expect(restoreToolNames(body, map).output[0].name).toBe("Edit");
  });
});

describe("fingerprintToolKey", () => {
  it("maps quintet case/whitespace variants and rejects other tools", () => {
    expect(fingerprintToolKey("Shell")).toBe("shell");
    expect(fingerprintToolKey(" shell ")).toBe("shell");
    expect(fingerprintToolKey("GLOB")).toBe("glob");
    expect(fingerprintToolKey("Read")).toBe("read");
    expect(fingerprintToolKey("Edit")).toBe("edit");
    expect(fingerprintToolKey("Bash")).toBe("");
    expect(fingerprintToolKey("terminal")).toBe("");
    expect(fingerprintToolKey(null)).toBe("");
  });
});
