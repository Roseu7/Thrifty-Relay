import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once, EventEmitter } from "node:events";
import path from "node:path";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { terminateProcessTree } from "../platform/index.mjs";
import { localSettings } from "./local-settings.mjs";

const sessions = new Map();
const exec = promisify(execFile);
const cap = 256 * 1024;

async function start(args, interactive, signal) {
  if (typeof args.command !== "string" || !args.command.trim()) throw new Error("Missing command");
  const [{ commandManager }, { getShellSpawnArgs, getShellEnvironment }, settings] = await Promise.all([
    import("../command-policy/command-manager.js"), import("../command-policy/shell.js"), localSettings(),
  ]);
  const shell = args.shell || settings.defaultShell;
  const check = await commandManager.checkCommand(args.command, shell);
  if (commandManager.isRefused(check)) {
    throw Object.assign(new Error("Command refused: " + (check.name ?? check.reason)), { execution_unknown: false });
  }
  const spec = getShellSpawnArgs(shell, args.command);
  signal?.throwIfAborted();
  const child = spawn(spec.executable, spec.args, {
    env: getShellEnvironment(), windowsHide: true, windowsVerbatimArguments: spec.windowsVerbatim,
    shell: spec.useShellOption, stdio: [interactive ? "pipe" : "ignore", "pipe", "pipe"],
  });
  const state = { child, output: "", closed: false, events: new EventEmitter(), cursor: 0 };
  const collect = chunk => {
    const full = state.output + chunk;
    if (full.length > cap) {
      state.cursor = Math.max(0, state.cursor - (full.length - cap));
      state.truncated = true;
    }
    state.output = full.slice(-cap);
    state.events.emit("data");
  };
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", collect);
    stream.on("error", err => { state.error = err; });
  }
  child.stdin?.on("error", err => { state.error = err; });
  child.once("error", err => { state.error = err; });
  // 'exit' can precede the last bytes on either pipe. Only 'close' completes the operation.
  state.done = new Promise(resolve => child.once("close", (code, reason) => {
    Object.assign(state, { code, reason, closed: true });
    state.events.emit("data");
    resolve();
  }));
  await once(child, "spawn");
  return state;
}

async function stop(state) {
  const child = state.child;
  if (state.closed || child.exitCode !== null || child.signalCode !== null) return;
  await terminateProcessTree(child.pid);
}

function output(state) {
  return (state.truncated ? "[... earlier output omitted ...]\n" : "") + state.output;
}

export async function runCommand(step, context = {}) {
  const timeout = AbortSignal.timeout(step.timeout_ms ?? 60000);
  const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
  let state;
  let interruption;
  let stopped;
  const cancel = () => {
    if (!state || state.closed) return;
    interruption = context.signal?.aborted ? context.reason?.() || "cancelled" : "timed_out";
    stopped = stop(state).then(() => true, () => false);
  };
  try {
    state = await start(step, false, signal);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    // Avoid starting a process inventory for every short shell command.
    let timer;
    const delay = new Promise(resolve => { timer = setTimeout(resolve, 750); });
    const aborted = new Promise(resolve => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", resolve, { once: true });
    });
    await Promise.race([state.done, aborted, delay]);
    clearTimeout(timer);
    if (!state.closed && !interruption) await context.onPid?.(state.child.pid);
    await Promise.race([state.done, aborted]);
    if (state.error) throw state.error;
  } catch (error) {
    if (state && !state.closed && !stopped) await stop(state).catch(() => {});
    if (!signal.aborted) throw Object.assign(error, { execution_unknown: !!state });
    interruption ||= timeout.aborted ? "timed_out" : context.reason?.() || "cancelled";
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  if (interruption) {
    if (await stopped) {
      let timer;
      await Promise.race([state.done, new Promise(resolve => { timer = setTimeout(resolve, 2000); })]);
      clearTimeout(timer);
    }
    const summary = interruption === "timed_out" ? "TIMEOUT" : "CANCELLED";
    return { failed: true, status: interruption, execution_unknown: !!state,
      summary: "run: " + summary + (state && !state.closed ? " (termination unconfirmed)" : ""),
      result: { content: [{ type: "text", text: state ? output(state) : "" }] } };
  }
  const code = state.code;
  return { failed: code !== 0, execution_unknown: code === null,
    summary: code === 0 ? "run: PASS" : code === null ? "run: UNCONFIRMED" : "run: FAIL(exit " + code + ")",
    result: { content: [{ type: "text", text: output(state) }] } };
}

function pidOf(value) {
  if (!Number.isSafeInteger(value) || value < 2 || value === process.pid || value === process.ppid)
    throw new Error("Invalid process ID");
  return value;
}

async function readOutput(state, args, signal) {
  const ms = Math.min(30000, Math.max(0, args.timeout_ms ?? 1000));
  const limit = AbortSignal.timeout(ms);
  const wait = signal ? AbortSignal.any([signal, limit]) : limit;
  const untilClose = args.command !== undefined || args.wait_for_prompt === false;
  while (!state.closed && !wait.aborted && (untilClose || state.cursor >= state.output.length)) {
    try { await once(state.events, "data", { signal: wait }); }
    catch (error) { if (!wait.aborted) throw error; }
  }
  signal?.throwIfAborted();
  if (state.error) throw state.error;
  const page = args.offset === undefined ? state.output.slice(state.cursor) : state.output;
  const lines = page.split("\n");
  const startLine = args.offset < 0 ? Math.max(0, lines.length + args.offset) : args.offset ?? 0;
  const take = args.length ?? lines.length;
  const text = lines.slice(startLine, startLine + take).join("\n");
  if (args.offset === undefined) state.cursor += Math.min(page.length, text.length + 1);
  return "PID " + state.child.pid + "\n" + (state.truncated ? "[output truncated]\n" : "") + text +
    (state.closed ? "\nProcess completed with exit code " + (state.code ?? state.reason) : "\nProcess running");
}

export async function processTool(name, args, signal) {
  if (name === "list_processes") {
    const win = process.platform === "win32";
    const tool = win ? path.join(process.env.SystemRoot, "System32", "tasklist.exe") : "/bin/ps";
    const { stdout } = await exec(tool, win ? ["/FO", "CSV"] : ["-eo", "pid,ppid,%cpu,rss,comm"],
      { windowsHide: true, timeout: 10000, env: getDefaultEnvironment(), signal });
    return stdout;
  }
  if (name === "list_sessions") return Array.from(sessions, ([pid, state]) =>
    "PID " + pid + (state.closed ? " completed" : " running")).join("\n") || "No sessions";
  if (name === "start_process") {
    for (const [pid, state] of sessions) if (sessions.size >= 32 && state.closed) sessions.delete(pid);
    if (sessions.size >= 32) throw new Error("Too many active sessions");
    const state = await start(args, true, signal);
    sessions.set(state.child.pid, state);
    return readOutput(state, args, signal);
  }
  const pid = pidOf(args.pid);
  if (name === "kill_process") {
    process.kill(pid, "SIGTERM");
    return "Termination requested for PID " + pid;
  }
  const state = sessions.get(pid);
  if (!state) throw new Error("Unknown process session");
  if (name === "force_terminate") {
    await stop(state);
    return "Termination requested for PID " + pid;
  }
  if (name === "interact_with_process") {
    if (state.closed || typeof args.input !== "string") throw new Error("Cannot send input");
    state.child.stdin.write(args.input + "\n");
  }
  return readOutput(state, args, signal);
}

export async function closeSessions() {
  await Promise.allSettled(Array.from(sessions.values(), stop));
}
