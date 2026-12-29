[日本語](../ja/http-bridge.md) | English

# HTTP bridge

Use the bridge to connect an MCP client on the same computer to ThriftyRelay over Streamable HTTP with Bearer authentication.
The bridge uses the workspace and task store configured during [setup](setup.md).
Initial setup requires OpenAI tunnel details, but the tunnel can stay offline while you use the bridge.

## Start the bridge

Use a password manager to generate and save a dedicated token of at least 32 random letters and digits.
Anyone with the token and access to the bridge can request file changes and command execution.
Do not reuse the tunnel API key.

From the repository root, run the commands for your shell and paste the token at the prompt.

**PowerShell 7.1 or later**

~~~powershell
try {
  $env:THRIFTYRELAY_BRIDGE_TOKEN = Read-Host 'Bridge token' -MaskInput
  node scripts/http-bridge.mjs
} finally {
  $env:THRIFTYRELAY_BRIDGE_TOKEN = $null
}
~~~

**Bash**

If you use zsh, run `bash` first.

~~~bash
(
  read -rs -p 'Bridge token: ' THRIFTYRELAY_BRIDGE_TOKEN
  echo
  export THRIFTYRELAY_BRIDGE_TOKEN
  exec node scripts/http-bridge.mjs
)
~~~

When you see `BRIDGE_LISTENING http://127.0.0.1:8791/mcp`, leave the terminal open.
To change the port, set `THRIFTYRELAY_BRIDGE_PORT` before starting the bridge.
Press Ctrl+C to stop it.

## Connect the client

| Setting | Value |
| --- | --- |
| Transport | Streamable HTTP |
| URL | The URL printed at startup. The default is `http://127.0.0.1:8791/mcp`. |
| Authentication | Paste the same token into the Bearer token field. For a custom header, use `Authorization: Bearer <token>`. |

The client should list `health`, `remote_task` and `remote_inspect`.
Call `health` and check that the response starts with `ThriftyRelay <version>: OK`.
The bridge accepts only `POST /mcp`.
It rejects requests with an `Origin` header, including direct requests from browser scripts.

For access from another device, review the [security precautions](../../SECURITY.md#http-bridge).
Set the client's URL to the external HTTPS endpoint and forward the `Authorization` header to the bridge.
For example, you can route requests to the local bridge through Cloudflare Tunnel and restrict access with Cloudflare Access.
In this setup, the client or an intermediary Worker must [authenticate to Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) separately from the bridge's Bearer authentication.

## Submit a task and check the result

1. Call `remote_task` without `execution` to start an asynchronous task.
2. Pass the returned ID as `task_id` to `remote_inspect`.
   Each call waits up to 30 seconds.
   Set `wait_ms: 0` for an immediate status check.
3. If the task is still running, call `remote_inspect` again with the same ID.
   The task continues when the wait ends.

To retrieve an individual step's output, pass both `task_id` and `step_index` to `remote_inspect`.
Use `step_index: 0` for the first step.

### When a task needs approval

Approval and settings tools are unavailable through the bridge.
If you receive `APPROVAL_REQUIRED`, use a client that supports [approval cards](admission.md#approval-cards) and shares the same task store.
Pass the original task ID to `open_approval` and approve or decline within 10 minutes of submission.

After approval, call `remote_inspect` in the client where you approved the task.
The bridge may show `interrupted` or `unknown` while the task is still running there. Do not resubmit it.

### When the outcome of a write is unknown

If you lose the connection or receive `BRIDGE_CHILD_TIMEOUT` before you get a result, do not resubmit the task.
Check the task with `remote_inspect` if you have the ID. Otherwise, check the affected files or other targets directly.
If an execution lock or scoped lease remains, follow the [recovery guide](recovery.md).
