import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The gate answers before a task exists, so a submission that can never run must not reach the
// approval card. A card would spend a window, and the strict check would then fail at start
// before the task record is written, leaving the caller with "Task not found" instead of the
// reason. This drives a registered policy without scratch roots, which is where an escape path
// used to be classified as an ordinary write outside every root.

const root = await fs.mkdtemp(path.join(os.tmpdir(), "thriftyrelay-approval-gate-"));
const tasks = path.join(root, "tasks");
const workspace = path.join(root, "workspace");
const protectedDir = path.join(workspace, "protected");
const outside = path.join(root, "outside");
const sensitiveFile = path.join(protectedDir, "id_fixture.txt");
const pattern = "review.[fixture]";
const policy = {
  generation: 1,
  kill_switch: false,
  full_access: { mode: "window", max_minutes: 30, max_concurrent: 2 },
  tunnel_ids: ["tunnel_fixture"],
  workspace_roots: [workspace],
  protected_paths: [protectedDir],
  scratch_roots: [],
};
await fs.mkdir(protectedDir, { recursive: true });
await fs.mkdir(outside);
await fs.symlink(outside, path.join(protectedDir, "linked"), process.platform === "win32" ? "junction" : "dir");
const commanderRequire = createRequire(import.meta.resolve("@wonderwhy-er/desktop-commander/package.json"));
const PizZip = commanderRequire("pizzip");
const docx = text => new PizZip()
  .file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`)
  .generate({ type: "nodebuffer" });
await Promise.all([
  fs.writeFile(path.join(protectedDir, "public.txt"), `PUBLIC_BEFORE\nREVIEW.[fixture]\nPUBLIC_AFTER\n`),
  fs.writeFile(sensitiveFile, `DUMMY_SENSITIVE_BEFORE\n${pattern}\nDUMMY_SENSITIVE_AFTER\n`),
  fs.writeFile(path.join(protectedDir, ".hidden.data"), `${pattern}\nHIDDEN_AFTER\n`),
  fs.writeFile(path.join(protectedDir, "filtered.log"), "REVIEW.[fixture]\nFILTERED_AFTER\n"),
  fs.writeFile(path.join(outside, "linked.txt"), `${pattern}\nDUMMY_LINKED_AFTER\n`),
  fs.writeFile(path.join(protectedDir, "public.docx"), docx("office fixture PUBLIC_OFFICE")),
  fs.writeFile(path.join(protectedDir, "id_fixture.docx"), docx("office fixture DUMMY_SENSITIVE_OFFICE")),
]);
await fs.writeFile(path.join(root, "policy.json"), JSON.stringify(policy));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", pathToFileURL(path.join(import.meta.dirname, "policy-isolation.mjs")).href, "index.mjs"],
  cwd: process.cwd(),
  env: { ...process.env, THRIFTYRELAY_TASK_DIR: tasks, THRIFTYRELAY_CONFIG_PATH: path.join(root, "config.json"),
    THRIFTYRELAY_TEST_POLICY_FILE: path.join(root, "policy.json") },
  stderr: "pipe",
});
transport.stderr?.on("data", chunk => process.stderr.write(chunk));
const client = new Client({ name: "approval-gate-test", version: "1" }, { capabilities: {} });
const text = result => result.content?.filter(part => part.type === "text").map(part => part.text).join("\n") || "";
const pendingCount = async () =>
  (await fs.readdir(path.join(tasks, "approval", "pending")).catch(() => [])).length;

await client.connect(transport);
try {
  const health = text(await client.callTool({ name: "health", arguments: {} }));
  assert.match(health, /enforcement=policy:standard:window-closed/, health);

  const escapes = [
    ["parent", ["..", "escape.txt"].join(path.sep)],
    ["token", "{{scratch}}" + path.sep + ".." + path.sep + "escape.txt"],
  ];
  for (const [name, target] of escapes) {
    const result = await client.callTool({ name: "remote_task", arguments: {
      scratch: true, steps: [{ kind: "write", path: target, content: "x" }],
    } });
    const body = text(result);
    assert.equal(result.isError, true, name + " was not refused: " + body);
    assert.match(body, /^SCRATCH_PATH_ESCAPE: /, name + " returned a different error: " + body);
    assert.doesNotMatch(body, /APPROVAL_REQUIRED/, name + " was held for approval: " + body);
  }
  assert.equal(await pendingCount(), 0, "an escape left a pending approval");

  const task = steps => client.callTool({ name: "remote_task", arguments: { steps } });
  const search = {
    kind: "search", path: protectedDir, pattern, literal_search: true,
    file_pattern: "*.txt", include_hidden: false, context_lines: 1,
  };
  const found = await task([search]);
  assert.equal(found.isError, undefined, text(found));
  assert.match(text(found), /public\.txt/);
  assert.match(text(found), /PUBLIC_BEFORE/);
  assert.match(text(found), /PUBLIC_AFTER/);
  assert.doesNotMatch(text(found), /id_fixture\.txt|DUMMY_SENSITIVE_|\.hidden\.data|HIDDEN_AFTER|filtered\.log|FILTERED_AFTER/);

  const noHidden = await task([{ ...search, file_pattern: undefined }]);
  assert.match(text(noHidden), /public\.txt/);
  assert.doesNotMatch(text(noHidden), /\.hidden\.data|HIDDEN_AFTER|DUMMY_LINKED_AFTER/);
  const withHidden = await task([{ ...search, file_pattern: undefined, include_hidden: true }]);
  assert.match(text(withHidden), /HIDDEN_AFTER/);
  const exactCase = await task([{ ...search, ignore_case: false }]);
  assert.match(text(exactCase), /No matches found\./);
  const names = await task([{ ...search, search_type: "files", pattern: "*.txt" }]);
  assert.match(text(names), /public\.txt/);
  assert.doesNotMatch(text(names), /id_fixture\.txt/);
  const office = await task([{ ...search, file_pattern: "*.docx", pattern: "office fixture" }]);
  assert.match(text(office), /PUBLIC_OFFICE/, text(office));
  assert.doesNotMatch(text(office), /id_fixture\.docx|DUMMY_SENSITIVE_OFFICE/);

  const pending = await task([{ kind: "read", path: sensitiveFile }, search]);
  const approvedId = pending.structuredContent?.task_id;
  assert.equal(pending.structuredContent?.approval_required, true, text(pending));
  assert.doesNotMatch(text(pending), /DUMMY_SENSITIVE_/);
  const approved = await client.callTool({ name: "approve_task", arguments: { task_id: approvedId, minutes: 5 } });
  assert.equal(approved.structuredContent?.approved, true, text(approved));
  for (const stepIndex of [0, 1]) {
    const exposed = await client.callTool({
      name: "remote_inspect", arguments: { task_id: approvedId, step_index: stepIndex, wait_ms: 10000 },
    });
    assert.match(text(exposed), /DUMMY_SENSITIVE_BEFORE/, text(exposed));
    assert.match(text(exposed), /DUMMY_SENSITIVE_AFTER/, text(exposed));
  }

  // The same submission with a path inside the task directory is a normal write outside every
  // registered root, so it must still be offered as a card rather than refused by the gate.
  const legit = await client.callTool({ name: "remote_task", arguments: {
    scratch: true, steps: [{ kind: "write", path: "note.txt", content: "x" }],
  } });
  const legitText = text(legit);
  assert.match(legitText, /APPROVAL_REQUIRED/, legitText);
  assert.equal(legit.structuredContent?.approval_required, true, legitText);
  assert.equal(await pendingCount(), 1);
  console.log("APPROVAL GATE: scratch escape refused; protected sensitive read and directory search checked before and after approval");
} finally {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
}
