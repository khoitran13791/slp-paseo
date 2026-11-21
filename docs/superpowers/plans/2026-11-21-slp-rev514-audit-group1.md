# SLP rev 5.14: audit group 1 (before the first real-repo run) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the eight changes the 2026-11-21 audit says must land before SLP runs on a real repo: a repo without a remote can run a feature end to end; ship records what it already did and never claims to wait on the human after a push; a failed fetch, an idle runtime release or a failed post-turn commit no longer stops or silences a run; the spec approval and the review gate mean what they say; and the sandbox defaults stop handing secrets and registries to the Peer.

**Architecture:** small changes in place. `resolveBaseBranch` returns `{ ref, local, warning }` (local mode, fetch fallback). `slp_ship_package` decides a ship plan (`push`, `pr`) once, prints it in "On approval" and stores it in the package; `slp_ship` follows that plan, records a new `pushed` event, and on a retry does only what is missing. `agent.closed` asks the daemon for a snapshot and keeps an agent whose snapshot is `closed` with a saved session (`persistence`); the router delivers to it as if idle. `findHumanQuote` takes the spec version and reads `human_message.sentAt`. Derive keeps every checked review per reviewer on the current commit. `turnEnded` catches errors from the post-turn pipeline, records `ops report_failed`/`review_failed` and tells the Lead and the Peer once. Config defaults change for `ship.openPr` and the sandbox.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo 0.12 plugin API (`@getpaseo/plugin`, `@getpaseo/client` 0.12.0 type declarations in `plugin/node_modules`).

**Spec:** `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`, rev 5.14 (revision log entry, §4, §5.2, §5.3, §5.4, §6.2, §6.6, §6.7, §7.1, §7.4, §7.6, §8, §9, §11.2, §13).

**Core mechanism:** no remote → base = checked-out branch, ship = `shipped {pushed:false}`; `ship_package.plan` → `slp_ship`: decision → push → `pushed` → PR → `shipped`; `agent.closed` → `refresh()` → `persistence` ? keep : retire; approval with `vN` must match `st.spec.version`; `reviewOk` = no undismissed failing checked review; post-turn throw → `ops report_failed` → Lead + Peer.
**Decisions:** every item takes the non-refusing fix, except H-1 (a version named in the approval must match: the human's gate) and H-3 (accept needs no failing checked review: the existing D9 condition made correct, with a ruling as the way out). Both are written down in the spec's rev 5.14 entry.
**System impact:** `projects.register(cwd)` no longer takes a remote; `ship.openPr` accepts `"auto"` (new default); new event kind `pushed`; `slp_rule` takes `dismiss_review`; `human_message` carries `sentAt`; `onAgentClosed` is async; `sandbox.claudeAllowedDomains` defaults to `[]`, `sandbox.denyRead` adds five paths; README sections change.
**Task groups:**
- Spec + plan — because every behaviour change needs the amendment first.
- Local mode and fetch fallback (items 1, 3) — because the real grasp has no `origin`, and one hour without DNS blocks every new feature.
- Ship plan, `openPr` auto, `pushed` (item 2) — because the `gh` path never ran live and a `gh` failure after a push leaves state saying "approve ship".
- Idle runtime close (item 4) — because Paseo ≥0.14 would retire every Lead waiting on the human for an hour.
- Spec approval version and timestamps (item 5) — because the human's gate can approve a version they never saw.
- Review gate (item 6) — because a later pass hides an earlier blocking review.
- Post-turn failures and verify reasons (item 7) — because a failed commit leaves only a daemon log line, and "Verify failed (exit 0)" names no reason.
- Sandbox defaults (item 8) — because the Peer can read `~/.npmrc` and reach the registry by default.
- README, suite, typecheck.

## Global Constraints

- Code, tests, comments, commits and README are English; the spec amendment is Vietnamese (rev 5.14).
- No new refusal without a security reason or a blocker seen in a real run (H-1 and H-3 are the two, with reasons in the spec).
- No new config keys: `ship.openPr` only widens its type.
- No live run: the Paseo daemon stays off; `~/.slp`, `~/.paseo`, `~/.slp-smoke` untouched. Item 4 is unit-tested only and says so in the spec.
- Suite: `cd plugin && npm test` green (baseline 503 passed, 1 skipped), `npm run typecheck` clean.
- One logical change per commit, conventional-commit style.

## Review Focus

1. A ship package built in local mode must not push even if a remote is added before `slp_ship` (the human approved "nothing is pushed").
2. `slp_ship` called again after a `gh` failure must not re-check the quote or push again, and must not record a second `approve_ship`.
3. `closed` with a null snapshot, with `persistence: null`, and with an unreachable daemon: gone, gone, kept.
4. The H-1 version check applies only to `approve_spec`; ship approvals and premise decisions are unchanged apart from `sentAt`.
5. H-3: two reviewers, fail then pass → not ok; same reviewer fail then pass → ok; ruling dismiss → ok; a fail checked after the ruling → not ok again; a new commit clears everything.
6. A post-turn error is reported once per report and error text, so a Peer told about it cannot loop.
7. The Codex runner must still start with the new `denyRead` entries when the paths do not exist on the machine, and `pnpm`/`npm` must still run with `~/.npmrc` denied.

---

### Task 1: local mode — register without a remote, base = checked-out branch, fetch fallback

**Files:** `plugin/server/projects.ts`, `plugin/server/agentConfig.ts` (caller), `plugin/server/git.ts`, `plugin/server/tools/work.ts` (`featureBase`, Lead spawn), `plugin/server/store/derive.ts` (`baseWarning`), `plugin/server/tools/decisions.ts` (spec hand-off), tests `projects.test.ts`, `git.test.ts`, `tools.work.test.ts`, `tools.decisions.test.ts`, `test/helpers.ts`.

- [ ] Tests first: `register` of a repo without `origin` succeeds; `resolveBaseBranch` with no remote returns `{ ref: <current branch>, local: true }`, and the commit sha on detached HEAD; with a remote whose fetch fails it returns the remote-tracking ref with a `warning` naming the fetch failure, and still throws when no ref exists; `slp_spawn` Lead in a repo with no remote starts from the checked-out branch and says "local mode"; with a failing fetch its result and the next `slp_spec` hand-off to the Supervisor carry the warning.
- [ ] Run them red.
- [ ] `ProjectRegistry.register(cwd)`: drop the remote check and the parameter.
- [ ] `git.ts`: `hasRemote(repo, remote)`; `resolveBaseBranch(repo, remote): { ref, local, warning }` per spec §7.4 rev 5.14.
- [ ] `work.ts`: `featureBase` returns `.ref`; the first Lead spawn records `baseWarning` in `assign` and prints local mode / the warning.
- [ ] `derive.ts`: `baseWarning` from the first Lead `assign`; `slp_spec` appends it to the hand-off.
- [ ] Green; commit `feat(plugin): local mode for a repo without the ship remote, and fall back to the existing refs when fetch fails`.

### Task 2: ship plan, `ship.openPr: "auto"`, `pushed` event, idempotent `slp_ship`

**Files:** `plugin/server/config.ts`, `plugin/server/store/events.ts`, `plugin/server/authority.ts`, `plugin/server/tools/work.ts`, `plugin/server/store/derive.ts`, `plugin/server/store/digest.ts`, `plugin/server/watch.ts`, tests `config.test.ts`, `tools.work.test.ts`, `derive.test.ts`, `digest.test.ts`, `watch.test.ts`.

- [ ] Tests first (a fake `gh` script on `PATH` decides `auth status`, `pr view`, `pr create`):
  - `openPr` defaults to `"auto"`; `true`/`false`/`"auto"` parse;
  - auto with a non-GitHub remote: "On approval" says push only and why; with a GitHub URL and `gh auth status` ok: says it opens a PR;
  - local mode package: "leaves feat/<slug> in the repo"; `slp_ship` pushes nothing, records `shipped {pushed:false}`, and still pushes nothing after a remote is added;
  - `openPr: true` and `gh pr create` fails: error, `pushed` recorded, digest shows "pushed … PR not opened yet", `waitingOnHuman` has no "approve ship", `humanWaits` is empty; the retry with a working `gh` opens the PR without pushing again or writing a second `approve_ship`;
  - auto and `gh pr create` fails after the push: `shipped` with `prError`;
  - a call after `shipped` returns "Already shipped".
- [ ] Red, then implement per spec §6.7 rev 5.14; green.
- [ ] Commit `feat(plugin): ship plan in the package, ship.openPr "auto", and a pushed event so a retried ship does only what is missing`.

### Task 3: an idle runtime release keeps the agent

**Files:** `plugin/server/hooks.ts`, `plugin/server/router.ts`, `plugin/server/watch.ts`, `plugin/server/context.ts` (`AgentRefLike`), `plugin/index.server.ts`, `test/helpers.ts` (fake snapshot with `persistence`), tests `hooks.test.ts`, `router.test.ts`.

- [ ] Tests first: `agent.closed` with a snapshot `{status:"closed", persistence:{…}}` keeps the identity, records `ops agent_closed {resumable:true}` and tells no parent; with `persistence: null` or a null snapshot it retires and tells the parent; with a throwing `refresh()` it keeps; the router delivers a queued message to a `closed` agent; reconcile keeps a resumable closed agent and replays a Peer-impl's turn end.
- [ ] Red, then implement per spec §7.4 rev 5.14; green.
- [ ] Commit `fix(plugin): keep an agent whose runtime Paseo closed with a saved session, and deliver to it`.

### Task 4: spec approval bound to the version (H-1)

**Files:** `plugin/server/quote.ts`, `plugin/server/tools/decisions.ts`, `plugin/server/context.ts` (`sentAt`), tests `quote.test.ts` (the "v2 accepted without comparison" case changes), `tools.decisions.test.ts`, `hooks.test.ts` or `human.test.ts`.

- [ ] Tests first: "duyệt v1" with spec v2 under approval is refused and names both versions; "duyệt v2" passes; a number inside the feature slug is not a version; the result says `spec v2`; `sentAt` older than the spec makes "ok" too early even when the plugin recorded it later; `slp_spec` records a Supervisor message typed before it, so that message cannot approve it.
- [ ] Red, then implement per spec §7.6 rev 5.14; green.
- [ ] Commit `fix(plugin): bind a spec approval to the version the human named, and order messages by when they were sent`.

### Task 5: no hidden blocking review (H-3)

**Files:** `plugin/server/store/derive.ts`, `plugin/server/tools/work.ts` (`slp_accept` message, ship package rulings), `plugin/server/tools/decisions.ts` (`slp_rule.dismiss_review`), tests `derive.test.ts`, `tools.work.test.ts`.

- [ ] Tests first: the five cases in Review Focus 5; `slp_accept` names the failing reviewer and the two ways out.
- [ ] Red, implement per spec §5.3 rev 5.14, green.
- [ ] Commit `fix(plugin): a later passing review no longer hides a blocking one on the same commit`.

### Task 6: post-turn failures reach the Lead and the Peer, with the true verify reason (M-8, M-18)

**Files:** `plugin/server/hooks.ts`, `plugin/server/evidence.ts` (`verifyFailReason`, `verifyFeature.reason`), `plugin/server/tools/work.ts` (ship package message), `plugin/index.server.ts` (unchanged guard stays as a last resort), tests `hooks.test.ts`, `evidence.test.ts`, `tools.work.test.ts`.

- [ ] Tests first: a commit that fails (a leftover `.git/index.lock` in the worktree's git dir) records `ops report_failed` and sends one notice each to Lead and Peer, not two after a second turn; a timed-out verify says "timed out after N s", a verify that changes a tracked file says so, to both; a challenge with a repro on the same commit does not lend its exit code to the "Verify failed" message.
- [ ] Red, implement, green.
- [ ] Commit `fix(plugin): report post-turn commit and verify failures to the Lead and the Peer with the real reason`.

### Task 7: safer sandbox defaults (M-13)

**Files:** `plugin/server/config.ts`, `docs/examples/slp-config.example.json`, README table, `config.test.ts`.

- [ ] Test first: defaults are `claudeAllowedDomains: []` and `denyRead` with the seven paths.
- [ ] Check on this machine that `codex sandbox -P slp-verify` starts with deny entries for paths that do not exist, and that `npm`/`pnpm` start with `~/.npmrc` denied (temp `CODEX_HOME`, nothing installed).
- [ ] Commit `fix(plugin): deny the Peer the registries and common secret files by default`.

### Task 8: README, suite, typecheck

- [ ] README: local mode, `ship.openPr` auto, the `gh` requirement, sandbox defaults, the `agents.idleRuntimeCleanup: false` note.
- [ ] `npm test`, `npm run typecheck`.
- [ ] Commit `docs: README for rev 5.14`.
