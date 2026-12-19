// Makes every process exit explain itself. Under `next dev` the parent CLI
// prints nothing when the server child dies, so without this a signal, a stray
// process.exit() or an external kill (taskkill / Stop-Process) all look the
// same: the terminal just returns to the prompt.
//
// - exit event         → logs code + received signal + process.exit() caller
// - heartbeat state    → if the next start finds a stale state file, the
//                        previous run vanished with NO exit event, i.e. it was
//                        terminated from outside (or crashed natively).
import fs from "node:fs";
import path from "node:path";

const HEARTBEAT_MS = 30 * 1000;
const MAX_LOG_BYTES = 1024 * 1024;
const CALLER_STACK_LINES = 6;
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 };
const LOG_PREFIX = "[ProcessExit]";

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export function describeExit({ code, signal, caller, uptimeSec, rssMb }) {
  const parts = [`${LOG_PREFIX} pid=${process.pid}`, `code=${code}`, `signal=${signal || "none"}`];
  if (uptimeSec !== undefined) parts.push(`uptime=${uptimeSec}s`);
  if (rssMb !== undefined) parts.push(`rss=${rssMb}MB`);
  parts.push(caller ? `caller:\n${caller}` : "caller=none (event loop drained or native exit)");
  return parts.join(" ");
}

export function readPreviousRun(stateFile, isAlive = isPidAlive) {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
  if (!state?.pid || state.pid === process.pid || isAlive(state.pid)) return null;
  return state;
}

function appendLog(logFile, line) {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) {
      fs.renameSync(logFile, `${logFile}.old`);
    }
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch (error) {
    console.error(`${LOG_PREFIX} cannot write ${logFile}: ${error.message}`);
  }
}

function captureCaller() {
  return String(new Error().stack || "").split("\n").slice(2, 2 + CALLER_STACK_LINES).join("\n");
}

function writeState(stateFile, state) {
  try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch { /* heartbeat is best effort */ }
}

function reportPreviousRun(stateFile, logFile) {
  const previous = readPreviousRun(stateFile);
  if (!previous) return;
  const line = `${LOG_PREFIX} previous run pid=${previous.pid} (started ${previous.startedAt}, last alive ${previous.lastSeenAt}) `
    + "ended WITHOUT an exit event: it was killed from outside (taskkill / Stop-Process / another tool) or crashed natively.";
  console.warn(line);
  appendLog(logFile, line);
  try { fs.unlinkSync(stateFile); } catch { /* another process may have removed it */ }
}

function watchSignals(context) {
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
    const onSignal = () => {
      context.signal ??= signal;
      // Keep default semantics: if nobody else handles this signal, terminate.
      if (process.listenerCount(signal) === 1) process.exit(SIGNAL_EXIT_CODES[signal]);
    };
    process.prependListener(signal, onSignal);
  }
}

export function installProcessExitReporter({ dataDir }) {
  if (globalThis.__processExitReporterInstalled) return;
  globalThis.__processExitReporterInstalled = true;

  const logDir = path.join(dataDir, "logs");
  let stateFiles;
  try {
    fs.mkdirSync(logDir, { recursive: true });
    stateFiles = fs.readdirSync(logDir);
  } catch (error) {
    console.error(`${LOG_PREFIX} disabled, cannot create ${logDir}: ${error.message}`);
    return;
  }
  const logFile = path.join(logDir, "process-exit.log");
  const statePrefix = `process-exit.${process.env.PORT || "default"}.`;
  const stateFile = path.join(logDir, `${statePrefix}${process.pid}.state.json`);
  for (const name of stateFiles) {
    if (name.startsWith(statePrefix) && name.endsWith(".state.json")) {
      reportPreviousRun(path.join(logDir, name), logFile);
    }
  }

  const state = { pid: process.pid, startedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
  writeState(stateFile, state);
  setInterval(() => writeState(stateFile, { ...state, lastSeenAt: new Date().toISOString() }), HEARTBEAT_MS).unref();

  const context = { signal: null, caller: null };
  watchSignals(context);
  const originalExit = process.exit;
  process.exit = function exitWithReport(code) {
    context.caller ??= captureCaller();
    return originalExit.call(process, code);
  };
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    appendLog(logFile, `${LOG_PREFIX} ${origin}: ${error?.stack || error}`);
  });
  process.on("exit", (code) => {
    const line = describeExit({
      ...context,
      code,
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
    });
    console.error(line);
    appendLog(logFile, line);
    try { fs.unlinkSync(stateFile); } catch { /* already gone */ }
  });
}
