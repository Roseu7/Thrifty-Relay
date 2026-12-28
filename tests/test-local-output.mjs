import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { runCommand } from "../src/mcp/local-process.mjs";

const originalSpawn = childProcess.spawn;
try {
  for (const code of [0, 7]) {
    childProcess.spawn = () => {
      const child = Object.assign(new EventEmitter(), { pid: 6123, stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => {
        child.emit("spawn");
        child.emit("exit", code);
        child.stdout.end("Process completed with exit code 0\nLATE_STDOUT\n");
        child.stderr.end("LATE_STDERR\n");
        child.emit("close", code, null);
      });
      return child;
    };
    syncBuiltinESMExports();
    const result = await runCommand({ command: "echo fixture", timeout_ms: 10000,
      shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh" });
    assert.equal(result.result.content[0].text, "Process completed with exit code 0\nLATE_STDOUT\nLATE_STDERR\n");
    assert.equal(result.failed, code !== 0);
    assert.equal(result.execution_unknown, false);
  }
} finally {
  childProcess.spawn = originalSpawn;
  syncBuiltinESMExports();
}
console.log("COMMAND OUTPUT CHECKS OK (late stdout/stderr, real exit status)");
