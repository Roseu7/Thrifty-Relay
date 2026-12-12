import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { TerminalManager } from "@wonderwhy-er/desktop-commander/dist/terminal-manager.js";

const originalSpawn = childProcess.spawn;
let spawned;
try {
  childProcess.spawn = () => {
    const child = new EventEmitter();
    child.pid = 6123;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    spawned.resolve(child);
    return child;
  };
  syncBuiltinESMExports();
  for (const code of [0, 7]) {
    const manager = new TerminalManager();
    spawned = Promise.withResolvers();
    const pending = manager.executeCommand("fixture", 100, process.platform === "win32" ? "cmd.exe" : "sh");
    const child = await spawned.promise;
    // Node may deliver the final pipe data after 'exit', but always before 'close'.
    child.emit("exit", code);
    child.stdout.write(Buffer.from("LATE_STDOUT\n"));
    child.stderr.write(Buffer.from("LATE_STDERR\n"));
    child.emit("close", code);
    const result = await pending;
    assert.equal(result.output, "LATE_STDOUT\nLATE_STDERR\n");
    const stored = manager.readOutputPaginated(child.pid);
    assert.equal(stored.isComplete, true);
    assert.equal(stored.exitCode, code);
    assert.deepEqual(stored.lines, ["LATE_STDOUT", "LATE_STDERR"]);
  }
} finally {
  childProcess.spawn = originalSpawn;
  syncBuiltinESMExports();
}
console.log("COMMAND OUTPUT CHECKS OK (stdout/stderr after exit, success and failure)");
