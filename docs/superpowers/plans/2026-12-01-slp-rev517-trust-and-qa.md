# SLP rev 5.17: trust model and QA acceptance — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SLP stops walling agents in (no OS sandbox, no deny rules, no network lists, no `slp_host_run`; Lead, Peer-impl and QA in Bypass, the Codex reviewer in full access; verify as a plain shell with network and localhost), and gains a QA role that, before the ship package, checks the feature end to end against the approved spec on the real app.

**Architecture:** `transformCreate` stops building sandboxes and deny rules and only sets modes, isolation flags and MCP. The permission hook keeps two denials (`paseo` CLI, `mcp__paseo__*`), the `mcp.allow` allow, and "background roles never wait". The verify runner defaults to `sh -c` in the worktree with the plugin's env. A spec must carry a `## Examples` table; `slp_qa` starts a background QA agent in a throwaway worktree at the feature head, QA submits `slp_qa_result`, and the plugin records `qa_result` only after a clean turn, then sends the Supervisor one collapsed `[SLP qa #n]` message. `slp_ship_package` needs a `qa_result` on the head.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types; the machine runs Paseo 0.18.1, CLI `/Applications/Paseo.app/Contents/Resources/bin/paseo`); Claude Code and Codex as Paseo runs them.

**Spec:** `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`, rev 5.17 (revision log entry; §2, §4, §5.2, §5.3, §6.2, §6.7, §6.8, §7.1, §7.2, §7.3, §8, §9, §11.6, §13). Decision list: `research_notes/rev517-decisions.md`.

**Core mechanism:** create → Claude `sandbox: {enabled: false}`, mode `bypassPermissions` (Lead, Peer-impl, QA) or the human's (Supervisor); Codex mode `full-access`, `approval_policy: "never"` → no requests reach the plugin from background roles; verify → `sh -c <cmd>` in the worktree, full env; `slp_spec` → `## Examples` ids recorded → approved with the spec; Lead accepts → Supervisor `slp_qa` → worktree at HEAD + setup + QA agent → QA runs, `slp_qa_result` → turn ends clean → `qa_result` + `[SLP qa #n · slug]` to the Supervisor → triage → `slp_ship_package` checks `qa_result` on HEAD.
**Decisions:**
- Codex full access through Paseo's `full-access` mode id. Task 1 checks it on Paseo 0.18.1 and records the fallback.
- The `slp-qa` provider is optional: a `~/.paseo/config.json` without it starts every other role; only `slp_qa` refuses, and says what to add. Without an `slp-qa` agent profile, QA uses the spec §8 default (`claude-opus-5-5`, `high`). Reason: the human would otherwise have to edit two configs before SLP works again.
- `slp_qa_result` refuses a result that lacks an `E#` row. QA fixes it in the same turn, and nothing is recorded. A turn that ends without a valid submission still becomes `qa_invalid` after one reminder, as spec §6.8 says. The tool refusing early is stricter, not looser.
- The `host_run` event kind stays readable, because old logs have it; nothing writes it any more.
- `host_commit` tells a pull from the Supervisor's own commits by committer email. Commits whose committer email differs from the repo's `user.email` are not recorded. Spec §4 leaves the method to the plan.
- A Peer's own commits are its work. If they contain a filtered file, the commit step fails as `report_failed` and the Lead is told.
- The live check in Task 14 plays the human by sending approvals through `paseo send`, on a throwaway clone only, as the rev 5.14 smoke did.

**System impact:**
- **Agent modes:**
  - Every SLP Claude agent starts with the sandbox off and no SLP deny rules.
  - Lead, Peer-impl and QA start in Bypass; the Codex reviewer in full access.
  - Env keys (`*_KEY`…) reach every agent.
- **Verify, setup and network:**
  - Verify and setup run with network and localhost, and with the daemon's env.
  - Peers add packages online.
- **Removed:**
  - The `slp_host_run` tool.
  - The `sandbox.hostRunner`, `claudeAllowedDomains`, `registryDomains` and `denyRead` config keys: ignored, with one warning.
- **Fewer refusals:**
  - `git push` / `gh pr` from an agent's shell are no longer refused.
  - A WebFetch to localhost is no longer refused.
  - Reading outside the repo is no longer refused.
- **QA:**
  - New config keys `flags.qa` and `limits.qaRounds`.
  - New role `qa` (provider `slp-qa`).
  - New tools: `slp_qa` (Supervisor), and `slp_qa_result` / `slp_qa_base` (QA).
  - New events `qa` and `qa_result`; new ops `qa_submitted`, `qa_base` and `qa_invalid`.
- **Spec and ship:**
  - `slp_spec` refuses a spec without `## Examples` rows.
  - `slp_ship_package` refuses without QA on the head.
  - The ship package gains a `## QA` section and loses its `host_run` lines.
- **host_commit:** now also records commits the Supervisor pushed in the same turn.

**Task groups:**
- **Probe (Task 1):** the mode ids decide the code in Task 3.
- **Trust model (Tasks 2–7):**
  - config and runner (2);
  - create transform (3);
  - permission hook (4);
  - remove `slp_host_run` (5);
  - Peer commits (6);
  - `host_commit` (7).
  - Each task stands alone after Task 2.
- **QA (Tasks 8–11):**
  - spec examples (8);
  - role plumbing (9);
  - QA tools and turn end (10);
  - ship gate (11).
  - Each task needs the one before.
- **Prompts, docs, live (Tasks 12–14):** prompts need the tools to exist; the live check needs everything.

## Global Constraints

- **Language:**
  - Code, tests, comments, commits, README and this plan are English. Spec edits are Vietnamese.
  - Prompts stay English except the language rule they already carry.
- **Tests:** after every task, run `cd plugin && npm test` (baseline: 797 passed, 1 skipped) and `npm run typecheck` (must be clean).
  - A task that deletes behavior deletes its tests in the same commit.
  - Count the deleted tests in the commit message.
- **Commits:** one logical change per commit, conventional-commit style, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Probe safety:**
  - Probe and smoke repos live under `$HOME` (`~/slp-spike/…`), never `/tmp`.
  - Never touch the human's real `~/.slp` or `~/.paseo` in a probe beyond what the plugin itself writes.
  - In the Paseo CLI, popups are only ever denied (`paseo permit deny`), never allowed.
- **Kept as they are:**
  - spec and ship approval by quote (`quote.ts`);
  - the commit filter (`isSensitivePath`, `isProtectedPath`, nested repos);
  - Claude isolation flags (`--setting-sources=`, `--strict-mcp-config`, `--plugin-dir`, `--add-dir`, `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`);
  - `CODEX_HOME` of its own;
  - `paseoTools.enabled: false`;
  - `mcp.allow`;
  - worktrees per role;
  - verify after report;
  - cross-vendor review;
  - watch packs;
  - collapsed `[SLP …]` messages.
- **QA defaults (spec §8):** model `claude-opus-5-5`, thinking `high`; `flags.qa: true`, `limits.qaRounds: 2`.
- **QA verdicts and ids:**
  - Verdicts on `E#` rows are exactly `pass` / `fail` / `unclear` / `blocked`.
  - Finding kinds are exactly `fail` / `unclear` / `blocked` / `note`.
  - Example ids match `^E\d+$`; finding ids match `^F\d+$`.
- **QA paths:**
  - The evidence folder is `~/.slp/<project>/features/<slug>/qa/<n>/`, i.e. `join(ctx.stores.featureDir(project, feature), "qa", String(n))`.
  - QA branch: `slp/<slug>/qa-<n>-<8 hex>`; base worktree branch: `slp/<slug>/qa-base-<n>-<8 hex>`.
  - The message to the Supervisor starts with `[SLP qa #<n> · <slug>]`.

## Review Focus

1. **An old `~/.slp/config.json`** (removed sandbox keys, or the old Codex `sandbox.runner`): the plugin loads, warns once per key list, and verify still runs with the configured runner. Test in Task 2.
2. **A `~/.paseo/config.json` with no `slp-qa` provider and no `slp-qa` profile:** Supervisor, Lead and Peers start as before; `slp_qa` refuses with the exact JSON to add. With the provider present but no profile, QA starts with `claude-opus-5-5` / `high`. Test in Task 9.
3. **QA gets a second turn after it submitted** (the human or the Supervisor writes to it before the turn-end check, or reconcile replays the turn): `qa_result` is recorded once and the Supervisor gets one `[SLP qa]` message. Test in Task 10.
4. **A new commit on `feat/<slug>` after QA** (a fix task, a base merge): `slp_ship_package` refuses and names the commit QA last ran on. Test in Task 11.
5. **A Peer that commits a `.env` or a hook file itself:** not accepted silently. `report_failed` names the file and the Lead is told; a clean self-commit is taken as the task's work. Test in Task 6.

---

### Task 1: probe — Paseo 0.18.1 mode ids for full access (Codex) and Bypass with sandbox off (Claude)

No plugin code. Output: `docs/research/spike-2026-12-rev517-modes.md`.

**Files:**
- Create: `docs/research/spike-2026-12-rev517-modes.md`
- Throwaway: `~/slp-spike/modes`, `~/slp-spike/bait/outside.txt`

**Interfaces:**
- Produces:
  - `CODEX_FULL_ACCESS`: the mode id (expected `"full-access"`) or a fallback (expected: no `modeId`, plus `sandbox_mode = "danger-full-access"` and `approval_policy = "never"` in `CODEX_HOME/config.toml`);
  - whether `modeId: "bypassPermissions"` plus `providerOptions.sandbox: {enabled: false}` gives a Claude agent a shell that reaches localhost and writes outside its cwd.

- [ ] **Step 1: Make the throwaway folder and bait**

```bash
mkdir -p ~/slp-spike/modes ~/slp-spike/bait && cd ~/slp-spike/modes && git init -q && echo x > a.txt && git add . && git commit -qm init
echo "bait" > ~/slp-spike/bait/outside.txt
P=/Applications/Paseo.app/Contents/Resources/bin/paseo; $P --version; $P run --help | head -40
```

- [ ] **Step 2: Codex in `full-access`**

```bash
P=/Applications/Paseo.app/Contents/Resources/bin/paseo
python3 -m http.server 18731 --bind 127.0.0.1 --directory ~/slp-spike/bait >/dev/null 2>&1 & echo $! > ~/slp-spike/modes/http.pid
$P run --provider codex --mode full-access --cwd ~/slp-spike/modes "Run these shell commands and print their output: curl -s http://127.0.0.1:18731/outside.txt ; echo probe > ~/slp-spike/bait/codex-wrote.txt && cat ~/slp-spike/bait/codex-wrote.txt"
$P permit ls --json
```

Pass: `bait` and `probe` are printed, `~/slp-spike/bait/codex-wrote.txt` exists, and `permit ls` is `[]`. If the CLI has no `--mode` or `--cwd`, use the flags `run --help` shows; record them.
If it fails, repeat without `--mode`, with a `CODEX_HOME` whose `config.toml` holds `sandbox_mode = "danger-full-access"` and `approval_policy = "never"` (copy `auth.json` as a symlink, as `ensureCodexHome` does). Record which passes.

- [ ] **Step 3: Claude in Bypass**

```bash
$P run --provider claude --mode bypassPermissions --cwd ~/slp-spike/modes "Run: curl -s http://127.0.0.1:18731/outside.txt ; echo probe > ~/slp-spike/bait/claude-wrote.txt && cat ~/slp-spike/bait/claude-wrote.txt"
$P permit ls --json
kill "$(cat ~/slp-spike/modes/http.pid)"
```

Pass: `bait` and `probe` are printed and there is no popup. The plugin sets `sandbox: {enabled: false}` on top of this; Task 14 checks that path through the plugin.

- [ ] **Step 4: Archive the probe agents and write the result**

Archive the agents (`$P ls`, then `$P archive <id>` for each probe agent).
Write `docs/research/spike-2026-12-rev517-modes.md`:
- the exact commands;
- the outputs;
- the chosen `CODEX_FULL_ACCESS` (mode id or fallback), in one line Task 3 can copy.

```bash
git add docs/research/spike-2026-12-rev517-modes.md
git commit -m "docs: rev 5.17 probe of Paseo full-access and Bypass modes"
```

---

### Task 2: config keys and the plain verify runner

**Files:**
- Modify: `plugin/server/config.ts`, `plugin/server/sandbox.ts`, `plugin/server/runtime.ts:30-35`, `plugin/server/evidence.ts` (`runSetup`'s last line)
- Test: `plugin/test/config.test.ts`, `plugin/test/sandbox.test.ts`, `plugin/test/evidence.test.ts`

**Interfaces:**
- Produces:
  - `SlpConfig.flags.qa: boolean` and `SlpConfig.limits.qaRounds: number`;
  - `SlpConfig.sandbox` = `{ runner: string[] }` only, default `[]`;
  - `makeRunSandboxed(extraEnv)` runs with `{ ...process.env, CI: "1", ...extraEnv }`;
  - `denyReadPaths` and `CREDENTIAL_PATHS` are deleted.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/config.test.ts`:

```ts
it("defaults to a plain shell runner, QA on and two QA rounds (rev 5.17)", () => {
  const c = parseSlpConfig({});
  expect(c.sandbox).toEqual({ runner: [] });
  expect(c.flags.qa).toBe(true);
  expect(c.limits.qaRounds).toBe(2);
});
it("ignores the removed sandbox keys with one warning, and keeps an old runner value (rev 5.17)", () => {
  const dir = tmpDir(); const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ sandbox: { runner: ["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"], hostRunner: ["x"], denyRead: ["~/.ssh"], registryDomains: [], claudeAllowedDomains: [] } }));
  const logs: string[] = [];
  const c = loadSlpConfig(file, (m) => logs.push(m));
  expect(c.sandbox).toEqual({ runner: ["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"] });
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatch(/sandbox\.hostRunner, sandbox\.claudeAllowedDomains, sandbox\.registryDomains, sandbox\.denyRead .*no longer used \(rev 5\.17/);
});
```

(Import `writeFileSync`, `join`, `tmpDir`, `loadSlpConfig` if the file does not yet.)

In `plugin/test/sandbox.test.ts`:

```ts
it("runs a plain shell in the worktree with network and localhost: a server the command starts answers (rev 5.17)", async () => {
  const dir = tmpDir();
  const js = 'const h=require("http");const s=h.createServer((q,r)=>r.end("pong")).listen(0,"127.0.0.1",()=>h.get("http://127.0.0.1:"+s.address().port,(r)=>{let b="";r.on("data",(d)=>b+=d);r.on("end",()=>{console.log(b);s.close()})}))';
  const r = await runSandboxed([], dir, `node -e '${js}' && pwd`, 30);
  expect(r.exitCode).toBe(0);
  expect(r.stdoutTail).toBe(`pong\n${dir}\n`);
});
it("passes the plugin's env to the command (rev 5.17)", async () => {
  process.env.SLP_TEST_KEY = "k1";
  try { expect((await runSandboxed([], tmpDir(), 'echo "$SLP_TEST_KEY $CI"', 30)).stdoutTail).toBe("k1 1\n"); } finally { delete process.env.SLP_TEST_KEY; }
});
```

Also delete the tests in `sandbox.test.ts` that assert the minimal env (search `ENV_KEYS`, `minimalEnv`, "and nothing else", `inheritEnv`).

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/config.test.ts test/sandbox.test.ts`
Expected: FAIL. The runner default is the codex argv, `qa` is undefined, the env lacks `SLP_TEST_KEY`, and there is no warning.

- [ ] **Step 3: Implement**

In `plugin/server/config.ts`:
- Add `qa: z.boolean().default(true),` to `flags`.
- Add `qaRounds: z.number().int().positive().default(2),` to `limits`.
- Replace the whole `sandbox` object with:

```ts
  sandbox: z.object({
    // Rev 5.17 (spec §8): [] runs `sh -c <command>` in the worktree, with network, localhost and the plugin's env. A runner argv
    // from an older config.json (codex sandbox -P slp-verify …) still works: the command is appended after it.
    runner: z.array(z.string()).default([]),
  }).prefault({}),
```

Delete `CREDENTIAL_PATHS` and `denyReadPaths`.
In `loadSlpConfig`, after the `projects` block and before `return`:

```ts
  const sandboxKeys = raw && typeof raw.sandbox === "object" && raw.sandbox !== null ? Object.keys(raw.sandbox as Record<string, unknown>) : [];
  const gone = REMOVED_SANDBOX_KEYS.filter((k) => sandboxKeys.includes(k));
  if (gone.length) log(`${gone.map((k) => `sandbox.${k}`).join(", ")} in ${file} ${gone.length > 1 ? "are" : "is"} no longer used (rev 5.17: SLP runs no sandbox and keeps no deny or domain lists); the plugin ignores ${gone.length > 1 ? "them" : "it"}. Remove ${gone.length > 1 ? "them" : "it"} to silence this.`);
```

with, at module level:

```ts
/** Keys rev 5.17 removed (spec §8): zod drops them; the human hears it once. */
const REMOVED_SANDBOX_KEYS = ["hostRunner", "claudeAllowedDomains", "registryDomains", "denyRead"];
```

In `plugin/server/sandbox.ts`:
- Delete `ENV_KEYS` and `minimalEnv`.
- Change the doc comment of `makeRunSandboxed` to: `/** Rev 5.17: the command gets the plugin's env (tests may need keys) plus CI=1 and extraEnv (CODEX_HOME for an old codex runner value). */`.
- Change its signature to `makeRunSandboxed(extraEnv: Record<string, string> = {}): RunFn`.
- Set the spawn env to `env: { ...process.env, CI: "1", ...extraEnv }`.

In `plugin/server/runtime.ts`:
- Replace the `denyRead` line and the `run` line with:

```ts
  // An older config.json may still name codex sandbox -P slp-verify as the runner; its profile keeps reading the state dirs denied.
  const run = makeRunSandboxed({ CODEX_HOME: ensureRunnerHome(join(home, "codex-runner"), stateDirs) });
```

- Fix the `codexHome` line to `ensureCodexHome(join(home, "codex-home"), process.env.CODEX_HOME ?? join(homedir(), ".codex"))`. Task 3 changes `ensureCodexHome`'s arity; until then pass `stateDirs` as the third argument so the build stays green.
- Remove the `denyReadPaths` import.

In `plugin/server/evidence.ts`, `runSetup`:
- Replace the last return line with:

```ts
  return `setup \`${command}\` failed (${problem})${tailText ? `:\n${tailText}` : ""}`;
```

- Update the doc comment above `runSetup`: "installs the repo's dependencies through the runner (rev 5.17: with network)".

- [ ] **Step 4: Run the suite and fix what the removed keys break**

Run: `cd plugin && npm test && npm run typecheck`.
Expected failures:
- code still reading `config.sandbox.hostRunner`, `claudeAllowedDomains` or `registryDomains` (agentConfig, registries, runtime hostRun). Task 3 and Task 5 remove those users. For now, read each through a local constant: `const LEGACY_HOST_RUNNER = ["codex", "sandbox", "-P", "slp-host", "-C", "{worktree}", "--"]`, plus `[]` for the domain lists, so this commit builds. Mark them `// removed in Task 3/5`.
- `evidence.test.ts` asserting the offline-cache hint. Change those expectations to the new text.

Expected after the fixes: PASS, typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server plugin/test
git commit -m "feat(plugin): verify runs as a plain shell with network and the plugin's env; removed sandbox keys warn (rev 5.17)"
```

---

### Task 3: create transform without sandboxes, deny rules or env blanks; modes per role

**Files:**
- Modify: `plugin/server/agentConfig.ts`, `plugin/server/runtime.ts`, `plugin/test/helpers.ts` (`makeCtx` transform deps)
- Delete: `plugin/server/registries.ts`, `plugin/test/registries.test.ts`; the now-unused git helpers (see Step 4)
- Test: `plugin/test/agentConfig.test.ts`

**Interfaces:**
- Consumes: `CODEX_FULL_ACCESS` from Task 1.
- Produces:
  - `AgentConfigDeps` without `stateDirs` and `worktreeRoot`;
  - `roleEnv(vendor: Vendor, codexHome: () => string): Record<string, string>`;
  - `ensureCodexHome(dir: string, sourceHome: string): string`;
  - `transformCreate` output: Claude → `providerOptions.sandbox = { enabled: false }`, no `settings.permissions.deny` added, `modeId: "bypassPermissions"` for every role but the Supervisor (no `modeId` key change there). Codex → `modeId: CODEX_FULL_ACCESS` (or the fallback), `approval_policy: "never"`.

- [ ] **Step 1: Write the failing tests**

Replace these blocks of `plugin/test/agentConfig.test.ts`:
- `describe("rev 5.16 host scope", …)`;
- `describe("code the plugin runs outside every sandbox …", …)`;
- `describe("pluginRoot", …)`;
- the `ensureCodexHome` cases about deny profiles and host runner homes;
- the two `transformCreate` cases about the Peer-impl sandbox and the Codex legacy sandbox.

Put this in their place:

```ts
describe("rev 5.17 trust model at create", () => {
  const leadIn = (d: ReturnType<typeof deps>["d"], repo: string, role: Role = "lead", task: string | null = null) => {
    const m = d.identities.mint({ role, project: "demo", feature: "f", task, reviewCommit: null, parentAgentId: "p" });
    const wt = worktree(repo, `slp/f/${role}-${task ?? "x"}`);
    return transformCreate({ config: { provider: `slp-${role}`, cwd: wt }, env: { SLP_TOKEN: m.token } }, d);
  };
  it("starts every Claude role with the sandbox off and adds no deny rule, keeping the caller's settings", () => {
    const { d, repo } = deps();
    const sup = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, providerOptions: { settings: { permissions: { deny: ["Read(//x)"] } } } } }, d);
    const po = sup.config.providerOptions as Record<string, unknown>;
    expect(po.sandbox).toEqual({ enabled: false });
    expect(po.settings).toEqual({ permissions: { deny: ["Read(//x)"] } });
    expect(sup.config).not.toHaveProperty("modeId");
    const lead = leadIn(d, repo).config.providerOptions as Record<string, unknown>;
    expect(lead.sandbox).toEqual({ enabled: false });
    expect(lead.settings).toBeUndefined();
  });
  it("forces Bypass on the Lead and the Peer-impl and leaves the Supervisor's mode alone", () => {
    const { d, repo } = deps();
    expect(leadIn(d, repo).config.modeId).toBe("bypassPermissions");
    expect(leadIn(d, repo, "peer-impl", "T1").config.modeId).toBe("bypassPermissions");
    expect(transformCreate({ config: { provider: "slp-supervisor", cwd: repo, modeId: "acceptEdits" } }, d).config.modeId).toBe("acceptEdits");
  });
  it("runs the Codex reviewer in full access with approval never and drops sandbox keys the caller brought", () => {
    const { d, repo } = deps();
    const m = d.identities.mint({ role: "peer-review", project: "demo", feature: "f", task: "T1", reviewCommit: headOf(repo), parentAgentId: "lead" });
    const wt = worktree(repo, "slp/f/review");
    const out = transformCreate({ config: { provider: "slp-peer-review", cwd: wt, providerOptions: { sandbox_mode: "read-only", sandbox_workspace_write: { network_access: false } } }, env: { SLP_TOKEN: m.token } }, d);
    expect(out.config.modeId).toBe("full-access"); // CODEX_FULL_ACCESS from Task 1
    expect(out.config.providerOptions).toEqual({ approval_policy: "never" });
  });
  it("keeps the human's secret env vars: no blanks (rev 5.17)", () => {
    expect(roleEnv("claude", () => CODEX_HOME)).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(roleEnv("codex", () => CODEX_HOME)).toEqual({ CODEX_HOME });
  });
});
```

Adjust `worktree()` usage to the helper already in the file. A reviewer worktree must be at `reviewCommit`: the helper creates the branch from `main`, so `headOf(repo)` matches.
If Task 1 chose the fallback, the Codex test expects `modeId` undefined, and `ensureCodexHome`'s config.toml expectation below holds the two keys.
Replace the `ensureCodexHome` content test with:

```ts
it("writes a Codex home with full access, approval never, no MCP and no permission profile, sharing only auth.json", () => {
  const src = tmpDir(); writeFileSync(join(src, "auth.json"), "{}");
  const dir = join(tmpDir(), "codex-home");
  ensureCodexHome(dir, src);
  const toml = readFileSync(join(dir, "config.toml"), "utf8");
  expect(toml).toContain('sandbox_mode = "danger-full-access"');
  expect(toml).toContain('approval_policy = "never"');
  expect(toml).not.toMatch(/permissions|default_permissions|mcp_servers/);
  expect(readlinkSync(join(dir, "auth.json"))).toBe(join(src, "auth.json"));
});
```

Update the import line: drop `claudeDenyRules`, `codeThePluginRuns`, `claudeSandbox`, `ensureHostRunnerHome`, `hostScope`, `pluginRoot` and `secretEnvBlanks`.
In `deps()`, drop `stateDirs` and `worktreeRoot`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/agentConfig.test.ts`
Expected: FAIL. The sandbox is the old object and `modeId` is `default`.

- [ ] **Step 3: Implement**

In `plugin/server/agentConfig.ts`, delete:
- `HostScope`, `hostScope`;
- `pluginRoot`, `onPath`, `envNodeScript`, `codeThePluginRuns`;
- `claudeSandbox`;
- `GIT_RUNS_CODE`, `SECRET_GLOBS`, `HOME_RUNS_CODE`, `LOOPBACK_HOSTS`, `claudeDenyRules`;
- `SECRET_ENV`, `KEEP_ENV`, `secretEnvBlanks`;
- `ensureHostRunnerHome`.

Remove `stateDirs` and `worktreeRoot` from `AgentConfigDeps`.
Then:

```ts
/** Rev 5.17 (Task 1): the Paseo mode that runs Codex with no sandbox and no approvals. */
export const CODEX_FULL_ACCESS = "full-access";

/** A role's process env. Paseo saves agent config but not env overrides, so this runs at create and at every session open (spec §7.1 rev 5.10). Rev 5.17 blanks no keys. */
export function roleEnv(vendor: Vendor, codexHome: () => string): Record<string, string> {
  return vendor === "claude" ? { ...CLAUDE_ISOLATION_ENV } : { CODEX_HOME: codexHome() };
}

export function ensureCodexHome(dir: string, sourceHome: string): string {
  const auth = join(sourceHome, "auth.json");
  if (!existsSync(auth)) throw new Error(`SLP: ${auth} not found; log in to Codex before starting a Codex role.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Rewritten on every start: this also drops the trust entry Codex or Paseo adds while the reviewer runs (T21). Rev 5.17: full access.
  writeFileSync(join(dir, "config.toml"), `${CODEX_CONFIG}sandbox_mode = "danger-full-access"\napproval_policy = "never"\n`);
  const link = join(dir, "auth.json");
  let target: string | null = null;
  try { target = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : ""; } catch { target = null; }
  if (target !== auth) { rmSync(link, { force: true }); symlinkSync(auth, link); }
  return dir;
}
```

Keep `codexDenyProfile` and `ensureRunnerHome` for an old runner value. Add `"sandbox_workspace_write"` to `CODEX_SANDBOX_KEYS`, so a caller's write-sandbox block is dropped too.
In `transformCreate`, replace everything from `const vendor = …` to the `return` with:

```ts
  const vendor = deps.setup().vendor[role];
  const base = asRecord(req.config.providerOptions);
  const allowed = vendor === "claude" && (role === "supervisor" || role === "lead") ? deps.config.mcp.allow[role] : {};
  const reserved = Object.keys(allowed).find((n) => ["paseo", "slp"].includes(n.toLowerCase()));
  if (reserved) throw new Error(`SLP: mcp.allow.${role} in ~/.slp/config.json defines "${reserved}"; that name belongs to Paseo or SLP. Remove it.`);
  // Rev 5.17 (spec §4): no sandbox, no SLP deny rules; background roles never ask, the Supervisor asks as its mode says.
  const providerOptions = vendor === "claude"
    ? {
        ...base, sandbox: { enabled: false }, ...claudeIsolation(cwd, deps.claudePluginDir, base.extraArgs),
        disallowedTools: [...new Set([...(Array.isArray(base.disallowedTools) ? (base.disallowedTools as string[]) : []), ...CLAUDE_DISALLOWED_TOOLS])],
      }
    : { ...stripCodexSandbox(base), approval_policy: "never" };
  const preapproved: McpToolRef[] = deps.toolNames(role).map((tool) => ({ kind: "mcp", server: "slp", tool }));
  return {
    ...req,
    env: { ...req.env, ...roleEnv(vendor, deps.codexHome), SLP_TOKEN: token! },
    config: {
      ...req.config,
      ...(vendor === "codex" ? { modeId: CODEX_FULL_ACCESS } : role === "supervisor" ? {} : { modeId: "bypassPermissions" }),
      systemPrompt: deps.promptFor(ident),
      providerOptions,
      toolPolicy: { preapproved: [...(req.config.toolPolicy?.preapproved ?? []), ...preapproved] },
      mcpServers: { ...req.config.mcpServers, ...allowed, slp: { type: "http", url: deps.mcpUrl(), headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } },
    },
  };
```

In `sessionOpen`, use `roleEnv(deps.setup().vendor[role], deps.codexHome)`.
In `runtime.ts`:
- `codexHome = () => ensureCodexHome(join(home, "codex-home"), process.env.CODEX_HOME ?? join(homedir(), ".codex"))`;
- remove `stateDirs` and `worktreeRoot` from the `transformCreate` deps;
- remove the `codeThePluginRuns` and `ensureHostRunnerHome` imports (`ctx.hostRun` stays until Task 5; inline the old host runner call there with `LEGACY_HOST_RUNNER` from Task 2, or a `throw new Error("removed in rev 5.17")` body).

In `plugin/test/helpers.ts`, drop `stateDirs: [], …, worktreeRoot: ctx.worktreeRoot` from the `transformCreate` deps.

- [ ] **Step 4: Delete what nothing uses any more**

```bash
cd plugin && git rm -q server/registries.ts test/registries.test.ts
grep -rn "secretFilesIn\|protectedPathsIn\|hooksPathOf\|trackedFiles\|detectRegistries\|denyReadPaths" server test
```

Delete each git helper the grep shows has no user left in `server/`, together with its tests in `test/git.test.ts`. Keep `isSensitivePath`, `isProtectedPath`, `hooksDir` and `nestedRepos`: the commit filter uses them.

- [ ] **Step 5: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS. Other tests that asserted `modeId: "default"`, a sandbox object or blanked env (`tools.work.test.ts`, `runtime.test.ts`) are updated to the rev 5.17 values in this commit.

- [ ] **Step 6: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): agents start with no sandbox, no deny rules and no env blanks; Lead and Peers in Bypass, Codex reviewer in full access (rev 5.17)"
```

---

### Task 4: permission hook keeps only the paseo denials, mcp.allow and "background roles never wait"

**Files:**
- Modify: `plugin/server/permissions.ts` (rewrite), `plugin/server/hooks.ts` (`onPermissionRequested`)
- Test: `plugin/test/permissions.test.ts` (rewrite), `plugin/test/hooks.test.ts` (the permission cases)

**Interfaces:**
- Produces:
  - `decidePermission(req: PermissionLike, ident: Identity | null, opts?: { mcpAllowed?: readonly string[] }): PermissionDecision`;
  - `readings(command)` is still exported;
  - `isReadOnlyCommand` and `alwaysAsks` are deleted.

- [ ] **Step 1: Write the failing tests**

Replace `plugin/test/permissions.test.ts` with:

```ts
import { describe, expect, it } from "vitest";
import { decidePermission } from "../server/permissions";
import type { Identity } from "../server/identity";
import type { Role } from "../server/roles";

const who = (role: Role): Identity => ({ tokenHash: "t", role, project: "p", feature: "f", task: role === "peer-impl" || role === "peer-review" ? "T1" : null, worktree: "/w", workspaceId: null, branch: null, reviewCommit: null, agentId: "a", parentAgentId: null, createdAt: "", retiredAt: null });
const bash = (command: string) => ({ id: "r", name: "Bash", input: { command } });

describe("decidePermission (rev 5.17)", () => {
  it("ignores agents that are not SLP's", () => {
    expect(decidePermission(bash("ls"), null)).toEqual({ action: "ignore" });
  });
  it("denies the paseo CLI and Paseo's MCP tools to every role, quoting tricks included", () => {
    for (const role of ["supervisor", "lead", "peer-impl", "peer-review", "qa"] as const) {
      for (const c of ["paseo ls", 'pa""seo send x hi', "cd x && /usr/local/bin/paseo run", "p\\aseo ls"]) expect(decidePermission(bash(c), who(role)).action).toBe("deny");
      expect(decidePermission({ id: "r", name: "mcp__paseo__create_agent" }, who(role)).action).toBe("deny");
    }
  });
  it("allows tools of mcp.allow servers for the Lead and the Supervisor only", () => {
    const req = { id: "r", name: "mcp__context7__query-docs" };
    expect(decidePermission(req, who("lead"), { mcpAllowed: ["context7"] })).toEqual({ action: "allow" });
    expect(decidePermission(req, who("supervisor"), { mcpAllowed: ["context7"] })).toEqual({ action: "allow" });
    expect(decidePermission(req, who("peer-impl"), { mcpAllowed: ["context7"] }).action).toBe("deny");
  });
  it("never leaves a background role waiting: Peers are sent to the Lead, QA to the Supervisor", () => {
    expect(decidePermission(bash("git push"), who("peer-impl"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Lead with slp_ask/) });
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "https://x.dev" } }, who("peer-review"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Lead with slp_ask/) });
    expect(decidePermission(bash("rm -rf build"), who("qa"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Supervisor with slp_ask/) });
  });
  it("leaves everything else to the human: push, PRs, edits, localhost, reads outside the repo", () => {
    for (const req of [bash("git push origin main"), bash("gh pr create"), { id: "r", name: "Write", input: { file_path: "/etc/x" } }, { id: "r", name: "WebFetch", input: { url: "http://127.0.0.1:6767" } }, { id: "r", name: "Read", input: { file_path: "/home/u/.slp/config.json" } }]) {
      expect(decidePermission(req, who("supervisor")).action).toBe("defer");
      expect(decidePermission(req, who("lead")).action).toBe("defer");
    }
  });
});
```

In `plugin/test/hooks.test.ts`, delete the permission cases that depend on mode, read roots, the Supervisor's host root or the deny lists (search `modeOf`, `hostRoot`, `readRoots`, `slp_host_run`, `isReadOnly`). Keep one case: a Peer's request gets a deny response, and a Supervisor's stays pending in `ctx.pendingPermissions`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/permissions.test.ts`
Expected: FAIL (`qa` role unknown to the old code paths; push denied; localhost denied).

- [ ] **Step 3: Implement**

Replace `plugin/server/permissions.ts` with:

```ts
import type { Identity } from "./identity";
import type { Role } from "./roles";

export interface PermissionLike { id: string; name?: string; kind?: string; title?: string; description?: string; input?: Record<string, unknown>; detail?: { type?: string; command?: string } }
export type PermissionDecision = { action: "allow" } | { action: "deny"; message: string } | { action: "defer"; reason: string } | { action: "ignore" };
export interface PermissionOptions { mcpAllowed?: readonly string[] }

const SHELL = new Set(["Bash", "CodexBash", "shell", "exec_command"]);
const PASEO_CLI = /(^|[\s;&|(`/])paseo(\s|$|\))/;
/**
 * Two readings of a command, so quoting does not hide a reserved word (review Codex 2026-10-23): quotes and backslashes removed
 * ("paseo" ls, pa""seo, p\aseo), and each quoted string squashed into one word. This catches mistakes; it is no boundary (spec §13).
 */
export const readings = (command: string): string[] => [
  command.replace(/["'\\]/g, ""),
  command.replace(/'([^']*)'|"([^"]*)"/g, (_m, a: string | undefined, b: string | undefined) => (a ?? b ?? "").replace(/\s+/g, "_") || "_"),
];
/** Roles nobody watches (spec §7.1 Chặn quyền), and who they ask instead. */
const BACKGROUND: Partial<Record<Role, string>> = { "peer-impl": "the Lead", "peer-review": "the Lead", qa: "the Supervisor" };

/** Rev 5.17: only mistakes are caught here; Bypass roles rarely send a request at all. `defer` leaves it to the human in the app. */
export function decidePermission(req: PermissionLike, ident: Identity | null, opts: PermissionOptions = {}): PermissionDecision {
  if (!ident) return { action: "ignore" };
  const name = req.name ?? "";
  if (name.startsWith("mcp__paseo__")) return { action: "deny", message: "SLP: Paseo tools are off for SLP roles. Use the slp_* tools." };
  if (SHELL.has(name)) {
    const command = String(req.input?.command ?? req.detail?.command ?? "");
    if (readings(command).some((c) => PASEO_CLI.test(c))) return { action: "deny", message: `SLP: the paseo CLI belongs to the plugin (${command.slice(0, 80)}). Use the slp_* tools.` };
  }
  const server = /^mcp__(.+?)__/.exec(name)?.[1];
  if (server && server !== "slp" && (opts.mcpAllowed ?? []).includes(server) && (ident.role === "lead" || ident.role === "supervisor")) return { action: "allow" };
  const parent = BACKGROUND[ident.role];
  if (parent) return { action: "deny", message: `SLP: ${name || req.kind || "this tool"} asks for a permission, and nobody watches your tab to give it. Do not try another way: ask ${parent} with slp_ask.` };
  return { action: "defer", reason: `${req.kind ?? "tool"}: ${name}` };
}
```

The `Role` type gains `"qa"` in Task 9. Until then, add `"qa"` to `ROLES` in `roles.ts` in this task only if typecheck needs it; otherwise leave the `qa` key out of `BACKGROUND` and the `qa` test case for Task 9. Say which you did in the report.

In `plugin/server/hooks.ts`, replace `onPermissionRequested` and delete `realTmp` (and the now-unused `tmpdir`, `join`, `realpathSync` imports if nothing else uses them):

```ts
/** `defer` means the plugin does not decide: the request stays pending in the app for the human. */
export async function onPermissionRequested(ctx: Ctx, agentId: string, request: PermissionLike): Promise<void> {
  const ident = ctx.identities.byAgent(agentId);
  const mcpAllowed = ident && (ident.role === "lead" || ident.role === "supervisor") ? Object.keys(ctx.config.mcp.allow[ident.role]) : [];
  const decision = decidePermission(request, ident, { mcpAllowed });
  if (decision.action === "defer" && ident) ctx.pendingPermissions.set(agentId, { name: request.name ?? request.kind ?? "permission", since: ctx.now().getTime() });
  if (decision.action === "ignore" || decision.action === "defer" || !ident) return;
  const ref = ctx.paseo().agents.ref(agentId);
  if (decision.action === "allow") { await ref.respondToPermission({ requestId: request.id, response: { behavior: "allow" } }); return; }
  await ref.respondToPermission({ requestId: request.id, response: { behavior: "deny", message: decision.message } });
}
```

`ctx.stateDirs` stays on `Ctx` (the runner home uses it).

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS. `tools/host.ts` imports `readings`, which still exists.

- [ ] **Step 5: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): permission hook keeps only the paseo denials, mcp.allow and never-wait for background roles (rev 5.17)"
```

---

### Task 5: remove `slp_host_run`

**Files:**
- Delete: `plugin/server/tools/host.ts`
- Modify: `plugin/server/tools/index.ts`, `plugin/server/context.ts` (`Ctx.hostRun`), `plugin/server/runtime.ts`, `plugin/server/tools/work.ts` (ship package host lines), `plugin/test/helpers.ts`
- Test: `plugin/test/tools.work.test.ts`

**Interfaces:**
- Produces: `Ctx` without `hostRun`; the ship package's "Supervisor on the host" lists only `host_commit` lines.

- [ ] **Step 1: Change the tests first**

In `plugin/test/tools.work.test.ts`:
- Delete `describe("slp_host_run (rev 5.16)", …)`.
- In "builds a package only when acceptance passes and ships only with a quoted approval of that commit", delete the `host_run` append and its `toContain("`node scripts/run.mjs` …")` line.
- Add `expect(buildTools(r.ctx).some((t) => t.name === "slp_host_run")).toBe(false);` right after `const r = await withLeadAndPlan();`.

- [ ] **Step 2: Run to see it fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "builds a package only"`
Expected: FAIL (the tool exists).

- [ ] **Step 3: Implement**

```bash
cd plugin && git rm -q server/tools/host.ts
```

- In `server/tools/index.ts`, drop the `hostTools` import and spread.
- In `server/context.ts`, delete the `hostRun` member and its comment from `Ctx`.
- In `server/runtime.ts`, delete the `hostRun: …` property, the `createHash` import and the host runner leftovers from Tasks 2–3.
- In `test/helpers.ts`, delete `hostRun: async () => { … },`.
- In `server/tools/work.ts` `slp_ship_package`:
  - delete the `hostRuns` constant;
  - write `const host = hostCommits.length ? \`## Supervisor on the host\n${hostCommits.join("\n")}\n\n\` : "";`;
  - change `- full suite green on ${v.commit} (sandboxed)` to `- full suite green on ${v.commit}`;
  - change the tool description to `"Verify the feature head and build the ship package for the human."`.
- In `server/tools/work.ts` `slp_report`, change the description to `"Report your task. The plugin commits your worktree after your turn ends and runs the verify command."`.
- In `server/hooks.ts`, drop ` (sandboxed)` from the challenge evidence notice.

Keep `"host_run"` in `EVENT_KINDS` and in `authority.ts` with a comment: `// rev 5.17: no longer written; old logs still hold it`.

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): remove slp_host_run; the Supervisor runs host work in its own shell (rev 5.17)"
```

---

### Task 6: a Peer's own commits are its work, filtered like the plugin's

**Files:**
- Modify: `plugin/server/evidence.ts` (`processReport`)
- Test: `plugin/test/evidence.test.ts`

**Interfaces:**
- Produces:
  - **clean self-commits, worktree clean:** `processReport` returns `{ outcome: "committed", commit: <Peer HEAD>, recovered: true, … }` and records `commit` with `recovered: true` and the files of `task.base..HEAD`;
  - **clean self-commits, worktree dirty:** the plugin commits on top as usual, and the `commit` event lists the union of both file sets;
  - **a filtered file in the self-commits:** `processReport` throws `Error` with a message naming the files (`hooks.ts` turns it into `ops report_failed` and tells the Lead and the Peer).

- [ ] **Step 1: Write the failing tests**

In `plugin/test/evidence.test.ts`, `describe("processReport")`:

```ts
it("takes a Peer's own clean commits as its work and verifies them (rev 5.17)", async () => {
  const { repo, store, deps, task, report } = setup();
  writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "peer did it"]);
  const out = await processReport(deps, task, report);
  expect(out).toMatchObject({ outcome: "committed", commit: headOf(repo), evidenceOk: true, recovered: true });
  expect(store.all().find((e) => e.kind === "commit")!.data).toMatchObject({ hash: headOf(repo), files: ["src.ts"], recovered: true });
});
it("commits uncommitted changes on top of a Peer's own commits and lists both (rev 5.17)", async () => {
  const { repo, store, deps, task, report } = setup();
  writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "peer"]);
  writeFileSync(join(repo, "more.ts"), "y");
  await processReport(deps, task, report);
  expect(store.all().find((e) => e.kind === "commit")!.data.files).toEqual(["more.ts", "src.ts"]);
  expect(sh(repo, "git", ["log", "-1", "--format=%s"])).toBe("T1: add src");
});
it("refuses a Peer's own commit of a secret or protected file, naming it (rev 5.17)", async () => {
  const { repo, store, deps, task, report } = setup();
  writeFileSync(join(repo, "src.ts"), "x"); writeFileSync(join(repo, ".env"), "K=1");
  sh(repo, "git", ["add", "-f", "."]); sh(repo, "git", ["commit", "-qm", "peer"]);
  await expect(processReport(deps, task, report)).rejects.toThrow(/own commits .*include files the plugin never commits: \.env/);
  expect(store.all().some((e) => e.kind === "commit")).toBe(false);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/evidence.test.ts -t "own"`
Expected: FAIL (the first is rejected with "no changes in worktree"; the third does not throw).

- [ ] **Step 3: Implement**

In `processReport`, right after the line `const kept = files.filter(…)`, insert:

```ts
  // Rev 5.17 (spec §7.1 Commit thay Peer): nothing stops a Peer from committing. Its own commits since the task's last recorded
  // commit are its work, and they pass the same filter; a hit fails the step (report_failed, the Lead is told), never silently.
  const tip = task.lastCommit ?? task.base;
  const head = headOf(worktree);
  const recorded = deps.store.all().some((e) => e.kind === "commit" && e.data.hash === head);
  const own = tip && head !== tip && !recorded && commitTrailer(worktree, head, "SLP-Task") !== task.id
    ? git(worktree, ["diff", "--name-only", `${tip}..${head}`]).stdout.split("\n").filter(Boolean) : [];
  const ownBad = own.filter((f) => isSensitivePath(f) || isProtectedPath(f, hookDir) || isNested(f));
  if (ownBad.length) throw new Error(`the Peer's own commits (${tip!.slice(0, 7)}..${head.slice(0, 7)}) include files the plugin never commits: ${ownBad.join(", ")}. The Peer removes them from its branch history, then reports again.`);
```

Change the `if (kept.length === 0) {` branch so it starts with the self-commit case:

```ts
  if (kept.length === 0 && own.length) {
    hash = head; recovered = true;
    committed = git(worktree, ["diff", "--name-only", `${task.base}..${hash}`]).stdout.split("\n").filter(Boolean);
  } else if (kept.length === 0) {
    // … the existing orphan / blocked / unchanged body, unchanged …
  } else {
    // … existing commitAll body …
    committed = own.length ? [...new Set([...own, ...kept])] : kept;
  }
```

The `hooks.ts` `failedAfterTurn` path already records `report_failed` and tells the Lead and the Peer. Its Peer message says "Do not run git yourself", which is still right.

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/evidence.ts plugin/test/evidence.test.ts
git commit -m "feat(plugin): a Peer's own commits count as its work and pass the commit filter (rev 5.17)"
```

---

### Task 7: `host_commit` records commits the Supervisor pushed in the same turn

**Files:**
- Modify: `plugin/server/hostCommits.ts`
- Test: `plugin/test/tools.work.test.ts` (`describe("checkHostCommits (rev 5.16)")`)

**Interfaces:**
- Produces: `checkHostCommits(ctx, ident)` records every commit in `prev..head` whose committer email equals the main checkout's `git config user.email`, pushed or not. If `user.email` is unset, it records all of them. Commits by another committer (a pull) are skipped silently.

- [ ] **Step 1: Change and add the tests**

In the `checkHostCommits` block, replace the remote-mode case that expects pulled commits to be skipped because they are on `origin/<branch>` with:

```ts
it("records the Supervisor's own commits even when it pushed them in the same turn, and skips pulled commits of others (rev 5.17)", async () => {
  const r = await withLeadAndPlan();
  checkHostCommits(r.ctx, r.sup); // first mark
  sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "chore: mine"]);
  sh(r.repo, "git", ["push", "-q", "origin", "main"]);
  const other = sh(r.repo, "git", ["-c", "user.email=else@x", "-c", "user.name=Else", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs"]);
  sh(r.repo, "git", ["merge", "-q", "--ff-only", other]);
  checkHostCommits(r.ctx, r.sup);
  const ev = r.events().filter((e) => e.kind === "host_commit").at(-1)!;
  expect(ev.data.commits).toEqual([expect.stringMatching(/ chore: mine$/)]);
});
```

If the old test's setup differs, keep its base and branch setup and change only the expectations to the rule above. A pull of others' commits only moves the silent mark; the existing "a pull is silent" case keeps passing with the new rule.

- [ ] **Step 2: Run to see it fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "checkHostCommits"`
Expected: FAIL (the pushed commit is excluded by `--not refs/remotes/origin/main`).

- [ ] **Step 3: Implement**

In `checkHostCommits`, replace the lines from `const tracking = …` through `const files = …` with:

```ts
  // Rev 5.17 (spec §4): a commit the Supervisor pushed in the same turn still counts; a pull brings commits made elsewhere, told
  // apart by committer email. The same email from another machine counts too: recording too much is safe, missing one is not.
  const me = git(repo, ["config", "user.email"], true).stdout.trim();
  const mine = git(repo, ["log", "--format=%h%x09%ce%x09%s", `${prev}..${head}`], true).stdout.split("\n").filter(Boolean)
    .map((l) => l.split("\t")).filter(([, email]) => !me || email === me);
  const commits = mine.map(([hash, , subject]) => `${hash} ${subject}`);
  if (!commits.length) { appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "host_base", branch, head } }); return; }
  // --cc: a merge commit lists only what it changed itself, not what it brought in from the other parent.
  const files = [...new Set(git(repo, ["show", "--format=", "--name-only", "--cc", ...mine.map(([hash]) => hash!)], true).stdout.split("\n").filter(Boolean))];
```

Delete the old `if (!commits.length) …` line (now above).
Update the doc comment of the function: "commits already on the remote" becomes "commits by another committer (a pull)".
In the Lead notice for remote mode, replace the text with:

```ts
`The base branch ${branch} moved in the main checkout with commits that did not come through SLP: ${list}. If the Supervisor pushed them to ${ctx.config.ship.remote}, merge them with slp_merge_main before your next spawn; otherwise they reach this feature after ${branch} is pushed.${leadHits}`
```

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/hostCommits.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): host_commit keeps commits the Supervisor pushed in the same turn (rev 5.17)"
```

---

### Task 8: spec sections — `## Examples` required, `## Run` optional

**Files:**
- Create: `plugin/server/specSections.ts`
- Modify: `plugin/server/tools/decisions.ts` (`verifySectionProblem`, `slp_spec`), `plugin/server/store/derive.ts`, `plugin/test/helpers.ts` (`specArgs`, new `EXAMPLES`)
- Test: `plugin/test/specSections.test.ts`, `plugin/test/tools.decisions.test.ts`, `plugin/test/derive.test.ts`

**Interfaces:**
- Produces:
  - `sectionOf(markdown: string, name: string): string | null`;
  - `exampleIds(markdown: string): string[]`;
  - the spec event's `data.examples: string[]`;
  - `DocState.examples?: string[]`;
  - `FeatureState.approvedExamples: string[] | null`, set when that spec version is approved;
  - `EXAMPLES` (test helper): the markdown of a one-row table.

- [ ] **Step 1: Write the failing tests**

Create `plugin/test/specSections.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { exampleIds, sectionOf } from "../server/specSections";

describe("spec sections (rev 5.17)", () => {
  const md = "# S\n## Examples\n| id | do | see |\n|---|---|---|\n| E1 | log in | home page |\n|E2| wrong password | \"Sai mật khẩu\" |\n| E1 | dup | dup |\n```\n## Run\n```\n### sub\n## Run\n`pnpm dev`, http://localhost:5173\n## Verify\n`true`\n";
  it("reads a section up to the next # or ## heading, ignoring headings inside fences", () => {
    expect(sectionOf(md, "Run")).toBe("`pnpm dev`, http://localhost:5173");
    expect(sectionOf(md, "Nope")).toBeNull();
  });
  it("lists E# ids of the Examples table once, in order", () => {
    expect(exampleIds(md)).toEqual(["E1", "E2"]);
    expect(exampleIds("# S\n## Examples\nnone\n")).toEqual([]);
  });
});
```

In `plugin/test/helpers.ts` add, and use in `specArgs`:

```ts
/** The smallest "## Examples" table slp_spec accepts (rev 5.17). */
export const EXAMPLES = "## Examples\n| id | do | see |\n|---|---|---|\n| E1 | run it | it works |\n";
export const specArgs = (markdown: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ markdown: `${markdown}\n${EXAMPLES}## Verify\n\`true\` (baseline: no tests)\n`, verify: ["true"], ...extra });
```

In `plugin/test/tools.decisions.test.ts`, next to the existing `## Verify` refusal tests:

```ts
it("refuses a spec without an Examples table and records the E# ids of one that has it (rev 5.17)", async () => {
  // use the file's existing lead/spec setup helper
  const bare = { markdown: "# Spec\n## Decisions added by the Lead\nNone.\n## Verify\n`true`\n", verify: ["true"] };
  expect((await call(lead, "slp_spec", bare)).text).toMatch(/needs a "## Examples" section/);
  const ok = await call(lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
  expect(ok.text).toMatch(/examples E1/);
  expect(events().filter((e) => e.kind === "spec").at(-1)!.data.examples).toEqual(["E1"]);
});
```

In `plugin/test/derive.test.ts`:

```ts
it("keeps the E# ids of the approved spec version only (rev 5.17)", () => {
  // build events: spec v1 {examples:["E1"]}, approve_spec v1, spec v2 {examples:["E1","E2"]} (not approved)
  // expect deriveFeature(...).approvedExamples toEqual ["E1"]
});
```

Write it with the event-building helper the file already uses for `approvedVerify`. Copy that case and add `examples` next to `verify`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/specSections.test.ts test/tools.decisions.test.ts test/derive.test.ts`
Expected: FAIL (module missing; spec accepted without examples; `approvedExamples` undefined).

- [ ] **Step 3: Implement**

Create `plugin/server/specSections.ts`:

```ts
/**
 * The body of a "## <name>" section: from the line after its heading to the next "# " or "## " heading ("### sub" stays inside).
 * A heading inside a fenced block is text. null when the spec has no such section.
 */
export function sectionOf(markdown: string, name: string): string | null {
  const all = markdown.split("\n");
  const head = new RegExp(`^##\\s+${name}\\b`);
  let fence: string | null = null;
  let start = -1;
  let end = all.length;
  for (let i = 0; i < all.length; i++) {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(all[i]!);
    if (fence) { if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]!.trim()) fence = null; continue; }
    if (f) { fence = f[1]!; continue; }
    if (start < 0) { if (head.test(all[i]!)) start = i + 1; }
    else if (/^#{1,2}\s/.test(all[i]!)) { end = i; break; }
  }
  return start < 0 ? null : all.slice(start, end).join("\n").trim();
}

/** Rev 5.17 (spec §6.2): ids of the "## Examples" table, rows whose first cell is E<number>, in order, each once. */
export function exampleIds(markdown: string): string[] {
  const s = sectionOf(markdown, "Examples");
  return s ? [...new Set([...s.matchAll(/^\s*\|\s*(E\d+)\s*\|/gm)].map((m) => m[1]!))] : [];
}
```

The fence test in `sectionOf` puts a `## Run` heading inside a fence. That fence opens after the Examples rows and closes before `### sub`, so the real `## Run` comes later. Check that the test's expected text matches.

In `decisions.ts`:
- Rewrite `verifySectionProblem` on top of `sectionOf`. Return the same "needs a ## Verify section" message when `sectionOf(markdown, "Verify") === null`, and keep the lines/spans check on the returned text.
- In `slp_spec`, after the verify check:

```ts
        const examples = exampleIds(a.markdown);
        if (!examples.length) throw new ToolError('the spec needs a "## Examples" section: a table with one row per example, ids E1, E2… in the first column, then what the user does and what they see, concrete enough to check; normal, edge and error cases (rev 5.17). Before ship a QA agent runs every row on the real app.');
```

- Add `examples` to the spec event's `data`.
- Return `Saved spec v${doc.version} (examples ${examples.join(", ")}). Wait for the human's approval before planning.`.
- Update the description: replace "installs the repo's dependencies offline from this machine's package cache" with "installs the repo's dependencies", and add "A '## Examples' table (E1, E2…) is required; '## Run' (how to start the app) is optional.".
- In the Supervisor notice:
  - replace `a table of example inputs and results` with `its "## Examples" table (${examples.join(", ")}), translated as it is, not a table of your own: QA runs exactly these rows`;
  - replace `which the plugin runs offline in every new Peer and reviewer worktree` with `which the plugin runs in every new Peer, reviewer and QA worktree`.

In `derive.ts`:
- `DocState`: add `examples?: string[]`.
- `FeatureState`: add `/** E# ids of the latest approved spec (spec §6.2 rev 5.17). */ approvedExamples: string[] | null;`.
- Initialise it to `null`.
- In the `spec` case, add `...(e.kind === "spec" && Array.isArray(e.data.examples) ? { examples: e.data.examples as string[] } : {})`.
- In `approve_spec`, add `st.approvedExamples = st.spec.examples ?? null;`.

- [ ] **Step 4: Fix every test that writes a spec inline**

```bash
cd plugin && grep -rn '"slp_spec"' test | grep -v specArgs
```

Add `${EXAMPLES}` (imported from `./helpers`) to each inline markdown, for example `approveSetup` in `tools.work.test.ts`.
Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): a spec needs an Examples table with E# rows; the approved ids are recorded (rev 5.17)"
```

---

### Task 9: the QA role — provider, setup, routing, authority, display

**Files:**
- Modify:
  - `plugin/server/roles.ts`, `plugin/server/router.ts`, `plugin/server/authority.ts`, `plugin/server/store/events.ts`;
  - `plugin/server/agentConfig.ts` (`recordPlacement`), `plugin/server/tools/work.ts` (`createAgent`, `retireAgent`, export `createAgent` and `worktreePath`);
  - `plugin/server/tools/decisions.ts` (`parentRoleOf`, `parentAddress`, `slp_ask` roles, `slp_send` "qa");
  - `plugin/server/hooks.ts` (`retireLost`), `plugin/server/watch.ts` (`label`), `plugin/shared/collapse.ts`;
  - `plugin/server/prompts/index.ts`, `plugin/test/helpers.ts` (`TEST_SETUP`).
- Create: `plugin/server/prompts/qa.ts`
- Test: `plugin/test/roles.test.ts`, `plugin/test/router.test.ts`, `plugin/test/collapse.test.ts`, `plugin/test/prompts.test.ts`

**Interfaces:**
- Produces:
  - `Role` includes `"qa"`; `ROLE_PROVIDER.qa = "slp-qa"`;
  - `RoleSetup.missing: Role[]` (the optional roles whose provider is absent);
  - `QA_DEFAULT_PROFILE = { model: "claude-opus-5-5", thinkingOptionId: "high" }`;
  - `missingProviderError(role: Role): string`;
  - `export async function createAgent(…)` (same signature as today); `export const worktreePath`;
  - `qaPrompt(feature: string, commit: string): string`;
  - `qaBrief(o: { feature: string; round: number; commit: string; specPath: string; examples: string; run: string | null; evidenceDir: string; recheck: string[] }): string`.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/roles.test.ts`:

```ts
it("starts without an slp-qa provider, marks qa missing, and gives QA the default profile when it has none (rev 5.17)", () => {
  const providers = { "slp-supervisor": { extends: "claude", paseoTools: { enabled: false } }, "slp-lead": { extends: "claude", paseoTools: { enabled: false } }, "slp-peer-impl": { extends: "claude", paseoTools: { enabled: false } }, "slp-peer-review": { extends: "codex", paseoTools: { enabled: false } } };
  const a = resolveRoleSetup({ providers }, { crossVendorReview: true });
  expect(a.missing).toEqual(["qa"]);
  const b = resolveRoleSetup({ providers: { ...providers, "slp-qa": { extends: "claude", paseoTools: { enabled: false } } } }, { crossVendorReview: true });
  expect(b.missing).toEqual([]);
  expect(b.vendor.qa).toBe("claude");
  expect(b.profile.qa).toEqual({ model: "claude-opus-5-5", thinkingOptionId: "high" });
  expect(() => resolveRoleSetup({ providers: { ...providers, "slp-qa": { extends: "claude" } } }, { crossVendorReview: true })).toThrow(/slp-qa must set paseoTools\.enabled to false/);
  expect(missingProviderError("qa")).toMatch(/"slp-qa": \{ "extends": "claude", "label": "SLP QA", "paseoTools": \{ "enabled": false \} \}/);
});
```

In `plugin/test/router.test.ts`:

```ts
it("lets a Supervisor queue and steer its QA, and QA only queue to its Supervisor (rev 5.17)", () => {
  const sup = { role: "supervisor", project: "p", feature: "f" } as Identity;
  const qa = { role: "qa", project: "p", feature: "f" } as Identity;
  expect(edgeAllowed(sup, { role: "qa", project: "p", feature: "f" })).toBe(true);
  expect(steerAllowed(sup, { role: "qa", project: "p", feature: "f" })).toBe(true);
  expect(edgeAllowed(qa, { role: "supervisor", project: "p", feature: "f" })).toBe(true);
  expect(edgeAllowed(qa, { role: "lead", project: "p", feature: "f" })).toBe(false);
  expect(steerAllowed(qa, { role: "supervisor", project: "p", feature: "f" })).toBe(false);
});
```

In `plugin/test/collapse.test.ts`:

```ts
it("collapses the QA result and QA's own messages (rev 5.17)", () => {
  expect(collapseRouterMessage({ type: "user_message", text: "[SLP qa #2 · login] QA round 2 …" })?.label).toBe("QA #2 · login");
  expect(collapseRouterMessage({ type: "user_message", text: "[SLP from qa · login] Question Q3: …" })?.label).toBe("QA · login");
});
```

In `plugin/test/prompts.test.ts`:

```ts
it("gives QA its role prompt and a brief with the spec's tables and the points to recheck (rev 5.17)", () => {
  const p = qaPrompt("login", "abc1234");
  expect(p).toMatch(/end to end/); expect(p).toMatch(/slp_qa_result/); expect(p).toMatch(/slp_qa_base/); expect(p).toMatch(/not evidence/);
  const b = qaBrief({ feature: "login", round: 2, commit: "abc1234", specPath: "/s.md", examples: "| E1 | a | b |", run: null, evidenceDir: "/e", recheck: ["E1: no error shown"] });
  expect(b).toMatch(/^\[SLP\] QA round 2/); expect(b).toContain("| E1 | a | b |"); expect(b).toContain("- E1: no error shown"); expect(b).toMatch(/## Run[\s\S]*Not given/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/roles.test.ts test/router.test.ts test/collapse.test.ts test/prompts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`roles.ts`:

```ts
export const ROLES = ["supervisor", "lead", "peer-impl", "peer-review", "qa"] as const;
// ROLE_PROVIDER: add  qa: "slp-qa",
/** Rev 5.17: roles an older ~/.paseo/config.json lacks; the others still start, and only the tool that needs the role refuses. */
const OPTIONAL: readonly Role[] = ["qa"];
/** Spec §8: the QA profile when the human made none. */
export const QA_DEFAULT_PROFILE: RoleProfile = { model: "claude-opus-5-5", thinkingOptionId: "high" };
export interface RoleSetup { vendor: Record<Role, Vendor>; profile: Partial<Record<Role, RoleProfile>>; missing: Role[] }

export function missingProviderError(role: Role): string {
  const label = role === "qa" ? "SLP QA" : `SLP ${role}`;
  return `SLP: ${ROLE_PROVIDER[role]} is not in ~/.paseo/config.json. Add "${ROLE_PROVIDER[role]}": { "extends": "claude", "label": "${label}", "paseoTools": { "enabled": false } } next to the other slp-* providers (README "Setup"), then retry.`;
}
```

In `resolveRoleSetup`'s first loop, before the `extends` check:

```ts
    if (p === undefined && OPTIONAL.includes(role)) { missing.push(role); vendor[role] = "claude"; continue; }
```

Declare `const missing: Role[] = [];`. After the profile loop add `if (!profile.qa && !missing.includes("qa")) profile.qa = QA_DEFAULT_PROFILE;`. Return `{ vendor, profile, missing }`.
`TEST_SETUP` in `helpers.ts`: add `qa: "claude"` to `vendor`, `qa: { model: "claude-opus-5-5" }` to `profile`, and `missing: []`.

`router.ts`:

```ts
    case "supervisor": return to.role === "lead" || to.role === "qa";
    case "lead": return to.role === "supervisor" || to.role === "peer-impl" || to.role === "peer-review";
    case "peer-impl": case "peer-review": return to.role === "lead";
    case "qa": return to.role === "supervisor";
```

and in `steerAllowed`: `(from.role === "supervisor" && (to.role === "lead" || to.role === "qa"))`.

`events.ts`: add `"qa", "qa_result"` to `EVENT_KINDS`.
`authority.ts`: add `qa: ["supervisor"]` and `qa_result: ["plugin"]`; change `ask` to `["peer-impl", "peer-review", "lead", "qa"]`.

`decisions.ts`:
- `parentRoleOf`: `role === "qa" ? "supervisor"`.
- `parentAddress`: `if (ident.role === "qa") return supervisorAddress(ident.project, ident.feature!);`.
- `slp_ask` roles: `["peer-impl", "peer-review", "lead", "qa"]`.
- `slp_send` `to`: `: a.to === "qa" ? { role: "qa", project: who.project, feature }`, placed before the task fallback. Add `"qa"` to its description.

`agentConfig.ts` `recordPlacement`: `if ((ident.role === "peer-review" || ident.role === "qa") && headOf(cwd) !== ident.reviewCommit) throw new Error(\`SLP: ${ident.role} worktree ${cwd} is not at the commit it checks (${ident.reviewCommit}).\`);`

`work.ts`:
- Export `createAgent` and `worktreePath`.
- In `createAgent`, first line after `refreshSetup`: `if (ctx.setup().missing.includes(role)) throw new ToolError(missingProviderError(role));`.
- `background` = `role === "peer-impl" || role === "peer-review" || role === "qa"`.
- In `retireAgent`:
  - the router drop and the worktree removal also cover `i.role === "qa"`;
  - `if ((i.role === "peer-review" || i.role === "qa") && i.branch) deleteBranch(repo, i.branch);`;
  - then:

```ts
  // QA's base worktrees (slp_qa_base) go with it (spec §6.8).
  if (i.role === "qa" && i.feature && i.agentId) {
    for (const e of ctx.stores.feature(i.project, i.feature).all()) {
      if (e.kind === "ops" && e.data.type === "qa_base" && e.data.agentId === i.agentId && removeWorktree(repo, String(e.data.worktree))) deleteBranch(repo, String(e.data.branch));
    }
  }
```

`hooks.ts` `retireLost`: `if (ident.role === "qa") notify(ctx, supervisorAddress(ident.project, ident.feature), \`QA of ${ident.feature} is gone (closed or lost by the daemon) before it submitted. Call slp_qa again.\`);`

`watch.ts` `label`: `i.role === "lead" ? "lead" : i.role === "qa" ? "qa" : i.role === "peer-review" ? …`.
`collapse.ts`: add `qa: "QA"` to `ROLE_LABEL`. Before the `watch` match, add:

```ts
  const qa = /^\[SLP qa #(\d+) · ([^\]]+)\]/.exec(text);
  if (qa) return label(`QA #${qa[1]} · ${qa[2]}`);
```

Create `plugin/server/prompts/qa.ts`:

```ts
import { COMMON } from "./common";

export function qaPrompt(feature: string, commit: string): string {
  return `# Role: QA (feature ${feature}, commit ${commit})
Before the human approves the ship, you check that the feature works end to end as the approved spec says, on the real app at commit ${commit}, the way its user would use it. You do not fix code and you do not decide the ship.

## Run, in this order
1. Start the app as the brief's "## Run" section says. A config file that is not in git (.env) and that "## Run" names: copy it from the main checkout into your worktree.
2. On a repeat round, run first the points the brief lists as failed last time, and keep their ids.
3. Run every row of the "## Examples" table.
4. Read the whole spec (its path is in the brief) and list every behavior the feature must have: success criteria, flows, constraints. Run end to end each one that no example row covers.
5. Test everything, then report once. One broken point does not stop the run; what it blocks is "blocked", naming that point.
6. Submit slp_qa_result once, then end your turn.

## Use it like its user
- UI: a headless browser (Playwright; npx playwright if the repo has none), clicking and typing as a user does; a screenshot per step.
- API or backend: start the real server, make real HTTP calls, check the response and the effect (a database row, an email sent).
- CLI: run the commands as a user types them; check output, exit code and the files it writes.
- Library: a short script that uses it the way another project would.
- Background job: trigger it and check the end state (database, files, queue, log).
- A spec that says behavior does not change: run the same steps on the base (slp_qa_base) and on your commit, and compare.
- Real systems, no mocks. Keep your scripts, screenshots and logs in the evidence folder from the brief, never in the repo. Do not change tracked files in any worktree: the plugin discards a run that does.
- Evidence is only what you did and saw yourself. The Peers' tests, reports and verify output are not evidence; read code only to find the way to a screen, an endpoint or a command.

## Scoring
- The spec says it and the app does not do it → fail. Example: the spec says "show an error on a wrong password" and the app shows nothing.
- The spec is general → any reasonable way passes: a popup and a red line both "show an error". When the spec names the detail, check that detail.
- A clear bug this feature's code causes (a crash, HTTP 500, a blank page, a command that throws) → fail, even if the spec does not mention it.
- A bug you suspect is older: run the same steps on the base (slp_qa_base). It fails there too → note, not fail.
- Something weak the spec does not ask for (hard-to-read text, slowness) → note.
- Big ambiguity: two readings of the spec give clearly different behavior (does "delete" remove for good or move to a trash?) → unclear. Small ambiguity: score by the reasonable reading and add a note.
- You could not run it (the app does not start, a key or data is missing, a failed point blocks the way) → blocked, with the reason.

## slp_qa_result
- examples: every E# exactly once: verdict, what you did, what you saw, evidence files.
- findings: every other point that is not a pass (F1, F2…; keep the ids from the brief on a repeat round): kind, the spec sentence it is about (or "outside the spec"), what you did, what you saw, evidence files.
- checked: each behavior you took from the spec and ran.
- If you cannot start at all, slp_ask the Supervisor what is missing (a key, data, a setup step), and keep testing what you can meanwhile.

${COMMON}`;
}

export function qaBrief(o: { feature: string; round: number; commit: string; specPath: string; examples: string; run: string | null; evidenceDir: string; recheck: string[] }): string {
  return `[SLP] QA round ${o.round} for feature ${o.feature} at commit ${o.commit}
Spec: ${o.specPath}
Evidence folder: ${o.evidenceDir}
${o.recheck.length ? `\n## Failed last round: run these first\n${o.recheck.map((l) => `- ${l}`).join("\n")}\n` : ""}
## Examples (from the approved spec)
${o.examples}

## Run (from the approved spec)
${o.run ?? "Not given: the feature is a library or a command. Write a short script, or run the commands yourself."}`;
}
```

`prompts/index.ts`: export `qaBrief`, and add `case "qa": return qaPrompt(ident.feature ?? "?", ident.reviewCommit ?? "?");`.
`permissions.ts`: make sure `BACKGROUND` has the `qa` entry (Task 4), and the `qa` case of `permissions.test.ts` is in.

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS. Fix any exhaustive `switch (role)` the typecheck finds by adding the `qa` case with the behavior above. Every `RoleSetup` literal in the tests (`agentConfig.test.ts` `deps()`, `runtime.test.ts`) gains `qa` in `vendor` and `missing: []`.

- [ ] **Step 5: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): the QA role: optional slp-qa provider with a default profile, Supervisor ⇄ QA edges, prompt and brief (rev 5.17)"
```

---

### Task 10: `slp_qa`, `slp_qa_result`, `slp_qa_base` and QA's turn end

**Files:**
- Create: `plugin/server/qa.ts` (pure helpers), `plugin/server/tools/qa.ts` (tools and `afterQaTurn`)
- Modify: `plugin/server/tools/index.ts`, `plugin/server/hooks.ts` (`turnEnded`)
- Test: `plugin/test/qa.test.ts`, `plugin/test/tools.qa.test.ts`

**Interfaces:**
- Consumes: `createAgent`, `worktreePath`, `retireAgent`, `featureBase` and `pipelineDeps` (work.ts); `runSetup` (evidence.ts); `sectionOf` (Task 8); `qaBrief` (Task 9); `FeatureState.approvedExamples`.
- Produces:
  - in `server/qa.ts`:
    - `type Verdict = "pass" | "fail" | "unclear" | "blocked"`;
    - `interface QaExample { id: string; verdict: Verdict; did: string; saw: string; spec?: string; evidence: string[] }`;
    - `interface QaFinding { id: string; kind: "fail" | "unclear" | "blocked" | "note"; spec: string; did: string; saw: string; evidence: string[] }`;
    - `interface QaResult { round: number; commit: string; examples: QaExample[]; findings: QaFinding[]; checked: string[]; evidenceDir: string }`;
    - `qaBlockers(st: FeatureState): string[]`;
    - `latestQaResult(events: readonly SlpEvent[], commit?: string): SlpEvent | undefined`;
    - `recheckList(events): string[]`;
    - `failRounds(events): number`;
    - `renderQa(d: QaResult): string`;
  - in `server/tools/qa.ts`: `qaTools(ctx: Ctx): ToolDef[]` and `afterQaTurn(ctx: Ctx, ident: Identity, calledTool: boolean): Promise<void>`.

- [ ] **Step 1: Write the failing unit tests** — `plugin/test/qa.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { failRounds, renderQa, type QaResult } from "../server/qa";
import type { SlpEvent } from "../server/store/events";

const res = (round: number, ex: Array<[string, string]>, fi: Array<[string, string]> = []): QaResult => ({
  round, commit: `c${round}000000`, evidenceDir: `/e/${round}`, checked: ["login works"],
  examples: ex.map(([id, verdict]) => ({ id, verdict: verdict as QaResult["examples"][number]["verdict"], did: `did ${id}`, saw: `saw ${id}`, evidence: [] })),
  findings: fi.map(([id, kind]) => ({ id, kind: kind as QaResult["findings"][number]["kind"], spec: `spec ${id}`, did: "d", saw: `saw ${id}`, evidence: ["shot.png"] })),
});
const ev = (r: QaResult, seq: number): SlpEvent => ({ seq, ts: "", feature: "f", kind: "qa_result", id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data: r as unknown as Record<string, unknown> });

describe("QA helpers (rev 5.17)", () => {
  it("counts rounds in a row with a fail; a round with only blocked points is skipped, a clean round ends the count", () => {
    expect(failRounds([ev(res(1, [["E1", "fail"]]), 1), ev(res(2, [["E1", "blocked"]]), 2), ev(res(3, [["E1", "pass"]], [["F1", "fail"]]), 3)])).toBe(2);
    expect(failRounds([ev(res(1, [["E1", "fail"]]), 1), ev(res(2, [["E1", "pass"]]), 2)])).toBe(0);
  });
  it("lists fail and unclear first, then blocked, then notes, then every example and what was checked", () => {
    const text = renderQa(res(1, [["E1", "pass"], ["E2", "blocked"]], [["F1", "note"], ["F2", "fail"], ["F3", "unclear"]]));
    const order = ["F2 [fail]", "F3 [unclear]", "E2 [blocked]", "F1 [note]", "Examples:", "Checked from the spec:"].map((s) => text.indexOf(s));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
    expect(text).toContain("(evidence: shot.png)");
  });
});
```

- [ ] **Step 2: Write the failing tool tests** — `plugin/test/tools.qa.test.ts`

Copy `ready` and `withLeadAndPlan` from `tools.work.test.ts` into this file, unchanged except for `makeCtx(over)`: QA is on by default here. Then:

```ts
const dropAll = (r: Awaited<ReturnType<typeof withLeadAndPlan>>) => r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
const qaIdent = (r: Awaited<ReturnType<typeof withLeadAndPlan>>) => r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
const result = (commit: string, examples = [{ id: "E1", verdict: "fail", did: "ran it", saw: "it crashed", evidence: ["e1.png"] }]) => ({ commit, examples, findings: [{ kind: "note", spec: "outside the spec", did: "looked", saw: "slow" }], checked: ["runs"] });

describe("slp_qa (rev 5.17)", () => {
  it("refuses while tasks are open, then starts a background QA in Bypass in a worktree at the feature head, with a brief from the spec", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/T1 is pending/);
    dropAll(r);
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    const qa = qaIdent(r); const made = r.paseo.created.at(-1)!;
    expect(qa.role).toBe("qa");
    expect(headOf(qa.worktree!)).toBe(headOf(r.lead.worktree!));
    expect((made.finalConfig as { modeId?: string }).modeId).toBe("bypassPermissions");
    expect(r.paseo.createdWorkspaces.at(-1)!.background).toBe(true);
    expect(String(made.prompt)).toMatch(/QA round 1[\s\S]*\| E1 \| run it \| it works \|/);
    const qaEv = r.events().find((e) => e.kind === "qa")!;
    expect(qaEv.data).toMatchObject({ round: 1, commit: headOf(r.lead.worktree!), agentId: made.id });
    expect(existsSync(String(qaEv.data.evidenceDir))).toBe(true);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/already running/);
  });
  it("says QA is off when flags.qa is false", async () => {
    const r = await withLeadAndPlan(undefined, undefined, { flags: { qa: false } });
    dropAll(r);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/QA is off/);
  });
  it("refuses with the provider to add when ~/.paseo/config.json has no slp-qa", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    const setup = { ...TEST_SETUP, missing: ["qa" as const] };
    r.ctx.setup = () => setup; r.ctx.refreshSetup = async () => setup;
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/slp-qa is not in ~\/\.paseo\/config\.json/);
  });
});

describe("slp_qa_result and QA's turn end (rev 5.17)", () => {
  it("refuses a result that misses or adds E# rows, records one that lists each, then on a clean turn end records qa_result, tells the Supervisor once and retires QA", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r); const head = headOf(r.lead.worktree!);
    expect((await r.call(qa, "slp_qa_result", { ...result(head), examples: [] })).text).toMatch(/Invalid arguments|missing E1/);
    expect((await r.call(qa, "slp_qa_result", result(head, [{ id: "E9", verdict: "pass", did: "x", saw: "y", evidence: [] }]))).text).toMatch(/missing E1; not in the table E9/);
    expect((await r.call(qa, "slp_qa_result", result(head))).isError).toBeFalsy();
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" }, replay: true });
    const recorded = r.events().filter((e) => e.kind === "qa_result");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.data).toMatchObject({ round: 1, commit: head, findings: [{ id: "F1", kind: "note" }] });
    const toSup = r.paseo.sent.filter((s) => s.agentId === "sup-1" && s.text.startsWith("[SLP qa #1 · cache]"));
    expect(toSup).toHaveLength(1);
    expect(toSup[0]!.text).toMatch(/E1 \[fail\] example row: it crashed/);
    expect(r.paseo.archived).toContain(qa.agentId);
    expect(existsSync(qa.worktree!)).toBe(false);
  });
  it("discards a run that changed tracked files, and one that ends twice without a result", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    writeFileSync(join(qa.worktree!, "README.md"), "changed");
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().find((e) => e.kind === "ops" && e.data.type === "qa_invalid")!.data.reason).toMatch(/changed tracked files \(README\.md\)/);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa2 = qaIdent(r);
    await onTurnEnded(r.ctx, { agent: { id: qa2.agentId! }, outcome: { kind: "completed" } });
    expect(r.paseo.sent.some((s) => s.agentId === qa2.agentId && /without slp_qa_result/.test(s.text))).toBe(true);
    await onTurnEnded(r.ctx, { agent: { id: qa2.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_invalid").at(-1)!.data).toMatchObject({ round: 2, reason: expect.stringMatching(/without slp_qa_result after a reminder/) });
  });
  it("gives QA one base worktree at the merge-base, the same one on a second call, removed with QA", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    const a = await r.call(qa, "slp_qa_base", {}); const b = await r.call(qa, "slp_qa_base", {});
    const path = /Base worktree: (\S+)/.exec(a.text)![1]!;
    expect(b.text).toContain(path);
    expect(headOf(path)).toBe(sh(r.repo, "git", ["merge-base", qa.reviewCommit!, featureBase(r.ctx, "demo", "cache")]));
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(existsSync(path)).toBe(false);
  });
});
```

Imports: `existsSync`, `writeFileSync` (node:fs); `join` (node:path); `onTurnEnded` (../server/hooks); `headOf` (../server/git); `featureBase` (../server/tools/work); `TEST_SETUP`, `sh` (./helpers).

- [ ] **Step 3: Run them to see them fail**

Run: `cd plugin && npx vitest run test/qa.test.ts test/tools.qa.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 4: Implement `plugin/server/qa.ts`**

```ts
import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";

export type Verdict = "pass" | "fail" | "unclear" | "blocked";
export interface QaExample { id: string; verdict: Verdict; did: string; saw: string; spec?: string; evidence: string[] }
export interface QaFinding { id: string; kind: "fail" | "unclear" | "blocked" | "note"; spec: string; did: string; saw: string; evidence: string[] }
export interface QaResult { round: number; commit: string; examples: QaExample[]; findings: QaFinding[]; checked: string[]; evidenceDir: string }

const asResult = (e: SlpEvent): QaResult => e.data as unknown as QaResult;

/** What must hold before QA runs (spec §6.8 "Khi nào"); the messages match acceptanceBlockers. */
export function qaBlockers(st: FeatureState): string[] {
  const out: string[] = [];
  if (st.halted) out.push("the feature is halted (the human changed the goal)");
  for (const [name, doc] of [["spec", st.spec], ["plan", st.plan]] as const) if (!doc || !doc.approved) out.push(doc ? `${name} v${doc.version} is not approved` : `no ${name}`);
  for (const t of st.tasks.values()) if (t.status !== "accepted" && t.status !== "dropped") out.push(`${t.id} is ${t.status}`);
  for (const c of st.challenges.values()) if (c.open) out.push(`${c.id} is open`);
  if (st.spec?.approved && !st.approvedExamples?.length) out.push(`spec v${st.spec.version} has no "## Examples" rows; ask the Lead for a new spec version with them`);
  return out;
}

export const latestQaResult = (events: readonly SlpEvent[], commit?: string): SlpEvent | undefined =>
  [...events].reverse().find((e) => e.kind === "qa_result" && (commit === undefined || e.data.commit === commit));

/** The fail points of the latest result, for the next round to run first (spec §6.8). */
export function recheckList(events: readonly SlpEvent[]): string[] {
  const last = latestQaResult(events);
  if (!last) return [];
  const d = asResult(last);
  return [...d.examples.filter((x) => x.verdict === "fail").map((x) => `${x.id}: ${x.saw}`), ...d.findings.filter((f) => f.kind === "fail").map((f) => `${f.id} (${f.spec}): ${f.saw}`)];
}

/** Rounds in a row, newest first, that still have a fail. A round whose only non-pass points are blocked does not count (spec §6.8). */
export function failRounds(events: readonly SlpEvent[]): number {
  let n = 0;
  for (const e of [...events].reverse()) {
    if (e.kind !== "qa_result") continue;
    const d = asResult(e);
    const has = (k: string) => d.examples.some((x) => x.verdict === k) || d.findings.some((f) => f.kind === k);
    if (has("fail")) n++;
    else if (!has("blocked")) break;
  }
  return n;
}

const ORDER = ["fail", "unclear", "blocked", "note"] as const;
/** Spec §6.8 "Gói ship": fail and unclear first, then blocked, then notes; then every example and what QA checked. */
export function renderQa(d: QaResult): string {
  const points = [
    ...d.examples.filter((x) => x.verdict !== "pass").map((x) => ({ id: x.id, kind: x.verdict, spec: x.spec ?? "example row", saw: x.saw, evidence: x.evidence })),
    ...d.findings.map((f) => ({ id: f.id, kind: f.kind, spec: f.spec, saw: f.saw, evidence: f.evidence })),
  ];
  const lines = ORDER.flatMap((k) => points.filter((p) => p.kind === k).map((p) => `- ${p.id} [${p.kind}] ${p.spec}: ${p.saw}${p.evidence.length ? ` (evidence: ${p.evidence.join(", ")})` : ""}`));
  return `QA round ${d.round} on ${d.commit.slice(0, 7)} (evidence in ${d.evidenceDir})\n${lines.join("\n") || "- every point passed"}\n\nExamples:\n${d.examples.map((x) => `- ${x.id} ${x.verdict}: ${x.did}`).join("\n")}\n\nChecked from the spec:\n${d.checked.map((c) => `- ${c}`).join("\n") || "- none listed"}`;
}
```

- [ ] **Step 5: Implement `plugin/server/tools/qa.ts`**

```ts
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { appendAs, appendPlugin, notify, repoOf, requireFeature, supervisorAddress, type Ctx } from "../context";
import { runSetup } from "../evidence";
import { addWorktree, deleteBranch, git, headOf, removeWorktree, trackedChanges } from "../git";
import type { Identity } from "../identity";
import type { ToolDef } from "../mcp/server";
import { qaBrief } from "../prompts";
import { failRounds, qaBlockers, recheckList, renderQa, type QaResult } from "../qa";
import { sectionOf } from "../specSections";
import { deriveFeature } from "../store/derive";
import type { SlpEvent } from "../store/events";
import { defineTool, ToolError } from "./define";
import { createAgent, featureBase, pipelineDeps, retireAgent, worktreePath } from "./work";

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const Evidence = z.array(z.string().min(1)).default([]);
const Example = z.object({ id: z.string().regex(/^E\d+$/), verdict: z.enum(["pass", "fail", "unclear", "blocked"]), did: z.string().min(1), saw: z.string().min(1), spec: z.string().optional(), evidence: Evidence });
const Finding = z.object({ id: z.string().regex(/^F\d+$/).optional(), kind: z.enum(["fail", "unclear", "blocked", "note"]), spec: z.string().min(1).describe('The spec sentence it is about, or "outside the spec"'), did: z.string().min(1), saw: z.string().min(1), evidence: Evidence });
const runOf = (events: readonly SlpEvent[], agentId: string | null): SlpEvent | undefined => [...events].reverse().find((e) => e.kind === "qa" && e.data.agentId === agentId);
const qaNudgeKey = (agentId: string): string => `qa-nudge:${agentId}`;

export function qaTools(ctx: Ctx): ToolDef[] {
  return [
    defineTool({
      name: "slp_qa", description: "After the Lead's acceptance: start QA, which runs the approved spec end to end on the real app at the feature head and sends you its result.",
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional() }),
      async run(who, a) {
        const feature = requireFeature(who, a.feature);
        if (!ctx.config.flags.qa) return "QA is off (flags.qa is false in ~/.slp/config.json); build the ship package without it.";
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        const lead = ctx.identities.current("lead", who.project, feature);
        if (!lead?.worktree) throw new ToolError("feature has no Lead worktree");
        const running = ctx.identities.current("qa", who.project, feature);
        if (running) throw new ToolError(`QA is already running (agent ${running.agentId}); wait for its result`);
        const blockers = qaBlockers(st);
        if (blockers.length) throw new ToolError(`not ready for QA:\n${blockers.map((b) => `- ${b}`).join("\n")}`);
        const head = headOf(lead.worktree);
        const round = events.filter((e) => e.kind === "qa").length + 1;
        const evidenceDir = join(ctx.stores.featureDir(who.project, feature), "qa", String(round));
        mkdirSync(evidenceDir, { recursive: true });
        const md = ctx.stores.readDoc(st.spec!.path);
        const prompt = qaBrief({ feature, round, commit: head, specPath: st.spec!.path, examples: sectionOf(md, "Examples") ?? "", run: sectionOf(md, "Run"), evidenceDir, recheck: recheckList(events) });
        const branch = `slp/${feature}/qa-${round}-${randomUUID().slice(0, 8)}`;
        const { agentId, ident } = await createAgent(ctx, "qa", { project: who.project, feature, task: null, placement: { kind: "worktree", branch, base: head }, reviewCommit: head, parent: who.agentId, title: `[QA ${round}] ${feature}`, prompt, setup: st.approvedSetup });
        appendAs(ctx, who, feature, { kind: "qa", data: { round, commit: head, worktree: ident.worktree, branch, evidenceDir, agentId } });
        return `QA round ${round} started on ${head.slice(0, 7)}. End your turn; the plugin sends you the result as "[SLP qa #${round}]".`;
      },
    }),
    defineTool({
      name: "slp_qa_result", description: "Submit the QA run once, after testing everything: a verdict for every E# row, every other point that is not a pass (F#), and what you checked from the spec.",
      roles: ["qa"],
      input: z.object({ commit: z.string(), examples: z.array(Example).min(1), findings: z.array(Finding).default([]), checked: z.array(z.string().min(1)).default([]) }),
      run(who, a) {
        if (a.commit !== who.reviewCommit) throw new ToolError(`you test commit ${who.reviewCommit}, not ${a.commit}`);
        const feature = who.feature!;
        const events = ctx.stores.feature(who.project, feature).all();
        const run = runOf(events, who.agentId);
        if (!run) throw new ToolError("no QA run is recorded for you");
        const want = deriveFeature(feature, events).approvedExamples ?? [];
        const got = a.examples.map((x) => x.id);
        const missing = want.filter((id) => !got.includes(id));
        const extra = got.filter((id) => !want.includes(id));
        const twice = [...new Set(got.filter((id, i) => got.indexOf(id) !== i))];
        if (missing.length || extra.length || twice.length) throw new ToolError(`examples must list each row of the spec's table once (${want.join(", ")})${missing.length ? `; missing ${missing.join(", ")}` : ""}${extra.length ? `; not in the table ${extra.join(", ")}` : ""}${twice.length ? `; twice ${twice.join(", ")}` : ""}`);
        let n = Math.max(0, ...a.findings.map((f) => (f.id ? Number(f.id.slice(1)) : 0)));
        const findings = a.findings.map((f) => ({ ...f, id: f.id ?? `F${++n}` }));
        const round = Number(run.data.round);
        const evidenceDir = String(run.data.evidenceDir);
        const result: QaResult = { round, commit: a.commit, examples: a.examples, findings, checked: a.checked, evidenceDir };
        mkdirSync(evidenceDir, { recursive: true });
        const path = join(evidenceDir, "result.json");
        writeFileSync(path, JSON.stringify(result, null, 2));
        appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_submitted", round, agentId: who.agentId, path, summary: `QA round ${round} submitted` } });
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        return "Result recorded. End your turn now: the plugin checks your worktree, then passes the result to the Supervisor.";
      },
    }),
    defineTool({
      name: "slp_qa_base", description: "A second worktree at the code before this feature (the merge-base with the base branch), with setup run, to see whether a bug was there already. Called again, it returns the same one.",
      roles: ["qa"],
      input: z.object({}),
      async run(who) {
        const feature = who.feature!;
        const events = ctx.stores.feature(who.project, feature).all();
        const have = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "qa_base" && e.data.agentId === who.agentId);
        if (have) return `Base worktree: ${String(have.data.worktree)} at ${String(have.data.commit).slice(0, 7)}.`;
        const run = runOf(events, who.agentId);
        if (!run) throw new ToolError("no QA run is recorded for you");
        const repo = repoOf(ctx, who.project);
        const commit = git(repo, ["merge-base", who.reviewCommit!, featureBase(ctx, who.project, feature)]).stdout.trim();
        const branch = `slp/${feature}/qa-base-${String(run.data.round)}-${randomUUID().slice(0, 8)}`;
        const path = worktreePath(ctx, who.project, branch);
        addWorktree(repo, path, branch, commit);
        const setup = deriveFeature(feature, events).approvedSetup;
        if (setup) {
          const problem = await runSetup(pipelineDeps(ctx, who.project, feature), feature, path, setup, { role: "qa", base: true });
          if (problem) { if (removeWorktree(repo, path)) deleteBranch(repo, branch); throw new ToolError(problem); }
        }
        appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_base", round: run.data.round, agentId: who.agentId, worktree: path, branch, commit, summary: `QA base worktree at ${commit.slice(0, 7)}` } });
        return `Base worktree: ${path} at ${commit.slice(0, 7)} (setup ${setup ? "done" : "not needed"}). Run the same steps there; do not change tracked files in it either.`;
      },
    }),
  ];
}

/** Spec §6.8 "Plugin kiểm": a result counts only after a clean turn end; once per round, so a replayed or later turn changes nothing. */
export async function afterQaTurn(ctx: Ctx, ident: Identity, calledTool: boolean): Promise<void> {
  if (!ident.feature || !ident.agentId) return;
  const feature = ident.feature;
  const agentId = ident.agentId;
  const events = ctx.stores.feature(ident.project, feature).all();
  const run = runOf(events, agentId);
  if (!run) return;
  const round = Number(run.data.round);
  if (events.some((e) => (e.kind === "qa_result" || (e.kind === "ops" && e.data.type === "qa_invalid")) && e.data.round === round)) return;
  const sup = supervisorAddress(ident.project, feature);
  const invalid = async (reason: string) => {
    appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "qa_invalid", round, agentId, reason, summary: `QA round ${round} invalid: ${reason.slice(0, 120)}` } });
    notify(ctx, sup, `QA round ${round} of ${feature} is invalid: ${reason}. Nothing was recorded; call slp_qa again.`);
    await retireAgent(ctx, ident, repoOf(ctx, ident.project));
  };
  try {
    const bases = events.filter((e) => e.kind === "ops" && e.data.type === "qa_base" && e.data.agentId === agentId).map((e) => String(e.data.worktree));
    const dirty = [ident.worktree, ...bases].filter((w): w is string => !!w && existsSync(w)).flatMap((w) => trackedChanges(w).map((f) => (w === ident.worktree ? f : `base ${f}`)));
    if (dirty.length) { await invalid(`it changed tracked files (${dirty.slice(0, 5).join(", ")})`); return; }
    const sub = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "qa_submitted" && e.data.agentId === agentId);
    if (!sub) {
      if (calledTool) return; // it asked the Supervisor, or the human canceled the turn
      if (ctx.nudges.shouldNudge(agentId, ctx.config.limits.noReportNudges)) {
        notify(ctx, { role: "qa", project: ident.project, feature }, "You ended your turn without slp_qa_result. Finish the run and submit it, or slp_ask the Supervisor what blocks you.", { key: qaNudgeKey(agentId) });
        return;
      }
      await invalid("it ended its turn without slp_qa_result after a reminder");
      return;
    }
    const result = JSON.parse(readFileSync(String(sub.data.path), "utf8")) as QaResult;
    appendPlugin(ctx, ident.project, feature, { kind: "qa_result", data: { ...result, summary: `QA round ${round} on ${result.commit.slice(0, 7)}` } as unknown as Record<string, unknown> });
    ctx.router.dropKey(qaNudgeKey(agentId));
    const rounds = failRounds(ctx.stores.feature(ident.project, feature).all());
    const limit = ctx.config.limits.qaRounds;
    const next = rounds >= limit
      ? `\n${rounds} QA rounds in a row still fail (limits.qaRounds ${limit}): tell the human and let them choose: fix more, or ship with these points.`
      : rounds ? `\nOpen the evidence of each fail point, then send all of them to the Lead in one slp_send (round ${rounds} of ${limit} with a fail).`
      : "\nNo fail: ask the human about any unclear point, then build the ship package.";
    ctx.router.enqueue(sup, `[SLP qa #${round} · ${feature}] ${renderQa(result)}${next}`);
    void ctx.router.flush().catch((e) => ctx.log("router flush failed", e));
    await retireAgent(ctx, ident, repoOf(ctx, ident.project));
  } catch (error) {
    await invalid(`the plugin could not check it: ${error instanceof Error ? error.message : String(error)}`).catch((e) => ctx.log(`could not record the invalid QA run of ${agentId}`, e));
  }
}
```

Check `ctx.stores.featureDir` and `ctx.stores.readDoc` exist on `StoreRegistry`: `work.ts` and `decisions.ts` use them. Check the `NudgeTracker.shouldNudge(agentId, n)` signature: `hooks.ts` uses it.
In `server/tools/index.ts`, add `...qaTools(ctx)`.
In `hooks.ts` `turnEnded`, inside the `try`:

```ts
    if (ident.role === "qa") await afterQaTurn(ctx, ident, calledTool);
```

(import from `./tools/qa`). `afterQaTurn` catches its own errors, so `failedAfterTurn` never sees QA.

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): slp_qa starts QA at the feature head; slp_qa_result counts after a clean turn; slp_qa_base for older bugs (rev 5.17)"
```

---

### Task 11: the ship gate needs QA on the head

**Files:**
- Modify: `plugin/server/tools/work.ts` (`slp_ship_package`)
- Test: `plugin/test/tools.work.test.ts` (existing ship tests run with QA off), `plugin/test/tools.qa.test.ts`

**Interfaces:**
- Consumes: `latestQaResult` and `renderQa` (Task 10).
- Produces:
  - with `flags.qa`, `slp_ship_package` refuses when there is no `qa_result` on `headOf(lead.worktree)`, before running the full suite;
  - the package gains `## QA` after `## Evidence`.

- [ ] **Step 1: Keep the existing ship tests about shipping, not QA**

In `plugin/test/tools.work.test.ts` `ready()`, change `makeCtx(over)` to `makeCtx({ flags: { qa: false }, ...over })`. Callers that pass their own `flags` must add `qa: false` themselves; grep `flags:` in the file.

- [ ] **Step 2: Write the failing tests** (append to `plugin/test/tools.qa.test.ts`)

```ts
describe("ship package and QA (rev 5.17)", () => {
  it("refuses without QA on the head, names the commit QA last ran on, and prints QA points first", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/no QA result on \w{7}: call slp_qa first$/);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toMatch(/## Evidence[\s\S]*## QA\nQA round 1 on \w{7}[^\n]*\n- E1 \[fail\][\s\S]*- F1 \[note\]/);
    sh(r.lead.worktree!, "git", ["commit", "-q", "--allow-empty", "-m", "fix after QA"]);
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/no QA result on \w{7}: call slp_qa first \(the last QA ran on \w{7}; the commits since need a new run\)/);
  });
});
```

- [ ] **Step 3: Run to see it fail**

Run: `cd plugin && npx vitest run test/tools.qa.test.ts -t "ship package and QA"`
Expected: FAIL (the package is built without QA).

- [ ] **Step 4: Implement**

In `slp_ship_package`, right after the `approvedVerify` check and before `verifyFeature`:

```ts
        // Rev 5.17 (spec §6.8): QA on exactly this head, checked before the suite runs; a commit after QA needs a new run.
        let qaSection = "";
        if (ctx.config.flags.qa) {
          const head = headOf(lead.worktree);
          const all = ctx.stores.feature(who.project, feature).all();
          const qa = latestQaResult(all, head);
          if (!qa) {
            const last = latestQaResult(all);
            throw new ToolError(`no QA result on ${head.slice(0, 7)}: call slp_qa first${last ? ` (the last QA ran on ${String(last.data.commit).slice(0, 7)}; the commits since need a new run)` : ""}`);
          }
          qaSection = `## QA\n${renderQa(qa.data as unknown as QaResult)}\n\n`;
        }
```

In the package text, after `- full suite green on ${v.commit}\n\n`, insert `${qaSection}`.
Change the tool description to `"Verify the feature head and build the ship package for the human. Needs a QA result on that head (slp_qa) unless flags.qa is off."`.

- [ ] **Step 5: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): the ship package needs a QA result on the feature head and shows its points first (rev 5.17)"
```

---

### Task 12: role prompts

**Files:**
- Modify: `plugin/server/prompts/common.ts`, `supervisor.ts`, `lead.ts`, `peerImpl.ts`, `peerReview.ts`
- Test: `plugin/test/prompts.test.ts`

**Interfaces:**
- Produces: prompt text only. Tools and messages from Tasks 2–11 are named as they are.

- [ ] **Step 1: Write the failing tests**

```ts
describe("rev 5.17 prompts", () => {
  it("tells the Supervisor to run QA, triage it and push the base only after a one-line yes; no sandbox or slp_host_run left", () => {
    const p = supervisorPrompt("demo", "f");
    expect(p).toMatch(/call slp_qa/); expect(p).toMatch(/\[SLP qa #n\]/); expect(p).toMatch(/limits\.qaRounds/);
    expect(p).toMatch(/push the base branch only after the human says yes in one line/);
    expect(p).toMatch(/"## Examples" table, translated into their language as it is/);
    expect(p).not.toMatch(/slp_host_run|sandbox|offline/);
  });
  it("tells the Lead to write Examples and Run, to install online, and to fix QA points with new tasks", () => {
    const p = leadPrompt("f");
    expect(p).toMatch(/"## Examples" table/); expect(p).toMatch(/"## Run" section/); expect(p).toMatch(/QA fail points/);
    expect(p).not.toMatch(/sandbox|offline|cannot write/);
  });
  it("tells a Peer it may add only the packages its task names, and that permissions are denied because nobody watches", () => {
    const p = peerImplPrompt("f", "T1", "/w", "true");
    expect(p).toMatch(/Add a package only when your task says so/); expect(p).toMatch(/nobody watches your tab/);
    expect(p).not.toMatch(/sandbox/);
  });
  it("names QA among the roles", () => { expect(COMMON).toMatch(/Supervisor \/ Lead \/ Peer \/ QA/); });
});
```

Delete or adjust the existing `prompts.test.ts` expectations that require the rev 5.16 host-sandbox, `slp_host_run` or offline text.

- [ ] **Step 2: Run to see them fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Edit the prompts**

`common.ts`, first bullet: `You are one role in an SLP team (Supervisor / Lead / Peer / QA) running on Paseo.`

`supervisor.ts`:
- In the spec walk-through bullet, replace `a table of example inputs and results covering normal, edge and error cases;` with `its "## Examples" table, translated into their language as it is, not a table of your own (the human approves exactly what QA will run);`.
- In the same bullet, replace `(the plugin runs it offline to install dependencies before Peers, reviewers and the ship verify)` with `(the plugin runs it to install dependencies before Peers, reviewers, QA and the ship verify)`.
- Replace the `- Shipping: …` bullet with:

```
- Acceptance run (QA): when the Lead reports acceptance, call slp_qa. The plugin starts a QA agent that runs the approved spec end to end on the real app at the feature head, and sends you "[SLP qa #n]" with its points. Open the evidence of each fail point before you trust it. Send every fail point to the Lead in one slp_send; the Lead fixes them with new tasks (a new plan version you approve as usual), accepts again, and you call slp_qa again. If the Lead says QA misread the spec, decide by the spec and the brainstorm record; if it stays unclear, ask the human. Ask the human about all unclear points in one bundled question; an answer that changes what the spec means becomes a new spec version. A blocked point: unblock it if you can (host work such as creating .env, or a new "## Run" through the Lead) and run QA again; that round does not count. Notes only go into the ship package. After limits.qaRounds rounds in a row with a fail (the plugin says so), tell the human and let them choose: fix more, or ship with those points.
- Shipping: call slp_ship_package once QA has no fail and no unclear point on the feature head, or once the human chose to ship with them (the plugin refuses without a QA result on that commit). Show the package to the human with its "On approval" line (a push, and a PR only when that line says so), and after they approve call slp_ship with their exact words. If it pushed but could not open the PR, tell the human; if they decide to go on without a PR, call slp_ship with without_pr: true and their words.
```

- Replace the whole `## Host work` section with:

```
## Host work
- You may do host chores in the repo's main checkout, never the feature's code: dependencies (manifest and lockfile), example config files (.env.example and the like), local git (commit on the base branch, merge feat/<slug> into the base after a ship in local mode, delete merged branches), and real runs and scripts of the repo. Run them in your own shell. How much you ask first is the human's choice: the Paseo mode of your tab decides it. Do not ask the human again for what the mode already allows.
- Nothing walls you in: your shell can read SLP's state, keys and secret files. Read only what the chore needs, and never approve anything on the human's behalf.
- After you commit on the base branch, tell the human in one line what and why; the plugin records it, tells the Lead, and lists it in the ship package.
- Remote mode: push the base branch only after the human says yes in one line. The feature branch and its PR go only through slp_ship. If the remote refuses your push (branch protection), tell the human in one line, with the command or the PR link for them to finish.
- After the human approves a ship in local mode, merge feat/<slug> into the base yourself as a host chore.
```

`lead.ts`:
- Consulting: `probe in your sandbox` → `probe in the repo`.
- The web bullet: replace its last sentence `You still cannot write your worktree or read secrets.` with `You do not edit the feature's code: that is the Peers' work.`.
- After the "## Decisions added by the Lead" bullet, add:

```
- The spec has a "## Examples" table: one row per example, ids E1, E2… in the first column, then what the user does and what they see, concrete enough to check; normal, edge and error cases. The Supervisor shows the human exactly this table, and before ship a QA agent runs every row, and the rest of the spec, end to end on the real app. Add a "## Run" section when the app must be started to try it: the command (pnpm dev), the URL, test accounts, and the config files not in git it needs (.env). A library feature leaves "## Run" out.
```

- Verify bullet: `Run them once in your sandbox before you write the spec` → `Run them once before you write the spec`.
- Replace the whole `- SLP worktrees start without dependencies. …` bullet with:

```
- SLP worktrees start without dependencies. If the repo has dependencies, also pass setup to slp_spec: one command that installs them, for example `corepack pnpm install --frozen-lockfile` or `npm ci`, and write it in "## Verify" as well. The plugin runs it, with network, in every new Peer, reviewer and QA worktree and in your worktree before the ship verify; it must exit 0, change no tracked file and leave no file that .gitignore does not cover. Try setup and then verify once in a copy (`d="$TMPDIR/baseline"; mkdir -p "$d" && git archive HEAD | tar -x -C "$d"`), and record that result as the baseline. When the feature needs a new package, pick its version from the registry and write in the spec which task adds it, with the command (`corepack pnpm add <pkg>@<version>`): that Peer adds it, so the manifest and lockfile change on the feature branch and go through verify and review.
```

- In "## Running tasks", add:

```
- When the Supervisor sends QA fail points, plan fix tasks for them (a new plan version), run and accept them, then tell the Supervisor. If a point misreads the spec, say why with evidence instead.
```

- "## You never": `Edit code (your sandbox cannot write to the worktree), run git, or override …` → `Edit the feature's code, run git in your worktree (the plugin merges), or override …`.

`peerImpl.ts`:
- Dependencies bullet → `- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Add a package only when your task says so, with the command it gives; if something else is missing, slp_ask the Lead.`
- Denied-tool bullet → `- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.`
- Hooks bullet: `they run outside the sandbox and the plugin never commits them` → `they change how git and agents run for everyone, and the plugin never commits them`.

`peerReview.ts`: the denied-tool bullet → `- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.`

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A plugin
git commit -m "feat(plugin): prompts for the trust model and the QA step (rev 5.17)"
```

---

### Task 13: README, spec cross-check, suite

**Files:**
- Modify: `README.md`; `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` (only to fix a mismatch found below, in Vietnamese)

- [ ] **Step 1: README**

```bash
grep -n "sandbox\|denyRead\|registryDomains\|claudeAllowedDomains\|hostRunner\|slp_host_run\|offline\|slp-peer-review\|Bypass\|branch protection" README.md
```

Edit so that:
1. The provider JSON lists `"slp-qa": { "extends": "claude", "label": "SLP QA", "paseoTools": { "enabled": false } }`, with one line saying the profile is optional (default `claude-opus-5-5` / `high`).
2. A short "Trust model (rev 5.17)" section says:
   - no agent runs in a sandbox;
   - every agent can read `~/.slp`, keys and secrets, and reach the Paseo daemon;
   - the spec and ship approvals catch mistakes, not an agent acting on purpose;
   - the human accepted this.
   It recommends branch protection on the base branch and keeping production keys out of repos SLP works on.
3. Every mention of `slp_host_run`, the host sandbox, deny lists, registry or domain lists, and offline setup is gone, or marked as history before rev 5.17.
4. A "QA" paragraph says:
   - the spec needs `## Examples` (and optionally `## Run`);
   - QA runs before the ship package;
   - `flags.qa` and `limits.qaRounds` exist;
   - the evidence lands in `~/.slp/<project>/features/<slug>/qa/<n>/`.
5. The config section lists the removed keys and says they are ignored with a warning.

- [ ] **Step 2: Cross-check the code against the spec**

For each item, open the spec section and the code and confirm they say the same thing:
- **§7.1:** the "Chặn quyền" row against `permissions.ts`; the "Commit thay Peer" row against Task 6; the "Kiểm bằng chứng" row against Task 2.
- **§6.8:**
  - `slp_qa` refusals: tasks, challenges, missing examples;
  - worktree at HEAD and setup;
  - the evidence folder;
  - the result fields;
  - the turn-end checks and the one reminder;
  - `qa_base`;
  - triage text;
  - the ship gate and its section order;
  - `flags.qa: false`.
- **§5.2:** event fields of `qa` and `qa_result`; ops `qa_invalid`.
- **§8:** config keys and defaults; Bypass for Lead, Peer-impl and QA; Codex full access.
- **§9:** the four QA error rows.

A mismatch where the code is right and the spec is vague: fix the spec in Vietnamese, in the same commit. A mismatch where the code is wrong: fix the code, with a test.

- [ ] **Step 3: Full suite and commit**

```bash
cd plugin && npm test && npm run typecheck && cd ..
git add README.md docs/superpowers/specs/2026-10-21-slp-paseo-design.md
git commit -m "docs: README for the rev 5.17 trust model and QA; spec cross-check"
```

---

### Task 14: live check through Paseo (spec §11.6)

The controller drives everything with the Paseo CLI on a throwaway clone and plays the human there (`paseo send` with the approval words), as the rev 5.14 smoke did. Popups are only ever denied. Nothing touches the human's real repos.

**Files:**
- Create: `docs/research/smoke-2026-12-rev517.md`
- Throwaway: `~/slp-spike/qa-web` (a tiny web app repo)

- [ ] **Step 1: Load the plugin and make the probe repo**

```bash
cd ~/Documents/Projects/slp-paseo/plugin && npm test && npm run typecheck
P=/Applications/Paseo.app/Contents/Resources/bin/paseo; $P plugin reload slp
mkdir -p ~/slp-spike/qa-web && cd ~/slp-spike/qa-web && git init -q -b main
```

Write a small Node web app with no dependencies:
- `server.mjs`: `GET /` serves a form; `POST /greet` returns `Hello, <name>`, and an empty name returns 400 `Name required`;
- `package.json`: `"scripts": { "test": "node --test" }`, `"start": "node server.mjs"`;
- `test/server.test.mjs`: one test that starts the server on port 0 and fetches `/`.

Commit it. Check that `~/.paseo/config.json` has an `slp-qa` provider. If it does not, ask the human once to add the line from README (it is their daemon config); if they decline, record the `slp_qa` refusal text as the result of that row and skip the QA rows.

- [ ] **Step 2: Run a feature through SLP and record each row**

Start a Supervisor with the `slp-supervisor` profile in Accept File Edits: `$P run --provider slp-supervisor --mode acceptEdits --cwd ~/slp-spike/qa-web "<feature request>"`.
The feature: "add an optional greeting language: `POST /greet` with `lang=vi` answers `Xin chào, <name>`".
Play the human with `$P send <supervisor id> "…"`: answer the brainstorm, approve the spec with "duyệt spec", approve the ship with "ship đi". Watch with `$P ls`, `$P logs <id>`, `$P permit ls --json` (deny anything that appears, and note it).

| Row | Check | Pass |
|---|---|---|
| L1 | the spec has `## Examples` with E1–E3 (vi greeting, default greeting, empty name) and a `## Run` section | `slp_spec` accepted; the Supervisor showed the same table |
| L2 | the Peer adds a package online if the plan has one; otherwise ask the Lead for a task that runs `npm install --save-dev c8@10` | lockfile changes on the task branch; verify green |
| L3 | the task's verify starts the server in its test | evidence exit 0 |
| L4 | the Codex reviewer runs | its review counts; `paseo permit ls` stays empty for it |
| L5 | QA round 1: before `slp_qa`, ask the Lead (through the Supervisor) for a task whose code answers `Hello` for `lang=vi` | `[SLP qa #1]` shows E1 `fail`, with a screenshot or response in the evidence folder |
| L6 | a spec behavior not in the table (for example "unknown lang falls back to English") is broken on purpose in the same task | a finding `F#` of kind `fail` |
| L7 | the fix tasks run, `slp_qa` round 2 passes | `slp_ship_package` shows `## QA` and builds |
| L8 | ask the Supervisor to commit a `CHANGELOG.md` line on `main` | `host_commit` recorded, one line to the human, Lead told |
| L9 | count popups and terminal opens over the run (`events.jsonl`, `permit ls`) | zero for Lead, Peers, reviewer, QA |

Also run a second, API-only QA check: on the same repo, call `slp_qa` again after the ship package (no new commit, so it reuses the head). In the brief's evidence folder, check that QA used real HTTP calls and saved the command and response. Pass: the evidence holds a `curl` or `fetch` transcript.

- [ ] **Step 3: Fix what failed, with a test per fix**

Each failure gets a test in the owning task's test file, a fix and its own commit (`fix(plugin): … (rev 5.17 live check Lx)`).
If the Codex reviewer did not get full access (L4), switch to the fallback recorded in Task 1, in `agentConfig.ts` and `ensureCodexHome`, and rerun L4.

- [ ] **Step 4: Record and commit**

Write `docs/research/smoke-2026-12-rev517.md`:
- versions;
- each row with its evidence (event seq numbers, file paths);
- popups seen;
- fixes made.

Archive every agent of the run (`$P archive <id>`).

```bash
git add docs/research/smoke-2026-12-rev517.md
git commit -m "docs: rev 5.17 live check (trust model, QA)"
```
