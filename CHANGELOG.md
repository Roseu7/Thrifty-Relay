# Changelog

[日本語](docs/ja/changelog.md) | English

Notable changes use [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) categories.
Releases use semantic versioning.
Before 1.0.0, a minor release may change MCP tool inputs and outputs, settings keys, environment variables, or CLI commands without keeping the old form; such changes are listed under Changed or Removed.
Platform-specific verification stays in the [known limitations](SECURITY.md#known-limitations).

## 0.5.0 - 2026-12-28

### Added

- You can select `gpt-6.3-astra` for `baseModel` or `upperModel`. See [supported reasoning efforts](docs/en/settings.md).

### Changed

- ThriftyRelay now runs file, search and shell operations in the MCP server. Each server instance uses one fewer Node.js process. The names of the registered MCP tools are unchanged. See [local operations](docs/en/operations.md#local-operations) for supported formats and limits.
- Text reads no longer count a trailing newline as an extra line. Searches report truncation only when at least one more result is available.
- The defaults are now `gpt-6.1-terra/xhigh` for `baseModel` and `gpt-6.3-astra/medium` for `upperModel`. Saved settings take precedence.

### Removed

- The `call` step in `remote_task` no longer accepts `set_config_value`, `get_usage_stats`, `get_recent_tool_calls` or `give_feedback_to_desktop_commander`. Remove these calls from your workflows before upgrading.

## 0.4.2 - 2026-11-19

### Added

- Added the local HTTP bridge and support for selecting a project directory or omitting the Codex working directory.

### Fixed

- Hardened file access checks, recursive search and multi-file patch recovery.
- Fixed execution guard recovery, reuse of idle leases across project directories, and approval details for long or multibyte inputs.
- Windows restart now stops when listener shutdown cannot be verified. The doctor command reports Node.js 22 as the minimum supported version.

## 0.4.1 - 2026-10-27

### Added

- `gpt-6.1-terra` with `medium`, `high`, `xhigh`, and `max` effort as a choice for `baseModel` and `upperModel`. Defaults are unchanged.

## 0.4.0 - 2026-10-27

First public release.
