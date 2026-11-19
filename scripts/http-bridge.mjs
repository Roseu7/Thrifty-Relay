#!/usr/bin/env node
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const TOKEN_ENV = "THRIFTYRELAY_BRIDGE_TOKEN";
const DEFAULT_PORT = 8791;
const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_WAIT_MS = 30000;
// Callers give up after 45 seconds without retrying, so answer with an error first.
const CHILD_CALL_TIMEOUT_MS = 40000;

// Approval and settings tools stay hidden: a caller that could reach them could approve its own work.
const TOOLS = {
  health: { args: () => ({}) },
  remote_task: {
    // A synchronous step can outlive the caller's limit, leaving a write it cannot see the result of.
    args: args => ({ ...args, execution: "async" }),
    tool: tool => {
      const { execution, ...properties } = tool.inputSchema.properties;
      return {
        ...tool,
        description: tool.description.split("\n").filter(line => !/execution=sync|open_approval/.test(line)).join("\n") +
          "\nThis endpoint always runs asynchronously: it returns a task ID, then call remote_inspect with that ID for the result.",
        inputSchema: { ...tool.inputSchema, properties },
      };
    },
  },
  remote_inspect: {
    args: ({ wait_ms, ...args }) => ({
      ...args,
      wait_ms: Math.min(Number.isFinite(wait_ms) ? wait_ms : MAX_WAIT_MS, MAX_WAIT_MS),
    }),
    tool: tool => ({
      ...tool,
      description: `Wait for a task. Waits up to ${MAX_WAIT_MS / 1000}s and returns immediately on completion. ` +
        "If still running, call again with the same ID. wait_ms=0 is an immediate snapshot. step_index retrieves specific stored output. " +
        "action=cancel requests task cancellation; ending a wait never cancels the task. Never resubmit unknown writes.",
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...tool.inputSchema.properties,
          wait_ms: { ...tool.inputSchema.properties.wait_ms, maximum: MAX_WAIT_MS, default: MAX_WAIT_MS },
        },
      },
    }),
  },
};

function digest(value) {
  return crypto.createHash("sha256").update(value).digest();
}

function authorized(header, tokenDigest) {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  return Boolean(match) && crypto.timingSafeEqual(digest(match[1]), tokenDigest);
}

function reject(res, status, message, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("BODY_TOO_LARGE"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("BODY_INVALID_JSON"), { status: 400 });
  }
}

async function listChildTools(client) {
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools(cursor ? { cursor } : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

function createMcpServer(client, childCallTimeoutMs) {
  const server = new Server(
    { name: "thriftyrelay-bridge", version: "1.0.0" },
    { capabilities: { tools: {} }, instructions: client.getInstructions() },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: (await listChildTools(client))
      .filter(tool => Object.hasOwn(TOOLS, tool.name))
      .map(({ name, title, description, inputSchema, annotations }) => {
        const tool = { name, title, description, inputSchema, annotations };
        return TOOLS[name].tool?.(tool) ?? tool;
      }),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    if (!Object.hasOwn(TOOLS, params.name)) {
      return { isError: true, content: [{ type: "text", text: "BRIDGE_TOOL_NOT_ALLOWED" }] };
    }
    try {
      return await client.callTool(
        { name: params.name, arguments: TOOLS[params.name].args(params.arguments ?? {}) },
        undefined,
        { signal: extra.signal, timeout: childCallTimeoutMs },
      );
    } catch (error) {
      if (error?.code !== ErrorCode.RequestTimeout) throw error;
      // The child may have started the work, so a caller that resubmits could run it twice.
      return { isError: true, content: [{ type: "text", text: "BRIDGE_CHILD_TIMEOUT: outcome unknown; do not resubmit writes." }] };
    }
  });
  return server;
}

export async function createHttpBridge({
  token, command, args, env = process.env, port = DEFAULT_PORT, childCallTimeoutMs = CHILD_CALL_TIMEOUT_MS, onChildClose,
}) {
  if (typeof token !== "string" || token.length < MIN_TOKEN_LENGTH) throw new Error("BRIDGE_TOKEN_INVALID");
  const tokenDigest = digest(token);
  const childEnv = { ...env };
  delete childEnv[TOKEN_ENV];

  // One long-lived child, because completion notices for a task reach waiters only inside its process.
  const client = new Client({ name: "thriftyrelay-bridge", version: "1.0.0" });
  const childTransport = new StdioClientTransport({ command, args, env: childEnv, stderr: "inherit" });
  let closing = false;
  await client.connect(childTransport);
  client.onclose = () => { if (!closing) onChildClose?.(); };

  const httpServer = http.createServer(async (req, res) => {
    try {
      // Browsers always send Origin and this endpoint has no browser clients.
      if (req.headers.origin) return reject(res, 403, "BRIDGE_ORIGIN_FORBIDDEN");
      if (!authorized(req.headers.authorization, tokenDigest)) {
        return reject(res, 401, "BRIDGE_UNAUTHORIZED", { "www-authenticate": "Bearer" });
      }
      if (req.url !== "/mcp") return reject(res, 404, "BRIDGE_NOT_FOUND");
      if (req.method !== "POST") return reject(res, 405, "BRIDGE_METHOD_NOT_ALLOWED", { allow: "POST" });
      const body = await readJson(req);
      const server = createMcpServer(client, childCallTimeoutMs);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.once("close", () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (res.headersSent) res.destroy();
      else reject(res, error.status ?? 500, error.status ? error.message : "BRIDGE_INTERNAL_ERROR");
    }
  });
  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${httpServer.address().port}/mcp`,
    async close() {
      closing = true;
      await new Promise(resolve => { httpServer.close(resolve); httpServer.closeAllConnections(); });
      await client.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const bridge = await createHttpBridge({
      token: process.env[TOKEN_ENV],
      command: process.execPath,
      args: [path.join(import.meta.dirname, "sanitized-mcp.mjs")],
      port: process.env.THRIFTYRELAY_BRIDGE_PORT === undefined ? DEFAULT_PORT : Number(process.env.THRIFTYRELAY_BRIDGE_PORT),
      // A dead child would strand every caller, so exit for the service manager to see it.
      onChildClose: () => { process.stderr.write("BRIDGE_CHILD_EXITED\n"); process.exit(1); },
    });
    process.stderr.write(`BRIDGE_LISTENING ${bridge.url}\n`);
    const stop = () => bridge.close().finally(() => process.exit(0));
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    process.stderr.write(`${/^BRIDGE_[A-Z_]+$/.test(error.message) ? error.message : `BRIDGE_START_FAILED: ${error.code ?? "UNKNOWN"}`}\n`);
    process.exitCode = 1;
  }
}
