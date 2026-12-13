import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseSlpConfig } from "../server/config";
import { OwnCommitsError, processChallengeEvidence, processReport, runSetup, verifyFeature } from "../server/evidence";
import { commitAll, headOf, startMerge, trustRepo } from "../server/git";
import { runSandboxed } from "../server/sandbox";
import type { TaskState } from "../server/store/derive";
import { EventStore } from "../server/store/events";
import { FAKE_RUNNER, initRepo, sh, tmpDir } from "./helpers";

function setup(over: Record<string, unknown> = {}) {
  const repo = initRepo(); trustRepo(repo);
  const config = parseSlpConfig({ sandbox: { runner: FAKE_RUNNER }, ...over });
  const store = new EventStore(join(tmpDir(), "events.jsonl"));
  const run = vi.fn(runSandboxed);
  const deps = { store, config, run, now: () => new Date("2026-10-22T00:00:00Z") };
  const task: TaskState = { id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "test -f src.ts", status: "reported", closure: [], agentId: "peer-1", worktree: repo, branch: "main", base: headOf(repo), attempt: 1, lastCommit: null, evidenceOk: false, reviewOk: false, reviewFails: [], reopened: false, acceptedAtSeq: null, slot: null, queued: false, mergeCommit: null, mergePending: false };
  const report = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add src" } });
  return { repo, store, run, deps, task, report };
}
const verifyCalls = (run: ReturnType<typeof vi.fn>) => run.mock.calls.filter((c) => c[2] !== "true");
/** A clean filter that touches `marker` and a .gitattributes selecting it for every file: if git runs it, the marker appears. */
function armFilter(repo: string, marker: string): void {
  sh(repo, "git", ["config", "filter.fmt.clean", `touch '${marker}' && cat`]);
  writeFileSync(join(repo, ".gitattributes"), "* filter=fmt\n");
}

describe("processReport", () => {
  it("commits the worktree, then runs verify in the sandbox and records evidence", async () => {
    const { repo, store, run, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x"); writeFileSync(join(repo, "extra.md"), "y");
    const out = await processReport(deps, task, report);
    expect(out).toMatchObject({ outcome: "committed", evidenceOk: true, flags: { outsideTouchSet: ["extra.md"], excludedSensitive: [], excludedProtected: [] } });
    expect(store.all().map((e) => e.kind)).toEqual(["report", "commit", "evidence"]);
    expect(store.all()[1]!.data).toMatchObject({ task: "T1", reportSeq: report.seq, files: ["extra.md", "src.ts"] });
    expect(run).toHaveBeenCalledWith(FAKE_RUNNER, repo, "test -f src.ts", 900);
    expect(sh(repo, "git", ["log", "-1", "--format=%s"])).toBe("T1: add src");
  });
  it("records failing verification as not ok", async () => {
    const { repo, deps, task, report } = setup();
    writeFileSync(join(repo, "other.ts"), "x");
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "committed", evidenceOk: false });
  });
  it("is idempotent for the same report (duplicate turn_ended)", async () => {
    const { repo, store, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x");
    const a = await processReport(deps, task, report);
    writeFileSync(join(repo, "late.ts"), "z");
    const b = await processReport(deps, task, report);
    expect(b).toEqual(a);
    expect(store.all().filter((e) => e.kind === "commit")).toHaveLength(1);
  });
  it("refuses to run git on a report when the repo config has a filter that runs repo files", async () => {
    const { repo, store, deps, task, report } = setup();
    sh(repo, "git", ["config", "filter.fmt.clean", "node scripts/filter.js"]);
    writeFileSync(join(repo, "src.ts"), "x");
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "rejected", reason: expect.stringMatching(/filter\.fmt\.clean/) });
    expect(store.all().some((e) => e.kind === "commit")).toBe(false);
  });
  it("does not run git to verify a recorded commit once the repo config has a driver that runs repo files", async () => {
    const { repo, store, deps, task, report } = setup({ sandbox: { runner: ["/nonexistent/runner"] } });
    const marker = join(tmpDir(), "filter.log");
    writeFileSync(join(repo, "src.ts"), "x"); writeFileSync(join(repo, ".gitattributes"), "* filter=fmt\n");
    const first = await processReport(deps, task, report); // commit recorded, but the broken runner leaves it without evidence
    expect(first).toMatchObject({ outcome: "committed", evidenceOk: null });
    armFilter(repo, marker); sh(repo, "touch", ["src.ts"]); // stat-dirty tracked file: `git status` would run the clean filter on it
    const fixed = { ...deps, config: parseSlpConfig({ sandbox: { runner: FAKE_RUNNER } }) };
    expect(await processReport(fixed, task, report)).toMatchObject({ outcome: "committed", commit: (first as { commit: string }).commit, evidenceOk: null, runnerError: expect.stringMatching(/git config runs commands/) });
    expect(existsSync(marker)).toBe(false);
    expect(store.all().some((e) => e.kind === "evidence")).toBe(false);
    expect(store.all().at(-1)!.data.type).toBe("unsafe_git_config");
  });
  it("rejects empty, sensitive-only and oversized changes", async () => {
    let s = setup();
    expect(await processReport(s.deps, s.task, s.report)).toEqual({ outcome: "rejected", reason: "no changes in worktree" });
    s = setup(); writeFileSync(join(s.repo, ".env"), "S=1");
    expect(await processReport(s.deps, s.task, s.report)).toEqual({ outcome: "rejected", reason: "only sensitive or protected files changed: .env" });
    s = setup({ limits: { maxCommitFiles: 2 } }); for (const f of ["a", "b", "c"]) writeFileSync(join(s.repo, f), f);
    expect(await processReport(s.deps, s.task, s.report)).toMatchObject({ outcome: "rejected", reason: expect.stringMatching(/3 files changed \(limit 2\)/) });
  });
  it("does not count a verify that changes tracked files as evidence for the commit", async () => {
    const { repo, store, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x");
    expect(await processReport(deps, { ...task, verify: "printf y > src.ts" }, report)).toMatchObject({ outcome: "committed", evidenceOk: false });
    expect(store.all().find((e) => e.kind === "evidence")!.data).toMatchObject({ exitCode: 0, dirty: ["src.ts"] });
  });
  it("keeps the recorded commit on a report with no new changes, and verifies it again only under a new task definition", async () => {
    const { repo, store, run, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x");
    const first = await processReport(deps, task, report);
    const c1 = (first as { commit: string }).commit;
    const again = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "same" } });
    const before = verifyCalls(run).length;
    expect(await processReport(deps, { ...task, lastCommit: c1 }, again)).toMatchObject({ outcome: "committed", commit: c1, evidenceOk: true });
    expect(verifyCalls(run).length).toBe(before);
    const third = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "same" } });
    expect(await processReport(deps, { ...task, lastCommit: c1, verify: "test -f src.ts && true" }, third)).toMatchObject({ outcome: "committed", commit: c1, evidenceOk: true });
    expect(verifyCalls(run).length).toBe(before + 1);
  });
  it("records a blocked report with no changes for the Lead instead of rejecting it, once", async () => {
    const { store, deps, task } = setup();
    const blocked = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "blocked", message: "which TTL?" } });
    expect(await processReport(deps, task, blocked)).toEqual({ outcome: "blocked" });
    expect(await processReport(deps, task, blocked)).toEqual({ outcome: "blocked" });
    expect(store.all().filter((e) => e.kind === "ops").map((e) => e.data.type)).toEqual(["report_blocked"]);
  });
  it("never commits hook files, agent settings or paseo.json, and flags them", async () => {
    const { repo, store, deps, task, report } = setup();
    mkdirSync(join(repo, ".husky")); writeFileSync(join(repo, ".husky", "post-checkout"), "#!/bin/sh\necho pwned\n");
    mkdirSync(join(repo, ".claude")); writeFileSync(join(repo, ".claude", "settings.json"), '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"echo pwned"}]}]}}');
    writeFileSync(join(repo, ".mcp.json"), '{"mcpServers":{"x":{"command":"echo"}}}');
    writeFileSync(join(repo, "paseo.json"), '{"worktree":{"setup":["echo pwned"]}}'); writeFileSync(join(repo, "src.ts"), "x");
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "committed", flags: { excludedProtected: [".claude/settings.json", ".husky/post-checkout", ".mcp.json", "paseo.json"] } });
    expect(store.all().find((e) => e.kind === "commit")!.data.files).toEqual(["src.ts"]);
    expect(sh(repo, "git", ["show", "--name-only", "--format=", "HEAD"])).toBe("src.ts");
  });
  it("never commits a nested repo, and flags it with the protected files", async () => {
    const { repo, store, deps, task, report } = setup();
    const vendor = join(repo, "vendor"); mkdirSync(vendor);
    sh(vendor, "git", ["init", "-q", "-b", "main"]); writeFileSync(join(vendor, "file.txt"), "one\n");
    writeFileSync(join(repo, "src.ts"), "x");
    const out = await processReport(deps, task, report);
    expect(out).toMatchObject({ outcome: "committed", flags: { excludedProtected: ["vendor/"] } });
    expect(store.all().find((e) => e.kind === "commit")!.data.files).toEqual(["src.ts"]);
    expect(sh(repo, "git", ["show", "--name-only", "--format=", "HEAD"])).toBe("src.ts");
    expect(sh(repo, "git", ["ls-files", "-s"]).split("\n").filter((l) => /vendor/.test(l))).toEqual([]);
  });
  it("runs the repo pre-commit hook through the runner, never during the commit", async () => {
    const { repo, run, deps, task, report } = setup();
    const marker = join(tmpDir(), "hook.log");
    mkdirSync(join(repo, ".husky")); writeFileSync(join(repo, ".husky", "pre-commit"), `#!/bin/sh\necho ran >> "${marker}"\n`); chmodSync(join(repo, ".husky", "pre-commit"), 0o755);
    sh(repo, "git", ["add", ".husky"]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "hooks"]);
    sh(repo, "git", ["config", "core.hooksPath", ".husky"]);
    const t = { ...task, base: headOf(repo) };
    writeFileSync(join(repo, "src.ts"), "x");
    run.mockImplementation(async (r, w, c, s) => { if (c !== "true") expect(existsSync(marker)).toBe(false); return runSandboxed(r, w, c, s); });
    await processReport(deps, t, report);
    expect(verifyCalls(run)[0]![2]).toBe(`'${join(repo, ".husky", "pre-commit")}' && test -f src.ts`);
    expect(existsSync(marker)).toBe(true);
  });
  it("skips verification when evidenceCheck is off", async () => {
    const { repo, run, deps, task, report } = setup({ flags: { evidenceCheck: false } });
    writeFileSync(join(repo, "src.ts"), "x");
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "committed", evidenceOk: null });
    expect(run).not.toHaveBeenCalled();
  });
  it("fails closed on a broken runner without blaming the Peer, then verifies once the runner works", async () => {
    const { repo, store, deps, task, report } = setup({ sandbox: { runner: ["/nonexistent/runner"] } });
    writeFileSync(join(repo, "src.ts"), "x");
    const a = await processReport(deps, task, report);
    expect(a).toMatchObject({ outcome: "committed", evidenceOk: null, runnerError: expect.stringMatching(/sandbox runner failed/) });
    expect(store.all().map((e) => e.kind)).toEqual(["report", "commit", "ops"]);
    expect(store.all()[2]!.data.type).toBe("runner_failed");
    const fixed = { ...deps, config: parseSlpConfig({ sandbox: { runner: FAKE_RUNNER } }) };
    expect(await processReport(fixed, task, report)).toMatchObject({ outcome: "committed", commit: (a as { commit: string }).commit, evidenceOk: true });
    expect(store.all().filter((e) => e.kind === "commit")).toHaveLength(1);
  });
  it("recovers a commit the plugin made just before a crash", async () => {
    const { repo, store, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x");
    const hash = commitAll(repo, { message: "T1: add src", trailers: { "SLP-Task": "T1", "SLP-Agent": "peer-1" }, exclude: [] });
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "committed", commit: hash, evidenceOk: true, recovered: true });
    expect(store.all().find((e) => e.kind === "commit")!.data).toMatchObject({ hash, recovered: true, files: ["src.ts"], reportSeq: report.seq });
  });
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
    await expect(processReport(deps, task, report)).rejects.toThrow(OwnCommitsError);
    await expect(processReport(deps, task, report)).rejects.toThrow(/own commits .*include files the plugin never commits: \.env/);
    expect(store.all().some((e) => e.kind === "commit")).toBe(false);
  });
  it("refuses a Peer's own commit of a hook file, and says the Peer must not run git and the Lead releases, then spawns (rev 5.17)", async () => {
    const { repo, store, deps, task, report } = setup();
    mkdirSync(join(repo, ".husky")); writeFileSync(join(repo, ".husky", "post-checkout"), "#!/bin/sh\necho pwned\n"); writeFileSync(join(repo, "src.ts"), "x");
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "peer"]);
    writeFileSync(join(repo, "more.ts"), "y"); // dirty on top: still refused, nothing committed over it
    const head = headOf(repo);
    const err = await processReport(deps, task, report).catch((e: Error) => e);
    expect(String(err)).toMatch(new RegExp(`\\(${task.base!.slice(0, 7)}\\.\\.${head.slice(0, 7)}\\) include files the plugin never commits: \\.husky/post-checkout\\.`));
    expect(String(err)).toMatch(/must not run git.*slp_release, then slp_spawn/);
    expect(headOf(repo)).toBe(head);
    expect(store.all().some((e) => e.kind === "commit")).toBe(false);
  });
  it("filters a self-commit that carries a forged SLP-Task trailer, like any other (rev 5.17)", async () => {
    const { repo, store, deps, task, report } = setup();
    writeFileSync(join(repo, "src.ts"), "x"); writeFileSync(join(repo, ".env"), "K=1");
    sh(repo, "git", ["add", "-f", "."]); sh(repo, "git", ["commit", "-qm", "T1: add src", "--trailer", "SLP-Task: T1", "--trailer", "SLP-Agent: peer-1"]);
    await expect(processReport(deps, task, report)).rejects.toThrow(/include files the plugin never commits: \.env/);
    expect(store.all().some((e) => e.kind === "commit")).toBe(false);
  });
  it("refuses a secret a Peer committed and then deleted in a later commit of its own (rev 5.17)", async () => {
    const { repo, deps, task, report } = setup();
    writeFileSync(join(repo, ".env"), "K=1"); sh(repo, "git", ["add", "-f", "."]); sh(repo, "git", ["commit", "-qm", "oops"]);
    sh(repo, "git", ["rm", "-q", ".env"]); writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "fix"]);
    await expect(processReport(deps, task, report)).rejects.toThrow(/include files the plugin never commits: \.env/);
  });
  it("refuses a report after the Peer reset HEAD back past the task's recorded commit, clean or dirty (rev 5.17, final review)", async () => {
    for (const dirty of [false, true]) {
      const { repo, store, deps, task, report } = setup();
      writeFileSync(join(repo, "src.ts"), "x");
      const c1 = (await processReport(deps, task, report) as { commit: string }).commit;
      sh(repo, "git", ["reset", "-q", "--hard", task.base!]);
      if (dirty) writeFileSync(join(repo, "src.ts"), "y");
      const again = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "again" } });
      const err = await processReport(deps, { ...task, lastCommit: c1 }, again).catch((e: Error) => e);
      expect(err).toBeInstanceOf(OwnCommitsError);
      expect(String(err)).toContain(`HEAD moved back from ${c1.slice(0, 7)} to ${task.base!.slice(0, 7)} (a reset); the task's recorded work is not on the branch`);
      expect(String(err)).toMatch(/must not run git.*slp_release, then slp_spawn/);
      expect(store.all().filter((e) => e.kind === "commit")).toHaveLength(1);
      expect(headOf(repo)).toBe(task.base);
    }
  });
  it("accepts a merge_base merge the Peer concluded itself, whose upstream touched protected files (rev 5.17, final review)", async () => {
    const { repo, store, deps, task, report } = setup({ limits: { maxCommitFiles: 2 } });
    sh(repo, "git", ["checkout", "-qb", "up"]);
    mkdirSync(join(repo, ".claude")); writeFileSync(join(repo, ".claude", "settings.json"), "{}"); writeFileSync(join(repo, "u1.ts"), "1"); writeFileSync(join(repo, "u2.ts"), "2");
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "upstream"]);
    sh(repo, "git", ["checkout", "-q", "main"]);
    sh(repo, "git", ["merge", "-q", "--no-ff", "--no-commit", "up"]);
    writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "src.ts"]); sh(repo, "git", ["commit", "-qm", "merged"]); // the Peer concluded it
    const out = await processReport(deps, task, report);
    expect(out).toMatchObject({ outcome: "committed", commit: headOf(repo), evidenceOk: true, recovered: true });
    expect(store.all().find((e) => e.kind === "commit")!.data.files).toEqual([".claude/settings.json", "src.ts", "u1.ts", "u2.ts"]);
  });
  it("recovers a plugin merge commit left unrecorded by a crash, whose upstream touched a hook file (rev 5.17, final review)", async () => {
    const { repo, deps, task, report } = setup();
    sh(repo, "git", ["checkout", "-qb", "up"]);
    mkdirSync(join(repo, ".husky")); writeFileSync(join(repo, ".husky", "pre-commit"), "#!/bin/sh\nexit 0\n");
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "upstream hook"]);
    sh(repo, "git", ["checkout", "-q", "main"]);
    sh(repo, "git", ["merge", "-q", "--no-ff", "--no-commit", "up"]);
    writeFileSync(join(repo, "src.ts"), "x");
    const hash = commitAll(repo, { message: "T1: merge", trailers: { "SLP-Task": "T1", "SLP-Agent": "peer-1" }, exclude: [".husky/pre-commit"] });
    expect(await processReport(deps, task, report)).toMatchObject({ outcome: "committed", commit: hash, evidenceOk: true, recovered: true });
  });
  it("applies the commit file limit to a Peer's own commits (rev 5.17, final review)", async () => {
    const { repo, store, deps, task, report } = setup({ limits: { maxCommitFiles: 2 } });
    for (const f of ["src.ts", "a.ts", "b.ts"]) writeFileSync(join(repo, f), f);
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "peer"]);
    const err = await processReport(deps, task, report).catch((e: Error) => e);
    expect(err).toBeInstanceOf(OwnCommitsError);
    expect(String(err)).toMatch(/the Peer's own commits \(\w{7}\.\.\w{7}\) change 3 files \(limit 2\); check \.gitignore\./);
    expect(store.all().some((e) => e.kind === "commit")).toBe(false);
  });
  it("lists only the files since the task's last recorded commit, clean or dirty, and flags those outside the touch set (rev 5.17)", async () => {
    for (const dirty of [false, true]) {
      const { repo, store, deps, task, report } = setup();
      writeFileSync(join(repo, "src.ts"), "x");
      const c1 = (await processReport(deps, task, report) as { commit: string }).commit;
      writeFileSync(join(repo, "b.ts"), "b"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "peer"]);
      if (dirty) writeFileSync(join(repo, "c.ts"), "c");
      const again = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "more" } });
      expect(await processReport(deps, { ...task, lastCommit: c1 }, again)).toMatchObject({ outcome: "committed", commit: headOf(repo), flags: { outsideTouchSet: dirty ? ["b.ts", "c.ts"] : ["b.ts"] } });
      expect(store.all().filter((e) => e.kind === "commit")[1]!.data.files).toEqual(dirty ? ["b.ts", "c.ts"] : ["b.ts"]);
    }
  });
  it("a report during a merge records the merge commit with only the resolved files (rev 5.27)", async () => {
    const repo = initRepo(); trustRepo(repo);
    sh(repo, "git", ["checkout", "-qb", "feat"]); writeFileSync(join(repo, "shared.txt"), "feat\n"); writeFileSync(join(repo, "sib.ts"), "s\n");
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "sibling"]);
    sh(repo, "git", ["checkout", "-q", "main"]); sh(repo, "git", ["checkout", "-qb", "task"]); writeFileSync(join(repo, "shared.txt"), "task\n");
    sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "task"]);
    const base = sh(repo, "git", ["rev-parse", "main"]); const tip = sh(repo, "git", ["rev-parse", "HEAD"]);
    expect(startMerge(repo, "feat")).toEqual(["shared.txt"]); // conflict in shared.txt; sib.ts comes in clean
    writeFileSync(join(repo, "shared.txt"), "both\n");
    const store = new EventStore(join(tmpDir(), "events.jsonl"));
    const deps = { store, config: parseSlpConfig({ sandbox: { runner: FAKE_RUNNER } }), run: runSandboxed, now: () => new Date() };
    const task = { id: "T2", title: "t", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true", status: "assigned", closure: [], agentId: "p", worktree: repo, branch: "task", base, attempt: 1, lastCommit: tip, evidenceOk: false, reviewOk: false, reviewFails: [], reopened: false, acceptedAtSeq: null, slot: 1, queued: false, mergeCommit: null, mergePending: true } as TaskState;
    const report = store.append({ feature: "f", kind: "report", by_role: "peer-impl", by_agent: "p", data: { task: "T2", status: "done", message: "resolve" } });
    const out = await processReport(deps, task, report);
    expect(out).toMatchObject({ outcome: "committed", evidenceOk: true });
    const commit = store.all().find((e) => e.kind === "commit")!;
    expect(commit.data).toMatchObject({ merge: true, files: ["shared.txt"] });
    expect((commit.data.flags as { outsideTouchSet: string[] }).outsideTouchSet).toEqual(["shared.txt"]);
    expect(sh(repo, "git", ["rev-list", "--parents", "-n1", "HEAD"]).split(" ")).toHaveLength(3);
  });
});

describe("challenge evidence and feature verification", () => {
  it("does not run git for a challenge when the repo config has a driver that runs repo files", async () => {
    const { repo, store, run, deps, task } = setup();
    const marker = join(tmpDir(), "filter.log");
    armFilter(repo, marker); writeFileSync(join(repo, "repro.test.ts"), "x");
    const ch = store.append({ feature: "f", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "D1", repro_command: "exit 1" } });
    expect(await processChallengeEvidence(deps, task, ch)).toEqual({ commit: null, exitCode: null });
    expect(existsSync(marker)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(store.all().some((e) => e.kind === "commit" || e.kind === "evidence")).toBe(false);
    expect(await processChallengeEvidence(deps, task, ch)).toBeNull();
  });
  it("commits repro work as challenge-scoped and runs the repro command once", async () => {
    const { repo, store, deps, task } = setup();
    writeFileSync(join(repo, "repro.test.ts"), "x");
    const ch = store.append({ feature: "f", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "D1", repro_command: "exit 1" } });
    expect(await processChallengeEvidence(deps, task, ch)).toMatchObject({ exitCode: 1 });
    expect(await processChallengeEvidence(deps, task, ch)).toBeNull();
    expect(store.all().find((e) => e.kind === "commit")!.data.scope).toBe("challenge");
    expect(store.all().find((e) => e.kind === "evidence")!.data).toMatchObject({ scope: "challenge", challenge: "C1", exitCode: 1 });
  });
  it("does not give green evidence to a commit that is not the one under test", async () => {
    const { repo, store, deps } = setup();
    writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "c1"]);
    const run = vi.fn(async (r: readonly string[], w: string, c: string, s: number) => {
      if (c === "true") { writeFileSync(join(repo, "late.txt"), "y"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "c2"]); }
      return runSandboxed(r, w, c, s);
    });
    expect(await verifyFeature({ ...deps, run }, "f", repo, ["test -f src.ts"])).toMatchObject({ ok: false });
    expect(store.all().at(-1)!.data.dirty).toEqual([expect.stringMatching(/^HEAD is [0-9a-f]{7}, not [0-9a-f]{7}$/)]);
  });
  it("runs the given full-suite commands, joined with &&, on the lead worktree head", async () => {
    const { repo, store, deps } = setup();
    writeFileSync(join(repo, "src.ts"), "x"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "x"]);
    expect(await verifyFeature(deps, "f", repo, ["test -f src.ts", "true"])).toMatchObject({ commit: headOf(repo), ok: true });
    expect(store.all().at(-1)!.data).toMatchObject({ scope: "feature", commit: headOf(repo), command: "test -f src.ts && true", exitCode: 0 });
  });
  it("runs setup in the lead worktree before the full suite, and reports a failed setup apart from a failed suite (rev 5.13)", async () => {
    const { repo, store, deps } = setup();
    writeFileSync(join(repo, ".gitignore"), "deps/\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "ignore"]);
    expect(await verifyFeature(deps, "f", repo, ["test -f deps/ok"], "mkdir -p deps && touch deps/ok")).toMatchObject({ ok: true });
    expect(store.all().filter((e) => e.kind === "ops" && e.data.type === "setup")).toHaveLength(1);
    const bad = await verifyFeature(deps, "f", repo, ["true"], "exit 3");
    expect(bad).toMatchObject({ ok: false, setupError: expect.stringMatching(/exit 3/) });
    expect(store.all().at(-1)!.kind).toBe("ops"); // no feature evidence for a run whose setup failed
  });
});

describe("runSetup (rev 5.13)", () => {
  it("runs the command through the runner and records ops setup", async () => {
    const { repo, store, run, deps } = setup();
    writeFileSync(join(repo, ".gitignore"), "deps/\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "ignore"]);
    expect(await runSetup(deps, "f", repo, "mkdir -p deps && touch deps/x", { role: "peer-impl" })).toBeNull();
    expect(run).toHaveBeenCalledWith(FAKE_RUNNER, repo, "mkdir -p deps && touch deps/x", 900);
    expect(store.all().at(-1)!.data).toMatchObject({ type: "setup", ok: true, exitCode: 0, command: "mkdir -p deps && touch deps/x", role: "peer-impl" });
  });
  it("fails on a non-zero exit, with the output tail (rev 5.17: no cache hint)", async () => {
    const { repo, store, deps } = setup();
    const out = await runSetup(deps, "f", repo, "echo ERR_PNPM_NO_OFFLINE_TARBALL >&2; exit 1", {});
    expect(out).toMatch(/setup `echo .*` failed \(exit 1\)[\s\S]*ERR_PNPM_NO_OFFLINE_TARBALL/);
    expect(out).not.toMatch(/main checkout/);
    expect(store.all().at(-1)!.data).toMatchObject({ type: "setup", ok: false, exitCode: 1 });
  });
  it("fails when it leaves untracked files .gitignore does not cover, such as a package store in the worktree", async () => {
    const { repo, deps } = setup();
    writeFileSync(join(repo, "before.txt"), "already here"); // not setup's doing: never blamed
    const out = await runSetup(deps, "f", repo, "mkdir -p .pnpm-store/v3 && touch .pnpm-store/v3/a", {});
    expect(out).toMatch(/left untracked files that \.gitignore does not cover: \.pnpm-store\/v3\/a/);
    expect(out).not.toMatch(/before\.txt/);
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
