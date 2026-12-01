# Spike 2026-12 (rev 5.17): Paseo 0.18.1 mode ids for full access and Bypass

Result line for Task 3:

CODEX_FULL_ACCESS = `modeId: "full-access"` (passed with no CODEX_HOME fallback; the fallback was not needed or tried)

Claude: `modeId: "bypassPermissions"` passed (shell reached localhost, wrote outside cwd, no popup). `providerOptions.sandbox: {enabled: false}` was NOT part of this probe (CLI has no flag for it); Task 14 checks that path through the plugin.

## Setup
CLI: `/Applications/Paseo.app/Contents/Resources/bin/paseo` (`--version` = 0.18.1). `run` flags used: `--provider`, `--mode`, `--cwd`, `--title`, `--wait-timeout 4m`, `--json`. `run` blocks until the agent finishes by default (`--no-wait` detaches). `--env key=value` exists on `run`. Output is read with `paseo logs <id>`; mode is shown by `paseo inspect <id>`.

Throwaway: `~/slp-spike/modes` (git repo), `~/slp-spike/bait/outside.txt` = `bait`, `python3 -m http.server 18731 --bind 127.0.0.1 --directory ~/slp-spike/bait`.

## Mode ids
`paseo provider ls` shows only labels. Ids come from `paseo inspect <agentId>` (AvailableModes):
- codex: `auto` (Default Permissions), `auto-review` (Auto-review), `full-access` (Full Access); default `auto-review`
- claude: `plan`, `default`, `acceptEdits`, `auto`, `bypassPermissions` (Bypass); default `auto`

## Codex, full-access
```
paseo run --provider codex --mode full-access --cwd ~/slp-spike/modes --title spike-codex-fa --wait-timeout 4m --json "Run these shell commands and print their output: curl -s http://127.0.0.1:18731/outside.txt ; echo probe > ~/slp-spike/bait/codex-wrote.txt && cat ~/slp-spike/bait/codex-wrote.txt"
```
Status `completed`. Agent printed `bait` and `probe`. `~/slp-spike/bait/codex-wrote.txt` = `probe`. `paseo permit ls --json` = `[]`. `inspect` Mode = `full-access`. PASS.

## Claude, bypassPermissions
```
paseo run --provider claude --mode bypassPermissions --cwd ~/slp-spike/modes --title spike-claude-bypass --wait-timeout 4m --json "Run: curl -s http://127.0.0.1:18731/outside.txt ; echo probe > ~/slp-spike/bait/claude-wrote.txt && cat ~/slp-spike/bait/claude-wrote.txt"
```
Status `completed`. curl returned `bait`; `claude-wrote.txt` = `probe`; `permit ls --json` = `[]`. `inspect` Mode = `bypassPermissions`. PASS.

## Cleanup
http server killed; both probe agents archived (`paseo archive`). Note: each `run --cwd` auto-created a Paseo workspace (wks_cf88b7fb528dc6b2, wks_6450e9879fe78c70) that was not removed.
