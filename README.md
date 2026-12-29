# ![ThriftyRelay](assets/brand/bengal/banner.png)

ThriftyRelay is a local MCP server that lets ChatGPT read and edit files, run commands and delegate coding tasks to Codex on your computer.
Codex uses your ChatGPT plan's usage limits without separate API charges.

[日本語](docs/ja/README.md) | [Documentation](docs/en/README.md) | [Changelog](CHANGELOG.md)

Roseu maintains ThriftyRelay independently of OpenAI.

## How it works

ChatGPT connects through an OpenAI tunnel to `tunnel-client` on your computer.
ThriftyRelay checks each request before running it.
For Codex tasks, it checks your five-hour and weekly limits. By default, it asks for approval when either remaining allowance is at or below its threshold.
Resending the same Codex request with the same ID returns the original task.

Other MCP clients can connect over Streamable HTTP through the [local HTTP bridge](docs/en/http-bridge.md).

## Requirements

- Node.js 22 or later, npm, and Git
- A Codex CLI sign-in with a ChatGPT account
- An OpenAI tunnel ID, a tunnel API key for that tunnel, and a `tunnel-client` executable
- Linux: `secret-tool` with a Secret Service session and `ss`
- macOS: the login Keychain and `lsof`

[Setup](docs/en/setup.md) covers where to get each item and how to choose a workspace.
[Platform status](docs/en/setup.md#platform-status) shows what has been tested on each system.

## Quick start

### Install

~~~sh
git clone https://github.com/Roseu7/Thrifty-Relay.git
cd Thrifty-Relay
npm ci
npm install -g .
~~~

`npm install -g .` links the `thriftyrelay` command to this clone, so keep the clone where it is.

Run setup from the directory you want to use as your Codex workspace.

### Windows

~~~powershell
thriftyrelay setup
~~~

On an existing Windows installation, setup can stop and replace the running task, so check for running work first as described in [operations](docs/en/operations.md#update-and-restart-cautions).

### Linux and macOS

~~~sh
thriftyrelay setup
thriftyrelay start
~~~

`setup` saves the configuration. `start` runs ThriftyRelay in the background. Use `thriftyrelay stop` to stop it.

### Connect ChatGPT

Keep ThriftyRelay running, then add it to ChatGPT on the web:

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins), select the plus button, then **Add custom MCP server**.
2. Enter `ThriftyRelay` as the name.
3. Under **Connection**, select **Tunnel** and choose your tunnel, then select **No authentication**.
4. Confirm the risk warning, select **Create as a plugin**, and install the plugin.

[Setup](docs/en/setup.md#chatgpt-connection) covers each step, plan and workspace permissions, and what to check if the tunnel does not appear.

## Try it

Start a new conversation, type `@`, select `ThriftyRelay`, and ask it to call `health`.

| Response | Meaning or next step |
| --- | --- |
| Starts with `ThriftyRelay <version>: OK` | ChatGPT reached the server. |
| `codex=target-configured` | A Codex workspace is configured. |
| `codex=disabled` | Configure a Codex workspace with setup. |
| `source=changed-restart-required` | Source files changed after startup. Follow the [restart procedure](docs/en/operations.md#update-and-restart-cautions) before sending work. |

> [!WARNING]
> Without a registered [admission policy](docs/en/admission.md), Codex runs with `danger-full-access` under the account running ThriftyRelay.
> Workspace and write-scope checks govern which requests are accepted. The Codex sandbox controls filesystem access.

To check Codex execution, ask it to list the files in the workspace and describe the project.
If the outcome of a write is unknown, follow the [recovery guide](docs/en/recovery.md) before retrying.

## Documentation

| Goal | Guide |
| --- | --- |
| Install and connect | [Setup](docs/en/setup.md) |
| Start, stop, update, or uninstall | [Operations](docs/en/operations.md) |
| Choose models and quota actions | [Settings](docs/en/settings.md) |
| Submit and review Codex work | [Delegation](docs/en/orchestration.md) |
| Use global Skills | [Skills](docs/en/skills.md) |
| Configure access and write scopes | [Admission](docs/en/admission.md) |
| Investigate an unknown execution | [Recovery](docs/en/recovery.md) |
| Understand implementation and contribute | [Documentation index](docs/en/README.md) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and testing instructions.
Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT License](LICENSE).
Dependency licenses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
