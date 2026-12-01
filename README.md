# SLP on Paseo — usage guide

SLP is a Paseo plugin that runs a feature with a small team of agents. You talk to one agent, the **Supervisor**:

1. The Supervisor brainstorms the feature with you.
2. A **Lead** turns the brainstorm into a spec and a plan.
3. **Peer impl** agents (Claude) write the code, one task at a time, each in its own worktree.
4. A **Peer review** agent (Codex) reviews each task.

You make three kinds of decisions: the answers in the brainstorm, the spec approval, and the ship approval. Merging into `main` stays with you.

Design and rationale: [`docs/superpowers/specs/2026-10-21-slp-paseo-design.md`](docs/superpowers/specs/2026-10-21-slp-paseo-design.md). Live test reports: [`docs/research/`](docs/research/).

> **Status:** ready for a pilot on your own repo, with you watching the first run. So far the live tests cover only features with a single task. They have not yet covered several tasks in one feature, pushing to a real remote with a PR, or the challenge/hypothesis path.

## Requirements

| What | Version / state | Why |
|---|---|---|
| macOS + Paseo desktop | 0.12.0 or later (`paseo-plugin.json`); tested live on 0.12.0 only | The plugin runs inside the local daemon. On 0.14 or later, see "Paseo 0.14 and later" below |
| Claude Code CLI | tested with 2.1.308 | Supervisor, Lead, Peer impl |
| Superpowers plugin for Claude Code | installed in Claude Code's plugin cache | The Claude roles load it. If it is missing, they start without it and the plugin logs a warning (`runtime.claudePluginDir` points to another copy) |
| Codex CLI | 0.163 or later, logged in (`~/.codex/auth.json`) | The reviewer, and the sandbox that runs `verify` |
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

**Add the 4 providers and 4 agent profiles.** Back up `~/.paseo/config.json` first, then run:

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
- **Local mode:** a repo without the `ship.remote` remote (`origin` by default) works too. Features start from the branch checked out in the main checkout (its latest commit; uncommitted changes are not included), and ship leaves `feat/<slug>` in the repo for you to merge; nothing is pushed. The Lead's first message and the ship package's "On approval" line say so.
- The project is named after the repo's folder, as a lowercase slug (`My App` → `my-app`). A second repo with the same folder name gets a suffix from a hash of its path (`api-3f2a`), longer if that name is taken too. So does a repo named like one of SLP's own folders in `~/.slp` (`codex-home`, `codex-runner`). A repo keeps its name once registered.
- With a remote, each feature starts from the remote's default branch, fetched when its Lead starts (`origin/HEAD`, else the upstream of the checked-out branch, else `origin/main`, else `origin/master`). Commits you have not pushed are not included. If the fetch fails (no network), the Lead still starts from the remote branch already in your repo, and the Supervisor tells you the base may be stale; `slp_merge_main` brings it up to date later.
- The Lead finds the command that runs the repo's whole test suite (the one CI runs, else `package.json`, a Makefile and so on), runs it once, and writes it with the result in the spec's `## Verify` section. You approve it with the spec, and the feature ships only when that command passes. In a repo with no tests yet, the feature's first tasks set up what it runs. If the runner passes when it finds no tests (for example `node --test`), the Lead records a command that also fails when no test runs, so a feature that deletes every test cannot ship.
- SLP worktrees start without dependencies, and the sandboxes that run your code have no network. In a repo with dependencies the Lead also records a **setup** command in `## Verify` that installs them offline from this machine's package cache (for pnpm: `corepack pnpm install --frozen-lockfile --offline --store-dir ~/Library/pnpm/store`). You approve it with the spec; the plugin runs it in the sandbox in every new Peer and reviewer worktree and before the ship verify. Install the repo once in its main checkout so the cache has every package. A feature that needs a new package needs nothing from you: the Lead fills the cache (`corepack pnpm …` in a temp copy, online), the Peer adds the package offline, and the lockfile change goes through verify and review like any other code. If `pnpm` is not on the agents' `PATH`, `corepack pnpm` still works.

SLP adds no files to the repo. Its records live in `~/.slp/<project>/`, the list of repos it has taken on in `~/.slp/projects.json`, its worktrees in `~/.slp-worktrees/<project>/`, and only the feature's code reaches the repo, on `feat/<slug>`.

### Settings you may want to change

All keys are optional; defaults are in [`plugin/server/config.ts`](plugin/server/config.ts).

| Key | Default | Meaning |
|---|---|---|
| `ship.openPr` | `"auto"` | `"auto"`: push `feat/<slug>`, and open a PR with `gh` only when the remote is on github.com and `gh auth status` passes; otherwise push only, and the ship package says why. `true`: always push and open a PR (a `gh` failure is an error; calling ship again only retries the PR, and if no PR can be opened you can tell the Supervisor to finish without one). `false`: push only. GitHub Enterprise needs `true` |
| `ship.remote` | `origin` | Where `feat/<slug>` is pushed. A repo without it runs in local mode |
| `watch.intervalMinutes` | `15` | How often the Supervisor gets a status pack |
| `limits.humanReminderMinutes` | `30` | When the Supervisor reminds you of a decision still waiting on you |
| `limits.verifyTimeoutSeconds` | `900` | Longest a single verify run may take |
| `limits.maxWriters` | `2` | Peer-impls running at once in one project |
| `models.allowed` | `[]` (any) | Models a plan may assign to a task |
| `sandbox.denyRead` | `["~/.slp", "~/.paseo", "~/.npmrc", "~/.pypirc", "~/.ssh", "~/.aws", "~/.config/gh"]` | Paths no SLP sandbox may read. Setting it replaces the list (`~/.slp` and `~/.paseo` are always denied), so copy the defaults you keep. npm and pnpm only warn when `~/.npmrc` is denied, but settings you keep there do not reach `setup` or `verify` |
| `sandbox.claudeAllowedDomains` | `[]` | The only network domains the Peer impl's shell may reach; none by default. Dependencies come from the spec's offline `setup`, which does not use this list. Add registries here only if a Peer must download something itself |
| `sandbox.registryDomains` | `[]` | Extra registry domains (for example your company's npm registry) for the Supervisor's sandbox and the Lead's, in every repo. The public registries come from the repo's manifests. Not applied to Peers. `localhost` is dropped |
| `mcp.allow` | `{ "lead": {}, "supervisor": {} }` | MCP servers added for the Lead and the Supervisor, each as name → definition (same shape as Claude Code's `mcpServers`). See "Rev 5.16" below |
| `sandbox.hostRunner` | `["codex", "sandbox", "-P", "slp-host", "-C", "{worktree}", "--"]` | The wide sandbox that `slp_host_run` uses. Change it only if your Codex CLI needs another form |
| `flags.supervisorPlanApproval` | `true` | The Supervisor checks and approves the Lead's plan. If `false`, plans are approved automatically |

## 2. Run a feature

1. **Open the repo in Paseo** as a workspace (it gets the project's normal sidebar entry).
2. **Start the Supervisor:** new agent → model chip → **Profiles** → **Supervisor**. Use the profile, not the plain Claude model: SLP only takes over agents of the `slp-*` providers.
3. **Say what you want**, in your own language. The Supervisor answers in the language of your latest message. The brief, spec and plan are always written in English.
4. **Brainstorm.** The Supervisor asks one question at a time, usually with options A/B/C. Answer with a letter or in your own words. For hard questions it may call the Lead in early, and a `[Lead] <slug>` workspace then appears in the sidebar.
5. **Approve the spec.** The Supervisor walks you through it: what it does, a table of example inputs and results, the decisions the Lead added, the verify command with its baseline result and what makes it fail when no test runs, and the file path. To approve, send a short message that is only a yes: `duyệt`, `ok`, `yes`, `lgtm`. To ask for changes, say what to change.
6. **Let it work.** The Supervisor checks the Lead's plan. Then the Lead runs the tasks one at a time:
   - a Peer impl writes the code in its own worktree, with tests first;
   - the plugin commits its work and runs the task's verify;
   - a Codex reviewer checks the commit;
   - failed reviews go back for repair.

   Peers and reviewers run as background agents and do not crowd the sidebar.
7. **Ignore the watch packs.** Every `watch.intervalMinutes` the Supervisor tab gets a block that starts with `[SLP watch #N · <slug>] For the Supervisor; no action needed from you.` If something needs you, the Supervisor tells you in a normal message, and the pack shows `Waiting on human: …`.
8. **Approve the ship.** The Supervisor shows the ship package:
   - the summary;
   - the test results;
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
- A permission popup means an agent wants something outside its sandbox (for example reading a file outside its worktree). Approve it only if you understand the request.

## 3. Where things are

| What | Where |
|---|---|
| Brief, spec, plan versions | `~/.slp/<project>/features/<slug>/{brief,spec,plan}.vN.md` |
| Event log, digest, task reports | `~/.slp/<project>/features/<slug>/events.jsonl`, `digest.md`, `reports/` |
| Human messages SLP recorded | `~/.slp/<project>/project.jsonl` |
| Worktrees | `~/.slp-worktrees/<project>/`: `feat-<slug>` (Lead), `slp-<slug>-T<n>-<k>` (Peer) |
| Plugin output | `$PASEO plugin logs slp` |

The plugin removes Peer and reviewer worktrees when a task is accepted. The Lead's `feat-<slug>` worktree stays after shipping. Remove it with `git -C <repo> worktree remove ~/.slp-worktrees/<project>/feat-<slug>`; the branch stays.

## 4. Troubleshooting

| Symptom | Check |
|---|---|
| The Supervisor has no `slp_*` tools and behaves like plain Claude | It was not started from the **Supervisor** profile, its folder is not inside a git main checkout (the error says which), or the plugin is not running (`$PASEO plugin ls`, `$PASEO plugin logs slp`) |
| `SLP config invalid: …` in the logs | Fix `~/.slp/config.json`, then `$PASEO plugin reload slp` |
| "SLP will refuse to start agents here" | The repo's git config runs commands (fsmonitor, filter or diff driver). Remove them |
| Verify fails with "cannot verify: …" | The Codex sandbox runner failed. Check `codex --version` and `sandbox.runner` |
| Verify or tests use the wrong Node | The daemon's `PATH` comes from a login shell. Check that `zsh -lc 'node --version'` prints 22 |
| An approval is not accepted | Send a new message that is only the yes word, with nothing else in it. If you named a version (`duyệt v1`) and the Lead has written a newer spec since, the Supervisor shows you the new one first |
| The digest says `Ship: pushed … PR not opened yet` | The push worked and `gh pr create` failed. Fix `gh` (`gh auth status`) and ask the Supervisor to ship again: it opens the PR without pushing again, and does not ask you to approve again. If a PR cannot be opened here (the remote is not on GitHub), tell the Supervisor to finish without a PR; it ends the feature with the branch already pushed. The Supervisor is also reminded after `limits.humanReminderMinutes` |
| An agent stops with `401 OAuth access token has expired` | The Claude CLI that Paseo runs is logged out. Run `claude auth login` in a terminal, then send the agent any message |
| An agent shows an error (its process crashed) | The plugin records `turn_failed` and delivers the next message to it, which restarts it: a Peer gets a nudge, and a Lead's crash is reported to the Supervisor. If a message to it fails, the plugin retires it and tells its parent to start a new one |
| The app shows a stale card, timer or tab | **View → Reload** in the Paseo app |
| An agent needs a reload | ⌘K → **Reload agent** in the app. `paseo agent reload` cannot find agents in background workspaces |

## Rev 5.16: less work for you

The Supervisor now does the host work in your checkout, so you rarely need a terminal: installing packages, editing config templates (`.env.example`), local commits and merges, running the real thing.

**The mode you pick on the Supervisor tab decides how often it asks you.** You can change it at any time; it applies from the next request.

| Mode | Command inside the Supervisor's sandbox | Command that needs to leave it (`slp_host_run`) |
|---|---|---|
| Plan | read-only commands run; other commands and edits are refused, and the Supervisor is told to ask you to switch the mode | does not run |
| Always Ask | read-only commands (`git log`/`status`/`diff`/`show`, `ls`, `cat`, `grep`, `rg`…) run; others show a popup | popup |
| Accept File Edits, Auto | runs, except an always-ask group that shows a popup: `git reset --hard`, `git clean`, `git branch -D`, `git checkout -- …`, `git restore`, `rm -rf`, `npm`/`pnpm`/`yarn`/`cargo`/`poetry`/`uv publish`, `gem push`, `twine upload` | popup; in Auto, Claude's own classifier may approve it |
| Bypass | runs | runs, no popup |

- In Auto, Claude does not send a request for what its classifier approves, so the always-ask group is best effort there. In Accept File Edits, Claude Code approves file commands such as `rm -rf` inside the working folder on its own (checked live), so the plugin cannot ask about those either; the git commands in the group still pop up. Claude Code also runs simple read-only Bash on its own in every mode. Neither changes the hard limits below.
- **Hard limits in every mode, Bypass included:** the Supervisor's shell is sandboxed (it can write the main checkout, the package caches and the temp dir; it cannot read your secrets, `~/.slp` or `~/.paseo`, and it has no `localhost`), and Claude Code's deny rules block `Read`, `Write`, `Edit` and `WebFetch` on the same things. The Supervisor can write `.git` in the main checkout (commits, merges) except `.git/hooks`, `.git/config` and the other config and worktree entries. In Bypass and Auto, the file tools can still write elsewhere in your home directory, except the paths above, the files that run code at login or in git and Claude (`~/.zshrc`, `~/.gitconfig`, `~/.claude`…), the SLP plugin's own folder, and `git`, `codex` (with its npm package) and the `node` that runs it as found on your `PATH`.
- **`slp_host_run(command, why)`:** for a command that needs what that sandbox lacks (an API key, a domain outside the registries, a write outside the repo). Paseo shows a popup with the command and the reason (none in Bypass), then the plugin runs it in a wide sandbox: any domain but `localhost`, writes outside the repo, your keys from the repo's `.env` and your environment; still no `~/.slp`, `~/.paseo`, `~/.ssh`, `~/.config/gh`. Each run is logged as a `host_run` event and listed in the ship package. **Push and PR stay with `slp_ship`:** `slp_host_run` refuses `git push`, `gh pr` and `paseo`. Node 22's built-in `fetch` has no network in that sandbox (it ignores the proxy settings); Node 24 works.
- **Supervisor commits on the base branch** are recorded (`host_commit`), shown to you in one line, passed to the Lead to merge, and listed in the ship package (first 10 commits and files, then "+N more"). In remote mode, commits already on the remote (a pull) are not recorded. A commit that changes a protected file (git hooks, `paseo.json`, agent settings), a secret file or a nested repo is named in the Supervisor's and the Lead's notice and gets its own line in the ship package; `git update-index`, `hash-object -w`, `read-tree`, `commit-tree`, `update-ref` and `apply --cached` are in the always-ask group. The Supervisor does host work only; feature code still goes Lead → Peer → verify → review.
- **API keys:** keep them in the repo's `.env`, not exported in your shell. The plugin blanks `*_KEY`, `*_TOKEN`, `*_SECRET` and `*_PASSWORD` in the Supervisor's and Lead's environment, but `slp_host_run` runs with the full environment.
- **The Lead can read the web** (`WebFetch`, `WebSearch`) and the package registries, in every mode, without asking you. The cost: a hostile page could steer the Lead into putting what it can read into a URL. The Lead cannot write files. What it cannot read: `~/.slp`, `~/.paseo`, the `sandbox.denyRead` paths (default `~/.npmrc`, `~/.pypirc`, `~/.ssh`, `~/.aws`, `~/.config/gh`), the built-in credential files (`~/.cargo/credentials*`, `~/.gem/credentials`, `~/.git-credentials`, `~/.netrc`, `~/.docker/config.json`, `~/.kube`, `~/.config/gcloud`, `~/.azure`), and secret files by name in its worktree and in the main checkout (`.env*` except `.env.example`/`.sample`/`.template`, `.envrc`, `.netrc`, `.pgpass`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `credentials.json`). Everything else in your home directory stays readable to it, for example another project's `.env` or a token file of a tool not listed here; add such paths to `sandbox.denyRead`.
- **Peers and reviewers never show a popup.** A request that used to wait for you is refused at once, and the Peer is told to ask the Lead.
- **`mcp.allow`:** MCP servers for the Lead (`lead`) and the Supervisor (`supervisor`), empty by default. Example:

  ```json
  { "mcp": { "allow": { "lead": { "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" } } } } }
  ```

  Warning: declare remote, read-only docs servers only (context7, nia). The plugin cannot tell which tools only read, and it allows all of them. A stdio server runs on your machine outside the sandbox. A server with write tools (GitHub, Supabase) goes around the ship gate. The names `paseo` and `slp` are refused, and Peers and reviewers never get these servers.
- **Language:** the Supervisor and the Lead write to each other in your language. Everything else stays English: Lead ↔ Peer messages, task briefs, reports, and the brief, spec and plan files.
- **Collapsed messages:** each message the plugin routes between agents shows as one line in the timeline (`Lead · <slug>`, `Watch #12 · <slug>`, `Plugin · …`, by sender only; `+N` when one delivery carries several messages); click it to read the full text. What you type is never collapsed.
- **Approvals:** pronouns (`tao`, `tôi`…) count as filler words, and a one-letter reply (`B`) is accepted when it is the whole message.

## Paseo 0.14 and later

From 0.14, Paseo closes an agent's runtime after an hour without activity and reopens it on the next message (`agents.idleRuntimeCleanup`, on by default). That is the usual state of a Lead or Supervisor waiting for your approval. Since rev 5.14 the plugin keeps such an agent when Paseo still holds its saved session, tells its parent (the Lead for a Peer, the Supervisor for the Lead) in one line, and delivers the next message to it, which should reopen it. If that message fails, the plugin treats the agent as gone and tells the parent to start a new one. This is built from Paseo's type declarations and tested only against a fake Paseo; it has not run on 0.14 or later. Until it has, turn the cleanup off in `~/.paseo/config.json` before you upgrade: add `"idleRuntimeCleanup": false` inside the existing `"agents"` object (next to `"providers"`), keep the rest of the file as it is, then run `$PASEO reload --json`.

```json
{ "agents": { "providers": { "…": "unchanged" }, "idleRuntimeCleanup": false } }
```

## 5. Turning it off

```bash
$PASEO plugin disable slp      # keep it installed but stop it
$PASEO plugin remove slp       # uninstall
```

To undo the provider and profile changes, restore `~/.paseo/config.json.bak-before-slp` and run `$PASEO reload --json`. SLP's records stay in `~/.slp/` until you delete them.

## Security notes

- The plugin runs unsandboxed on your machine.
- The Claude roles' shell is sandboxed: no writes outside the worktree, network limited to `sandbox.claudeAllowedDomains` (none by default), and no reads of `sandbox.denyRead`. It **can** read the rest of `$HOME`. Add other secrets folders to `denyRead`.
- The plugin leaves two kinds of files out of every commit: secret-looking files (`.env*`, `*.pem`, `*.key`, SSH keys, `*.p12`, `credentials.json`), and hook or agent-settings files (`.husky`, `.githooks`, the repo's `core.hooksPath`, `.claude`, `.codex`, `.mcp.json`, `paseo.json`). A Peer that changes only such files gets its report rejected.
- Check the diff before you approve a ship.
