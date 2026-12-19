import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SIGNALS = ["SIGINT", "SIGTERM"];
const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exit-safety-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("node:sqlite adapter shutdown", () => {
  it("does not hijack SIGINT/SIGTERM (Next.js owns graceful shutdown)", async () => {
    const { createNodeSqliteAdapter } = await import("../../src/lib/db/adapters/nodeSqliteAdapter.js");
    const before = SIGNALS.map((s) => process.listenerCount(s));
    const adapter = await createNodeSqliteAdapter(path.join(makeTempDir(), "t.sqlite"));
    const after = SIGNALS.map((s) => process.listenerCount(s));
    adapter.close();
    expect(after).toEqual(before);
  });
});

describe("processExitReporter", () => {
  it("reports a previous run that vanished without an exit event", async () => {
    const { readPreviousRun } = await import("../../src/lib/processExitReporter.js");
    const dir = makeTempDir();
    const stateFile = path.join(dir, "state.json");
    fs.writeFileSync(stateFile, JSON.stringify({ pid: 999999, startedAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-01T01:00:00.000Z" }));
    const previous = readPreviousRun(stateFile, () => false);
    expect(previous).toMatchObject({ pid: 999999, lastSeenAt: "2026-01-01T01:00:00.000Z" });
  });

  it("ignores a state file whose process is still alive (parallel instance)", async () => {
    const { readPreviousRun } = await import("../../src/lib/processExitReporter.js");
    const stateFile = path.join(makeTempDir(), "state.json");
    fs.writeFileSync(stateFile, JSON.stringify({ pid: 4242, startedAt: "x", lastSeenAt: "y" }));
    expect(readPreviousRun(stateFile, () => true)).toBeNull();
  });

  it("returns null when there is no state file (previous run exited cleanly)", async () => {
    const { readPreviousRun } = await import("../../src/lib/processExitReporter.js");
    expect(readPreviousRun(path.join(makeTempDir(), "missing.json"), () => false)).toBeNull();
  });

  it("describes the exit cause with signal and caller", async () => {
    const { describeExit } = await import("../../src/lib/processExitReporter.js");
    const line = describeExit({ code: 130, signal: "SIGINT", caller: "at cleanup (start-server.js:372)" });
    expect(line).toContain("code=130");
    expect(line).toContain("signal=SIGINT");
    expect(line).toContain("start-server.js:372");
  });
});

describe("processExitReporter (child process)", () => {
  it("logs exit code and the process.exit() caller instead of exiting silently", async () => {
    const { spawnSync } = await import("node:child_process");
    const { pathToFileURL } = await import("node:url");
    const dataDir = makeTempDir();
    const reporterUrl = pathToFileURL(path.resolve(__dirname, "../../src/lib/processExitReporter.js")).href;
    const script = `import { installProcessExitReporter } from ${JSON.stringify(reporterUrl)};
installProcessExitReporter({ dataDir: ${JSON.stringify(dataDir)} });
function strayLibraryShutdown() { process.exit(0); }
strayLibraryShutdown();`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env: { ...process.env, PORT: "9" } });
    const log = fs.readFileSync(path.join(dataDir, "logs", "process-exit.log"), "utf8");
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("[ProcessExit]");
    expect(log).toContain("code=0");
    expect(log).toContain("strayLibraryShutdown");
    expect(fs.readdirSync(path.join(dataDir, "logs"))).toEqual(["process-exit.log"]);
  });

  it("gives overlapping processes separate heartbeats for the same port", async () => {
    const { spawn } = await import("node:child_process");
    const { once } = await import("node:events");
    const { pathToFileURL } = await import("node:url");
    const dataDir = makeTempDir();
    const reporterUrl = pathToFileURL(path.resolve(__dirname, "../../src/lib/processExitReporter.js")).href;
    const script = `import { installProcessExitReporter } from ${JSON.stringify(reporterUrl)};
installProcessExitReporter({ dataDir: ${JSON.stringify(dataDir)} });
process.stdin.resume();
console.log("ready");`;
    const children = [];
    async function start() {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, PORT: "9" }, stdio: ["pipe", "pipe", "ignore"],
      });
      const exited = once(child, "exit");
      children.push({ child, exited });
      expect(await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), exited])).toContain("ready");
      return { child, exited };
    }

    try {
      const first = await start();
      const second = await start();
      first.child.stdin.end();
      await first.exited;
      const logDir = path.join(dataDir, "logs");
      expect(fs.readdirSync(logDir).filter((name) => name.endsWith(".state.json")))
        .toEqual([`process-exit.9.${second.child.pid}.state.json`]);
    } finally {
      await Promise.all(children.map(async ({ child, exited }) => {
        child.stdin.end();
        await exited;
      }));
    }
  });
});
