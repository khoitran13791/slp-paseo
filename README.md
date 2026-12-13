# SLP on Paseo

SLP is a Paseo plugin that builds a feature for you with a small team of AI agents. You talk to **one** agent, the Supervisor. It manages the rest, and only comes back to you for the big decisions.

> **Status:** pilot. Use it on your own repo and watch the first run. Live checks so far ([`docs/research/`](docs/research/)) ran on Paseo 0.12 and 0.18.1, with several tasks per feature, challenges, QA and features across two repos. Pushes were tested against a local bare remote. Opening a real GitHub PR has not been tested live yet.

## How it works

### The team

| Agent | Model | What it does |
|---|---|---|
| **Supervisor** | Claude | Your only contact. Brainstorms with you, checks the Lead's work, and asks you only what you must decide |
| **Lead** | Claude | Studies the repo, writes the spec and the plan, runs the tasks |
| **Peer impl** | Claude | Writes the code for one task, tests first, in its own git worktree |
| **Peer review** | Codex | Reviews each task's commit, then the whole feature once at the end |
| **QA** | Claude | Uses the finished feature the way a real user would (browser, HTTP, CLI) |

### One feature, start to finish

```mermaid
flowchart TD
    A["You describe a feature"] --> B["Brainstorm with the Supervisor"]
    B --> C["Lead surveys the repo<br/>✋ you pick one option"]
    C --> D["Lead writes the spec<br/>✋ you approve it"]
    D --> E["Lead splits it into tasks"]
    E --> F["For each task:<br/>Peer writes code → tests run → Codex reviews"]
    F -- "review fails" --> F
    F --> G["Codex reviews the whole feature"]
    G --> H["QA runs it like a user"]
    H -- "something fails" --> F
    H --> I["Ship package<br/>✋ you approve the ship"]
    I --> J["Branch feat/&lt;slug&gt; pushed + PR<br/>✋ you merge it"]
```

✋ marks your decisions. There are only a few:

1. **Answer the brainstorm questions**, including which option to take after the survey. A feature with new screens also asks you to pick a design.
2. **Approve the spec** (its first version). The Supervisor handles small corrections after that.
3. **Approve the ship.**
4. **Merge** the branch or PR yourself. SLP never merges into `main` for you, except in local mode (no remote), where the Supervisor merges after your ship approval.

Everything else (planning, coding, reviews, fixes) runs without you. You don't need to watch it.

### Words you will see

| Word | Meaning |
|---|---|
| **Brief** | The Supervisor's summary of what you asked for |
| **Survey** | The Lead's look at the repo: what exists, what can be reused, and 2–3 ways to build the feature |
| **Spec** | What will be built: behaviour, a table of examples (`E1`, `E2`…) that QA will run, and the **verify** command (the test suite that must pass) |
| **Plan** | The spec split into tasks (`T1`, `T2`…) |
| **Worktree** | A separate git checkout. Each agent works in its own, so your checkout is never touched |
| **Ship package** | The final summary before shipping: tests, QA result, reviews, and exactly what will be pushed |
| **Watch pack** | A status block the plugin sends to the Supervisor every 15 minutes. It is not for you |

## Requirements

| What | Version / state | Why |
|---|---|---|
| macOS + Paseo desktop | 0.12.0 or later | The plugin runs inside Paseo's local daemon. On 0.14 or later, read [Paseo 0.14 and later](docs/guide.md#paseo-014-and-later) first |
| Claude Code CLI | logged in (tested with 2.1.308) | Supervisor, Lead, Peer impl, QA |
| Superpowers plugin for Claude Code | installed in Claude Code | The Claude agents load it. Without it they still start, and the plugin logs a warning. To use another copy, set `runtime.claudePluginDir` in `~/.slp/config.json` |
| Codex CLI | 0.163 or later, logged in (`~/.codex/auth.json`) | The reviewer |
| Node | 22, first on `PATH` in a login shell | Plugin and tests. Check with `zsh -lc 'node --version'` |
| git | any recent version | Worktrees, commits, merges |
| `gh` | logged in (`gh auth status`) | Only to open PRs on GitHub |

The repo you use SLP on must be your own code, a main checkout (not a worktree or submodule), have at least one commit, and have no git config that runs commands (fsmonitor, filter or diff drivers). Details: [How SLP uses a repo](docs/guide.md#how-slp-uses-a-repo).

## 1. Install (once)

You do this once per machine. After that, every repo works with no extra setup.

**Step 1: put the Paseo CLI in a variable.** It is not on `PATH` by default. Every command below uses `$PASEO`.

```bash
PASEO=/Applications/Paseo.app/Contents/Resources/bin/paseo
```

**Step 2: enable plugins, and add SLP's agents to Paseo.** The script below edits `~/.paseo/config.json` (it backs it up first). It:
- turns on plugins (`pluginsEnabled`). Plugins are trusted code with full access to your machine;
- adds 5 providers, one per role: `slp-supervisor`, `slp-lead`, `slp-peer-impl`, `slp-peer-review` (Codex), `slp-qa`. The Paseo tools are off for all of them: they talk only through the plugin;
- adds 4 agent profiles with their models: Supervisor, Lead, Peer impl, Peer review. QA needs no profile.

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

✅ Check: the `reload` output lists `agents.providers`, `daemon.agentProfiles` and `pluginsEnabled` under `appliedPaths`.

To change a model later, edit the profile in Paseo (or in `~/.paseo/config.json`) and run `$PASEO reload --json`.

**Step 3: install the plugin.** Run this from the root of this repo:

```bash
cd plugin && npm install && npm run typecheck
$PASEO plugin install "$PWD"
$PASEO plugin ls
```

✅ Check: `slp` shows `running` in `plugin ls`.

**Step 4 (optional): settings.** SLP works with its defaults. To change one, create `~/.slp/config.json` (example: [`docs/examples/slp-config.example.json`](docs/examples/slp-config.example.json); all keys: [Settings](docs/guide.md#settings)), then run `$PASEO plugin reload slp`.

## 2. Run your first feature

1. **Open your repo in Paseo** as a workspace.
2. **Start the Supervisor:** new agent → model chip → **Profiles** → **Supervisor**. It must be the profile, not plain Claude: SLP only takes over agents of the `slp-*` providers.
3. **Say what you want**, in any language. The Supervisor answers in your language. The spec and plan files are always in English.
4. **Answer the brainstorm.** One question at a time, usually with options A/B/C. Answer with a letter or in your own words. Soon after, the Lead surveys the repo and you get one table of options to pick from. A `[Lead] <slug>` workspace appears in the sidebar.
5. **Approve the spec.** The Supervisor walks you through it: what it does, the examples table, the decisions the Lead added, and the verify command. To approve, send a message that is **only** a yes: `ok`, `yes`, `lgtm`, `duyệt`. To ask for changes, just say what to change.
6. **Let it work.** The Lead runs the tasks: Peer writes code → the plugin commits and runs the tests → Codex reviews → failed reviews go back for repair. Then the whole-feature review and QA run. Peers and reviewers run in the background and do not crowd the sidebar. Blocks that start with `[SLP watch #N …]` are for the Supervisor: ignore them. If something needs you, the Supervisor tells you in a normal message.
7. **Approve the ship.** The Supervisor shows the ship package: summary, test results, QA result, review history, and an **"On approval"** line that says exactly what will happen (for example: push `feat/<slug>` and open a PR). Reply with the phrase it asks for (for example `ok ship`), alone in the message.
8. **Merge it yourself.** Review the PR or the pushed branch and merge it as usual.

**Approval tips.** Only your **latest** message counts, and it must be a plain yes. "ok, but explain the risks first" approves nothing. Put questions or notes in a separate message *before* the yes. More: [How approvals are checked](docs/guide.md#how-approvals-are-checked).

**Who to talk to.** Talk to the Supervisor. You may also write to the Lead in its tab. Leave Peers and reviewers alone: they take instructions from the Lead. To change your mind midway, tell the Supervisor.

**Permission popups.** The Supervisor runs in the mode you pick on its tab, so it may ask before running commands in your checkout. Pick **Accept File Edits** for a balance, **Bypass** for none. The other agents never ask. Approve a popup only if you understand it. More: [Supervisor host work](docs/guide.md#supervisor-host-work).

## Where things are

SLP adds no files to your repo. Only the feature's code reaches it, on the branch `feat/<slug>`.

| What | Where |
|---|---|
| Brief, survey, spec, plan versions | `~/.slp/<project>/features/<slug>/` (`brief.vN.md`, `survey.vN.md`, `spec.vN.md`, `plan.vN.md`) |
| Event log, digest, task reports | `~/.slp/<project>/features/<slug>/events.jsonl`, `digest.md`, `reports/` |
| QA evidence (screenshots, logs, `result.json`) | `~/.slp/<project>/features/<slug>/qa/<n>/`, one folder per QA round |
| Design pictures, task screenshots, Lead's scratch folder | `~/.slp/<project>/features/<slug>/design/`: `<round>/` (with `round.md`), `tasks/`, `work/` |
| Your messages SLP recorded | `~/.slp/<project>/project.jsonl` |
| Worktrees | `~/.slp-worktrees/<project>/`: `feat-<slug>` (Lead), `slp-<slug>-T<n>-<k>` (Peer), `slp-<slug>-qa-<n>-…` (QA) |
| Plugin logs | `$PASEO plugin logs slp` |

`<project>` is the repo's folder name as a lowercase slug (`My App` → `my-app`).

The plugin removes Peer, reviewer and QA worktrees when they are done. The Lead's `feat-<slug>` worktree stays after shipping. Remove it with `git -C <repo> worktree remove ~/.slp-worktrees/<project>/feat-<slug>`; the branch stays.

## Troubleshooting

| Symptom | Check |
|---|---|
| The Supervisor has no `slp_*` tools and acts like plain Claude | It was not started from the **Supervisor** profile, its folder is not a git main checkout (the error says which), or the plugin is not running (`$PASEO plugin ls`, `$PASEO plugin logs slp`) |
| `SLP config invalid: …` in the logs | Fix `~/.slp/config.json`, then `$PASEO plugin reload slp` |
| "SLP will refuse to start agents here" | The repo's git config runs commands (fsmonitor, filter or diff driver). Remove them |
| `slp-… is not in ~/.paseo/config.json` | A provider is missing. Run step 2 of the install again |
| Verify fails with "cannot verify: …" | The verify runner failed (`sh -c true` did not exit 0). If `~/.slp/config.json` sets `sandbox.runner`, check that command, or delete the key |
| Tests use the wrong Node | The daemon's `PATH` comes from a login shell. `zsh -lc 'node --version'` must print 22. If nvm and Homebrew both install Node, nvm must come first in `~/.zshenv` **and** `~/.zprofile` |
| An approval is not accepted | Send a new message that is only the yes word. If you named a version (`duyệt v1`) and the Lead has written a newer spec since, the Supervisor shows you the new one first |
| The digest says `Ship: pushed … PR not opened yet` | The push worked and `gh pr create` failed. Fix `gh` (`gh auth status`) and ask the Supervisor to ship again: it opens the PR without pushing or asking again. If the remote is not on GitHub, tell the Supervisor to finish without a PR |
| An agent stops with `401 OAuth access token has expired` | The Claude CLI is logged out. Run `claude auth login` in a terminal, then send the agent any message |
| An agent shows an error (its process crashed) | The plugin restarts it with the next message. If that fails, it retires the agent and tells its parent to start a new one |
| The app shows a stale card, timer or tab | **View → Reload** in the Paseo app |
| An agent needs a reload | ⌘K → **Reload agent** in the app. `paseo agent reload` cannot find agents in background workspaces |

## Safety in one paragraph

SLP does **not** sandbox its agents. The Lead, Peers, QA and the reviewer run with full access to your machine, and every agent can read your keys and secret files. The approvals catch mistakes, not an agent that acts against you on purpose. So: use SLP only on your own code, keep production keys out of those repos and out of your shell, turn on branch protection for `main` on the remote, and read the diff before you approve a ship. Full details: [Trust model and security](docs/guide.md#trust-model-and-security-rev-517).

## Turning it off

```bash
$PASEO plugin disable slp      # keep it installed but stop it
$PASEO plugin remove slp       # uninstall
```

To undo the provider and profile changes, restore `~/.paseo/config.json.bak-before-slp` and run `$PASEO reload --json`. SLP's records stay in `~/.slp/` until you delete them.

## Learn more

- [docs/guide.md](docs/guide.md): every setting, features across several repos, survey, design step, final review, QA, Supervisor host work, trust model, notifications, upgrade notes.
- [Design spec](docs/superpowers/specs/2026-10-21-slp-paseo-design.md): why SLP works this way.
- [Live test reports](docs/research/).
- Develop the plugin: `cd plugin && npm test` (Vitest) and `npm run typecheck`.
