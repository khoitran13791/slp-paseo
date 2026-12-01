# Rev 5.17 decisions (input for the spec edit)

Date: 2026-12-01. Source: conversation with the human (Vietnamese), after the blacklist spike (docs/research/spike-2026-12-rev517-blacklist.md) and the comparison with duongvm57/paseo-slp-plugin (research_notes/compare-duongvm57.md) and the research report (reports/Bảo mật orchestrator agent code.md).

## The human's decision (verbatim, Vietnamese)
- "theo tao chỉ giữ vài lớp chặn cốt lõi, còn lại open hết, blacklist chứ ko phải whitelist"
- after being told what each block protects: "tao chấp nhận rủi ro giống bản của duongvm57."
- "ok viết spec đi"

Meaning: SLP moves from enforced containment to a trust model like duongvm57/paseo-slp-plugin: no OS sandbox, no permission deny rules. The approval gates stay, but they guard against mistakes, not against an agent that acts on purpose or is steered by injected text. The human accepts that an agent could read `~/.slp`, reach the Paseo daemon (127.0.0.1:6767 accepts unauthenticated local clients: checked 2026-12-01 with an empty HOME, `paseo ls` listed agents) and approve on the human's behalf.

## Kept (cheap, catch mistakes)
1. Spec and ship approval by the human's exact words, quote-checked by the plugin (unchanged code). The spec must state plainly that this is no longer a security boundary.
2. "Push and PR only through slp_ship" stays as a prompt rule for every role, and the plugin still refuses a `git push`, `gh pr …` or `paseo` shell request when one reaches it (Supervisor in modes that ask). Recommend GitHub branch protection on the base branch (README).
3. One git worktree per Lead / Peer-impl / reviewer, made by the plugin (correctness: agents do not step on each other).
4. The plugin's commit filter for Peer commits (excludes secret files, protected paths, outside-touch-set flags) — catches mistakes.
5. Verify after each report, cross-vendor review, watch packs, ship package, host_commit records and notices, collapsed `[SLP …]` messages, language rule, quote rules — unchanged.
6. Claude role isolation flags (`--setting-sources=` empty, `--strict-mcp-config`, Superpowers via `--plugin-dir`, CLAUDE.md via `--add-dir`) — unchanged; they are about predictability of the role, not containment.
7. `mcp.allow` — unchanged.

## Removed
1. All role sandboxes: Claude roles start with `sandbox.enabled: false` (no `providerOptions.sandbox` from SLP); the Codex reviewer runs with full access (no `sandbox_workspace_write`, approval never).
2. All `permissions.deny` rules SLP adds (state dirs, secrets, `.git/**` parts, protected paths, HOME files that run code, plugin root and binaries, loopback WebFetch).
3. Env blanking of `*_KEY/_TOKEN/_SECRET/_PASSWORD`.
4. Network allowlists: registry detection from manifests (`registries.ts`), `sandbox.registryDomains`, `sandbox.claudeAllowedDomains`, `strictAllowlist`, loopback blocks. Every agent has the network, localhost included.
5. Offline dependency flow: the Lead no longer warms the cache in `$TMPDIR`; Peers add packages online on the feature branch (`pnpm add …`). The spec's `setup` command stays optional and runs online (e.g. `pnpm install --frozen-lockfile`) in each new Peer/reviewer worktree and before the ship verify; no `--offline`/`--store-dir` requirement.
6. Verify runner sandbox: `sandbox.runner` default becomes a plain shell run in the worktree with network and localhost (dev servers and Playwright work); timeout and "verify changed tracked files" check stay.
7. `slp_host_run`, its wide host runner (`sandbox.hostRunner`, codex-host profiles) and `host_run` events: removed. The Supervisor does host work directly in its shell, by the mode the human picks.
8. Read-only command list and per-role permission decisions that exist only to keep popups away from sandbox-safe commands: Lead, Peer-impl and reviewer start in Bypass (`bypassPermissions` / Codex full access) so they never raise a request; the Supervisor keeps the human's chosen mode (popups are Claude's own). The plugin's permission hook keeps only: refuse `git push`/`gh pr`/`paseo` and `mcp__paseo__*` when a request reaches it; background roles never leave a request waiting (deny with "ask the Lead").
9. `sandbox.denyRead` config key and the default credential paths list.

## Kept but reworded
- Supervisor commits on the base branch: still recorded (`host_commit`) and listed in the ship package. In remote mode the Supervisor may push the base branch itself after the human says yes in one line (the plugin no longer blocks it from the Supervisor's own shell); feature branches still ship through slp_ship.

## Config migration
Removed keys (`sandbox.runner` stays with a new default; `sandbox.hostRunner`, `sandbox.claudeAllowedDomains`, `sandbox.registryDomains`, `sandbox.denyRead`) are ignored with one warning in the plugin log if present in `~/.slp/config.json` — not an error.

## Risks to state in §13
- Any agent, a malicious package it installs, or a web page the Lead reads can approve spec/ship, push, or exfiltrate keys. The human accepted this (quote above).
- Mitigations outside SLP: branch protection on the base branch; keep production keys out of repos SLP works on.

## Verification for the plan
- Unit tests: create transforms produce no sandbox and no deny rules; Peers/Lead get bypass; verify runs with network (bind + connect to a local port in a test); setup runs online; removed config keys warn and do not fail.
- Live check (controller via paseo CLI, deny-only for popups): a Peer adds a package online; verify of a task whose test starts a local HTTP server passes; Supervisor `git commit` on base and the host_commit notice; Codex reviewer runs with full access.
