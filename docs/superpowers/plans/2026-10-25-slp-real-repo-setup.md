# SLP real-repo pass: offline dependency setup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a feature on a clone of `grasp` (pnpm + vitest, real dependencies) runs from brainstorm to `shipped` with no manual step, because the spec carries an offline `setup` command that the plugin runs in the sandbox runner wherever repo code will run.

**Architecture:** `slp_spec` takes an optional `setup` command (also written in `## Verify`), approved with the spec. A new `runSetup` in `evidence.ts` runs it through `sandbox.runner` (no network, `denyRead`), and fails when the command fails, changes tracked files, or leaves untracked files that `.gitignore` does not cover. `createAgent` runs it in each new Peer-impl and reviewer worktree before the agent exists (a failure rolls the worktree back), and `verifyFeature` runs it in the Lead worktree before the ship verify. Prompts tell the Lead to find and prove the command, and tell Peers and reviewers not to install or link dependencies.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo 0.12 plugin API; `codex sandbox -P slp-verify` as the runner.

**Spec:** `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`, rev 5.13 (revision log entry, §5.3, §6.2 "Rev 5.13, lệnh cài dependency", §6.7, §7 general rules, §9, §11.2, §13).

**Core mechanism:** Lead `slp_spec {verify, setup}` → human approves → `slp_spawn` peer-impl/reviewer: `git worktree add` → `runSetup` in the runner → agent created; `slp_ship_package`: `runSetup` in the Lead worktree → verify → package.
**Decisions:** setup lives in the spec (human-visible, Lead-owned), not in plugin heuristics; it runs offline from the machine's package cache, never outside the sandbox and never with network (rev 5.2 rule kept). A feature that adds a package missing from the cache fails setup with a clear message (out of scope here).
**System impact:** `slp_spec` accepts `setup`; a spawn can now fail with "setup … failed"; `slp_ship_package` can fail with "cannot verify: setup … failed"; the feature log gains `ops setup` events; Peer, reviewer, Lead and Supervisor prompts change; `runtime.close()` no longer throws when the MCP port was taken.
**Task groups:**
- Runtime close — because the suite must be green on a machine where the live plugin holds port 47320.
- Spec `setup` field + derived `approvedSetup` — because every later step reads the approved command.
- `runSetup` + feature verify — because the ship gate is the blocker (evidence seq 61 in the grasp-clone smoke).
- Spawn runs setup — because Peers and reviewers otherwise hand-build `node_modules` symlinks into the main checkout.
- Prompts — because the Lead must find and prove an offline command, and Peers/reviewers must stop improvising.
- README, full suite, live smoke, report, cleanup — because acceptance is the clone reaching `shipped`.

## Global Constraints

- Code, tests, prompts, commits are English; the spec amendment is Vietnamese (already written, commit 84ca167).
- The plugin never runs repo code outside the sandbox, and setup gets no network (spec §7, rev 5.2/5.13).
- Setup is one command, optional; when the approved spec has none, the plugin runs nothing (spec §6.2 rev 5.13).
- Setup succeeds only on exit 0, no timeout, no tracked change, no new untracked file not covered by `.gitignore` (spec §7 rev 5.13).
- A setup failure at spawn removes the worktree and branch it just made (spec §9 rev 5.13).
- Timeout for setup is `limits.verifyTimeoutSeconds` (no new config key).
- Suite: `cd plugin && npx vitest run` green (baseline on b7fbbc3: 472 passed, 1 skipped, 1 failed only because port 47320 is taken), `npm run typecheck` clean.
- Out of scope: K2 follow-ups, M1–M10, new-dependency support, networked setup, hardening rounds.

## Review Focus

1. A setup that writes a package store into the worktree (pnpm without `--store-dir` creates `.pnpm-store/`): must fail, or the plugin would commit the store with the Peer's work. Test in Task 3.
2. Untracked files that already exist in the Lead worktree before setup must not be blamed on setup (compare before/after). Test in Task 3.
3. A spec version without `setup`, approved after one with it, means no setup (the latest approved spec wins). Test in Task 2.
4. A Peer that takes over a dead Peer's workspace reuses the installed worktree: no setup run. Test in Task 4.
5. A setup that hangs must end at `verifyTimeoutSeconds` with a "timed out" failure, not a stuck spawn. Test in Task 3.

---

### Task 1: `runtime.close()` survives an MCP port that was already taken

**Files:**
- Modify: `plugin/server/runtime.ts` (the `close()` line near the end)
- Test: `plugin/test/runtime.test.ts`

**Interfaces:**
- Consumes: `createRuntime()` from `server/runtime.ts`.
- Produces: `close(): Promise<void>` that resolves whether or not the MCP server started.

- [ ] **Step 1: Write the failing test** (append inside `describe("runtime", …)`)

```ts
  it("closes cleanly when its MCP port was already taken, e.g. by the live plugin", async () => {
    const busy = createServer(); await new Promise<void>((r) => busy.listen(0, "127.0.0.1", () => r()));
    const port = (busy.address() as AddressInfo).port;
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    await expect(rt.close()).resolves.toBeUndefined();
    await new Promise<void>((r) => busy.close(() => r()));
  });
```

Add imports at the top: `import { createServer, type AddressInfo } from "node:net";`.

- [ ] **Step 2: Run it to see it fail**

Run: `cd plugin && npx vitest run test/runtime.test.ts -t "already taken"`
Expected: FAIL with `listen EADDRINUSE`.

- [ ] **Step 3: Minimal implementation** in `server/runtime.ts`

```ts
    // A runtime whose server never listened (port taken) has nothing to close (suite runs next to the live plugin).
    async close() { clearInterval(timer); const server = await mcp.catch(() => null); await server?.close(); },
```

- [ ] **Step 4: Run the runtime tests**

Run: `cd plugin && npx vitest run test/runtime.test.ts`
Expected: all pass, including "starts without ~/.slp/config.json …" while the live plugin holds 47320.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/runtime.ts plugin/test/runtime.test.ts
git commit -m "fix(plugin): runtime close survives a taken MCP port"
```

### Task 2: `slp_spec` records `setup`; derive exposes `approvedSetup`

**Files:**
- Modify: `plugin/server/tools/decisions.ts` (`verifySectionProblem`, `slp_spec` input and append)
- Modify: `plugin/server/store/derive.ts` (`DocState`, `FeatureState`, spec and approval cases)
- Test: `plugin/test/tools.decisions.test.ts`, `plugin/test/derive.test.ts`

**Interfaces:**
- Produces: `DocState.setup?: string`; `FeatureState.approvedSetup: string | null`; spec event `data.setup?: string`.

- [ ] **Step 1: Write the failing tests**

In `test/tools.decisions.test.ts`, after the "requires the full-suite verify command …" test:

```ts
  it("records an optional setup command, which must also appear in ## Verify (rev 5.13)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n## Verify\n`npm test`\nbaseline: 3 pass";
    const setup = "corepack pnpm install --frozen-lockfile --offline --store-dir ~/Library/pnpm/store";
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"], setup })).text).toMatch(/the setup command is not in the "## Verify" section/);
    expect((await w.call(w.lead, "slp_spec", { markdown: `${md}\nsetup: \`${setup}\``, verify: ["npm test"], setup })).isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data).toMatchObject({ verify: ["npm test"], setup });
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data.setup).toBeUndefined();
  });
```

In `test/derive.test.ts` (uses the file's `ev(kind, data, extra)` helper):

```ts
  it("takes setup from the latest approved spec, and none when that spec has none (rev 5.13)", () => {
    const v1 = [ev("spec", { version: 1, sha256: "s1", path: "p", premises: [], verify: ["true"], setup: "npm ci --offline" }), ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" })];
    expect(deriveFeature("f", v1).approvedSetup).toBe("npm ci --offline");
    const v2 = [...v1, ev("spec", { version: 2, sha256: "s2", path: "p", premises: [], verify: ["true"] })];
    expect(deriveFeature("f", v2).approvedSetup).toBe("npm ci --offline"); // v2 is not approved yet
    expect(deriveFeature("f", [...v2, ev("human_decision", { decides: "approve_spec", target: "s2" }, { by_role: "supervisor" })]).approvedSetup).toBeNull();
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts test/derive.test.ts -t "setup"`
Expected: FAIL (`setup` is stripped by zod / `approvedSetup` undefined).

- [ ] **Step 3: Implement**

`server/tools/decisions.ts`: give `verifySectionProblem` a label so the message fits one command or many:

```ts
function verifySectionProblem(markdown: string, verify: readonly string[], what = "these verify commands are"): string | null {
  …unchanged up to `absent`…
  return absent.length ? `${what} not in the "## Verify" section: ${absent.join("; ")} (write each as a line of its own or a \`code\` span)` : null;
}
```

`slp_spec`:

```ts
      input: z.object({ markdown: z.string().min(1), premises: z.array(SpecPremise).default([]), verify: z.array(z.string().trim().min(1)).min(1), setup: z.string().trim().min(1).optional() }),
      …
        const verifyProblem = verifySectionProblem(a.markdown, a.verify) ?? (a.setup ? verifySectionProblem(a.markdown, [a.setup], "the setup command is") : null);
        if (verifyProblem) throw new ToolError(verifyProblem);
        …
        appendAs(ctx, who, feature, { kind: "spec", data: { ...doc, premises: [...carried, ...ids], verify: a.verify, ...(a.setup ? { setup: a.setup } : {}) } });
```

Update the tool description string to end with: `… with their baseline result. setup (optional): one command that installs the repo's dependencies offline from this machine's package cache; also written in "## Verify".`

`server/store/derive.ts`:

```ts
export interface DocState { version: number; sha256: string; path: string; seq: number; ts: string; approved: boolean; verify?: string[]; setup?: string }
// in FeatureState, after approvedVerify:
  /** The dependency setup command of the latest approved spec, or null (spec §6.2 rev 5.13). */
  approvedSetup: string | null;
```

Initialise `approvedSetup: null` in the `st` literal; in the `brief/spec/plan` case add `...(e.kind === "spec" && typeof e.data.setup === "string" ? { setup: e.data.setup } : {})` next to the `verify` spread; in the `approve_spec` branch add `st.approvedSetup = st.spec.setup ?? null;` after `approvedVerify`.

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts test/derive.test.ts && npm run typecheck`
Expected: PASS, typecheck clean (fix any `FeatureState` literal elsewhere that typecheck flags by adding `approvedSetup: null`).

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/decisions.ts plugin/server/store/derive.ts plugin/test/tools.decisions.test.ts plugin/test/derive.test.ts
git commit -m "feat(plugin): spec carries an optional setup command (rev 5.13)"
```

### Task 3: `runSetup` in the runner, and the ship verify runs it first

**Files:**
- Modify: `plugin/server/evidence.ts` (new `runSetup`, `verifyFeature` gets `setup`)
- Modify: `plugin/server/tools/work.ts` (`slp_ship_package` passes `approvedSetup`, reports `setupError`)
- Test: `plugin/test/evidence.test.ts`, `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes: `FeatureState.approvedSetup` (Task 2).
- Produces:
  - `runSetup(deps: PipelineDeps, feature: string, worktree: string, command: string, data: Record<string, unknown>): Promise<string | null>` (null = ok, else a message for the Lead or the Supervisor);
  - `verifyFeature(deps, feature, leadWorktree, commands, setup?: string | null): Promise<{ commit: string; ok: boolean; stderrTail: string; runnerError?: string; setupError?: string }>`.

- [ ] **Step 1: Write the failing tests** in `test/evidence.test.ts` (new `describe` at the end; reuse `setup()` from the top of the file)

```ts
describe("runSetup (rev 5.13)", () => {
  it("runs the command through the runner and records ops setup", async () => {
    const { repo, store, run, deps } = setup();
    writeFileSync(join(repo, ".gitignore"), "deps/\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "ignore"]);
    expect(await runSetup(deps, "f", repo, "mkdir -p deps && touch deps/x", { role: "peer-impl" })).toBeNull();
    expect(run).toHaveBeenCalledWith(FAKE_RUNNER, repo, "mkdir -p deps && touch deps/x", 900);
    expect(store.all().at(-1)!.data).toMatchObject({ type: "setup", ok: true, exitCode: 0, command: "mkdir -p deps && touch deps/x", role: "peer-impl" });
  });
  it("fails on a non-zero exit, with the output tail and a hint about the package cache", async () => {
    const { repo, store, deps } = setup();
    const out = await runSetup(deps, "f", repo, "echo ERR_PNPM_NO_OFFLINE_TARBALL >&2; exit 1", {});
    expect(out).toMatch(/setup `echo .*` failed \(exit 1\)[\s\S]*ERR_PNPM_NO_OFFLINE_TARBALL[\s\S]*main checkout/);
    expect(store.all().at(-1)!.data).toMatchObject({ type: "setup", ok: false, exitCode: 1 });
  });
  it("fails when it leaves untracked files .gitignore does not cover, such as a package store in the worktree", async () => {
    const { repo, deps } = setup();
    writeFileSync(join(repo, "before.txt"), "already here"); // not setup's doing: never blamed
    expect(await runSetup(deps, "f", repo, "mkdir -p .pnpm-store/v3 && touch .pnpm-store/v3/a", {})).toMatch(/left untracked files that \.gitignore does not cover: \.pnpm-store\/v3\/a/);
  });
  it("fails and restores tracked files when it changes them", async () => {
    const { repo, deps } = setup();
    expect(await runSetup(deps, "f", repo, "echo changed > README.md", {})).toMatch(/changed tracked files: README\.md/);
    expect(sh(repo, "git", ["status", "--porcelain"])).toBe("");
  });
  it("fails on a timeout and on a broken runner, without running the command outside the sandbox", async () => {
    const t = setup({ limits: { verifyTimeoutSeconds: 1 } });
    expect(await runSetup(t.deps, "f", t.repo, "sleep 5", {})).toMatch(/timed out after 1s/);
    const b = setup({ sandbox: { runner: ["/nonexistent/runner"] } });
    expect(await runSetup(b.deps, "f", b.repo, "touch ran", {})).toMatch(/sandbox runner failed/);
    expect(existsSync(join(b.repo, "ran"))).toBe(false);
  });
});
```

Add to the "challenge evidence and feature verification" describe:

```ts
  it("runs setup in the lead worktree before the full suite, and reports a failed setup apart from a failed suite (rev 5.13)", async () => {
    const { repo, store, deps } = setup();
    writeFileSync(join(repo, ".gitignore"), "deps/\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "ignore"]);
    expect(await verifyFeature(deps, "f", repo, ["test -f deps/ok"], "mkdir -p deps && touch deps/ok")).toMatchObject({ ok: true });
    expect(store.all().filter((e) => e.kind === "ops" && e.data.type === "setup")).toHaveLength(1);
    const bad = await verifyFeature(deps, "f", repo, ["true"], "exit 3");
    expect(bad).toMatchObject({ ok: false, setupError: expect.stringMatching(/exit 3/) });
    expect(store.all().at(-1)!.kind).toBe("ops"); // no feature evidence for a run whose setup failed
  });
```

Update the import line: `import { processChallengeEvidence, processReport, runSetup, verifyFeature } from "../server/evidence";`.

In `test/tools.work.test.ts`, inside `describe("ship", …)`:

```ts
  it("runs the approved spec's setup before the ship verify, and builds no package when it fails (rev 5.13)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    await r.call(r.lead, "slp_spec", { markdown: "# Spec v2\n## Decisions added by the Lead\nNone.\n## Verify\n`true`\n`exit 7`", verify: ["true"], setup: "exit 7" });
    await r.human("duyệt v2");
    await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" });
    const out = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/cannot verify: setup `exit 7` failed \(exit 7\)/) });
    expect(r.events().some((e) => e.kind === "ship_package")).toBe(false);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/evidence.test.ts test/tools.work.test.ts -t "setup"`
Expected: FAIL (`runSetup` is not exported; ship ignores setup).

- [ ] **Step 3: Implement** in `server/evidence.ts`

```ts
/**
 * Spec §7 rev 5.13: installs the repo's dependencies through the runner (no network, offline from the machine's cache).
 * It must leave the tree as it found it apart from ignored files: a package store it leaves in the worktree would be committed
 * with the Peer's work, and a changed lockfile would be tested under the commit's name. Returns null when it passed.
 */
export async function runSetup(deps: PipelineDeps, feature: string, worktree: string, command: string, data: Record<string, unknown>): Promise<string | null> {
  const drivers = unsafeGitDrivers(worktree);
  if (drivers.length) return `the repo's git config runs commands on add/status (${drivers.join("; ")}); the plugin will not run git here until a human removes them`;
  const probe = await deps.run(deps.config.sandbox.runner, worktree, "true", 60);
  if (probe.exitCode !== 0) return `sandbox runner failed (exit ${probe.exitCode}): ${probe.stderrTail.trim().slice(-300)}`;
  const before = new Set(changedFiles(worktree));
  const timeout = deps.config.limits.verifyTimeoutSeconds;
  const r = await deps.run(deps.config.sandbox.runner, worktree, command, timeout);
  const tracked = trackedChanges(worktree);
  if (tracked.length) git(worktree, ["checkout", "--", "."], true);
  const added = changedFiles(worktree).filter((f) => !before.has(f) && !tracked.includes(f));
  const problem = r.timedOut ? `timed out after ${timeout}s`
    : r.exitCode !== 0 ? `exit ${r.exitCode}`
    : tracked.length ? `changed tracked files: ${tracked.join(", ")}`
    : added.length ? `left untracked files that .gitignore does not cover: ${added.slice(0, 5).join(", ")}${added.length > 5 ? ` and ${added.length - 5} more` : ""}`
    : null;
  deps.store.append({ feature, kind: "ops", by_role: "plugin", by_agent: null, data: { ...data, type: "setup", command, worktree, ok: problem === null, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, stdoutTail: r.stdoutTail, stderrTail: r.stderrTail, summary: problem ? `setup failed: ${problem}` : "setup ok" } }, deps.now());
  if (!problem) return null;
  const tailText = `${r.stdoutTail}\n${r.stderrTail}`.trim().slice(-800);
  return `setup \`${command}\` failed (${problem})${tailText ? `:\n${tailText}` : ""}\nIf a package is missing from this machine's cache, install the dependencies once in the main checkout, then retry.`;
}
```

`verifyFeature`:

```ts
export async function verifyFeature(deps: PipelineDeps, feature: string, leadWorktree: string, commands: readonly string[], setup?: string | null): Promise<{ commit: string; ok: boolean; stderrTail: string; runnerError?: string; setupError?: string }> {
  const commit = headOf(leadWorktree);
  // Merged tasks may have changed the lockfile, and nobody ever installed into the Lead worktree (spec §6.7 rev 5.13).
  if (setup) {
    const setupError = await runSetup(deps, feature, leadWorktree, setup, { scope: "feature", commit });
    if (setupError) return { commit, ok: false, stderrTail: "", setupError };
  }
  …rest unchanged…
}
```

In `server/tools/work.ts` (`slp_ship_package`):

```ts
        const v = await verifyFeature(pipelineDeps(ctx, who.project, feature), feature, lead.worktree, approved.approvedVerify, approved.approvedSetup);
        if (v.setupError) throw new ToolError(`cannot verify: ${v.setupError}`);
        if (v.runnerError) throw new ToolError(`cannot verify: ${v.runnerError}. Fix sandbox.runner in ~/.slp/config.json and retry.`);
```

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npx vitest run test/evidence.test.ts test/tools.work.test.ts && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/evidence.ts plugin/server/tools/work.ts plugin/test/evidence.test.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): run the spec's setup offline before the ship verify (rev 5.13)"
```

### Task 4: spawning a Peer-impl or reviewer runs setup in its new worktree first

**Files:**
- Modify: `plugin/server/tools/work.ts` (`createAgent` option `setup`, the two spawn call sites)
- Test: `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes: `runSetup` (Task 3), `FeatureState.approvedSetup` (Task 2), `pipelineDeps(ctx, project, feature)`.
- Produces: `createAgent(…, { …, setup?: string | null })`.

- [ ] **Step 1: Write the failing tests** inside `describe("slp_spawn", …)`

Approving a spec v2 after the plan keeps the plan approved (spawn checks `st.plan.approved` and `st.spec.approved` separately), so each test approves a v2 that carries `setup`. Add this helper above `describe("slp_spawn", …)`:

```ts
/** Spec v2 with a setup command in its ## Verify section, approved by the human (rev 5.13). */
async function approveSetup(r: Awaited<ReturnType<typeof withLeadAndPlan>>, setup: string): Promise<void> {
  const md = `# Spec v2\n## Decisions added by the Lead\nNone.\n## Verify\n\`true\`\n\`${setup}\``;
  expect((await r.call(r.lead, "slp_spec", { markdown: md, verify: ["true"], setup })).isError).toBeFalsy();
  await r.human("duyệt v2");
  expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
}
```

Tests:

```ts
  it("runs the approved setup in a new Peer worktree before the Peer exists (rev 5.13)", async () => {
    const r = await withLeadAndPlan();
    await approveSetup(r, "test -f README.md");
    const agentsAtSetup: number[] = []; const real = r.ctx.run;
    r.ctx.run = async (runner, wt, command, t) => { if (command === "test -f README.md") agentsAtSetup.push(r.paseo.created.length); return real(runner, wt, command, t); };
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(agentsAtSetup).toEqual([1]); // only the Lead existed when setup ran
    const peer = r.paseo.created.at(-1)!;
    expect(r.events().find((e) => e.kind === "ops" && e.data.type === "setup")!.data).toMatchObject({ ok: true, role: "peer-impl", task: "T1", worktree: peer.cwd });
  });
  it("refuses the spawn and removes the new worktree and branch when setup fails (rev 5.13)", async () => {
    const r = await withLeadAndPlan();
    await approveSetup(r, "exit 9");
    const before = r.paseo.created.length;
    const out = await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/setup `exit 9` failed \(exit 9\)/) });
    expect(r.paseo.created).toHaveLength(before);
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/T1-1"])).toBe("");
    expect(existsSync(join(r.ctx.worktreeRoot, "demo", "slp-cache-T1-1"))).toBe(false);
  });
  it("does not run setup for a Peer that takes over a workspace, and runs it for a reviewer worktree (rev 5.13)", async () => {
    const r = await withLeadAndPlan();
    await approveSetup(r, "true");
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const first = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    r.ctx.identities.retire(first.tokenHash);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go on" })).text).toMatch(/took over T1/);
    const setups = () => r.events().filter((e) => e.kind === "ops" && e.data.type === "setup");
    expect(setups()).toHaveLength(1);
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added src.ts." });
    expect(await processReportFor(r.ctx, peer)).toMatchObject({ outcome: "committed", evidenceOk: true });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" })).isError).toBeFalsy();
    expect(setups()).toHaveLength(2);
    expect(setups().at(-1)!.data).toMatchObject({ ok: true, role: "peer-review", task: "T1" });
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "setup"`
Expected: FAIL (no setup at spawn).

- [ ] **Step 3: Implement** in `server/tools/work.ts`

In `createAgent`'s options type add `setup?: string | null`. In the `p.kind === "worktree"` branch, right after `made = { path, branch: p.branch };`:

```ts
      // Dependencies first, inside the runner: the agent must find them installed, and a failure rolls this worktree back (spec §7 rev 5.13).
      if (o.setup && o.feature) {
        const problem = await runSetup(pipelineDeps(ctx, o.project, o.feature), o.feature, path, o.setup, { role, task: o.task });
        if (problem) throw new ToolError(problem);
      }
```

Import `runSetup` from `../evidence`. Pass `setup: st.approvedSetup` in the new-Peer call (`placement: { kind: "worktree", branch: \`slp/${feature}/${task.id}-${attempt}\` … }`) and in the reviewer call. Do **not** pass it in the takeover call (workspace placement) or for the Lead.

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npx vitest run test/tools.work.test.ts && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/work.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): install dependencies in new Peer and reviewer worktrees (rev 5.13)"
```

### Task 5: prompts and the spec hand-off name the setup command

**Files:**
- Modify: `plugin/server/prompts/lead.ts`, `plugin/server/prompts/peerImpl.ts`, `plugin/server/prompts/peerReview.ts`, `plugin/server/prompts/supervisor.ts`, `plugin/server/tools/decisions.ts` (the `routeFrom` text of `slp_spec`)
- Test: `plugin/test/prompts.test.ts`, `plugin/test/tools.decisions.test.ts`

- [ ] **Step 1: Write the failing tests** in `test/prompts.test.ts`

```ts
  it("has the Lead find and prove an offline setup command for a repo with dependencies (rev 5.13)", () => {
    const p = promptFor(ident("lead"), {});
    expect(p).toContain("SLP worktrees start without dependencies");
    expect(p).toContain("installs them offline from this machine's package cache");
    expect(p).toContain("--store-dir");
    expect(p).toContain("git archive HEAD");
  });
  it("tells Peers and reviewers that the plugin installs dependencies, so they never install or link them (rev 5.13)", () => {
    for (const p of [promptFor(ident("peer-impl"), { task }), promptFor(ident("peer-review"), {})]) expect(p).toContain("Do not install packages or link node_modules yourself");
  });
  it("has the Supervisor show the setup command in the walkthrough (rev 5.13)", () => {
    expect(promptFor(ident("supervisor", { feature: null }), {})).toContain("the setup command from the same section, if any");
  });
```

In `test/tools.decisions.test.ts`, extend the setup test from Task 2: after the accepted call, `await w.ctx.router.flush?.()` is not needed; assert on the queued message instead:

```ts
    expect(w.ctx.router.pending().some((d) => d.to.role === "supervisor" && d.text.includes(`The setup command, which the plugin runs offline in every new Peer and reviewer worktree and before the ship verify: \`${setup}\``))).toBe(true);
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts test/tools.decisions.test.ts -t "setup"`
Expected: FAIL.

- [ ] **Step 3: Implement**

`server/prompts/lead.ts`, new bullet right after the zero-test bullet in `## Spec (slp_spec)`:

```
- SLP worktrees start without dependencies, and nothing that runs the repo's code has network: neither your sandbox nor the plugin's runner. If the repo has dependencies, also pass setup to slp_spec: one command that installs them offline from this machine's package cache, for example \`corepack pnpm install --frozen-lockfile --offline --store-dir ~/Library/pnpm/store\` (pnpm needs --store-dir with the machine's store, ~/Library/pnpm/store on macOS; without it pnpm picks a store inside the worktree and misses packages) or \`npm ci --offline\`. Write it in "## Verify" as well. The plugin runs it in every new Peer and reviewer worktree and in your worktree before the ship verify; it must exit 0, change no tracked file and leave no file that .gitignore does not cover. You cannot write your worktree, so try setup and then verify once in a copy (\`d="$TMPDIR/baseline"; mkdir -p "$d" && git archive HEAD | tar -x -C "$d"\`), and record that result as the baseline. A repo with no dependencies needs no setup.
```

`server/prompts/peerImpl.ts`, in `## Work` after the TDD bullet:

```
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself; if one is missing, slp_ask the Lead.
```

`server/prompts/peerReview.ts`, after the "Run the tests yourself" bullet:

```
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
```

`server/prompts/supervisor.ts`, in the walkthrough sentence, after `…its baseline result, saying plainly when tests already fail (…),`: insert `the setup command from the same section, if any (the plugin runs it offline to install dependencies before Peers, reviewers and the ship verify),`.

`server/tools/decisions.ts`, `slp_spec` `routeFrom` text: after the verify sentence add `${a.setup ? ` The setup command, which the plugin runs offline in every new Peer and reviewer worktree and before the ship verify: \`${a.setup}\`.` : ""}` and add `the setup command (if any), ` before `what makes it fail when no test runs` in the walkthrough list.

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npx vitest run test/prompts.test.ts test/tools.decisions.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/prompts plugin/server/tools/decisions.ts plugin/test/prompts.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): prompts name the offline setup command (rev 5.13)"
```

### Task 6: README, full suite, typecheck

**Files:**
- Modify: `README.md` ("Use it on any repo" bullets)

- [ ] **Step 1: Add one bullet** after the verify bullet in "Use it on any repo":

```
- SLP worktrees start without dependencies, and the sandboxes that run your code have no network. In a repo with dependencies the Lead also records a **setup** command in `## Verify` that installs them offline from this machine's package cache (for pnpm: `corepack pnpm install --frozen-lockfile --offline --store-dir ~/Library/pnpm/store`). You approve it with the spec; the plugin runs it in the sandbox in every new Peer and reviewer worktree and before the ship verify. Install the repo once in its main checkout so the cache has every package. A feature that adds a package the cache lacks stops at setup with a message saying so.
```

- [ ] **Step 2: Full suite and typecheck**

Run: `cd plugin && npx vitest run && npm run typecheck`
Expected: all pass (≥ 472 + new tests passed, 1 skipped, 0 failed), typecheck clean.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README names the offline setup command (rev 5.13)"
```

### Task 7: live acceptance smoke on the grasp clone (asks the human first)

Not code. Each step that changes the live plugin or `~/.paseo` waits for an explicit yes from the human.

- [ ] **Step 1: Ask** to reinstall the plugin from `/Users/khoitran/Documents/Projects/slp-paseo-realrepo/plugin` (remove the main-path install, `plugin install` the worktree path). On yes: `cd …/slp-paseo-realrepo/plugin && npm run typecheck && $PASEO plugin remove slp && $PASEO plugin install "$PWD" && $PASEO plugin ls` → `slp running` from the worktree path.
- [ ] **Step 2: New feature on the clone.** Leave `ping-max-tokens` where it stopped (its spec v1 has no setup). Create a new Supervisor in workspace `wks_c7643132001f2023` with a small non-learning goal the human picks (proposed: `ping --help`). Answer brainstorm questions with the recommended option; ask the human before typing the spec and ship approvals.
- [ ] **Step 3: Watch the path.** Expected evidence: spec has `setup`; `ops setup ok` for the Peer worktree and for the reviewer worktree; no `node_modules` symlinks made by agents; `ops setup` with `scope: "feature"` then green feature evidence; `shipped` with `pr: null`; `git ls-remote ~/.slp-smoke/grasp-origin.git` shows `feat/<slug>`.
- [ ] **Step 4: Report.** Write `docs/research/smoke-2026-10-25-grasp-clone.md`: both runs (run 1 = blockers R1–R5 on main b7fbbc3; run 2 = this plan), evidence per step, and one line naming exactly the repo shapes that ran end to end. Commit.
- [ ] **Step 5: Restore and clean (asks first).** Reinstall the live plugin from `/Users/khoitran/Documents/Projects/slp-paseo/plugin` (main), remove `~/.slp/config.json` (marker `~/.slp/.no-config-before-grasp-clone`), remove the `grasp-repo` entry from `~/.slp/projects.json`, archive the `grasp-repo` workspaces and delete its Paseo project. Keep `~/.slp-smoke/` and `~/.slp/grasp-repo/` until the human says otherwise.
