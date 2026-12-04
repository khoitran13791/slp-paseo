# SLP gate inventory — 2026-10-26

**Why this exists.** The human: "mình đang làm chặt quá, dẫn tới quá nhiều issue nhưng chả chạy thật đc trên project nào". After the grasp-clone smoke shipped, the real `grasp` is still blocked, this time because it has no remote. This lists every place the plugin refuses, denies or rejects, and classifies each one before the next real run.

**Source.** Plugin code on `fix/real-repo-pass` at `fb1b181`, plus the role prompts. Refusal sites:
- 125 `throw new` in `plugin/server` (excluding tests);
- 13 `deny` decisions in `permissions.ts`;
- 12 plan-check error codes;
- 5 report rejections.

Many of the throws are internal invariants, such as an unknown token or a corrupt event log. They never fire on a healthy run and are not listed one by one.

**Verdicts:**
- **Keep:** it guards the machine or the human's secrets from an agent, or it is one of the human's two gates (spec and ship).
- **Loosen:** the intent stays, but the default changes from refuse to a fallback or a warning.
- **Drop:** a hard refusal that protects nothing the prompt or the human does not already cover.

**Seen** means the gate blocked or slowed a real run: R# and S# point to [smoke-2026-10-25-grasp-clone.md](smoke-2026-10-25-grasp-clone.md), and "grasp" means the real grasp on 2026-10-26. "—" means the risk is only on paper so far.

## A. Registering the repo and starting agents
| # | Gate | Where | Protects | Seen | Verdict |
|---|---|---|---|---|---|
| A1 | The Supervisor's folder must be inside a git repo | projects.ts:73 | SLP needs git | — | Keep |
| A2 | Not a worktree or submodule; must be the main checkout | projects.ts:74 | Trusted git dir (git.ts `gitDirFor`) | **huskit** (2026-12-03, Paseo worktree workspace) | **Loosened 2026-12-03**: a worktree registers its main checkout; a submodule is still refused |
| A3 | Not the home folder or above | projects.ts:77 | `~/.ssh` and the rest of home | — | Keep |
| A4 | `.git/HEAD` must exist | projects.ts:79 | Broken clone | — | Keep |
| A5 | No custom git drivers (filter, merge driver, textconv), except plain LFS; checked at register, spawn, worktree, commit, verify and setup | projects.ts:81, work.ts:78, git.ts:124, evidence.ts | Drivers run Peer-edited files outside the sandbox | — | Keep. Risk: repos using nbstripout or git-crypt cannot use SLP at all; revisit when one shows up |
| A6 | **The repo must have the `ship.remote` remote** | projects.ts:84 | Nothing on its own: it serves A-base (E5) and push (E3) | **grasp** | **Loosen**: no remote means local mode (E3, E5) |
| A7 | Providers `slp-*` exist, extend claude or codex, `paseoTools.enabled: false` | roles.ts:34–37 | Paseo's own tools would bypass the sandbox | — | Keep (one-time install) |
| A8 | `crossVendorReview`: the reviewer's vendor must differ from the Peer's | roles.ts:40 | Review quality, not safety | — | **Loosen**: default off, or a warning. Someone with only Claude cannot run SLP today |
| A9 | Every role needs an agent profile with a model | work.ts:67 | Needed to start the agent | — | Keep |
| A10 | `slp-*` agents only through `slp_spawn` (the Supervisor excepted) | agentConfig.ts:120 | Identity and token | — | Keep |
| A11 | No `ultracode` thinking | agentConfig.ts:131 | Claude's own multi-agent run would bypass the writer cap | — | Keep |
| A12 | Lead and Peers must run in a worktree; the reviewer at the review commit | agentConfig.ts:108–109 | Internal invariant | — | Keep |
| A13 | Codex `auth.json` must exist | agentConfig.ts:69 | Needed to start Codex | — | Keep |

## B. Sandbox and permissions
| # | Gate | Where | Protects | Seen | Verdict |
|---|---|---|---|---|---|
| B1 | The Lead cannot write its worktree | agentConfig.ts:32 | "The Lead never edits code" | R1 (could not install deps) | Keep; rev 5.13 setup removed the blocker |
| B2 | **No network** for the Lead, the reviewer, Codex roles and the verify runner (the Claude Peer gets npm and PyPI registries) | agentConfig.ts:33, 140; runner profile | Exfiltration by a prompt-injected agent | R1, R3 | **Loosen later**: setup only, registry domains only, so a feature can add a dependency. First check whether the runner can allowlist domains. Not needed for a feature without new dependencies |
| B3 | No sandbox may read `~/.slp`, `~/.paseo` | config.ts:31 | Tokens and plugin state | — | Keep |
| B4 | Shell: `paseo`, `git push/commit/merge/rebase/worktree/reset --hard` reserved | permissions.ts:15–19 | The plugin owns commits and merges (the evidence model) | — | Keep |
| B5 | No `dangerouslyDisableSandbox`; Codex escalation denied | permissions.ts:67, 70 | The sandbox itself | — | Keep |
| B6 | `mcp__paseo__*` tools denied | permissions.ts:59 | Bypass of SLP tools | — | Keep |
| B7 | WebFetch to localhost denied | permissions.ts:63 | Local services | — | Keep |
| B8 | Edits only by the Peer, inside its worktree, never `.git`, `.claude/`, `.codex/`, `.husky`, `.githooks`, `paseo.json`, `.mcp.json` or the hooks dir | permissions.ts:85–100 | These files run outside the sandbox | — | Keep. A feature that must change them is the human's |
| B9 | Read outside the repo and SLP worktrees asks the human | permissions.ts:74–83 | Read is not sandboxed | — | Keep (it asks, it does not refuse) |
| B10 | Claude `Agent`, `Task`, `AskUserQuestion` disabled; repo settings and MCP servers not loaded | agentConfig.ts:43–52 | Writer cap; quotes need chat messages; repo hooks outside the sandbox | — | Keep |

## C. Brainstorm, spec and plan
| # | Gate | Where | Protects | Seen | Verdict |
|---|---|---|---|---|---|
| C1 | One Supervisor per feature; a new feature needs a new slug | decisions.ts:107–110, context.ts:210 | Identity | — | Keep |
| C2 | A hypothesis needs `verify_by` | decisions.ts:63, 114 | That an H# is checkable | — | Keep (the agent fixes it in one retry) |
| C3 | `slp_spec` refused without a "## Decisions added by the Lead" section | decisions.ts:204 | That the human sees the Lead's own decisions | — | **Drop** the refusal; the prompt and the Supervisor's check keep the section |
| C4 | Each verify command and the setup command must appear in "## Verify" | decisions.ts:25–44, 205 | The human approves the exact command ship runs | — | Keep |
| C5 | Spec-level decisions only on a raised challenge (supersede, keep, change goal) | decisions.ts:143–146 | That the human answers a stated question | — | Keep (the Supervisor raises one first, one more call) |
| C6 | Quote check: the human's latest message after the item; whole words; no negation, no question; for approvals every clause a plain yes from a whitelist; one message backs one decision | quote.ts | The human's two gates and premise decisions | — (worked with "duyệt", "ok ship") | Keep. Note: "ok duyệt, nhớ thêm test X" is refused; the human sends the note separately |
| C7 | The plan needs a human-approved spec | decisions.ts:223 | Gate | — | Keep |
| C8 | Plan check: duplicate id, empty verify, forward or unknown dependency, `verifies` a non-hypothesis, model not allowed, contract held, contract cycle | planCheck.ts | Plan integrity | — | Keep (the agent fixes them) |
| C9 | **Plan check: a task may not depend on a premise no approved spec names** (`unapproved_premise`) | planCheck.ts:51, 64 | That every premise passed the human | **S2** (D10, added by a quoted human decision, forced spec v2 and one more approval) | **Loosen**: a premise recorded by `slp_human_decision`, with the human's quote, is active at once |
| C10 | Plan check: a task that depends on an open hypothesis comes after a task that verifies it | planCheck.ts:53 | Order of proof | — | Keep |
| C11 | Spec-level challenges only the human resolves; challenges on D#, H# or `contract:` are always spec-level | decisions.ts:285, 304 | Human owns premises | — | Keep |
| C12 | Only the parent role resolves or answers; message edges and steer only downward | decisions.ts:309, 337; context.ts:110 | Chain of command | — | Keep |

## D. Running tasks
| # | Gate | Where | Protects | Seen | Verdict |
|---|---|---|---|---|---|
| D1 | A halted feature refuses spawn, accept, merge and ship | work.ts:187, 295, 332, 387 | The human changed the goal | — | Keep |
| D2 | Only the Supervisor spawns the Lead: brief first, one Lead, no `model` argument | work.ts:189–192 | Roles | — | Keep |
| D3 | Peers need an approved plan and a human-approved spec | work.ts:206–207 | Gate | — | Keep |
| D4 | Only pending or stale tasks start; dependencies accepted or confirmed | work.ts:213, 216 | Order | — | Keep |
| D5 | One Peer-impl at a time per feature; at most `maxWriters` (2) per project | work.ts:214, 221 | Merge conflicts, cost | — | Keep. Revisit only if real runs are slow because of it |
| D6 | A task touching a contract another feature holds waits | work.ts:220 | Shared contracts | — | Keep |
| D7 | Review needs a commit with green evidence | work.ts:255–256 | Evidence before review | — | Keep |
| D8 | Setup fails, so the worktree is rolled back | work.ts:89–92 | No Peer without dependencies | — (all ok in run 2) | Keep |
| D9 | Accept needs: reported, green evidence, a clean review counted after the reviewer's turn, no open challenge on the task, no uncommitted changes, a clean merge | work.ts:294–309 | The quality model | — | Keep |
| D10 | A commit drops sensitive files (`.env*`, `*.pem`, `*.key`, `id_*`, `*.p12`, `credentials.json`), protected files and nested repos; more than `maxCommitFiles` (500) files is refused | evidence.ts:94–123, git.ts:84 | Secrets in commits | — | **Loosen** (small): `.env.example`, `.env.sample` and `.env.template` match `.env*` today, so a Peer cannot commit them |
| D11 | Evidence that changes tracked files or moves HEAD is red | evidence.ts:47 | Evidence names the commit under test | — | Keep |
| D12 | A reviewer that changes tracked files is stopped and its review dropped | hooks.ts:137–142 | Review does not edit | — | Keep |
| D13 | Files outside the touch set | evidence.ts:132 | Scope | — | Keep (already a warning only) |

## E. Ship
| # | Gate | Where | Protects | Seen | Verdict |
|---|---|---|---|---|---|
| E1 | Ship package needs: an approved verify; runner and setup ok; spec and plan approved; every task accepted or dropped; no open challenge; green full suite on the head, run with the latest approved verify | work.ts:352–363, derive.ts:182–193 | Gate | S1 (an open challenge that could not be closed; fixed) | Keep |
| E2 | Ship needs the human's plain yes after the latest package, on that package's commit | work.ts:388, quote.ts:69 | Gate | — | Keep |
| E3 | **Ship pushes the feature branch to the remote** | work.ts:397 | Nothing without a remote | **grasp** | **Loosen**: no remote means the branch stays in the repo, `shipped` with `pushed: false`, and the package says so |
| E4 | **`ship.openPr` defaults to true; a `gh` failure after the push is an error** | config.ts:42, work.ts:399–410 | — | — (never run: every smoke set it false) | **Loosen**: default "auto": open a PR only when the remote is on GitHub and `gh auth status` passes; otherwise push only, and say so in "On approval" |
| E5 | **The feature base is `<remote>/HEAD`, `<remote>/main` or `<remote>/master`** | git.ts:200–212, work.ts:29–33 | The base is published work, not local work in progress | **grasp** | **Loosen**: no remote means the base is the branch checked out in the main checkout |
| E6 | **A failed fetch refuses to start the Lead** (rev 5.11, final review I5) | git.ts:202–203 | A stale base | R5 (an hour of DNS failures would have blocked every new feature) | **Loosen**: fall back to the existing remote-tracking ref with a warning in the spec hand-off. A stale base is fixed later by `slp_merge_main` |

## F. Prompts (rounds with the human, not refusals)
| # | Rule | Where | Seen | Verdict |
|---|---|---|---|---|
| F1 | The brainstorm is "the most thorough step": one question at a time, a comparison table for each real choice, an edge-case sweep, a written-back understanding | supervisor.ts | S4 (wall time is the human role) | **Loosen**: scale to the feature. A one-file feature gets a few questions and a short record |
| F2 | The spec walkthrough: summary, example table, the Lead's decisions, verify and baseline, zero-test behavior, setup, path | supervisor.ts | — | Keep the gate; shorter for a small feature (with F1) |
| F3 | The zero-test wrapper for runners that pass with no tests | lead.ts | — | Not here: the `fix/k2-zero-tests` branch owns it |
| F4 | The Lead proves setup and verify in a `git archive` copy | lead.ts | P1 (worked) | Keep |

## Proposed before the real grasp run
In this order. Each change needs a spec amendment (in Vietnamese) and tests first:
1. **Local mode (A6, E3, E5):** with no remote, register the repo; the base is the checked-out branch; ship leaves the branch in place.
2. **`openPr` auto (E4).**
3. **Fetch fallback (E6).**
4. **Human-decided premises active at once (C9).**
5. **Drop the C3 refusal.**

Optional, cheap: A8 (cross-vendor review off by default) and D10 (`.env.example`).

Later, only when a real feature needs it: B2 (network for setup, to add a dependency).

Every other gate stays. New gates follow the rule from 2026-10-26: a refusal needs a security reason or a blocker seen in a real run.
