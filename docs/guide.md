# SLP guide — details and reference

The [README](../README.md) covers what SLP is, the install and your first feature. This page has the details: what SLP needs from a repo, every setting, each step of a feature in depth, the trust model and upgrade notes.

Design and rationale: [`superpowers/specs/2026-10-21-slp-paseo-design.md`](superpowers/specs/2026-10-21-slp-paseo-design.md). Live test reports: [`research/`](research/).

Contents:
- [How SLP uses a repo](#how-slp-uses-a-repo)
- [Features across several repos](#features-across-several-repos-rev-521)
- [Settings](#settings)
- [How approvals are checked](#how-approvals-are-checked)
- [Survey](#survey-rev-518)
- [Design step](#design-step-rev-525)
- [Final review](#final-review-rev-519)
- [Evidence-based review](#evidence-based-review-rev-528)
- [QA](#qa-rev-517)
- [Parallel Peers](#parallel-peers-rev-527)
- [Supervisor host work](#supervisor-host-work)
- [Trust model and security](#trust-model-and-security-rev-517)
- [Paseo 0.14 and later](#paseo-014-and-later)
- [Notifications](#notifications-paseo-018-and-later)
- [Upgrading to rev 5.17](#upgrading-to-rev-517)

## How SLP uses a repo

There is no per-project setup: open the repo in Paseo and start a Supervisor there.

**What the repo must be:**
- **Your own code**, with no content from outside, such as issues or PRs from strangers or vendored third-party code. The reviewer setup is accepted for that case only (spec §13).
- **A main checkout**: the folder with the real `.git` directory. A git worktree or a submodule is refused.
- **At least one commit** on the base branch (with a remote, default `origin/main`; without one, the branch checked out in the main checkout). An empty repo is fine, a repo with no commits is not, because every worktree is cut from that branch. Starting from scratch works: the first task can lay out the project.
- **No git config that runs commands** (fsmonitor, filter or diff drivers). SLP refuses to start agents in such a repo and says why in the plugin logs.

If one of these is wrong, the Supervisor does not start and the error says how to fix it.

**Base branch.**
- **With a remote**, each feature starts from the remote's default branch, fetched when its Lead starts (`origin/HEAD`, else the upstream of the checked-out branch, else `origin/main`, else `origin/master`). Commits you have not pushed are not included. If the fetch fails (no network), the Lead still starts from the remote branch already in your repo, and the Supervisor tells you the base may be stale; `slp_merge_main` brings it up to date later.
- **Local mode:** a repo without the `ship.remote` remote (`origin` by default) works too. Features start from the branch checked out in the main checkout (its latest commit; uncommitted changes are not included), and ship leaves `feat/<slug>` in the repo and nothing is pushed; after you approve the ship, the Supervisor merges it into the base itself as a host chore. The Lead's first message and the ship package's "On approval" line say the branch stays in the repo.

**Project name.** The project is named after the repo's folder, as a lowercase slug (`My App` → `my-app`). A second repo with the same folder name gets a suffix from a hash of its path (`api-3f2a`), longer if that name is taken too. So does a repo named like one of SLP's own folders in `~/.slp` (`codex-home`, `codex-home-supervisor`, `codex-runner`). A repo keeps its name once registered.

**Verify and setup commands.**
- The Lead finds the command that runs the repo's whole test suite (the one CI runs, else `package.json`, a Makefile and so on), runs it once, and writes it with the result in the spec's `## Verify` section. You approve it with the spec, and the feature ships only when that command passes. In a repo with no tests yet, the feature's first tasks set up what it runs. If the runner passes when it finds no tests (for example `node --test`), the Lead records a command that also fails when no test runs, so a feature that deletes every test cannot ship.
- SLP worktrees start without dependencies. In a repo with dependencies the Lead also records a **setup** command in `## Verify` that installs them (for example `pnpm install --frozen-lockfile` or `npm ci`; it runs online). You approve it with the spec; the plugin runs it in every new Peer, reviewer and QA worktree and before the ship verify. A feature that needs a new package needs nothing from you: the spec names the package and version, the Peer adds it (`pnpm add …`), and the lockfile change goes through verify and review like any other code. If `pnpm` is not on the agents' `PATH`, `corepack pnpm` still works.
- Verify and setup run as a plain shell (`sh -c`) in the worktree, with network and `localhost` and the plugin's environment, so a test may start a dev server or Playwright.

**What SLP writes.** SLP adds no files to the repo. Its records live in `~/.slp/<project>/`, the list of repos it has taken on in `~/.slp/projects.json`, its worktrees in `~/.slp-worktrees/<project>/`, and only the feature's code reaches the repo, on `feat/<slug>`.

## Features across several repos (rev 5.21)

A feature may change more than one repo, for example a desktop app and the web app it ships. Start the Supervisor in one of them (the home repo) and tell it about the other; it passes the other repo's main checkout path in `slp_brief`. Each extra repo must pass the same checks as the home repo (a main checkout, no git drivers, at least one commit) and must not have a `feat/<slug>` branch yet.

- The Lead gets a worktree on `feat/<slug>` in every repo of the feature, cut from that repo's own base (local mode when it has no remote).
- The spec lists the repos in `## Repos`, has a `### <repo>` subsection of `## Verify` for each repo (the home repo included), and a `## Run` that says how to run them together. You approve it once.
- Each plan task works in one repo. Its Peer, review and merge run there, with that repo's setup. `limits.maxWriters` counts per repo.
- The final review and QA get a worktree of every repo at its head, and count only while no repo moves.
- One ship package verifies every changed repo. `slp_ship` pushes and opens a PR per repo (each PR names the other branches under "Same feature"); a repo without changes is skipped. Called again, it does only what is missing.
- Features homed in a shipped repo, or that joined one, are told to run `slp_merge_main` after you merge.

SLP's records stay in the home repo's `~/.slp/<project>/`; worktrees of an extra repo live in `~/.slp-worktrees/<its project name>/`.

## Settings

Settings live in `~/.slp/config.json`. The file is optional; create it only to change a setting (example: [`examples/slp-config.example.json`](examples/slp-config.example.json)). The plugin reads it only when it starts, so after a change run `$PASEO plugin reload slp`.

All keys are optional; defaults are in [`plugin/server/config.ts`](../plugin/server/config.ts).

| Key | Default | Meaning |
|---|---|---|
| `ship.openPr` | `"auto"` | `"auto"`: push `feat/<slug>`, and open a PR with `gh` only when the remote is on github.com and `gh auth status` passes; otherwise push only, and the ship package says why. `true`: always push and open a PR (a `gh` failure is an error; calling ship again only retries the PR, and if no PR can be opened you can tell the Supervisor to finish without one). `false`: push only. GitHub Enterprise needs `true` |
| `ship.remote` | `origin` | Where `feat/<slug>` is pushed. A repo without it runs in local mode |
| `watch.intervalMinutes` | `15` | How often the Supervisor gets a status pack |
| `limits.humanReminderMinutes` | `30` | When the Supervisor reminds you of a decision still waiting on you (and, on Paseo 0.18 or later, when you get the second notification) |
| `limits.verifyTimeoutSeconds` | `900` | Longest a single verify run may take |
| `limits.maxWriters` | `2` | Peer-impls running at once in one project |
| `limits.peersPerFeature` | `2` | Peer-impls running at once in one feature (rev 5.27). `1` runs one task at a time, as before |
| `limits.specBytes` | `{ "small": 12000, "normal": 50000 }` | Largest spec in bytes per brief track; `slp_spec` refuses a bigger one (rev 5.36) |
| `limits.qaRounds` | `2` | QA rounds in a row that still find a `fail` before the Supervisor asks you: fix more, or ship with those points |
| `limits.shipWaitSeconds` | `40` | Longest `slp_ship_package` waits for the full suites before it answers "still running"; the run goes on and the Supervisor is told when it ends |
| `models.allowed` | `[]` (any) | Models a plan may assign to a task |
| `review.task` | `{ "model": null, "thinkingOptionId": null }` | Model and thinking of each task's reviewer; `null` keeps the "Peer review" profile's. The final review always uses the profile (see [Final review](#final-review-rev-519)) |
| `flags.finalReview` | `true` | One review of the whole feature before QA and ship. If `false`, QA and the ship package do not wait for it |
| `review.pre` | `{ "model": null, "thinkingOptionId": null }` | Model and thinking of the pre-reviewer (rev 5.28); `null` takes `review.task`'s, then the "Peer review" profile's |
| `flags.preReview` | `true` | A fresh-context pre-review of each task's first green report, before the Lead sees it (rev 5.28) |
| `flags.leadAutopilot` | `true` | The plugin spawns each task's reviewer, accepts a clean pass and sends a task's first two failed reviews to its Peer; the Lead wakes for judgment only (rev 5.35) |
| `flags.supervisorPlanApproval` | `true` | The Supervisor checks and approves the Lead's plan. If `false`, plans are approved automatically |
| `flags.qa` | `true` | Run QA before the ship package (see [QA](#qa-rev-517)). If `false`, `slp_qa` says "QA is off" and the ship package does not need a QA result |
| `flags.survey` | `true` | The Lead surveys the repo before you choose the feature's direction (see [Survey](#survey-rev-518)). If `false`, the flow is as in rev 5.17 (a live Lead still gets clarifications via `slp_send`): no survey step, no plan-size warning |
| `mcp.allow` | `{ "lead": {}, "supervisor": {} }` | MCP servers added for the Lead and the Supervisor, each as name → definition (same shape as Claude Code's `mcpServers`). See [Supervisor host work](#supervisor-host-work) |
| `vendor.<role>` | `null` for every role | Rev 5.32: the vendor (`"claude"` or `"codex"`) that **new** agents of a role run on; roles are `supervisor`, `lead`, `peer-impl`, `peer-review`, `qa`. `null` uses the role's base provider `slp-<role>`. A vendor picks `slp-<role>` or `slp-<role>-<vendor>`, whichever extends it; that provider and an agent profile for it must exist. Running agents keep their own vendor. See [Switch a role's vendor](#switch-a-roles-vendor-rev-532) |
| `sandbox.runner` | `[]` (`sh -c <command>` in the worktree) | How verify and setup run. An older value (`codex sandbox -P slp-verify …`) still works; delete the key to get the plain shell |

**Removed in rev 5.17:** `sandbox.hostRunner`, `sandbox.denyRead`, `sandbox.claudeAllowedDomains` and `sandbox.registryDomains`. If your `~/.slp/config.json` still has them, the plugin ignores them and writes one warning line to its log (`$PASEO plugin logs slp`); nothing fails. Delete them to silence the warning.

## Switch a role's vendor (rev 5.32)

Each role can have a Claude provider and a Codex provider at the same time. You pick which one new agents use in `~/.slp/config.json`; agents already running keep theirs, so a switch never breaks a running Supervisor or Lead. Never change the `extends` of a provider that has running agents.

To move QA to Codex, for example:

1. In `~/.paseo/config.json`, next to the other `slp-*` providers, add `"slp-qa-codex": { "extends": "codex", "label": "SLP QA (Codex)", "paseoTools": { "enabled": false } }`. The name ends in the vendor, and `extends` must match it.
2. In Paseo, create an agent profile with provider `slp-qa-codex` and a Codex model (for example `gpt-6.2-sol`, thinking `high`), then run `$PASEO reload --json`.
3. In `~/.slp/config.json`, set `"vendor": { "qa": "codex" }`, then run `$PASEO plugin reload slp`.

To switch back, set `vendor.qa` to `"claude"` (or `null`) and reload the plugin. The Supervisor is the one you start yourself: pick the profile of the provider you want; `vendor.supervisor` applies only to a Supervisor that `slp_checkpoint` starts. If you move the reviewer, change `review.task.model` too: it names a model of one vendor. Codex roles read a folder's `CLAUDE.md` when it has no `AGENTS.md`.

## How approvals are checked

The plugin accepts an approval only if your **latest** message to that agent is a plain yes:
- It must contain no question mark and no negation ("chưa duyệt", "khoan", "don't ship", "wait").
- It must contain nothing other than approval words, filler words, a version number or the feature name. Pronouns (`tao`, `tôi`…) count as filler words, and a one-letter reply (`B`) is accepted when it is the whole message.
- "ok, but explain the risks first" approves nothing.
- Send notes in a separate message *before* the yes, because a later message replaces an earlier approval.
- You can also approve the spec in the Lead's tab, and the Supervisor is told.

**What reaches you, and what the Supervisor decides alone (rev 5.24).** You approve the first spec version. A later version that carries only the Supervisor's amendments (wording, a technical detail, a correction to match what was run) the Supervisor approves itself (`slp_approve_spec`). The Supervisor also resolves spec-level challenges from the Lead or a Peer (`slp_resolve`: reject, or accept as an amendment) and asks you once with everything bundled. Anything on your side still comes to you: the goal; scope or cost; a change to a decision you made; an action that cannot be undone or leaves the machine; ship. The Supervisor cannot replace a decision you made (a D# with source `human`, one you put in force by supersede, or one you told it to keep), and it cannot close a challenge it raised itself: only your answer does. The ship package lists what it decided alone under `## Decided without you`; when a version it approved changes the verify or setup command or the Examples you approved, the ship package says what changed.

If you approve a new spec that changes the verify command after a ship package was shown, that package cannot ship: the Supervisor builds a new one, which runs the new command.

## Survey (rev 5.18)

Before you choose a feature's direction, the Lead looks at the repo the way a staff engineer who knows the codebase would: what else has the same shape, what can be reused, where the seam goes, which choices are hard to undo, how big it is, who calls what changes, and how to roll it back.

- The Supervisor writes the first brief with your request in your words and the goal, then calls the Lead in at once. The Lead gets only those two, not the Supervisor's own leaning. A Lead started this way is told not to read the brief until it submits its survey, and its `slp_state` digest withholds the premises (D#/H#) until the survey is in. While it works, the brief tells the Supervisor to send any clarification with `slp_send`, never to call another Lead.
- The Lead submits a survey with fixed fields:
  - what it searched, with short excerpts;
  - the architecture docs it read;
  - similar things in the repo and what can be reused;
  - 2–3 options, `O1`, `O2`…, one of them the smallest that works. Each option says whom it serves, what it touches, its one-way doors (contracts, stored data, background jobs, permissions, security), its rollback, and its size.

  The survey is saved as `~/.slp/<project>/features/<slug>/survey.v<N>.md`.
- You get one table, always with a column for the smallest option, and one question: which option. Questions the code cannot answer, and that change the right option, are folded into that same question. You are not asked the staff-engineer questions themselves.
- The spec follows the option you chose. A new store, job, public contract or permission must trace to your choice or to another decision of yours; otherwise the spec lists it among the Lead's added decisions as a one-way door, and you see it when you approve the spec.
- When the plan has more than 1.5 × the tasks the chosen option estimated (counting only tasks not yet accepted, so a fix round does not warn again), the Supervisor gets a `size_over_estimate` warning and asks the Lead which task moves the outcome. It never blocks the plan.
- A change the Supervisor can show is local from the repo (one place, no new contract, store or job) skips the survey, and the brief says `survey: skipped — <reason>`.
- Excerpts are short (at most 5 lines of 200 characters) and marked as quoted data. The plugin never runs the Lead's search commands.
- **Gaps (rev 5.26):** what the Lead did not read or run is numbered `G1`, `G2`… The plan must say for each one whether it was closed (what was read or run, and the result), is carried by a hypothesis that a task of the plan verifies, or is accepted (why it cannot change the size or the design). A plan that leaves a gap without a status is refused. A later plan version keeps the statuses of the last one.
- **Concerns (rev 5.26):** the survey also has one `concerns` line for each of security, scale, operations and data: "not affected" with the reason, or the concern and where the spec handles it. The Supervisor sends a survey with a missing area back to the Lead; you are not asked.
- **Facts outside the repo (rev 5.26):** what the spec says about a tool, a service or the environment outside the repo was run once before the spec, or is a hypothesis. A task that is easy to get subtly wrong (conflict handling, concurrency, migration order) names its `mechanism`: the repo's own pattern with its file, or the design in a few lines. The Peer and the reviewer get it in their briefs.
- **Features already running:** a survey recorded before rev 5.26, or sent by a Lead that was started before the plugin was reloaded, has no gap ids, and its plans are asked for no status. Features from before rev 5.18 run as before: no survey, no size warning.

## Design step (rev 5.25)

A feature that shows you something new gets a design step before the spec, so you see screens before 17 tasks are built on them.

- The Lead's survey says what a person sees of the change: `none`, `existing` (the change stays inside screens and patterns the repo already has) or `new` (new screens or a new look).
- `new`: after you pick the option, the Lead makes 2–3 design directions and takes pictures of each (a throwaway prototype or static HTML; nothing of it stays in the repo). The Supervisor shows you the pictures in its tab and asks one question: which direction. The pictures are in `~/.slp/<project>/features/<slug>/design/<round>/`, and each is also given as a plain path in case the chat does not show it.
- You may hand in your own design instead (a mock, a picture, a link): tell the Supervisor where the file is, and no round is made.
- The spec then has a `## Design` section: the chosen direction, the screens, what is fixed and what is free. QA compares the real screens with the pictures before ship.
- `existing`: no round. You get a screenshot of the first task that shows something, as information; nothing waits on you.
- You can say "skip the design step" at any time; the Supervisor records it and goes on, and nobody asks again.
- Features that were already running when this revision was loaded are never sent back or refused for it, and once a spec version is approved no design step is asked of them. A survey from a Lead started before the reload states no `ui` and is recorded as it is; only if the request shows a new screen and no spec is approved yet does the Supervisor ask that Lead for a design round.

## Final review (rev 5.19)

Each task gets its own review, and a feature has many tasks, so these reviews add up. You can run them on a lighter model and keep the strong one for a single review of the whole feature:

```json
{ "review": { "task": { "model": "gpt-6.2-sol", "thinkingOptionId": "high" } } }
```

in `~/.slp/config.json`, then `$PASEO plugin reload slp`. Each task's reviewer then runs `gpt-6.2-sol` with thinking `high`. The final reviewer runs on the "Peer review" agent profile.

- Once every task is accepted or dropped, the Lead starts the final review (`slp_spawn {role: "peer-review", final: true}`). The reviewer gets a throwaway worktree at the feature head and the whole range since the base branch. It looks first for what a review of one task at a time misses: how the tasks fit together, the spec traced through the code end to end, invariants that span files.
- A clean final review lets the Supervisor start QA. Blocking findings go back to the Lead, who fixes them with new tasks and runs the final review again, or overrules a finding with a ruling (`slp_rule dismiss_review: ["final"]`); the ruling shows in the ship package.
- Both QA and the ship package need a clean final review of the exact feature head: a commit after it (a QA fix, a base merge) needs a new one. A new final review starts with the blocking findings of the earlier ones, and names the range changed since the last one.
- The ship package has a `## Final review` section with each counted review and its non-blocking findings.
- **Findings outside the spec (rev 5.23):** a finding blocks only when the reviewer names the spec line the code breaks (`spec`). A serious finding no spec line covers is `outside_spec`: it does not fail the review. The Lead settles each one (fix, later or drop) in one `slp_rule` with `settle`, and the Supervisor answers once with `slp_settle`. `slp_accept` waits for that answer, and so do `slp_qa` and `slp_ship_package` for the final review. The human is asked only when the two disagree, when the fix changes something the human decided or adds a task or goes over the estimate, or when they want to leave lost data or a security hole unfixed. The ship package lists the outcome in `## Found outside the spec`.
- An in-flight feature gets the gate on the next plugin reload. Its Lead still has the old prompt, so the first `slp_qa` refusal tells the Supervisor what the Lead must run. Set `flags.finalReview: false` to finish a run without it.

## Evidence-based review (rev 5.28)

In seven real runs, 59% of task reviews failed, 45% of blocking findings were contrived cases, and over half of later-round findings were sibling cases of a fix. Rev 5.28 changes four things:

- **A blocking finding carries evidence.** Besides the spec line, it needs `trigger` (`normal`; `uncommon` blocks only with a `loss`: which stored data is lost or corrupted, rev 5.36; `contrived` blocks only with an `exploit` a real attacker could run), `repro` (a command that shows the problem on that commit) and `rule` (the rule the code breaks), plus `instances` (every place that breaks it). Files a repro needs are copied to `~/.slp/<project>/features/<slug>/reviews/<task>-<n>/`. Anything else serious is `outside_spec`.
- **Three reviews per task at most (rev 5.36).** From a task's third review, a finding blocks only when it is still open or `[critical]`; other new findings are filed `non_blocking` and become open items. After three failed reviews the plugin refuses a fourth reviewer: the Lead accepts the reviewed commit with `slp_rule` `dismiss_review`, or takes the task to the Supervisor.
- **Two failed final reviews per feature at most (rev 5.36).** The second final review blocks only on findings still open or `[critical]`. After it fails the plugin refuses a third; the Supervisor asks you to ship with the open findings or stop.
- **Small track (rev 5.36).** For a small, local request the Supervisor writes the brief with `track: "small"` and tells you in one line: no survey, a spec of at most 12 KB, 3 tasks at most, no final review. It moves the feature to `track: "normal"` when the work turns out bigger. Normal-track specs are capped at 50 KB.
- **The Peer fixes the rule.** It runs the repro, turns it into a test, writes a table or property test for the whole rule, fixes, and reports per finding. A rule that repeats across tasks gets a shared helper from the Lead.
- **Re-reviews are scoped from the second review:** earlier findings, the fix diff, and only serious realistic problems elsewhere. After three failed reviews the Lead's notice asks it to review the approach; nothing is capped.
- **Pre-review.** A task's first green report goes to a fresh-context pre-reviewer (the "Peer review" vendor, `review.pre`'s model) before the Lead sees it. It looks for what a careful read finds, including (rev 5.36) errors swallowed or hidden and important cases with no test. Its findings go to the Peer only and block nothing. If it finds nothing, never answers or disappears, the Lead is told as usual (it is skipped after 30 minutes without an answer). While it runs, the digest marks the task row with `(pre-review)`; its brief lists the spec lines the task verifies. A Peer that answers findings with text only and no report is nudged, then the Lead is told it stopped without reporting. The task's reviewer gets the pre-review's findings in its brief (`## Pre-review findings`, rev 5.30) and checks how the Peer handled each one. Turn it off with `flags.preReview: false`.

## The Lead wakes only for judgment (rev 5.35)

Measured on 2026-12-17, the Lead was a third of a project's Claude cost: it woke for every commit, review and approval, and rewrote its whole plan for each small change.

- **Autopilot (`flags.leadAutopilot`, default on).** After a green commit (or a pre-review with no findings) the plugin starts the task's reviewer. A clean pass of a task whose Peer reported `done` is accepted by the plugin; its non-blocking findings become open items (the digest shows `Open items: N`). A task's first and second failed reviews go straight to its Peer, with a line telling it to fix the rule of each finding or `slp_challenge` one that contradicts the spec. The Lead hears of a review only for a third fail, a finding outside the spec, a `done_with_concerns` report, or a refusal (the notice names the reason). It also hears once when tasks become ready, and once when every task is accepted or dropped (decide the open items, then the final review). A behind task the plugin accepted lands through the merge queue without a "merged" notice; failures still reach the Lead.
- **`slp_rule touch`.** `touch: [{task, add: [paths]}]` widens a running task's touch set without a plan version; the Peer is told. Refused for a `contract:` path, another feature's path, a path a task that may run alongside holds, and an accepted or dropped task. Green evidence stays valid while the touch set only grows.
- **`slp_plan` patch.** `base` (the latest version), `changes` (required; the Supervisor sees it), `tasks` (only new or changed ones), `drop`, `sections` (`[{heading, markdown or null}]`). The plugin builds the full plan, so every check runs as before. A full plan that leaves out a path a ruling added gets a `touch_dropped` warning.
- **`slp_approve_plan note`.** What the Supervisor tells the Lead rides in the approval message.
- Set `flags.leadAutopilot: false` in `~/.slp/config.json` to go back to the Lead doing each step. Agents created before the reload keep their old prompt.

## Anti-pattern rules (rev 5.29)

Five prompt rules taken from vhlam.com's "10 Anti Pattern kinh điển khi làm việc với Coding Agent" and outside sources. Nothing new is refused; there is no setting.

- **No weakened tests.** A Peer never deletes, skips or loosens an existing assertion, and never changes code outside its task only so a test passes. A test the spec changes is updated and named in the report with its spec line. The task reviewer lists every changed existing test; one with no reason is a finding.
- **Splits and bridging code.** The Lead splits a task only for a real dependency, an H# to verify or a rollout limit, and asks "if we went straight to the end state, what would break?". Code that only bridges old and new names the task that removes it; the Peer marks it `temporary: removed by <task>`, and the final review reports any that no task removes.
- **A solution you name is the current choice.** When you name a technology or mechanism, the Supervisor asks what it must guarantee and records the solution as a "current choice" the Lead may challenge, unless you give a reason it must be that one.
- **Plans in steps.** When later work depends on what an H# task finds, the plan names that part "planned after H#" and a new plan version follows. The final review waits until every Example has a task.
- **Outside the repo.** In the survey, what a provider, carrier or other team decides is a gap that names who answers it; one that could change the design becomes an H#.

## QA (rev 5.17)

Before you see the ship package, a QA agent runs the feature the way its user would: a headless browser for a UI, real HTTP calls for an API, the commands for a CLI, a short script for a library.

- The spec must have a `## Examples` table: one row per example, ids `E1`, `E2`…, with what the user does and what they see. The Supervisor shows you exactly this table when you approve the spec, so you approve what QA runs. An optional `## Run` section says how to start the app (command, URL, test accounts, config files not in git such as `.env`).
- QA runs after the Lead accepts the feature and its final review is clean, and before the ship package. The plugin makes a throwaway worktree at the feature head, runs the spec's setup, and starts QA there. QA runs every `E#` row, then everything else the spec says, and submits one result: each row `pass` / `fail` / `unclear` / `blocked`, plus other points (`F#`, including `note`). A bug that is already on the base branch is a `note`, not a `fail`.
- Fail points go to the Lead as new tasks, then QA runs again. Unclear points come to you in one question. After `limits.qaRounds` (default 2) rounds in a row that still fail, the Supervisor asks you: fix more, or ship with them. A round with only blocked points does not count.
- The ship package needs a QA result on the exact feature head: a commit after QA (a fix, a base merge) needs a new run.
- The evidence lands in `~/.slp/<project>/features/<slug>/qa/<n>/`.
- `flags.qa: false` turns the step off; the `## Examples` table is still required.
- QA needs the `slp-qa` provider in `~/.paseo/config.json` (the README's install script adds it). Without it the other roles start as before, but `slp_qa` refuses and names this entry, and with `flags.qa` on a feature cannot ship. A QA agent profile is optional while `slp-qa` extends `claude`: without one, QA runs `claude-opus-5-5` with thinking `high`. If you point `slp-qa` at `codex`, add a QA profile with a model.

## Parallel Peers (rev 5.27)

- Tasks run at the same time when neither depends on the other and their touch sets do not overlap, up to `limits.peersPerFeature` per feature (and `limits.maxWriters` per repo). `slp_plan` shows the schedule it derives; touch sets that name whole directories or share hub files (copy files, registries) make tasks run one after the other.
- While Peers run, the plugin checks every two minutes and at each report whether one edits a file another running task touches. It tells the Lead and both Peers once; it stops nobody.
- A task accepted after another task merged into the feature branch goes through a merge queue: `slp_accept` answers at once that the task is queued (or merges at once when the feature head is already inside the task's commit). The plugin merges the branch into the task's worktree, runs the task's verify and the merged tasks' verifies there (never the full suite), and merges only when they pass. A conflict or a failure goes back to the task's Peer, who fixes it in the worktree, runs verify and reports; the plugin makes the commits. The next review covers only what the Peer changed.
- Each running task holds a slot number, passed as `SLP_SLOT` to its Peer, its reviewer and its verify runs (0 for the Lead's runs, the final review and QA). A repo whose tests share a database or ports can use it to pick its own, for example `test_$SLP_SLOT`. A takeover Peer keeps the slot of the task it takes over.
- The Supervisor's status pack gains a "Parallel work" section: running tasks, the merge queue, tasks sent back after a check, and open overlaps.

## Supervisor host work

The Supervisor does the host work in your checkout, so you rarely need a terminal: installing packages, editing config templates (`.env.example`), local commits and merges, running the real thing. It runs them in its own shell.

**The mode you pick on the Supervisor tab decides how often it asks you.** You can change it at any time; it applies from the next request. The popups are Claude Code's; the plugin adds no rules of its own.

| Mode | The Supervisor asks you |
|---|---|
| Plan | Claude Code only reads; switch the mode for host work |
| Always Ask | for every command and edit Claude Code does not allow on its own (it runs simple read-only commands by itself) |
| Accept File Edits | for shell commands outside what Claude Code allows on its own; file edits and file commands such as `rm -rf` inside the working folder run without asking |
| Auto | when Claude's classifier says so; what it approves never reaches the plugin |
| Bypass | never |

- The plugin only refuses a shell command that calls `paseo`, and the Paseo MCP tools; it allows the `mcp.allow` servers' tools. Everything else that asks is yours to decide in the app.
- **Remote mode:** the Supervisor pushes the base branch only after you say yes in one line. If the remote refuses (branch protection), it tells you in one line, with the command or the PR link for you to finish. The feature branch and its PR go only through `slp_ship`.
- **Supervisor commits on the base branch** are recorded (`host_commit`), shown to you in one line, passed to the Lead to merge, and listed in the ship package (first 10 commits and files, then "+N more"), including commits it pushed in the same turn. In remote mode, commits that arrive by a pull are not recorded. A commit that changes a protected file (git hooks, `paseo.json`, agent settings), a secret file or a nested repo is named in the Supervisor's and the Lead's notice and gets its own line in the ship package. The Supervisor does host work only; feature code still goes Lead → Peer → verify → review.
- **The Lead can use the web** (`WebFetch`, `WebSearch`, registries, `curl`) without asking you. The cost: a hostile page could steer the Lead, and the Lead can read and send anything your user can.
- **Peers, reviewers and QA never show a popup.** A request that reaches the plugin is refused at once, and the agent is told to ask the Lead (QA: the Supervisor). The Lead runs in Bypass and asks only if you change the mode on its tab.
- **`mcp.allow`:** MCP servers for the Lead (`lead`) and the Supervisor (`supervisor`), empty by default. Example:

  ```json
  { "mcp": { "allow": { "lead": { "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" } } } } }
  ```

  Warning: declare remote, read-only docs servers only (context7, nia). The plugin cannot tell which tools only read, and it allows all of them. A stdio server runs on your machine with your rights. A server with write tools (GitHub, Supabase) goes around the ship gate. The names `paseo` and `slp` are refused, and Peers, reviewers and QA never get these servers.
- **Language:** the Supervisor answers in the language of your latest message, and it and the Lead write to each other in your language. Everything else stays English: Lead ↔ Peer messages, task briefs, reports, and the brief, spec and plan files.
- **Collapsed messages:** each message the plugin routes between agents shows as one line in the timeline (`Lead · <slug>`, `Watch #12 · <slug>`, `Plugin · …`, by sender only; `+N` when one delivery carries several messages); click it to read the full text. What you type is never collapsed.

## Trust model and security (rev 5.17)

SLP no longer walls its agents in. You chose this after hearing what each layer protected:

- No agent runs in a sandbox, and SLP adds no deny rules. The Lead, Peer impl, QA and the reviewer run in Bypass (Codex: full access); the Supervisor keeps the mode you pick.
- Every agent can read `~/.slp`, your keys and secret files, and can reach the Paseo daemon (`127.0.0.1:6767` accepts local clients without auth), so it could approve on your behalf.
- The spec and ship approvals catch mistakes, not an agent that acts against you on purpose. "Feature branches and PRs go only through `slp_ship`" is a prompt rule; the plugin no longer refuses `git push` or `gh pr`.
- The plugin itself runs unsandboxed on your machine, like every Paseo plugin.
- You accepted this risk (spec §13).

What stays: the quote check on your approvals, one worktree per role, the commit filter, verify after every report, cross-vendor review, watch packs, and the Claude isolation flags (no settings, hooks or MCP servers from your setup or the repo).

**The commit filter.** The plugin leaves two kinds of files out of every commit: secret-looking files (`.env*` except `.env.example`/`.sample`/`.template`, `*.pem`, `*.key`, SSH keys, `*.p12`, `credentials.json`), and hook or agent-settings files (`.husky`, `.githooks`, the repo's `core.hooksPath`, `.claude`, `.codex`, `.mcp.json`, `paseo.json`). A Peer that changes only such files gets its report rejected. A Peer that commits such a file itself (or commits one and deletes it again) is not accepted: the Lead is told which file. These filters catch mistakes; they do not stop an agent that wants around them.

Recommended:
- Turn on **branch protection** for the base branch on the remote, so a push there needs a PR.
- Keep **production keys out of repos** SLP works on. Keys exported in your shell reach every agent.
- Check the diff before you approve a ship.

## Paseo 0.14 and later

From 0.14, Paseo closes an agent's runtime after an hour without activity and reopens it on the next message (`agents.idleRuntimeCleanup`, on by default). That is the usual state of a Lead or Supervisor waiting for your approval. Since rev 5.14 the plugin keeps such an agent when Paseo still holds its saved session, tells its parent (the Lead for a Peer, the Supervisor for the Lead) in one line, and delivers the next message to it, which should reopen it. If that message fails, the plugin treats the agent as gone and tells the parent to start a new one. This is built from Paseo's type declarations and tested only against a fake Paseo; it has not run on 0.14 or later. Until it has, turn the cleanup off in `~/.paseo/config.json` before you upgrade: add `"idleRuntimeCleanup": false` inside the existing `"agents"` object (next to `"providers"`), keep the rest of the file as it is, then run `$PASEO reload --json`.

```json
{ "agents": { "providers": { "…": "unchanged" }, "idleRuntimeCleanup": false } }
```

## Notifications (Paseo 0.18 and later)

Paseo notifies a finished turn only once until you open the tab, and SLP's own messages keep the Supervisor's turns coming, so the turn that asks you something often goes by without a notification. On Paseo 0.18 or later the plugin sends its own notification for each thing waiting on you: spec approval, ship approval, a challenge only you can decide, and a permission an SLP agent is asking for. It sends one within 30 seconds of the wait starting, and a second one with the reminder after `limits.humanReminderMinutes`. A spec version that follows an approved one gets no notification at once (the Supervisor may approve it itself): only the one reminder after `limits.humanReminderMinutes`, if nobody has approved it by then. Since rev 5.33 clicking it opens Paseo, not a particular tab: a notification tied to a tab was dropped while that tab was in front and Paseo's window showed, even when you were working in another app. The body says which feature and, for a permission, which agent. Brainstorm questions get no notification of their own yet.

Paseo picks the channel. If you have used the Mac in the last 3 minutes, the notification shows on the desktop, so let macOS show Paseo's notifications (System Settings → Notifications → Paseo). If you have been away longer, it goes as a push to a phone paired with the Paseo app; with no phone paired, it is lost. On Paseo older than 0.18 there is no plugin notification and only the reminder in the Supervisor's tab is left.

## Upgrading to rev 5.17

Before rev 5.17, SLP ran each role in a sandbox with deny lists, network allow lists, offline dependency installs and a `slp_host_run` tool for commands that needed to leave the Supervisor's sandbox. All of that is gone.

- **Start new SLP agents** (Supervisor, Lead) after the upgrade. An agent created before it keeps the config Paseo saved for it: the old sandbox, and the old prompt that still mentions `slp_host_run`.
- **A Codex Supervisor:** finish its in-flight features before you upgrade. Its rollouts live in `~/.slp/codex-home`; after the upgrade a Codex Supervisor opens with `~/.slp/codex-home-supervisor` (the plugin sets the home each time Paseo opens the session), so it cannot find them.
- **An in-flight feature whose spec was approved before rev 5.17** has no `## Examples` table, so `slp_qa` refuses it and it cannot ship with `flags.qa` on. Have the Lead write a new spec version with the table (the Supervisor approves it unless it changes something on your side: the goal; scope or cost; a decision you made; an action that cannot be undone or leaves the machine), or set `flags.qa: false` in `~/.slp/config.json` for that run (then `$PASEO plugin reload slp`).
- **Add the `slp-qa` provider** if your `~/.paseo/config.json` predates it: `"slp-qa": { "extends": "claude", "label": "SLP QA", "paseoTools": { "enabled": false } }` next to the other `slp-*` providers, then `$PASEO reload --json`.
