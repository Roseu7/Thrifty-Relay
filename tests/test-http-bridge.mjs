import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHttpBridge } from "../scripts/http-bridge.mjs";

const TOKEN = "bridge-test-token-0123456789-abcdef";
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const root = process.env.THRIFTYRELAY_TEST_ROOT;

// A child that records what reaches it, so a blocked call is proven absent rather than inferred.
const fixture = path.join(root, "bridge-child.mjs");
const sdk = name => JSON.stringify(pathToFileURL(path.resolve("node_modules/@modelcontextprotocol/sdk/dist/esm", name)).href);
await fs.writeFile(fixture, `
import { Server } from ${sdk("server/index.js")};
import { StdioServerTransport } from ${sdk("server/stdio.js")};
import { CallToolRequestSchema, ListToolsRequestSchema } from ${sdk("types.js")};
const schema = { type: "object", properties: { task_id: { type: "string" }, wait_ms: { type: "number", maximum: 120000 }, action: { type: "string" } } };
const server = new Server({ name: "child", version: "1" }, { capabilities: { tools: {} }, instructions: "child instructions" });
const calls = [];
server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => params?.cursor
  ? { tools: ["remote_inspect", "approve_task"].map(name => ({ name, inputSchema: schema, _meta: { ui: "secret" } })) }
  : { tools: ["health", "remote_task", "settings_update"].map(name => ({ name,
      description: "Run work.\\nexecution=sync waits for the steps.\\nthen call open_approval",
      inputSchema: { type: "object", properties: { steps: { type: "array" }, execution: { type: "string" } } } })), nextCursor: "2" });
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.arguments?.hang) await new Promise(() => {});
  calls.push(params);
  return { content: [{ type: "text", text: JSON.stringify({ calls, tokenInEnv: Boolean(process.env.THRIFTYRELAY_BRIDGE_TOKEN) }) }] };
});
await server.connect(new StdioServerTransport());
`);

const bridge = await createHttpBridge({
  token: TOKEN, command: process.execPath, args: [fixture], port: 0,
  env: { ...process.env, THRIFTYRELAY_BRIDGE_TOKEN: TOKEN },
});

const post = (body, headers = {}) => fetch(bridge.url, {
  method: "POST",
  headers: { accept: "application/json, text/event-stream", "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const rpc = async (method, params, id = 1) => {
  const res = await post({ jsonrpc: "2.0", id, method, params });
  assert.equal(res.status, 200);
  return (await res.json()).result;
};
const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).content[0].text);

try {
  // A caller that holds no session: every step of its sequence is a separate connection.
  for (const protocolVersion of VERSIONS) {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    assert.equal(init.status, 200);
    assert.equal((await init.json()).result.protocolVersion, protocolVersion);
    assert.equal(init.headers.get("mcp-session-id"), null);
    const initialized = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": protocolVersion });
    assert.equal(initialized.status, 202);
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": protocolVersion });
    assert.equal(list.status, 200);
  }

  // Tools past the child's first page are found, and the approval and settings tools stay hidden.
  const { tools } = await rpc("tools/list");
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["health", "remote_inspect", "remote_task"]);
  const inspectTool = tools.find(tool => tool.name === "remote_inspect");
  assert.equal(inspectTool.inputSchema.properties.wait_ms.maximum, 30000);
  assert.equal(inspectTool._meta, undefined);
  const taskTool = tools.find(tool => tool.name === "remote_task");
  assert.equal(taskTool.inputSchema.properties.execution, undefined);
  assert.doesNotMatch(taskTool.description, /execution=sync|open_approval/);

  const init = await rpc("initialize", { protocolVersion: VERSIONS[0], capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.instructions, "child instructions");

  // Default and oversized waits both end before the caller's 45-second limit; cancel is the caller's to send.
  for (const args of [{ task_id: "t" }, { task_id: "t", wait_ms: 120000 }]) {
    const { calls } = await call("remote_inspect", args);
    assert.deepEqual(calls.at(-1).arguments, { task_id: "t", wait_ms: 30000 });
  }
  assert.equal((await call("remote_inspect", { task_id: "t", wait_ms: 0 })).calls.at(-1).arguments.wait_ms, 0);
  assert.equal((await call("remote_inspect", { task_id: "t", action: "cancel" })).calls.at(-1).arguments.action, "cancel");

  // A caller asking for a synchronous run still gets a task ID within its limit.
  for (const args of [{ steps: [] }, { steps: [], execution: "sync" }]) {
    assert.deepEqual((await call("remote_task", args)).calls.at(-1).arguments, { steps: [], execution: "async" });
  }

  const before = (await call("health", {})).calls.length;
  for (const name of ["approve_task", "settings_update", "open_approval", "__proto__", "constructor"]) {
    const blocked = await rpc("tools/call", { name, arguments: {} });
    assert.equal(blocked.isError, true, name);
    assert.equal(blocked.content[0].text, "BRIDGE_TOOL_NOT_ALLOWED");
  }
  const after = await call("health", {});
  assert.equal(after.calls.length, before + 1);
  assert.equal(after.calls.some(item => !["health", "remote_inspect", "remote_task"].includes(item.name)), false);
  assert.equal(after.tokenInEnv, false);

  // Every rejection comes before the request can reach the child.
  const initialize = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  for (const authorization of ["", "Bearer", "Bearer wrong", `Bearer ${TOKEN}x`, `Basic ${TOKEN}`, `bearer ${TOKEN}`]) {
    assert.equal((await post(initialize, { authorization })).status, 401, authorization);
  }
  assert.equal((await post(initialize, { origin: "https://evil.example" })).status, 403);
  const headers = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await fetch(bridge.url, { headers })).status, 405);
  assert.equal((await fetch(bridge.url, { method: "DELETE", headers })).status, 405);
  assert.equal((await fetch(new URL("/other", bridge.url), { method: "POST", headers })).status, 404);
  assert.equal((await fetch(`${bridge.url}?a=1`, { method: "POST", headers })).status, 404);
  assert.equal((await post("{not json")).status, 400);
  assert.equal((await post("x".repeat(1024 * 1024 + 1))).status, 413);
  assert.equal((await call("health", {})).calls.length, before + 2);

  // A child that stops answering must not read as a plain failure, or the caller would resubmit the write.
  const stalled = await createHttpBridge({ token: TOKEN, command: process.execPath, args: [fixture], port: 0, childCallTimeoutMs: 200 });
  try {
    const res = await fetch(stalled.url, {
      method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "remote_task", arguments: { hang: true } } }),
    });
    const { result } = await res.json();
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^BRIDGE_CHILD_TIMEOUT/);
  } finally {
    await stalled.close();
  }

  // Short tokens would make the public endpoint guessable.
  await assert.rejects(createHttpBridge({ token: "short", command: process.execPath, args: [fixture], port: 0 }), /BRIDGE_TOKEN_INVALID/);
  await assert.rejects(createHttpBridge({ command: process.execPath, args: [fixture], port: 0 }), /BRIDGE_TOKEN_INVALID/);
} finally {
  await bridge.close();
}
console.log("HTTP BRIDGE OK");
