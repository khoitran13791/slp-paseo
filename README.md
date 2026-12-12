# SLP on Paseo — usage guide

SLP is a Paseo plugin that runs a feature with a small team of agents. You talk to one agent, the **Supervisor**:

1. The Supervisor brainstorms the feature with you.
2. A **Lead** turns the brainstorm into a spec and a plan.
3. **Peer impl** agents (Claude) write the code, one task at a time, each in its own worktree.
4. A **Peer review** agent (Codex) reviews each task, and once every task is in, the whole feature.
5. A **QA** agent (Claude) runs the finished feature end to end, the way its user would, before you see the ship package.

You make three kinds of decisions: the answers in the brainstorm, the approval of the first spec version, and the ship approval. A later spec version that carries only the Supervisor's own amendments the Supervisor approves itself (`slp_approve_spec`); the ship package lists those under "Decided without you". Merging into `main` stays with you.

Design and rationale: [`docs/superpowers/specs/2026-10-21-slp-paseo-design.md`](docs/superpowers/specs/2026-10-21-slp-paseo-design.md). Live test reports: [`docs/research/`](docs/research/).

> **Status:** ready for a pilot on your own repo, with you watching the first run. So far the live tests cover only features with a single task. They have not yet covered several tasks in one feature, pushing to a real remote with a PR, or the challenge/hypothesis path.

## Requirements

| What | Version / state | Why |
|---|---|---|
| macOS + Paseo desktop | 0.12.0 or later (`paseo-plugin.json`); tested live on 0.12.0 only | The plugin runs inside the local daemon. On 0.14 or later, see "Paseo 0.14 and later" below |
| Claude Code CLI | tested with 2.1.308 | Supervisor, Lead, Peer impl |
| Superpowers plugin for Claude Code | installed in Claude Code's plugin cache | The Claude roles load it. If it is missing, they start without it and the plugin logs a warning (`runtime.claudePluginDir` points to another copy) |
| Codex CLI | 0.163 or later, logged in (`~/.codex/auth.json`) | The reviewer |
| Node | 22, first on `PATH` in a login shell | Plugin and verify commands. If nvm and Homebrew both install Node, check that nvm comes first in `~/.zshenv` **and** `~/.zprofile` |
| git | any recent version | Worktrees, commits, merges |
| `gh` | logged in (`gh auth status`) | Only to open a PR: always with `ship.openPr: true`; with the default `"auto"`, only when the remote is on github.com |

The Paseo CLI is not on `PATH` by default:

```bash
PASEO=/Applications/Paseo.app/Contents/Resources/bin/paseo
```

The repo you run SLP on must:
- be your own code with no content from outside, such as issues or PRs from strangers or vendored third-party code. The reviewer setup is accepted for that case only (spec §13);
- have at least one commit on the base branch (with a remote, default `origin/main`; without one, the branch checked out in the main checkout). An empty repo is fine, but a repo with no commits is not, because every worktree is cut from that branch. Starting from scratch works: the first task can lay out the project;
- have no git config that runs commands (fsmonitor, filter or diff drivers). SLP refuses to start agents in such a repo and says why in the plugin logs.

## 1. Install (once)

**Enable plugins.** Plugins are trusted, unsandboxed code: backend plugin code can access your daemon machine, including files, processes, credentials and network services. Turn them on in **Settings → Plugins → Enable plugins**, or set `"pluginsEnabled": true` in `~/.paseo/config.json`.

**Add the 5 providers and 4 agent profiles.** Back up `~/.paseo/config.json` first, then run:

```bash
cp ~/.paseo/config.json ~/.paseo/config.json.bak-before-slp
python3 -I - <<'EOF'
import json, os, random, string, time
p = os.path.expanduser("~/.paseo/config.json"); c = json.load(open(p))
c["pluginsEnabled"] = True
off = {"enabled": False}
prov = c.setdefault("agents", {}).setdefault("providers", {})
prov["slp-supervisor"] = {"extends": "claude", "label": "SLP Supervisor", "paseoTools": off}
prov["slp-lead"] = {"extends": "claude", "label": "SLP Lead", "paseoTools": off}
prov["slp-peer-impl"] = {"extends": "claude", "label": "SLP Peer impl", "paseoTools": off}
prov["slp-peer-review"] = {"extends": "codex", "label": "SLP Peer review", "paseoTools": off}
prov["slp-qa"] = {"extends": "claude", "label": "SLP QA", "paseoTools": off}
pid = lambda: "agent_profile_%s_%s" % (format(int(time.time() * 1000), "x"), "".join(random.choices(string.ascii_lowercase + string.digits, k=11)))
mine = [
    {"name": "Supervisor", "provider": "slp-supervisor", "model": "claude-opus-5-5", "modeId": "default", "thinkingOptionId": "high"},
    {"name": "Lead", "provider": "slp-lead", "model": "claude-opus-5-5", "modeId": "default", "thinkingOptionId": "xhigh"},
    {"name": "Peer impl", "provider": "slp-peer-impl", "model": "claude-sonnet-5-5", "modeId": "default", "thinkingOptionId": "high"},
    {"name": "Peer review", "provider": "slp-peer-review", "model": "gpt-6-astra", "modeId": "auto", "thinkingOptionId": "xhigh"},
]
d = c.setdefault("daemon", {})
d["agentProfiles"] = [x for x in d.get("agentProfiles", []) if not str(x.get("provider", "")).startswith("slp-")] + [{"id": pid(), **x} for x in mine]
json.dump(c, open(p, "w"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
EOF
$PASEO reload --json
```

`reload` should list `agents.providers`, `daemon.agentProfiles` and `pluginsEnabled` under `appliedPaths`. The Paseo tools stay off for every SLP role: they talk only through the plugin.

The `slp-qa` provider (added in rev 5.17) is the JSON entry `"slp-qa": { "extends": "claude", "label": "SLP QA", "paseoTools": { "enabled": false } }`. Without it the other roles start as before, but `slp_qa` refuses and names this entry, and with `flags.qa` on (the default) a feature cannot ship. A QA agent profile is optional while `slp-qa` extends `claude`: without one, QA runs `claude-opus-5-5` with thinking `high`. If you point `slp-qa` at `codex`, add a QA profile with a model.

`~/.slp/config.json` is optional; create it only to change a setting below (example: [`docs/examples/slp-config.example.json`](docs/examples/slp-config.example.json)).

**Install the plugin:**

```bash
cd ~/Documents/Projects/slp-paseo/plugin && npm install && npm run typecheck
$PASEO plugin install "$PWD"
$PASEO plugin ls          # slp should show "running"
```

The plugin reads `~/.slp/config.json` only when it starts. After you change that file, run `$PASEO plugin reload slp`.

## Use it on any repo

Everything above is done once per machine. There is no per-project step: open the repo in Paseo and start a Supervisor there (section 2).

- The repo must be a **main checkout** (the folder with the real `.git` directory; a git worktree or a submodule is refused), and with no git config that runs commands (fsmonitor, filter or diff drivers). If one of these is wrong, the Supervisor does not start and the error says how to fix it.
- **Local mode:** a repo without the `ship.remote` remote (`origin` by default) works too. Features start from the branch checked out in the main checkout (its latest commit; uncommitted changes are not included), and ship leaves `feat/<slug>` in the repo and nothing is pushed; after you approve the ship, the Supervisor merges it into the base itself as a host chore. The Lead's first message and the ship package's "On approval" line say the branch stays in the repo.
- The project is named after the repo's folder, as a lowercase slug (`My App` → `my-app`). A second repo with the same folder name gets a suffix from a hash of its path (`api-3f2a`), longer if that name is taken too. So does a repo named like one of SLP's own folders in `~/.slp` (`codex-home`, `codex-home-supervisor`, `codex-runner`). A repo keeps its name once registered.
- With a remote, each feature starts from the remote's default branch, fetched when its Lead starts (`origin/HEAD`, else the upstream of the checked-out branch, else `origin/main`, else `origin/master`). Commits you have not pushed are not included. If the fetch fails (no network), the Lead still starts from the remote branch already in your repo, and the Supervisor tells you the base may be stale; `slp_merge_main` brings it up to date later.
- The Lead finds the command that runs the repo's whole test suite (the one CI runs, else `package.json`, a Makefile and so on), runs it once, and writes it with the result in the spec's `## Verify` section. You approve it with the spec, and the feature ships only when that command passes. In a repo with no tests yet, the feature's first tasks set up what it runs. If the runner passes when it finds no tests (for example `node --test`), the Lead records a command that also fails when no test runs, so a feature that deletes every test cannot ship.
- SLP worktrees start without dependencies. In a repo with dependencies the Lead also records a **setup** command in `## Verify` that installs them (for example `pnpm install --frozen-lockfile` or `npm ci`; it runs online). You approve it with the spec; the plugin runs it in every new Peer, reviewer and QA worktree and before the ship verify. A feature that needs a new package needs nothing from you: the spec names the package and version, the Peer adds it (`pnpm add …`), and the lockfile change goes through verify and review like any other code. If `pnpm` is not on the agents' `PATH`, `corepack pnpm` still works.
- Verify and setup run as a plain shell (`sh -c`) in the worktree, with network and `localhost` and the plugin's environment, so a test may start a dev server or Playwright.

SLP adds no files to the repo. Its records live in `~/.slp/<project>/`, the list of repos it has taken on in `~/.slp/projects.json`, its worktrees in `~/.slp-worktrees/<project>/`, and only the feature's code reaches the repo, on `feat/<slug>`.

### Features across several repos (rev 5.21)

A feature may change more than one repo, for example a desktop app and the web app it ships. Start the Supervisor in one of them (the home repo) and tell it about the other; it passes the other repo's main checkout path in `slp_brief`. Each extra repo must pass the same checks as the home repo (a main checkout, no git drivers, at least one commit) and must not have a `feat/<slug>` branch yet.

- The Lead gets a worktree on `feat/<slug>` in every repo of the feature, cut from that repo's own base (local mode when it has no remote).
- The spec lists the repos in `## Repos`, has a `### <repo>` subsection of `## Verify` for each repo (the home repo included), and a `## Run` that says how to run them together. You approve it once.
- Each plan task works in one repo. Its Peer, review and merge run there, with that repo's setup. `limits.maxWriters` counts per repo.
- The final review and QA get a worktree of every repo at its head, and count only while no repo moves.
- One ship package verifies every changed repo. `slp_ship` pushes and opens a PR per repo (each PR names the other branches under "Same feature"); a repo without changes is skipped. Called again, it does only what is missing.
- Features homed in a shipped repo, or that joined one, are told to run `slp_merge_main` after you merge.

SLP's records stay in the home repo's `~/.slp/<project>/`; worktrees of an extra repo live in `~/.slp-worktrees/<its project name>/`.

### Settings you may want to change

All keys are optional; defaults are in [`plugin/server/config.ts`](plugin/server/config.ts).

| Key | Default | Meaning |
|---|---|---|
| `ship.openPr` | `"auto"` | `"auto"`: push `feat/<slug>`, and open a PR with `gh` only when the remote is on github.com and `gh auth status` passes; otherwise push only, and the ship package says why. `true`: always push and open a PR (a `gh` failure is an error; calling ship again only retries the PR, and if no PR can be opened you can tell the Supervisor to finish without one). `false`: push only. GitHub Enterprise needs `true` |
| `ship.remote` | `origin` | Where `feat/<slug>` is pushed. A repo without it runs in local mode |
| `watch.intervalMinutes` | `15` | How often the Supervisor gets a status pack |
| `limits.humanReminderMinutes` | `30` | When the Supervisor reminds you of a decision still waiting on you (and, on Paseo 0.18 or later, when you get the second notification) |
| `limits.verifyTimeoutSeconds` | `900` | Longest a single verify run may take |
| `limits.maxWriters` | `2` | Peer-impls running at once in one project |
| `models.allowed` | `[]` (any) | Models a plan may assign to a task |
| `review.task` | `{ "model": null, "thinkingOptionId": null }` | Model and thinking of each task's reviewer; `null` keeps the "Peer review" profile's. The final review always uses the profile (see "Final review" below) |
| `flags.finalReview` | `true` | One review of the whole feature before QA and ship (see "Final review" below). If `false`, QA and the ship package do not wait for it |
| `mcp.allow` | `{ "lead": {}, "supervisor": {} }` | MCP servers added for the Lead and the Supervisor, each as name → definition (same shape as Claude Code's `mcpServers`). See "Supervisor host work" below |
| `flags.supervisorPlanApproval` | `true` | The Supervisor checks and approves the Lead's plan. If `false`, plans are approved automatically |
| `flags.qa` | `true` | Run QA before the ship package (see "QA" below). If `false`, `slp_qa` says "QA is off" and the ship package does not need a QA result |
| `flags.survey` | `true` | The Lead surveys the repo before you choose the feature's direction (see "Survey" below). If `false`, the flow is as in rev 5.17 (a live Lead still gets clarifications via `slp_send`): no survey step, no plan-size warning |
| `limits.qaRounds` | `2` | QA rounds in a row that still find a `fail` before the Supervisor asks you: fix more, or ship with those points |
| `limits.shipWaitSeconds` | `40` | Longest `slp_ship_package` waits for the full suites before it answers "still running"; the run goes on and the Supervisor is told when it ends |
| `sandbox.runner` | `[]` (`sh -c <command>` in the worktree) | How verify and setup run. An older value (`codex sandbox -P slp-verify …`) still works; delete the key to get the plain shell |

**Removed in rev 5.17:** `sandbox.hostRunner`, `sandbox.denyRead`, `sandbox.claudeAllowedDomains` and `sandbox.registryDomains`. If your `~/.slp/config.json` still has them, the plugin ignores them and writes one warning line to its log (`$PASEO plugin logs slp`); nothing fails. Delete them to silence the warning.

## 2. Run a feature

1. **Open the repo in Paseo** as a workspace (it gets the project's normal sidebar entry).
2. **Start the Supervisor:** new agent → model chip → **Profiles** → **Supervisor**. Use the profile, not the plain Claude model: SLP only takes over agents of the `slp-*` providers.
3. **Say what you want**, in your own language. The Supervisor answers in the language of your latest message. The brief, spec and plan are always written in English.
4. **Brainstorm.** The Supervisor asks one question at a time, usually with options A/B/C. Answer with a letter or in your own words. For hard questions it may call the Lead in early, and a `[Lead] <slug>` workspace then appears in the sidebar. Right after the first brief the Supervisor calls the Lead in to survey the repo (see "Survey" below); you then pick the direction from one table.
5. **Approve the spec.** The Supervisor walks you through it: what it does, a table of example inputs and results, the decisions the Lead added, the verify command with its baseline result and what makes it fail when no test runs, and the file path. To approve, send a short message that is only a yes: `duyệt`, `ok`, `yes`, `lgtm`. To ask for changes, say what to change. This is the first version only: a later version that carries only the Supervisor's amendments (wording, a technical detail, a correction to match what was run) the Supervisor approves itself. Anything on your side still comes to you: the goal; scope or cost; a change to a decision you made; an action that cannot be undone or leaves the machine; ship.
6. **Let it work.** The Supervisor checks the Lead's plan. Then the Lead runs the tasks one at a time:
   - a Peer impl writes the code in its own worktree, with tests first;
   - the plugin commits its work and runs the task's verify;
   - a Codex reviewer checks the commit;
   - failed reviews go back for repair.

   Peers and reviewers run as background agents and do not crowd the sidebar.

   When the Lead reports the feature accepted, the Supervisor starts **QA** (see "QA" below). Fail points go back to the Lead as new tasks; the Supervisor asks you only about unclear points, or after `limits.qaRounds` rounds that still fail.
7. **Ignore the watch packs.** Every `watch.intervalMinutes` the Supervisor tab gets a block that starts with `[SLP watch #N · <slug>] For the Supervisor; no action needed from you.` If something needs you, the Supervisor tells you in a normal message, and the pack shows `Waiting on human: …`.
8. **Approve the ship.** The Supervisor shows the ship package:
   - the summary;
   - the test results;
   - the QA result: points that are not a pass first (fail, unclear, blocked, note), then every example row and what QA checked;
   - the review history;
   - an "On approval" line saying exactly what will happen: push `feat/<slug>`, plus a PR or not, or (local mode) leave `feat/<slug>` in the repo. Ship does no more than that line, even if the config or the remote changes afterwards.

   Reply with the phrase it asks for (for example `ok ship`), alone in the message. If you approve a new spec that changes the verify command after the package was shown, that package cannot ship: the Supervisor builds a new one, which runs the new command.
9. **Merge it yourself.** Review the PR, or the pushed branch, and merge it as you normally would.

### How approvals are checked

The plugin accepts an approval only if your **latest** message to that agent is a plain yes:
- It must contain no question mark and no negation ("chưa duyệt", "khoan", "don't ship", "wait").
- It must contain nothing other than approval words, filler words, a version number or the feature name.
- "ok, but explain the risks first" approves nothing.
- Send notes in a separate message *before* the yes, because a later message replaces an earlier approval.
- You can also approve the spec in the Lead's tab, and the Supervisor is told.

### Talking to the agents

- Talk to the **Supervisor**. You may also write to the Lead in its tab.
- Leave Peers and reviewers alone: they take instructions from the Lead.
- To change your mind midway, tell the Supervisor. If the goal itself changes, the feature is halted and the Supervisor brainstorms the new goal with you.
- The Supervisor shows permission popups, and how often depends on the mode you pick on its tab (see "Supervisor host work" below). The Lead runs in Bypass and rarely asks: only if you change the mode on its tab. Peers, reviewers and QA never ask. Approve a popup only if you understand the request.

## 3. Where things are

| What | Where |
|---|---|
| Brief, spec, plan versions | `~/.slp/<project>/features/<slug>/{brief,spec,plan}.vN.md` |
| Event log, digest, task reports | `~/.slp/<project>/features/<slug>/events.jsonl`, `digest.md`, `reports/` |
| QA evidence (screenshots, logs, scripts, `result.json`) | `~/.slp/<project>/features/<slug>/qa/<n>/`, one folder per QA round; kept after the run |
| Design rounds, task screenshots, Lead's scratch folder | `~/.slp/<project>/features/<slug>/design/`: `<round>/` (with `round.md`), `tasks/`, and `work/` (the Lead's scratch folder; the plugin never writes there) |
| Human messages SLP recorded | `~/.slp/<project>/project.jsonl` |
| Worktrees | `~/.slp-worktrees/<project>/`: `feat-<slug>` (Lead), `slp-<slug>-T<n>-<k>` (Peer), `slp-<slug>-qa-<n>-…` (QA, removed after the round) |
| Plugin output | `$PASEO plugin logs slp` |

The plugin removes Peer and reviewer worktrees when a task is accepted. The Lead's `feat-<slug>` worktree stays after shipping. Remove it with `git -C <repo> worktree remove ~/.slp-worktrees/<project>/feat-<slug>`; the branch stays.

## 4. Troubleshooting

| Symptom | Check |
|---|---|
| The Supervisor has no `slp_*` tools and behaves like plain Claude | It was not started from the **Supervisor** profile, its folder is not inside a git main checkout (the error says which), or the plugin is not running (`$PASEO plugin ls`, `$PASEO plugin logs slp`) |
| `SLP config invalid: …` in the logs | Fix `~/.slp/config.json`, then `$PASEO plugin reload slp` |
| "SLP will refuse to start agents here" | The repo's git config runs commands (fsmonitor, filter or diff driver). Remove them |
| Verify fails with "cannot verify: …" | The verify runner failed (`sh -c true` did not exit 0). If `~/.slp/config.json` sets `sandbox.runner`, check that command, or delete the key for the plain shell |
| Verify or tests use the wrong Node | The daemon's `PATH` comes from a login shell. Check that `zsh -lc 'node --version'` prints 22 |
| An approval is not accepted | Send a new message that is only the yes word, with nothing else in it. If you named a version (`duyệt v1`) and the Lead has written a newer spec since, the Supervisor shows you the new one first |
| The digest says `Ship: pushed … PR not opened yet` | The push worked and `gh pr create` failed. Fix `gh` (`gh auth status`) and ask the Supervisor to ship again: it opens the PR without pushing again, and does not ask you to approve again. If a PR cannot be opened here (the remote is not on GitHub), tell the Supervisor to finish without a PR; it ends the feature with the branch already pushed. The Supervisor is also reminded after `limits.humanReminderMinutes` |
| An agent stops with `401 OAuth access token has expired` | The Claude CLI that Paseo runs is logged out. Run `claude auth login` in a terminal, then send the agent any message |
| An agent shows an error (its process crashed) | The plugin records `turn_failed` and delivers the next message to it, which restarts it: a Peer gets a nudge, and a Lead's crash is reported to the Supervisor. If a message to it fails, the plugin retires it and tells its parent to start a new one |
| The app shows a stale card, timer or tab | **View → Reload** in the Paseo app |
| An agent needs a reload | ⌘K → **Reload agent** in the app. `paseo agent reload` cannot find agents in background workspaces |

## Trust model (rev 5.17)

SLP no longer walls its agents in. You chose this after hearing what each layer protected:

- No agent runs in a sandbox, and SLP adds no deny rules. The Lead, Peer impl, QA and the reviewer run in Bypass (Codex: full access); the Supervisor keeps the mode you pick.
- Every agent can read `~/.slp`, your keys and secret files, and can reach the Paseo daemon (`127.0.0.1:6767` accepts local clients without auth), so it could approve on your behalf.
- The spec and ship approvals catch mistakes, not an agent that acts against you on purpose. "Feature branches and PRs go only through `slp_ship`" is a prompt rule; the plugin no longer refuses `git push` or `gh pr`.
- You accepted this risk (spec §13).

What stays: the quote check on your approvals, one worktree per role, the commit filter (secret files, hook and agent-settings files never enter a plugin commit), verify after every report, cross-vendor review, watch packs, and the Claude isolation flags (no settings, hooks or MCP servers from your setup or the repo).

Recommended:
- Turn on **branch protection** for the base branch on the remote, so a push there needs a PR.
- Keep **production keys out of repos** SLP works on. Keys exported in your shell reach every agent.

### Upgrading to rev 5.17

- **Start new SLP agents** (Supervisor, Lead) after the upgrade. An agent created before it keeps the config Paseo saved for it: the old sandbox, and the old prompt that still mentions `slp_host_run`.
- **A Codex Supervisor:** finish its in-flight features before you upgrade. Its rollouts live in `~/.slp/codex-home`; after the upgrade a Codex Supervisor opens with `~/.slp/codex-home-supervisor` (the plugin sets the home each time Paseo opens the session), so it cannot find them.
- **An in-flight feature whose spec was approved before rev 5.17** has no `## Examples` table, so `slp_qa` refuses it and it cannot ship with `flags.qa` on. Have the Lead write a new spec version with the table (the Supervisor approves it unless it changes something on your side: the goal; scope or cost; a decision you made; an action that cannot be undone or leaves the machine), or set `flags.qa: false` in `~/.slp/config.json` for that run (then `$PASEO plugin reload slp`).

Before rev 5.17, SLP ran each role in a sandbox with deny lists, network allow lists, offline dependency installs and a `slp_host_run` tool for commands that needed to leave the Supervisor's sandbox. All of that is gone.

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
- Rev 5.26: what the Lead did not read or run (the survey's gaps) is numbered `G1`, `G2`… The plan must say for each one whether it was closed (what was read or run, and the result), is carried by a hypothesis that a task of the plan verifies, or is accepted (why it cannot change the size or the design). A plan that leaves a gap without a status is refused. A later plan version keeps the statuses of the last one.
- Rev 5.26: the survey also has one `concerns` line for each of security, scale, operations and data: "not affected" with the reason, or the concern and where the spec handles it. The Supervisor sends a survey with a missing area back to the Lead; you are not asked.
- Rev 5.26: what the spec says about a tool, a service or the environment outside the repo was run once before the spec, or is a hypothesis. A task that is easy to get subtly wrong (conflict handling, concurrency, migration order) names its `mechanism`: the repo's own pattern with its file, or the design in a few lines. The Peer and the reviewer get it in their briefs.
- In-flight features run as before: a survey recorded before rev 5.26, or sent by a Lead that was started before the plugin was reloaded, has no gap ids, and its plans are asked for no status.
- In-flight features from before rev 5.18 run as before: no survey, no size warning.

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
- Findings outside the spec (rev 5.23): a finding blocks only when the reviewer names the spec line the code breaks (`spec`). A serious finding no spec line covers is `outside_spec`: it does not fail the review. The Lead settles each one (fix, later or drop) in one `slp_rule` with `settle`, and the Supervisor answers once with `slp_settle`. `slp_accept` waits for that answer, and so do `slp_qa` and `slp_ship_package` for the final review. The human is asked only when the two disagree, when the fix changes something the human decided or adds a task or goes over the estimate, or when they want to leave lost data or a security hole unfixed. The ship package lists the outcome in `## Found outside the spec`.
- The Supervisor decides small things (rev 5.24): it resolves spec-level challenges from the Lead or a Peer (`slp_resolve`: reject, or accept as an amendment), approves later spec versions that carry only its amendments, and asks you once with everything bundled. The ship package lists what it decided alone under `## Decided without you`. It cannot replace a decision you made (a D# with source `human`, one you put in force by supersede, or one you told it to keep), and it cannot close a challenge it raised itself: only your answer does. When a version it approves changes the verify or setup command or the Examples you approved, the ship package says what changed.
- An in-flight feature gets the gate on the next plugin reload. Its Lead still has the old prompt, so the first `slp_qa` refusal tells the Supervisor what the Lead must run. Set `flags.finalReview: false` to finish a run without it.

## QA (rev 5.17)

Before you see the ship package, a QA agent runs the feature the way its user would: a headless browser for a UI, real HTTP calls for an API, the commands for a CLI, a short script for a library.

- The spec must have a `## Examples` table: one row per example, ids `E1`, `E2`…, with what the user does and what they see. The Supervisor shows you exactly this table when you approve the spec, so you approve what QA runs. An optional `## Run` section says how to start the app (command, URL, test accounts, config files not in git such as `.env`).
- QA runs after the Lead accepts the feature and its final review is clean, and before the ship package. The plugin makes a throwaway worktree at the feature head, runs the spec's setup, and starts QA there. QA runs every `E#` row, then everything else the spec says, and submits one result: each row `pass` / `fail` / `unclear` / `blocked`, plus other points (`F#`, including `note`). A bug that is already on the base branch is a `note`, not a `fail`.
- Fail points go to the Lead as new tasks, then QA runs again. Unclear points come to you in one question. After `limits.qaRounds` (default 2) rounds in a row that still fail, the Supervisor asks you: fix more, or ship with them. A round with only blocked points does not count.
- The ship package needs a QA result on the exact feature head: a commit after QA (a fix, a base merge) needs a new run.
- The evidence lands in `~/.slp/<project>/features/<slug>/qa/<n>/`.
- `flags.qa: false` turns the step off; the `## Examples` table is still required.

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
- **Peers, reviewers and QA never show a popup.** A request that reaches the plugin is refused at once, and the agent is told to ask the Lead (QA: the Supervisor).
- **`mcp.allow`:** MCP servers for the Lead (`lead`) and the Supervisor (`supervisor`), empty by default. Example:

  ```json
  { "mcp": { "allow": { "lead": { "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" } } } } }
  ```

  Warning: declare remote, read-only docs servers only (context7, nia). The plugin cannot tell which tools only read, and it allows all of them. A stdio server runs on your machine with your rights. A server with write tools (GitHub, Supabase) goes around the ship gate. The names `paseo` and `slp` are refused, and Peers, reviewers and QA never get these servers.
- **Language:** the Supervisor and the Lead write to each other in your language. Everything else stays English: Lead ↔ Peer messages, task briefs, reports, and the brief, spec and plan files.
- **Collapsed messages:** each message the plugin routes between agents shows as one line in the timeline (`Lead · <slug>`, `Watch #12 · <slug>`, `Plugin · …`, by sender only; `+N` when one delivery carries several messages); click it to read the full text. What you type is never collapsed.
- **Approvals:** pronouns (`tao`, `tôi`…) count as filler words, and a one-letter reply (`B`) is accepted when it is the whole message.

## Paseo 0.14 and later

From 0.14, Paseo closes an agent's runtime after an hour without activity and reopens it on the next message (`agents.idleRuntimeCleanup`, on by default). That is the usual state of a Lead or Supervisor waiting for your approval. Since rev 5.14 the plugin keeps such an agent when Paseo still holds its saved session, tells its parent (the Lead for a Peer, the Supervisor for the Lead) in one line, and delivers the next message to it, which should reopen it. If that message fails, the plugin treats the agent as gone and tells the parent to start a new one. This is built from Paseo's type declarations and tested only against a fake Paseo; it has not run on 0.14 or later. Until it has, turn the cleanup off in `~/.paseo/config.json` before you upgrade: add `"idleRuntimeCleanup": false` inside the existing `"agents"` object (next to `"providers"`), keep the rest of the file as it is, then run `$PASEO reload --json`.

```json
{ "agents": { "providers": { "…": "unchanged" }, "idleRuntimeCleanup": false } }
```

## Notifications (Paseo 0.18 and later)

Paseo notifies a finished turn only once until you open the tab, and SLP's own messages keep the Supervisor's turns coming, so the turn that asks you something often goes by without a notification. On Paseo 0.18 or later the plugin sends its own notification for each thing waiting on you: spec approval, ship approval, a challenge only you can decide, and a permission an SLP agent is asking for. It sends one within 30 seconds of the wait starting, and a second one with the reminder after `limits.humanReminderMinutes`. A spec version that follows an approved one gets no notification at once (the Supervisor may approve it itself): only the one reminder after `limits.humanReminderMinutes`, if nobody has approved it by then. Clicking it opens the Supervisor's tab, or the tab of the agent that asks for a permission. Brainstorm questions get no notification of their own yet.

Paseo picks the channel. If you are looking at that tab, nothing is shown. If you have used the Mac in the last 3 minutes, the notification shows on the desktop, so let macOS show Paseo's notifications (System Settings → Notifications → Paseo). If you have been away longer, it goes as a push to a phone paired with the Paseo app; with no phone paired, it is lost. On Paseo older than 0.18 there is no plugin notification and only the reminder in the Supervisor's tab is left.

## 5. Turning it off

```bash
$PASEO plugin disable slp      # keep it installed but stop it
$PASEO plugin remove slp       # uninstall
```

To undo the provider and profile changes, restore `~/.paseo/config.json.bak-before-slp` and run `$PASEO reload --json`. SLP's records stay in `~/.slp/` until you delete them.

## Security notes

- The plugin runs unsandboxed on your machine, and since rev 5.17 so does every agent (see "Trust model" above).
- The plugin leaves two kinds of files out of every commit: secret-looking files (`.env*` except `.env.example`/`.sample`/`.template`, `*.pem`, `*.key`, SSH keys, `*.p12`, `credentials.json`), and hook or agent-settings files (`.husky`, `.githooks`, the repo's `core.hooksPath`, `.claude`, `.codex`, `.mcp.json`, `paseo.json`). A Peer that changes only such files gets its report rejected. A Peer that commits such a file itself (or commits one and deletes it again) is not accepted: the Lead is told which file.
- These filters catch mistakes; they do not stop an agent that wants around them.
- Check the diff before you approve a ship.
