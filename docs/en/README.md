# Documentation

Start with the [English README](../../README.md) or [Japanese README](../ja/README.md).
Use the guides below for a specific task; the reference and explanation documents carry the detailed contracts.

## Setup

| Task | Guide |
| --- | --- |
| Install on Windows, Linux, or macOS | [Setup](setup.md) |
| Connect an MCP client over Streamable HTTP | [HTTP bridge](http-bridge.md) |
| Interpret diagnostic results | [Doctor reference](setup.md#doctor-reference) |

## Operations and recovery

| Task | Guide |
| --- | --- |
| Start, stop, update, or uninstall | [Operations](operations.md) |
| Restart the live Windows MCP | [Windows MCP control](operations.md#windows-mcp-control) |
| Find configuration, records, and logs | [State and logs](operations.md#state-and-logs) |
| Investigate unknown executions | [Recovery](recovery.md) |

## Settings and security

| Task | Guide |
| --- | --- |
| Edit preferences and quota actions | [Settings](settings.md) |
| Register access policy and declare write scopes | [Admission](admission.md) |
| Report a vulnerability or review trust boundaries | [Security policy](../../SECURITY.md) |

## Architecture and delegation

| Topic | Guide |
| --- | --- |
| Terms used in these documents | [Terms](architecture.md#terms) |
| Components, lifecycle, persistence, and compatibility | [Architecture](architecture.md) |
| Global catalog, exclusions, and permissions | [Skills](skills.md) |
| Submit, wait for, review, and continue work | [Delegation](orchestration.md) |
| Setup decisions and remaining verification | [Setup and doctor design record](setup-doctor-design.md) |

## Development and distribution

- [Contributing](../../CONTRIBUTING.md): development setup, focused tests and CI, documentation expectations, and pull-request checklist.
- [Changelog](../../CHANGELOG.md): release history and the compatibility policy before 1.0.
- [Third-party notices](../../THIRD_PARTY_NOTICES.md): locked direct dependency versions and licenses, distribution review, and external binary attribution.
- [License](../../LICENSE): the source license text.
