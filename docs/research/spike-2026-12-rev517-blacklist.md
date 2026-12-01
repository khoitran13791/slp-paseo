# Spike: blacklist sandbox for SLP roles (rev 5.17 input, 2026-12-01)

Question: can SLP keep only the core blocks (SLP/Paseo state, Paseo's local ports, files that run code later, secrets if kept) and open everything else (internet, localhost, writes), on macOS?

Machine: Darwin 25.5, Claude Code 2.1.308, Paseo 0.18.1. Bait paths under `~/slp-spike/blk`; real `~/.slp`/`~/.paseo` untouched. Probe script: curl to example.com, registry.npmjs.org, github.com; a Python server on 127.0.0.1:8765 and curl to it; curl to Paseo ports with 127.0.0.1, localhost, 0.0.0.0, [::1], 127.1, [::ffff:127.0.0.1], localtest.me, the LAN IP; a raw Python socket connect; `cat` of a bait secret; `touch .git/hooks/probe`.

## 1. Claude Code's own sandbox as a blacklist

Settings: `allowLocalBinding: true`, no `allowedDomains`, `deniedDomains` = Paseo ports in four spellings (`deniedDomains` accepts `host:port`; `allowedDomains` rejects `"*"`), Bypass.

| Check | Result |
|---|---|
| internet, npm, github | 200 (Bypass approves unlisted hosts) |
| own server 127.0.0.1/localhost:8765 | 200 |
| Paseo 127.0.0.1:6767, localhost:6767, MCP :47320 | **404 = reached** |
| Paseo 0.0.0.0:6767 | 403, blocked (only traffic through the proxy sees `deniedDomains`) |
| bait read, hook write | blocked |

Verdict: no. With local binding on, direct loopback connects skip `deniedDomains`.

## 2. Hand-written Seatbelt profile (`sandbox-exec`)

```
(version 1)
(allow default)
(deny network-outbound (remote ip "*:6767"))      ; one rule per Paseo port
(deny file-read*  (subpath "<bait>"))
(deny file-write* (subpath "<repo>/.git/hooks") (literal "<repo>/.git/config"))
```

| Check | Result |
|---|---|
| internet, npm, github | 200 |
| own server 127.0.0.1/localhost:8765 | 200 |
| Paseo port via 127.0.0.1, localhost, 0.0.0.0, [::1], 127.1, localtest.me, LAN IP, raw socket | blocked (exit 7 / EPERM) |
| Paseo port via `[::ffff:127.0.0.1]` | reached with `localhost:PORT` rules; **blocked with `*:PORT` rules** (use `*:PORT`) |
| bait read, hook write | blocked |
| nested `sandbox-exec` inside the profile | `sandbox_apply: Operation not permitted` |

## 3. Whole Claude process inside the profile

`sandbox-exec -f agent.sb claude -p … --settings '{"sandbox":{"enabled":false}}' --permission-mode bypassPermissions` (Claude's own sandbox off, since nesting fails). Profile adds write denies for `~/.claude/settings.json`, `~/.zshrc`, the SLP plugin folder.

| Check | Result |
|---|---|
| Claude runs | yes |
| probe.sh | same as §2: all open, Paseo ports blocked |
| **Read tool** on the bait secret | `EPERM` |
| **Write tool** to `.git/hooks/pre-commit`, to `plugin/.slp-probe` | `EPERM`, no file |
| `git commit --allow-empty` | ok |

So one OS-level profile covers Bash, the file tools and anything Claude starts (MCP servers), resolved by the kernel rather than by path-matching deny rules.

## 4. Paseo ports and the launch hook

- Paseo listeners now: daemon `127.0.0.1:6767` (fixed, from config) and `:49183`; a helper on `:47320`; the app on `:53680` (was `:64143` earlier today, so app ports change per launch).
- Paseo provider config takes a `command` (`agents.providers.<id>.command`, used by duongvm57/paseo-slp-plugin for its role wrappers), so SLP can start each role through a wrapper that writes the profile and execs `sandbox-exec`.
- Open: ports Paseo opens after an agent starts are not in that agent's profile; the wrapper should read Paseo's listeners at launch (and always include the configured daemon port).

## Verdict

Blacklist works on macOS with a hand-written Seatbelt profile around the whole agent process (and around the verify runner), not with Claude Code's sandbox settings. Not checked: Codex under the profile (its own sandbox must be off for the same nesting reason), long runs, whether `sandbox-exec` prints deprecation noise in Paseo, and Paseo's `command` contract in 0.18 (only seen in the other plugin's tests).
