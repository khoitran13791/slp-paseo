import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { humanMessagesFor, releaseContracts, syncHumanMessages } from "../server/context";
import { addWorktree, headOf, resolveBaseBranch } from "../server/git";
import { tick } from "../server/hooks";
import { checkHostCommits } from "../server/hostCommits";
import { buildPack, humanWaits, supervisorWaits } from "../server/watch";
import { deriveFeature } from "../server/store/derive";
import { buildTools } from "../server/tools";
import { createAgent, failedReviewCount, featureBase, finalizeReview, processReportFor, retireAgent, spawnPrereview, worktreePath } from "../server/tools/work";
import { missingProviderError, resolveRoleSetup } from "../server/roles";
import { approveSetup, bound, dropAll, EXAMPLES, makeCtx, pictureAt, ready as readyWithQa, REAL, sh, specArgs, surveyArgs, TASKS, TEST_SETUP, tmpDir, withLeadAndPlan as withLeadAndPlanWithQa } from "./helpers";

// These tests are about work and shipping, not QA (rev 5.17): QA is off here; tools.qa.test.ts runs with it on.
const ready = (over: Record<string, unknown> = {}) => readyWithQa({ flags: { qa: false }, ...over });
const withLeadAndPlan = (tasks?: Array<Record<string, unknown>>, before?: (r: Awaited<ReturnType<typeof ready>>) => void, over: Record<string, unknown> = {}) => withLeadAndPlanWithQa(tasks, before, { flags: { qa: false }, ...over });

const OFF = { enabled: false };
const FOUR = { "slp-supervisor": { extends: "claude", paseoTools: OFF }, "slp-lead": { extends: "claude", paseoTools: OFF }, "slp-peer-impl": { extends: "claude", paseoTools: OFF }, "slp-peer-review": { extends: "codex", paseoTools: OFF } };
const PROFILES = [{ provider: "slp-lead", model: "claude-opus-5-5" }, { provider: "slp-peer-impl", model: "claude-sonnet-5" }, { provider: "slp-peer-review", model: "gpt-6-astra" }];
const useSetup = (r: Awaited<ReturnType<typeof ready>>, providers: Record<string, unknown>) => {
  const s = resolveRoleSetup({ providers, agentProfiles: PROFILES }, { crossVendorReview: true });
  r.ctx.setup = () => s; r.ctx.refreshSetup = async () => s;
};
const qaOn = (r: Awaited<ReturnType<typeof withLeadAndPlan>>, commit: string) =>
  createAgent(r.ctx, "qa", { project: "demo", feature: "cache", task: null, placement: { kind: "worktree", branch: "slp/cache/qa-1-0000aaaa", base: commit }, reviewCommit: commit, parent: r.sup.agentId, title: "QA 1 · cache", prompt: "check" });

describe("the QA role (rev 5.17)", () => {
  it("starts the Supervisor, Lead and Peers without an slp-qa provider, and refuses QA with the JSON to add", async () => {
    const r = await withLeadAndPlan(TASKS, (x) => useSetup(x, FOUR));
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    const made = r.paseo.created.length;
    await expect(qaOn(r, headOf(r.lead.worktree!))).rejects.toThrow(missingProviderError("qa"));
    expect(r.paseo.created.length).toBe(made);
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/qa-*"])).toBe("");
  });
  it("starts QA on the default profile in a background worktree, and its retirement takes its worktrees and branches", async () => {
    const r = await withLeadAndPlan(TASKS, (x) => useSetup(x, { ...FOUR, "slp-qa": { extends: "claude", paseoTools: OFF } }));
    const commit = headOf(r.lead.worktree!);
    const { ident } = await qaOn(r, commit);
    expect(r.paseo.created.at(-1)).toMatchObject({ config: { provider: "slp-qa/claude-opus-5-5", thinkingOptionId: "high" } });
    expect(r.paseo.createdWorkspaces.at(-1)!.background).toBe(true);
    expect(ident).toMatchObject({ role: "qa", reviewCommit: commit, branch: "slp/cache/qa-1-0000aaaa" });
    const base = worktreePath(r.ctx, "demo", "slp/cache/qa-base-1-0000bbbb");
    addWorktree(r.repo, base, "slp/cache/qa-base-1-0000bbbb", commit);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ops", by_role: "plugin", by_agent: null, data: { type: "qa_base", agentId: ident.agentId, worktree: base, branch: "slp/cache/qa-base-1-0000bbbb" } }, new Date());
    await retireAgent(r.ctx, ident, r.repo);
    expect(existsSync(ident.worktree!)).toBe(false);
    expect(existsSync(base)).toBe(false);
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/qa-*"])).toBe("");
  });
});

describe("slp_spawn", () => {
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
  it("puts every SLP workspace under the repo's project, and runs Peer and reviewer workspaces in the background (T21 B-9)", async () => {
    const r = await withLeadAndPlan();
    expect(r.paseo.createdWorkspaces[0]).toMatchObject({ source: { kind: "directory", projectId: "prj-demo" }, title: "[Lead] cache" });
    expect(r.paseo.createdWorkspaces[0]!.background).toBeUndefined();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go" });
    expect(r.paseo.createdWorkspaces[1]).toMatchObject({ source: { kind: "directory", projectId: "prj-demo" }, background: true });
  });
  it("opens the repo as a workspace to get its project when Paseo lists none (spec §7.1 Spawn)", async () => {
    const r = await ready();
    r.paseo.projectsList = [];
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    expect(r.paseo.openedWorkspaces).toEqual([r.repo]);
    expect(r.paseo.createdWorkspaces[0]).toMatchObject({ source: { kind: "directory", projectId: "prj-opened" } });
  });
  it("opens the repo when listing projects fails", async () => {
    const r = await ready();
    r.paseo.projects = { list: async () => { throw new Error("list failed"); } };
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    expect(r.paseo.createdWorkspaces[0]).toMatchObject({ source: { kind: "directory", projectId: "prj-opened" } });
  });
  it("still creates the workspace, logged, when Paseo can neither list nor open a project for the repo", async () => {
    const r = await ready();
    r.paseo.projectsList = [];
    r.paseo.openFails = true;
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    expect((r.paseo.createdWorkspaces[0]!.source as { projectId?: string }).projectId).toBeUndefined();
  });
  it("starts QA on the provider and profile of the vendor ~/.slp/config.json picks (rev 5.32)", async () => {
    const r = await withLeadAndPlan(TASKS, (x) => {
      const s = resolveRoleSetup({ providers: { ...FOUR, "slp-qa": { extends: "claude", paseoTools: OFF }, "slp-qa-codex": { extends: "codex", paseoTools: OFF } }, agentProfiles: [...PROFILES, { provider: "slp-qa-codex", model: "gpt-6.2-sol", thinkingOptionId: "high" }] }, { crossVendorReview: true, vendor: { qa: "codex" } });
      x.ctx.setup = () => s; x.ctx.refreshSetup = async () => s;
    });
    const { ident } = await qaOn(r, headOf(r.lead.worktree!));
    expect(r.paseo.created.at(-1)).toMatchObject({ config: { provider: "slp-qa-codex/gpt-6.2-sol", thinkingOptionId: "high" } });
    expect(ident.role).toBe("qa");
  });
  it("names the missing agent profile instead of failing inside the client (T21 B-1)", async () => {
    const r = await ready();
    const bare = { ...TEST_SETUP, profile: {} };
    r.ctx.setup = () => bare; r.ctx.refreshSetup = async () => bare;
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/no agent profile for slp-lead/) });
    expect(r.paseo.created).toHaveLength(0);
  });
  it("uses the current Peer profile when it spawns a Peer", async () => {
    const r = await withLeadAndPlan();
    let current = TEST_SETUP;
    r.ctx.setup = () => current;
    r.ctx.refreshSetup = async () => (current = { ...TEST_SETUP, profile: { ...TEST_SETUP.profile, "peer-impl": { model: "claude-opus-5-5" } } });
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go" });
    expect((r.paseo.created.at(-1)!.config as { provider: string }).provider).toBe("slp-peer-impl/claude-opus-5-5");
  });
  it("starts a consulting Lead as soon as the brief exists, with no approval, but no Peer before spec and plan approval", async () => {
    const w = makeCtx();
    const sup = bound(w.ctx, { role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null }, "sup-1");
    const t = buildTools(w.ctx).find((x) => x.name === "slp_spawn")!;
    await expect(t.handler(sup, { role: "lead", prompt: "go" })).rejects.toThrow(/write the brief first/);
    const r = await ready();
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which cache store fits?" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    expect(String((r.paseo.created[0] as { prompt?: string }).prompt)).toContain("called in by the Supervisor while it brainstorms");
    expect((await r.call(lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/plan is not approved/);
    expect(sh(lead.worktree!, "git", ["branch", "--show-current"])).toBe("feat/cache");
  });
  it("refuses a model for the Lead: it comes from the agent profile (T21 B-2)", async () => {
    const r = await ready();
    expect(await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", model: "claude/claude-opus-5-5", prompt: "go" })).toMatchObject({ isError: true, text: expect.stringMatching(/agent profile/) });
  });
  it("starts the Lead in an SLP worktree on feat/<feature>, in its own directory workspace", async () => {
    const r = await withLeadAndPlan();
    const created = r.paseo.created[0]!;
    expect(created).toMatchObject({ parent: "sup-1", title: "[Lead] cache" });
    expect(r.paseo.createdWorkspaces[0]).toMatchObject({ source: { kind: "directory", path: created.cwd }, title: "[Lead] cache" });
    expect(created.cwd.startsWith(r.ctx.worktreeRoot)).toBe(true);
    expect((created.config as { provider: string }).provider).toBe("slp-lead/claude-opus-5-5");
    expect(r.lead).toMatchObject({ worktree: created.cwd, branch: "feat/cache", workspaceId: created.workspaceId });
    expect(r.lead.worktree).not.toBe(r.repo);
    expect(sh(r.lead.worktree!, "git", ["branch", "--show-current"])).toBe("feat/cache");
  });
  it("restarts a Lead that died in its old workspace, with the digest", async () => {
    const r = await withLeadAndPlan();
    r.ctx.identities.retire(r.lead.tokenHash);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "continue with T1" })).isError).toBeFalsy();
    const again = r.paseo.created.at(-1)!;
    expect(again).toMatchObject({ cwd: r.lead.worktree, workspaceId: r.lead.workspaceId });
    expect(String(again.prompt)).toContain("the previous Lead stopped");
    expect(String(again.prompt)).toContain("# cache — phase: executing");
  });
  it("restarts a Lead whose workspace the human archived in a new workspace on its old worktree (read-vi-images 2026-12-12)", async () => {
    const r = await withLeadAndPlan();
    await r.paseo.workspaces.ref(r.lead.workspaceId!).archive();
    r.ctx.identities.retire(r.lead.tokenHash);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "continue with T1" })).isError).toBeFalsy();
    const again = r.paseo.created.at(-1)!;
    const ws = r.paseo.createdWorkspaces.at(-1)!;
    expect(ws).toMatchObject({ source: { kind: "directory", path: r.lead.worktree }, title: "[Lead] cache" });
    expect(again).toMatchObject({ cwd: r.lead.worktree, workspaceId: ws.id });
    expect(r.ctx.identities.byAgent(again.id)).toMatchObject({ worktree: r.lead.worktree, branch: "feat/cache", workspaceId: ws.id });
    expect(String(again.prompt)).toContain("the previous Lead stopped");
  });
  it("spawns a Peer-impl in its own worktree off the feature branch, with the profile model and a brief", async () => {
    const r = await withLeadAndPlan();
    const res = await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "Keep it tiny." });
    expect(res.isError).toBeFalsy();
    const peerCreate = r.paseo.created[1]!;
    expect(peerCreate).toMatchObject({ parent: r.lead.agentId });
    expect(r.paseo.createdWorkspaces.at(-1)).toMatchObject({ source: { kind: "directory", path: peerCreate.cwd } });
    expect((peerCreate.config as { provider: string }).provider).toBe("slp-peer-impl/claude-sonnet-5");
    expect(String(peerCreate.prompt)).toContain("[SLP] Task T1: add src");
    expect(String(peerCreate.prompt)).toContain("Keep it tiny.");
    expect(r.ctx.router.isPluginMessageId(String(peerCreate.clientMessageId))).toBe(true);
    expect(peerCreate.cwd).not.toBe(r.lead.worktree);
    expect(sh(peerCreate.cwd, "git", ["branch", "--show-current"])).toBe("slp/cache/T1-1");
    expect(r.events().filter((e) => e.kind === "assign").at(-1)!.data).toMatchObject({ task: "T1", worktree: peerCreate.cwd, branch: "slp/cache/T1-1", base: headOf(r.lead.worktree!) });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" })).text).toMatch(/depends on T1/);
  });
  it("checks dependencies at spawn, and lets only one of two parallel spawns through", async () => {
    const r = await withLeadAndPlan([{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }, { id: "T2", title: "b", dependsOn: ["T1"], verifies: [], touchSet: ["b.ts"], verify: "true" }, { id: "T3", title: "c", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }]);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" })).text).toMatch(/depends on T1, which is not accepted/);
    const [a, b] = await Promise.all([r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" }), r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T3", prompt: "x" })]);
    expect([a.isError === true, b.isError === true].sort()).toEqual([false, true]);
    expect(r.events().filter((e) => e.kind === "assign" && e.data.task)).toHaveLength(1);
  });
  it("lets a new Peer take over the task of a Peer that died, in the same workspace with its uncommitted work", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    writeFileSync(join(peer.worktree!, "half.ts"), "wip");
    r.ctx.identities.retire(peer.tokenHash);
    const res = await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "continue" });
    expect(res.text).toMatch(/took over T1/);
    expect(r.paseo.created.at(-1)).toMatchObject({ cwd: peer.worktree, workspaceId: peer.workspaceId });
    expect(String(r.paseo.created.at(-1)!.prompt)).toContain("You take over");
    expect(existsSync(join(peer.worktree!, "half.ts"))).toBe(true);
    const assigns = r.events().filter((e) => e.kind === "assign" && e.data.task === "T1");
    expect(assigns.at(-1)!.data).toMatchObject({ takeover: true, worktree: peer.worktree, base: assigns[0]!.data.base, attempt: 1 });
  });
  it("lets a new Peer take over in a new background workspace on the old worktree when the human archived the old one", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    writeFileSync(join(peer.worktree!, "half.ts"), "wip");
    await r.paseo.workspaces.ref(peer.workspaceId!).archive();
    r.ctx.identities.retire(peer.tokenHash);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "continue" })).text).toMatch(/took over T1/);
    const ws = r.paseo.createdWorkspaces.at(-1)!;
    expect(ws).toMatchObject({ source: { kind: "directory", path: peer.worktree }, background: true });
    expect(r.paseo.created.at(-1)).toMatchObject({ cwd: peer.worktree, workspaceId: ws.id });
    expect(existsSync(join(peer.worktree!, "half.ts"))).toBe(true);
  });
  it("opens no workspace when the archived workspace's worktree is gone too", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    await r.paseo.workspaces.ref(peer.workspaceId!).archive();
    r.ctx.identities.retire(peer.tokenHash);
    rmSync(peer.worktree!, { recursive: true, force: true });
    const before = r.paseo.createdWorkspaces.length;
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "continue" })).toMatchObject({ isError: true, text: expect.stringMatching(/not a registered repo or one of its worktrees/) });
    expect(r.paseo.createdWorkspaces).toHaveLength(before);
  });
  it("refuses spawn and merge_main once the feature is halted", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: r.sup.agentId, data: { decides: "change_goal", target: "", quote: "x" } });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/halted/);
    expect((await r.call(r.lead, "slp_merge_main", {})).text).toMatch(/halted/);
  });
  it("starts the Lead from the remote's freshly fetched default branch and records it (rev 5.11)", async () => {
    const r = await ready();
    const other = join(r.home, "other"); sh(r.home, "git", ["clone", "-q", r.origin, other]);
    writeFileSync(join(other, "n.txt"), "n"); sh(other, "git", ["add", "."]); sh(other, "git", ["-c", "user.name=o", "-c", "user.email=o@o", "commit", "-qm", "remote moves"]); sh(other, "git", ["push", "-q", "origin", "HEAD:main"]);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    expect(headOf(lead.worktree!)).toBe(sh(other, "git", ["rev-parse", "HEAD"]));
    expect(r.events().find((e) => e.kind === "assign" && e.data.role === "lead")!.data.baseBranch).toBe("origin/main");
    expect(deriveFeature("cache", r.events()).baseBranch).toBe("origin/main");
  });
  it("refuses to start a Lead when the remote has no branch to start from, and leaves nothing behind (rev 5.11)", async () => {
    const r = await ready();
    const empty = join(r.home, "empty.git"); sh(r.home, "git", ["init", "-q", "--bare", empty]);
    sh(r.repo, "git", ["remote", "set-url", "origin", empty]); sh(r.repo, "git", ["update-ref", "-d", "refs/remotes/origin/main"]);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).text).toMatch(/no base branch on origin/);
    expect(r.paseo.created).toHaveLength(0);
    expect(sh(r.repo, "git", ["branch", "--list", "feat/cache"])).toBe("");
  });
  it("starts a Lead in local mode from the checked-out branch when the repo has no remote, and says so (rev 5.14)", async () => {
    const r = await ready();
    sh(r.repo, "git", ["remote", "remove", "origin"]);
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/local mode: the repo has no remote "origin"; the feature starts from main/);
    expect(deriveFeature("cache", r.events()).baseBranch).toBe("main");
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    expect(headOf(lead.worktree!)).toBe(headOf(r.repo));
  });
  it("starts a Lead when the fetch fails, warns in the spawn result and in the spec hand-off (rev 5.14, gate E6)", async () => {
    const r = await ready();
    sh(r.repo, "git", ["fetch", "-q", "origin"]);
    sh(r.repo, "git", ["remote", "set-url", "origin", join(r.home, "gone.git")]);
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/Warning: fetch from origin failed/);
    expect(r.events().find((e) => e.kind === "assign" && e.data.role === "lead")!.data.baseWarning).toMatch(/fetch from origin failed/);
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    await r.call(lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await r.ctx.router.flush();
    expect(r.paseo.sent.find((s) => s.agentId === "sup-1" && s.text.includes("Spec v1"))!.text).toMatch(/Base warning: fetch from origin failed/);
  });
  it("falls back to resolving the base for a feature from before rev 5.11", async () => {
    const r = await ready();
    expect(featureBase(r.ctx, "demo", "cache")).toBe("origin/main");
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "assign", by_role: "supervisor", by_agent: r.sup.agentId, data: { role: "lead", agentId: "l", baseBranch: "origin/kept" } });
    expect(featureBase(r.ctx, "demo", "cache")).toBe("origin/kept");
  });
  it("keeps the first Lead's base branch for a Lead started in its place after the remote's default branch changed (final review M10a)", async () => {
    const r = await withLeadAndPlan();
    sh(r.repo, "git", ["push", "-q", "origin", "main:dev"]); sh(r.origin, "git", ["symbolic-ref", "HEAD", "refs/heads/dev"]);
    sh(r.repo, "git", ["fetch", "-q", "origin"]); sh(r.repo, "git", ["remote", "set-head", "origin", "dev"]);
    expect(resolveBaseBranch(r.repo, "origin").ref).toBe("origin/dev"); // the remote's default did change
    r.ctx.identities.retire(r.lead.tokenHash);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "continue" })).isError).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "assign" && e.data.role === "lead").map((e) => e.data.baseBranch)).toEqual(["origin/main", "origin/main"]);
    expect(featureBase(r.ctx, "demo", "cache")).toBe("origin/main");
    const again = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    expect((await r.call(again, "slp_merge_main", {})).text).toMatch(/^Merged origin\/main /);
  });
  it("resolves a base for slp_merge_main and slp_ship_package when the Lead's assign has none, as before rev 5.11 (final review M10b)", async () => {
    const r = await withLeadAndPlan();
    delete (r.events().find((e) => e.kind === "assign" && e.data.role === "lead")!.data as Record<string, unknown>).baseBranch;
    expect(deriveFeature("cache", r.events()).baseBranch).toBeNull();
    expect((await r.call(r.lead, "slp_merge_main", {})).text).toMatch(/^Merged origin\/main /);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    r.ctx.config.ship.openPr = true;
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError).toBeFalsy();
    expect(pkg.text).toContain("slp_ship pushes feat/cache to origin and opens a PR against main.");
  });
  it("enforces models.allowed and the project writer cap", async () => {
    const r = await withLeadAndPlan();
    r.ctx.config.models.allowed = ["claude-opus-5-5"];
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/not in models.allowed/);
    r.ctx.config.models.allowed = [];
    r.ctx.config.limits.maxWriters = 0;
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/writer cap/);
  });
  it("starts a task that touches a shared contract only once its feature holds the contract", async () => {
    const r = await withLeadAndPlan([{ id: "T1", title: "use auth", dependsOn: [], verifies: [], touchSet: ["contract:auth-api"], waitsOn: ["login"], verify: "true" }], (w) => {
      w.ctx.stores.project("demo").append({ feature: null, kind: "contract_claim", by_role: "plugin", by_agent: null, data: { contract: "contract:auth-api", feature: "login" } });
    });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/contract:auth-api \(held by login\)/);
    releaseContracts(r.ctx, "demo", "login");
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
  });
  it("starts a resolve task with the base branch merged in and the conflict markers left for the Peer", async () => {
    const r = await withLeadAndPlan();
    writeFileSync(join(r.repo, "README.md"), "main side\n"); sh(r.repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qam", "main moves"]);
    sh(r.repo, "git", ["push", "-q", "origin", "main"]);
    writeFileSync(join(r.lead.worktree!, "README.md"), "feature side\n"); sh(r.lead.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qam", "feature moves"]);
    expect((await r.call(r.lead, "slp_merge_main", {})).text).toMatch(/Conflicts in: README.md/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "resolve", merge_base: true })).isError).toBeFalsy();
    const peerCreate = r.paseo.created[1]!;
    expect(peerCreate.prompt).toBeUndefined();
    expect(sh(peerCreate.cwd, "git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).toBe(headOf(r.repo));
    expect(r.paseo.sent.find((s) => s.agentId === peerCreate.id)!.text).toContain("README.md");
  });
  it("rolls back a failed create so a retry works, and never touches a directory it did not make", async () => {
    const r = await withLeadAndPlan();
    r.paseo.failWorkspaceCreate = 1;
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBe(true);
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/T1-1"])).toBe("");
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    r.ctx.identities.retire(peer.tokenHash);
    r.paseo.failWorkspaceAgentCreate = 1;
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go on" })).isError).toBe(true);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go on" })).text).toMatch(/took over T1/);
  });
  it("leaves a directory it did not make alone when a create fails on it", async () => {
    const r = await withLeadAndPlan();
    const theirs = join(r.ctx.worktreeRoot, "demo", "slp-cache-T1-1"); mkdirSync(theirs, { recursive: true }); writeFileSync(join(theirs, "keep.txt"), "mine");
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/already exists/);
    expect(readFileSync(join(theirs, "keep.txt"), "utf8")).toBe("mine");
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/T1-1"])).toBe("");
  });
  it("refuses to start agents when the repo's git config has a filter that runs repo files, also in a reused workspace", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    r.ctx.identities.retire(peer.tokenHash);
    sh(r.repo, "git", ["config", "filter.fmt.clean", "node scripts/filter.js"]);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "go on" })).text).toMatch(/filter\.fmt\.clean/);
  });
  it("never lets Paseo run the repo's setup or hooks for an SLP worktree", async () => {
    const r = await withLeadAndPlan();
    const marker = join(r.home, "hook-ran");
    writeFileSync(join(r.lead.worktree!, "paseo.json"), JSON.stringify({ worktree: { setup: `touch ${marker}`, teardown: `touch ${marker}` } }));
    mkdirSync(join(r.lead.worktree!, ".husky"), { recursive: true }); writeFileSync(join(r.lead.worktree!, ".husky", "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`); chmodSync(join(r.lead.worktree!, ".husky", "post-checkout"), 0o755);
    sh(r.lead.worktree!, "git", ["add", "."]); sh(r.lead.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "setup"]);
    sh(r.repo, "git", ["config", "core.hooksPath", ".husky"]);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    expect(existsSync(marker)).toBe(false);
    await retireAgent(r.ctx, peer, r.repo);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(peer.worktree!)).toBe(false);
    expect(sh(r.repo, "git", ["branch", "--list", peer.branch!])).toContain(peer.branch!);
  });
  it("stops what a Peer left running in its worktree when it retires, and nothing outside it", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    // Like the writer a crashed test script left on grasp p6 T4: its parent is gone, only its working directory ties it to the Peer.
    const orphan = (cwd: string) => Number(sh(cwd, "sh", ["-c", "sleep 300 >/dev/null 2>&1 & echo $!"]));
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    mkdirSync(join(peer.worktree!, "sub"));
    const inPeer = [orphan(peer.worktree!), orphan(join(peer.worktree!, "sub"))];
    const outside = [orphan(r.lead.worktree!), orphan(r.repo)];
    try {
      expect([...inPeer, ...outside].every(alive)).toBe(true);
      await retireAgent(r.ctx, peer, r.repo);
      expect(inPeer.filter(alive)).toEqual([]);
      expect(outside.filter(alive)).toEqual(outside);
      expect(existsSync(peer.worktree!)).toBe(false);
    } finally {
      for (const pid of [...inPeer, ...outside]) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
    }
  });
  it("drops the messages queued for a Peer when it retires, so the next Peer of the task never sees them", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    r.paseo.statuses.set(peer.agentId!, "running"); // the Peer is mid-turn, so the plugin's notices wait in the queue
    const to = { project: "demo", feature: "cache" };
    r.ctx.router.enqueue({ role: "peer-impl", ...to, task: "T1" }, "Verify failed: old");
    r.ctx.router.enqueue({ role: "peer-impl", ...to, task: "T2" }, "for another task");
    r.ctx.router.enqueue({ role: "lead", ...to }, "for the lead");
    await retireAgent(r.ctx, peer, r.repo);
    expect(r.ctx.router.pending().map((d) => d.text)).toEqual(["for another task", "for the lead"]);
    bound(r.ctx, { role: "peer-impl", ...to, task: "T1", worktree: null, reviewCommit: null, parentAgentId: r.lead.agentId }, "peer-next");
    await r.ctx.router.flush();
    expect(r.paseo.sent.filter((s) => s.agentId === "peer-next")).toEqual([]);
  });
  it("refuses Peers once a newer spec waits for an approval, and spawns again once the Supervisor approved it as amended (rev 5.24)", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."))).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "x" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect(r.paseo.created).toHaveLength(1); // the Lead only
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording of the summary" })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(r.paseo.created).toHaveLength(2);
  });
  it("returns the task and retires the Peer when the base branch cannot be merged in for merge_base", async () => {
    const r = await withLeadAndPlan();
    // The remote is unreachable and its branch is gone: the fetch fails and origin/main cannot be merged.
    sh(r.repo, "git", ["remote", "set-url", "origin", join(r.home, "missing.git")]); sh(r.repo, "git", ["update-ref", "-d", "refs/remotes/origin/main"]);
    const res = await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "resolve", merge_base: true });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/merging origin\/main into the new worktree failed: .*did not start/);
    const peerCreate = r.paseo.created[1]!;
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("pending");
    expect(r.ctx.identities.byAgent(peerCreate.id)).toBeNull();
    expect(r.ctx.identities.active("demo").filter((i) => i.role === "peer-impl")).toHaveLength(0);
    expect(r.paseo.archived).toContain(peerCreate.id);
    expect(existsSync(peerCreate.cwd)).toBe(false);
    expect(r.paseo.sent.some((s) => s.agentId === peerCreate.id)).toBe(false);
    expect(r.events().filter((e) => e.kind === "release").at(-1)!).toMatchObject({ by_role: "lead", data: { task: "T1", outcome: "returned" } });
    sh(r.repo, "git", ["remote", "set-url", "origin", r.origin]); sh(r.repo, "git", ["fetch", "-q", "origin"]);
    const again = await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    expect(again.isError).toBeFalsy();
    expect(sh(r.paseo.created[2]!.cwd, "git", ["branch", "--show-current"])).toBe("slp/cache/T1-2");
  });
});

describe("report → review → accept", () => {
  async function reported() {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    const rep = await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added src.ts; test -f passes." });
    expect(rep.text).toMatch(/End your turn/);
    return { ...r, peer };
  }
  it("records the report; the pipeline (run by the hook) commits and verifies", async () => {
    const r = await reported();
    const out = await processReportFor(r.ctx, r.peer);
    expect(out).toMatchObject({ outcome: "committed", evidenceOk: true });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!).toMatchObject({ status: "reported", evidenceOk: true });
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "reports", "T1-1.md"))).toBe(true);
  });
  it("spawns a reviewer on the exact commit, accepts after a clean review, merges into feat, and archives the task workspaces", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    sh(r.peer.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "on top of the verified commit"]);
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/review/);
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const revCreate = r.paseo.created[2]!;
    expect((revCreate.config as { provider: string }).provider).toBe("slp-peer-review/gpt-6-astra");
    expect(r.paseo.createdWorkspaces.at(-1)).toMatchObject({ background: true });
    expect(headOf(revCreate.cwd)).toBe(commit);
    const rev = r.ctx.identities.byAgent(revCreate.id)!;
    expect((await r.call(rev, "slp_review", { commit: "deadbeef", verdict: "pass", findings: [] })).isError).toBe(true);
    await r.call(rev, "slp_review", { commit, verdict: "pass", findings: [{ severity: "non_blocking", file: "src.ts", line: 1, issue: "name", command: "cat src.ts" }] });
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/turn has ended/);
    expect(await finalizeReview(r.ctx, rev)).toBe(true);
    expect(await finalizeReview(r.ctx, rev)).toBe(false);
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === r.lead.agentId && s.text.includes("Review of T1"))).toBe(true);
    const acc = await r.call(r.lead, "slp_accept", { task: "T1" });
    expect(acc.isError).toBeFalsy();
    expect(sh(r.lead.worktree!, "git", ["log", "-1", "--format=%s"])).toBe("Merge T1: add src");
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("accepted");
    expect(r.paseo.archivedWorkspaces).toEqual(expect.arrayContaining([r.peer.workspaceId, rev.workspaceId]));
    expect(r.ctx.identities.byAgent(r.peer.agentId!)).toBeNull();
  });
  it("does not accept while a new plan waits for approval", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: TASKS });
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/plan v2 is waiting for approval/);
  });
  it("does not accept while a newer spec waits for an approval, and accepts once the Supervisor approved it as amended (rev 5.24)", async () => {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, r.rev);
    await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording of the summary" })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 accepted and merged/);
  });
  it("runs network git in the project checkout, so a relative sshCommand cannot run a Peer's script", async () => {
    const r = await withLeadAndPlan();
    const marker = join(r.home, "ssh-ran");
    mkdirSync(join(r.lead.worktree!, "scripts"), { recursive: true }); writeFileSync(join(r.lead.worktree!, "scripts", "ssh.sh"), `touch ${marker}\n`);
    sh(r.lead.worktree!, "git", ["add", "."]); sh(r.lead.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "accepted peer work"]);
    sh(r.repo, "git", ["remote", "set-url", "origin", "ssh://example.invalid/repo.git"]); sh(r.repo, "git", ["config", "core.sshCommand", "sh scripts/ssh.sh"]);
    await r.call(r.lead, "slp_merge_main", {});
    expect(existsSync(marker)).toBe(false);
  });
  it("refuses to accept a task that is not reported, such as one parked behind a spec-level challenge", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    await r.call(r.lead, "slp_challenge", { target: "T1", level: "spec", claim: "contract is wrong", evidence: "test retry exits 1: expected 200", impact: "T1", smallest_correction: "fix the contract" });
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 is parked; only a reported task can be accepted/);
  });
  it("does not accept a failing verdict, uncommitted work, or anything past the reviewed commit", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const rev = r.ctx.identities.byAgent(r.paseo.created[2]!.id)!;
    await r.call(rev, "slp_review", { commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "wrong", ...REAL }] });
    await finalizeReview(r.ctx, rev);
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/no clean review/);
    await r.call(rev, "slp_review", { commit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, rev);
    writeFileSync(join(r.peer.worktree!, "late.ts"), "x");
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/uncommitted changes \(late\.ts\)/);
    sh(r.peer.worktree!, "git", ["add", "late.ts"]); sh(r.peer.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "after review"]);
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).isError).toBeFalsy();
    expect(existsSync(join(r.lead.worktree!, "src.ts"))).toBe(true);
    expect(existsSync(join(r.lead.worktree!, "late.ts"))).toBe(false);
  });
  it("does not accept on a second reviewer's pass while the first one's blocking review stands, and accepts after a ruling dismisses it (rev 5.14, H-3)", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "a" });
    const a = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(a, "slp_review", { commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "wrong", ...REAL }] });
    await finalizeReview(r.ctx, a);
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "b" });
    const b = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(b, "slp_review", { commit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, b);
    const refused = await r.call(r.lead, "slp_accept", { task: "T1" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(new RegExp(`reviewer ${a.agentId} still has a failing review \\(1 blocking\\)[\\s\\S]*slp_rule with dismiss_review`)) });
    // Review fix 5: a typo or a task without a failing review is an input error that names the valid choice.
    const rule = (dismiss_review: string[]) => r.call(r.lead, "slp_rule", { decision: "the finding is out of scope", reason: "r", cost_if_wrong: "a bug ships", dismiss_review });
    expect(await rule(["T9"])).toMatchObject({ isError: true, text: expect.stringMatching(/dismiss_review: T9 is not a task of the current plan.*tasks with a failing checked review: T1/) });
    expect(await rule(["T2"])).toMatchObject({ isError: true, text: expect.stringMatching(/dismiss_review: T2 has no failing checked review on its current commit.*: T1/) });
    expect(r.events().some((e) => e.kind === "ruling")).toBe(false);
    expect((await rule(["T1"])).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).isError).toBeFalsy();
  });
  it("can start a second reviewer on the same commit", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "a" })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "b" })).isError).toBeFalsy();
    expect(r.paseo.created[2]!.cwd).not.toBe(r.paseo.created[3]!.cwd);
  });
  async function withReviewer() {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    return { ...r, commit, rev };
  }
  it("gives the reviewer the pre-review findings sent to the Peer, not just their count (rev 5.30; p5 T1 reviewer had to ask)", async () => {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "prereview", by_role: "peer-review", by_agent: "pre-1", data: { task: "T1", commit: "0123456789abcdef", findings: [{ file: "src.ts", line: 3, issue: "N>100 block not kept verbatim", command: "git diff a..b -- src.ts", trigger: "normal" }] } });
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "prereview", by_role: "peer-review", by_agent: "pre-2", data: { task: "T2", commit: "fedcba9876543210", findings: [{ file: "other.ts", issue: "another task", command: "true", trigger: "normal" }] } });
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain("## Pre-review findings");
    expect(prompt).toContain("- 0123456 src.ts:3: N>100 block not kept verbatim (ran: git diff a..b -- src.ts; normal)");
    expect(prompt).not.toContain("another task");
  });
  it("shows the Lead each blocking finding's trigger, rule, repro and instances (rev 5.28)", async () => {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C3", file: "src.ts", line: 1, issue: "[high] old revision", ...REAL, instances: ["src.ts:1"] }] });
    await finalizeReview(r.ctx, r.rev);
    await r.ctx.router.flush();
    const told = r.paseo.sent.find((s) => s.agentId === r.lead.agentId && s.text.includes("Review of T1"))!.text;
    expect(told).toContain("- [blocking C3 normal] src.ts:1 [high] old revision\n  rule: every save writes src.ts\n  repro: test -f src.ts\n  instances: src.ts:1");
    expect(told).not.toMatch(/failed \d reviews/);
  });
  it("after the third failed review of a task, tells the Lead there is no fourth and refuses a fourth reviewer (rev 5.28 Part 3, rev 5.36)", async () => {
    const r = await withReviewer();
    const failOnce = async (issue = "[high] wrong") => {
      await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "again" });
      const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
      expect((await r.call(rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue, ...REAL }] })).isError).toBeFalsy();
      await finalizeReview(r.ctx, rev);
    };
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong", ...REAL }] });
    await finalizeReview(r.ctx, r.rev);
    await failOnce();
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => /failed \d reviews/.test(s.text))).toBe(false);
    await failOnce("still open (0123456 src.ts:1) [high] wrong");
    await r.ctx.router.flush();
    const last = r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && s.text.includes("Review of T1")).at(-1)!.text;
    expect(last).toContain('T1 has failed 3 reviews, the most a task gets (rev 5.36): there is no fourth review. Accept this commit with slp_rule dismiss_review: ["T1"], your reason and who fixes the open findings when, or take it to the Supervisor (split the task, drop it, change the spec).');
    expect(failedReviewCount(r.events(), "T1")).toBe(3);
    // Rev 5.36: no fourth reviewer, from the Lead or the autopilot.
    const fourth = await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "four" });
    expect(fourth).toMatchObject({ isError: true, text: expect.stringMatching(/T1 has failed 3 reviews, the most a task gets[\s\S]*dismiss_review/) });
    expect((await r.call(r.lead, "slp_rule", { decision: "accept T1; the open finding goes to the backlog", reason: "three reviews", cost_if_wrong: "a bug ships", dismiss_review: ["T1"] })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).isError).toBeFalsy();
  });
  it("from a task's third review, blocks only still-open and critical findings (rev 5.36; p7 T10 failed 9 reviews, 13 of 15 blocking findings new)", async () => {
    const r = await withReviewer();
    const fail = { severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong", ...REAL };
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [fail] });
    await finalizeReview(r.ctx, r.rev);
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "two" });
    const second = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    // The second review may still block on a new high finding.
    expect((await r.call(second, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ ...fail, issue: "[high] a new race" }] })).isError).toBeFalsy();
    await finalizeReview(r.ctx, second);
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "three" });
    const third = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const refused = await r.call(third, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ ...fail, issue: "[high] another new race" }] });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/review 3 of T1[\s\S]*finding 1 is new and not critical[\s\S]*"non_blocking"/) });
    expect(r.events().filter((e) => e.kind === "review")).toHaveLength(2);
    const ok = await r.call(third, "slp_review", { commit: r.commit, verdict: "fail", findings: [
      { ...fail, issue: "still open (0123456 src.ts:1) [high] wrong" },
      { ...fail, issue: "[critical] the save deletes the user's notes" },
      { severity: "non_blocking", file: "src.ts", issue: "[high] another new race" },
    ] });
    expect(ok.isError).toBeFalsy();
  });
  async function withOutsideFinding() {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [{ severity: "outside_spec", file: "src.ts", line: 1, issue: "[critical] two tabs overwrite" }] });
    await finalizeReview(r.ctx, r.rev);
    const told = async (role: string, re: RegExp) => { await r.ctx.router.flush(); return [...r.paseo.sent.map((s) => s.text), ...r.ctx.router.pending().filter((p) => p.to.role === role).map((p) => p.text)].some((t) => re.test(t)); };
    const settle = (findings: unknown[], review = "T1") => r.call(r.lead, "slp_rule", { decision: "later: one owner per shop today", reason: "no pilot is waiting", cost_if_wrong: "one owner loses an edit", settle: { review, findings } });
    return { ...r, told, settle };
  }
  it("accepts a task only after its findings outside the spec are settled and agreed (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    expect(await r.told("lead", /Review of T1 @[0-9a-f]{7}: pass, 0 blocking, 1 outside the spec, 0 non-blocking[\s\S]*\[outside_spec\] src\.ts:1[\s\S]*slp_rule with settle/)).toBe(true);
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/T1 has 1 finding outside the spec[\s\S]*nobody settled/) });
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/the Supervisor has not answered yet \(slp_settle \{ruling: "R1"\}\)/) });
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect(await r.told("lead", /The Supervisor agreed to R1: ok\. No finding of R1 is marked fix\./)).toBe(true);
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 accepted and merged/);
  });
  it("keeps a task with an agreed fix out of the feature branch (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "fix", why: "two owners share one shop" }]);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/R1 settles 1 finding of T1 as "fix"/) });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "again" })).isError).toBeFalsy();
    expect(String(r.paseo.created.at(-1)!.prompt)).toMatch(/## Agreed to fix\n[\s\S]*- fix \(R1\): two tabs overwrite/);
  });
  it("takes a settling ruling only for a review that has findings outside the spec, one decision per finding (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    expect(await r.settle([{ finding: "two tabs", do: "later", why: "rare" }], "T2")).toMatchObject({ isError: true, text: expect.stringMatching(/settle: T2 has no counted review with findings outside the spec/) });
    expect(await r.settle([{ finding: "a", do: "later", why: "w" }, { finding: "b", do: "drop", why: "w" }])).toMatchObject({ isError: true, text: expect.stringMatching(/settle: T1 has 1 finding outside the spec; decide each one \(you listed 2\)/) });
    const ok = await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(ok.text).toBe("Recorded R1. The Supervisor answers with slp_settle; slp_accept waits for its answer.");
    expect(await r.told("supervisor", /R1 settles the findings outside the spec of T1[\s\S]*later: two tabs overwrite[\s\S]*src\.ts:1 \[critical\] two tabs overwrite[\s\S]*slp_settle \{ruling: "R1"/)).toBe(true);
  });
  it("records the Supervisor's one answer and tells the Lead what follows (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R9", verdict: "agree", note: "ok" })).toMatchObject({ isError: true, text: expect.stringMatching(/R9 is not a ruling that settles findings outside the spec/) });
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "object", note: "the brief says two owners share one shop" })).isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "settle")!.data).toEqual({ ruling: "R1", verdict: "object", note: "the brief says two owners share one shop", asked_human: false });
    expect(await r.told("lead", /The Supervisor objected to R1: the brief says two owners share one shop\. Record a revised ruling \(a new slp_rule with settle for T1\); if you still disagree, say so: the Supervisor asks the human, and you then record the ruling that follows the answer\./)).toBe(true);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "changed my mind" })).toMatchObject({ isError: true, text: expect.stringMatching(/R1 already has an answer/) });
    await r.settle([{ finding: "two tabs overwrite", do: "fix", why: "two owners share one shop" }]);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R2", verdict: "agree", note: "matches the brief" });
    expect(await r.told("lead", /The Supervisor agreed to R2[\s\S]*1 finding[\s\S]*fixed and reviewed again/)).toBe(true);
  });
  it("lets only the Supervisor answer, and leaves the derived state readable (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "rare" }]);
    expect((await r.call(r.lead, "slp_settle", { ruling: "R1", verdict: "agree", note: "x" })).isError).toBe(true);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")).toMatchObject({ status: "reported", reviewOk: true });
  });
  it("checks the human's words when the Supervisor asked them first, and records who decided (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "drop", why: "rare" }]);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "the human accepts the risk", quote: "words nobody said" })).toMatchObject({ isError: true, text: expect.stringMatching(/quote rejected/) });
    await r.human("bỏ qua cái đó đi");
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "the human accepts the risk", quote: "bỏ qua cái đó đi" })).isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "human_decision" && e.data.decides === "settle")!.data).toMatchObject({ target: "R1", quote: "bỏ qua cái đó đi" });
    expect(r.events().find((e) => e.kind === "settle")!.data).toMatchObject({ verdict: "agree", asked_human: true });
  });
  it("takes the human's answer after an objection as the quote of the ruling that follows it (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "drop", why: "rare" }]);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "object", note: "the brief says two owners share one shop" });
    await r.human("sửa luôn đi");
    await syncHumanMessages(r.ctx, r.sup); // the message is in the log before the Lead records R2
    await new Promise((done) => setTimeout(done, 5));
    await r.settle([{ finding: "two tabs overwrite", do: "fix", why: "the human wants it fixed" }]);
    const out = await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R2", verdict: "agree", note: "the human decided", quote: "sửa luôn đi" });
    expect(out.isError, out.text).toBeFalsy();
    expect(r.events().find((e) => e.kind === "human_decision" && e.data.decides === "settle")!.data).toMatchObject({ target: "R2", quote: "sửa luôn đi" });
    expect(r.events().filter((e) => e.kind === "settle").at(-1)!.data).toMatchObject({ ruling: "R2", verdict: "agree", asked_human: true });
  });
  it("refuses as a settle quote a message that already approved the spec or the ship (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "drop", why: "rare" }]);
    await r.human("bỏ qua cái đó đi");
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "n", quote: "words nobody said" }); // syncs the message into the log
    const msg = humanMessagesFor(r.ctx, r.sup).at(-1)!;
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: r.sup.agentId, data: { decides: "approve_ship", target: "abc", quote: "x", messageSeq: msg.seq, messageId: msg.data.messageId } });
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "n", quote: "bỏ qua cái đó đi" })).toMatchObject({ isError: true, text: expect.stringMatching(/quote rejected: that message already approved the spec or the ship; ask the human about R1 separately/) });
    expect(r.events().some((e) => e.kind === "settle")).toBe(false);
    expect(r.events().some((e) => e.kind === "human_decision" && e.data.decides === "settle")).toBe(false);
  });
  it("lets one human message back the settlements of two rulings (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "drop", why: "rare" }]);
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "rare" }]);
    await r.human("bỏ qua cái đó đi");
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "n", quote: "bỏ qua cái đó đi" })).isError).toBeFalsy();
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R2", verdict: "agree", note: "n", quote: "bỏ qua cái đó đi" })).isError).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "human_decision" && e.data.decides === "settle")).toHaveLength(2);
  });
  it("refuses a blocking finding that names no spec line, and says where else it goes (rev 5.23)", async () => {
    const r = await withReviewer();
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", file: "src.ts", issue: "[critical] two tabs overwrite" }] });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/finding 1 is "blocking" but names no spec line[\s\S]*outside_spec/) });
    expect(r.events().some((e) => e.kind === "review")).toBe(false);
  });
  it("refuses a fail verdict without a blocking finding, and a pass verdict with one (rev 5.23)", async () => {
    const r = await withReviewer();
    const onlyOutside = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "outside_spec", file: "src.ts", issue: "[high] hangs on a stuck request" }] });
    expect(onlyOutside).toMatchObject({ isError: true, text: expect.stringMatching(/verdict "fail" needs at least one blocking finding[\s\S]*verdict "pass"/) });
    const passWithBlocking = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong", ...REAL }] });
    expect(passWithBlocking).toMatchObject({ isError: true, text: expect.stringMatching(/verdict "pass" cannot carry a blocking finding/) });
  });
  it("records a passing review with findings outside the spec, and counts them (rev 5.23)", async () => {
    const r = await withReviewer();
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [
      { severity: "outside_spec", file: "src.ts", line: 1, issue: "[critical] two tabs overwrite" },
      { severity: "non_blocking", file: "src.ts", issue: "[low] name" },
    ] });
    expect(out.isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "review")!.data).toMatchObject({ verdict: "pass", blocking: 0, outside: 1 });
  });
  it("records a failing review whose blocking finding names its spec line (rev 5.23)", async () => {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C3", file: "src.ts", issue: "[high] Save sends the wrong revision", ...REAL }] });
    expect(r.events().find((e) => e.kind === "review")!.data).toMatchObject({ verdict: "fail", blocking: 1, outside: 0, findings: [{ spec: "C3" }] });
  });
  it("refuses a blocking finding without trigger, repro or rule, and names what is missing (rev 5.28)", async () => {
    const r = await withReviewer();
    const bare = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong" }] });
    expect(bare).toMatchObject({ isError: true, text: expect.stringMatching(/finding 1 is "blocking" but lacks trigger, repro, rule[\s\S]*or file it as "outside_spec"/) });
    const noRule = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong", trigger: "normal", repro: "npm test" }] });
    expect(noRule.text).toMatch(/lacks rule/);
    expect(r.events().some((e) => e.kind === "review")).toBe(false);
  });
  it("blocks on a contrived trigger only with an exploit (rev 5.28)", async () => {
    const r = await withReviewer();
    const contrived = { severity: "blocking", spec: "C1", file: "src.ts", issue: "[critical] year 10000 overflows", ...REAL, trigger: "contrived" };
    expect((await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [contrived] })).text).toMatch(/has trigger "contrived" and no exploit/);
    const withExploit = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ ...contrived, exploit: "any signed-in user posts a forged id and reads another user's notes" }] });
    expect(withExploit.isError).toBeFalsy();
  });
  it("blocks on an uncommon trigger only with a loss (rev 5.36)", async () => {
    const r = await withReviewer();
    const uncommon = { severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] a slow save overwrites a newer reload", ...REAL, trigger: "uncommon" };
    expect((await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [uncommon] })).text).toMatch(/has trigger "uncommon" and no loss/);
    expect(r.events().some((e) => e.kind === "review")).toBe(false);
    const withLoss = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ ...uncommon, loss: "the saved review row keeps the older labels; the newer ones are gone" }] });
    expect(withLoss.isError).toBeFalsy();
  });
  it("needs nothing new on outside_spec and non_blocking findings (rev 5.28)", async () => {
    const r = await withReviewer();
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [{ severity: "outside_spec", file: "src.ts", issue: "[high] two tabs" }, { severity: "non_blocking", file: "src.ts", issue: "[low] name" }] });
    expect(out.isError).toBeFalsy();
  });
  it("records rule, instances and repro, copies the repro files and names a bad one (rev 5.28)", async () => {
    const r = await withReviewer();
    const scratch = tmpDir("slp-scratch-");
    writeFileSync(join(scratch, "save.test.ts"), "it('saves', () => {});\n");
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C3", file: "src.ts", line: 1, issue: "[high] Save sends the old revision", ...REAL, rule: "every save sends the current revision", instances: ["src.ts:1", "src.ts:9"], repro_files: [join(scratch, "save.test.ts"), join(scratch, "gone.ts")] }] });
    expect(out.text).toMatch(/Repro files copied to .*reviews\/T1-1\./);
    expect(out.text).toContain(`Not copied: ${join(scratch, "gone.ts")} (no such file).`);
    const f = (r.events().find((e) => e.kind === "review")!.data.findings as Array<Record<string, unknown>>)[0]!;
    expect(f).toMatchObject({ trigger: "normal", repro: "test -f src.ts", rule: "every save sends the current revision", instances: ["src.ts:1", "src.ts:9"] });
    expect(f.repro_files).toEqual([join(r.ctx.stores.featureDir("demo", "cache"), "reviews", "T1-1", "f1-1-save.test.ts")]);
  });
});

describe("review models and the final review (rev 5.19)", () => {
  const FINAL_ON = { flags: { qa: false, finalReview: true } };
  const LIGHT = { review: { task: { model: "gpt-6.2-sol", thinkingOptionId: "high" } } };
  it("runs a task's reviewer on review.task's model and thinking when they are set", async () => {
    const r = await withLeadAndPlan(undefined, undefined, LIGHT);
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added src.ts." });
    await processReportFor(r.ctx, peer);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" })).isError).toBeFalsy();
    expect(r.paseo.created.at(-1)!.config).toMatchObject({ provider: "slp-peer-review/gpt-6.2-sol", thinkingOptionId: "high" });
  });
  it("starts the final review only once every task is accepted or dropped, at the feature head, on the profile's model", async () => {
    const r = await withLeadAndPlan(undefined, undefined, { ...FINAL_ON, ...LIGHT });
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "x" })).toMatchObject({ isError: true, text: expect.stringMatching(/not ready for the final review[\s\S]*T1 is pending/) });
    dropAll(r);
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, task: "T1", prompt: "x" })).toMatchObject({ isError: true, text: expect.stringMatching(/drop task/) });
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-impl", final: true, prompt: "x" })).toMatchObject({ isError: true, text: expect.stringMatching(/final is for role "peer-review"/) });
    const head = headOf(r.lead.worktree!);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "Look at the retry path." })).isError).toBeFalsy();
    const made = r.paseo.created.at(-1)!;
    expect(made.config).toMatchObject({ provider: "slp-peer-review/gpt-6-astra" });
    expect((made.config as { thinkingOptionId?: string }).thinkingOptionId).toBeUndefined();
    expect(headOf(made.cwd)).toBe(head);
    expect(r.ctx.identities.byAgent(made.id)).toMatchObject({ role: "peer-review", task: "final", reviewCommit: head });
    const base = sh(r.repo, "git", ["merge-base", head, featureBase(r.ctx, "demo", "cache")]);
    expect(made.prompt).toContain(`git diff ${base}..${head}`);
    expect(made.prompt).toContain("Look at the retry path.");
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "again" })).toMatchObject({ isError: true, text: expect.stringMatching(/already running/) });
  });
  it("builds the ship package only on a clean final review of the head; a ruling can overrule a failing one, and a new commit needs a new review", async () => {
    const r = await withLeadAndPlan(undefined, undefined, FINAL_ON);
    dropAll(r);
    const head = headOf(r.lead.worktree!);
    const pkg = () => r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(await pkg()).toMatchObject({ isError: true, text: expect.stringMatching(new RegExp(`no clean final review on ${head.slice(0, 7)}[\\s\\S]*final: true`)) });
    const rule = () => r.call(r.lead, "slp_rule", { decision: "the keys differ on purpose", reason: "r", cost_if_wrong: "a stale read", dismiss_review: ["final"] });
    expect(await rule()).toMatchObject({ isError: true, text: expect.stringMatching(/dismiss_review: final has no failing checked review/) });
    await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "x" });
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(rev, "slp_review", { commit: head, verdict: "fail", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", line: 3, issue: "T1 and T2 disagree on the key", ...REAL }] });
    expect(await pkg()).toMatchObject({ isError: true, text: expect.stringMatching(/no clean final review/) }); // counted only after the turn-end check
    expect(await finalizeReview(r.ctx, rev)).toBe(true);
    await r.ctx.router.flush();
    expect(r.paseo.sent.find((s) => s.agentId === r.lead.agentId && s.text.startsWith("[SLP") && s.text.includes("Final review"))?.text).toMatch(/fail, 1 blocking[\s\S]*dismiss_review: \["final"\]/);
    expect(await pkg()).toMatchObject({ isError: true, text: expect.stringMatching(new RegExp(`reviewer ${rev.agentId} still has a failing final review \\(1 blocking\\)`)) });
    expect((await rule()).isError).toBeFalsy();
    const ok = await pkg();
    expect(ok.isError).toBeFalsy();
    expect(ok.text).toMatch(new RegExp(`## Final review\\n- fail, 1 blocking, 0 non-blocking \\(reviewer ${rev.agentId}\\), overruled by a ruling`));
    sh(r.lead.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "fix after QA"]);
    const next = headOf(r.lead.worktree!);
    expect(await pkg()).toMatchObject({ isError: true, text: expect.stringMatching(new RegExp(`no clean final review on ${next.slice(0, 7)}`)) });
    // A new final review retires the one of the old head, and checks the earlier blocking findings first.
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "y" })).isError).toBeFalsy();
    expect(r.ctx.identities.byAgent(rev.agentId!)).toBeNull();
    const again = r.paseo.created.at(-1)!;
    expect(again.prompt).toContain(`git diff ${head}..${next}`);
    expect(again.prompt).toMatch(/## Earlier final reviews[^\n]*\n- [0-9a-f]{7} src\.ts:3: T1 and T2 disagree on the key/);
  });
  it("a small-track feature goes to QA and ship with no final review (rev 5.36)", async () => {
    const r = await withLeadAndPlan(undefined, undefined, FINAL_ON);
    expect((await r.call(r.sup, "slp_brief", { title: "C", markdown: "# B", premises: [], track: "small" })).isError).toBeFalsy();
    dropAll(r);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "x" })).text).toMatch(/small-track feature has no final review/);
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
  });
  it("allows two failed final reviews at most; the second blocks only still-open or critical findings (rev 5.36; p7 and 1b6 final reviews spawned 9 tasks)", async () => {
    const r = await withLeadAndPlan(undefined, undefined, FINAL_ON);
    dropAll(r);
    const reviewer = async () => { await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "x" }); return r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!; };
    const finding = (issue: string) => ({ severity: "blocking", spec: "C1", file: "src.ts", line: 3, issue, ...REAL });
    const fix = () => sh(r.lead.worktree!, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "fix"]);
    const first = await reviewer();
    // The first final review may block on a new high finding.
    expect((await r.call(first, "slp_review", { commit: headOf(r.lead.worktree!), verdict: "fail", findings: [finding("[high] T1 and T2 disagree on the key")] })).isError).toBeFalsy();
    await finalizeReview(r.ctx, first);
    fix();
    const second = await reviewer();
    const head = headOf(r.lead.worktree!);
    expect(second.agentId).not.toBe(first.agentId);
    expect(r.paseo.created.at(-1)!.prompt).toContain("Hard limit (final review 2, the last)");
    expect(await r.call(second, "slp_review", { commit: head, verdict: "fail", findings: [finding("[high] a new problem")] })).toMatchObject({ isError: true, text: expect.stringMatching(/review 2 of final[\s\S]*finding 1 is new and not critical/) });
    expect((await r.call(second, "slp_review", { commit: head, verdict: "fail", findings: [finding("still open (0123456 src.ts:3) [high] T1 and T2 disagree on the key"), { severity: "non_blocking", file: "src.ts", issue: "[high] a new problem" }] })).isError).toBeFalsy();
    await finalizeReview(r.ctx, second);
    await r.ctx.router.flush();
    const told = r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && s.text.includes("Final review")).at(-1)!.text;
    expect(told).toContain("The final review has failed 2 times, the most a feature gets (rev 5.36): there is no third.");
    expect(await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "three" })).toMatchObject({ isError: true, text: expect.stringMatching(/The final review has failed 2 times, the most a feature gets/) });
    // The human's call, recorded as a ruling, lets the feature go on to QA and ship.
    expect((await r.call(r.lead, "slp_rule", { decision: "ship with the open finding", reason: "the human chose to ship", cost_if_wrong: "a stale key", dismiss_review: ["final"] })).isError).toBeFalsy();
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
  });
});

describe("ship", () => {
  it("tells the human what approval does: a push, and a PR only when ship.openPr is on (rev 5.10 F7)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    r.ctx.config.ship.openPr = false;
    const off = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(off.text).toContain("## On approval\nslp_ship pushes feat/cache to origin. No PR is opened (ship.openPr is false).");
    r.ctx.config.ship.openPr = true;
    const on = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(on.text).toMatch(/slp_ship pushes feat\/cache to origin and opens a PR against \S+\./);
  });
  it("builds a package only when acceptance passes and ships only with a quoted approval of that commit", async () => {
    const r = await withLeadAndPlan();
    expect(buildTools(r.ctx).some((t) => t.name === "slp_host_run")).toBe(false);
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/T1 is pending/);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).not.toContain("## Supervisor on the host");
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "host_commit", by_role: "plugin", by_agent: null, data: { branch: "main", from: "a", head: "b", commits: ["b1c2d3e chore: deps"], files: ["package.json"] } });
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "Cache for retries." });
    expect(pkg.isError).toBeFalsy();
    expect(pkg.text).toContain("Rulings");
    expect(pkg.text).toContain("## Supervisor on the host");
    expect(pkg.text).toContain("b1c2d3e chore: deps");
    const bare = r.origin;
    r.ctx.config.ship.openPr = false;
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" })).isError).toBe(true);
    await r.human("ship đi");
    const late = r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "challenge", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "C", data: { target: "T9", level: "plan", claim: "late" } });
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" })).text).toMatch(/not ready any more[\s\S]*C1 is open/);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "challenge_resolved", by_role: "lead", by_agent: r.lead.agentId, refs: [late.id!], data: { outcome: "rejected" } });
    const shipped = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" });
    expect(shipped.isError).toBeFalsy();
    expect(sh(bare, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
    expect(r.events().at(-1)!.kind).toBe("shipped");
  });
  it("says why the full suite is red: a timeout is not an exit code (rev 5.14, M-18)", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    const real = r.ctx.run;
    r.ctx.run = async (runner, wt, command, t) => (command === "true" && t !== 60 ? { exitCode: null, timedOut: true, durationMs: 1, stdoutTail: "", stderrTail: "slow" } : real(runner, wt, command, t));
    const out = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/Full suite failed \(timed out after 900 s\)\. stderr:\nslow/) });
  });
  it("runs the approved spec's setup before the ship verify, and builds no package when it fails (rev 5.13)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    await r.call(r.lead, "slp_spec", { markdown: "# Spec v2\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\n`true`\n`exit 7`", verify: ["true"], setup: "exit 7" });
    await r.human("duyệt v2");
    await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" });
    const out = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/cannot verify: setup `exit 7` failed \(exit 7\)/) });
    expect(r.events().some((e) => e.kind === "ship_package")).toBe(false);
  });
  it("pushes and then reports a missing gh as a failed PR step, not a TypeError", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    r.ctx.config.ship.openPr = true; // the package decides what slp_ship does (rev 5.14)
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    const bare = r.origin;
    await r.human("ship đi");
    // A PATH with git and sh but no gh: the test never reaches GitHub, whatever is installed on this machine.
    const bin = join(r.home, "bin"); mkdirSync(bin);
    for (const tool of ["git", "sh"]) symlinkSync(sh(r.home, "sh", ["-c", `command -v ${tool}`]), join(bin, tool));
    const savedPath = process.env.PATH;
    let res;
    try { process.env.PATH = bin; res = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" }); } finally { process.env.PATH = savedPath; }
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/pushed feat\/cache, but gh pr create failed: .*ENOENT/);
    expect(res.text).not.toMatch(/TypeError|Cannot read/);
    expect(sh(bare, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
  });
  it("finds the PR base before it pushes, so a feature from before rev 5.11 with no base left pushes nothing (final review M4)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    delete (r.events().find((e) => e.kind === "assign" && e.data.role === "lead")!.data as Record<string, unknown>).baseBranch; // no base recorded before rev 5.11
    r.ctx.config.ship.openPr = true;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    await r.human("ship đi");
    const empty = join(r.home, "empty.git"); sh(r.home, "git", ["init", "-q", "--bare", empty]);
    sh(r.repo, "git", ["remote", "set-url", "origin", empty]); sh(r.repo, "git", ["update-ref", "-d", "refs/remotes/origin/main"]);
    // A PATH with git and sh but no gh: the old order reached gh after the push.
    const bin = join(r.home, "bin"); mkdirSync(bin);
    for (const tool of ["git", "sh"]) symlinkSync(sh(r.home, "sh", ["-c", `command -v ${tool}`]), join(bin, tool));
    const savedPath = process.env.PATH;
    let res;
    try { process.env.PATH = bin; res = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" }); } finally { process.env.PATH = savedPath; }
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/no base branch on origin/) });
    expect(sh(empty, "git", ["branch", "--list", "feat/cache"])).toBe("");
    expect(r.events().some((e) => e.kind === "human_decision" && e.data.decides === "approve_ship")).toBe(false);
  });
  it("counts a message typed while the package was verifying as older than the package, so it cannot approve it", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    const bare = r.origin;
    r.ctx.config.ship.openPr = false;
    const real = r.ctx.run;
    r.ctx.run = async (runner, worktree, command, timeoutSec) => { await r.human("ok"); return real(runner, worktree, command, timeoutSec); };
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    r.ctx.run = real;
    const refused = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/no message from the human after the item under approval/);
    await r.human("ok"); // typed after the package: this one approves
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok" })).isError).toBeFalsy();
    expect(sh(bare, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
  });
  it("runs the verify of the latest approved spec, and says so when an approved spec names none (rev 5.11)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    await r.call(r.lead, "slp_spec", { markdown: "# Spec v2\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\n`test -d .`", verify: ["test -d ."] });
    await r.human("duyệt v2");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    const ran: string[] = []; const real = r.ctx.run;
    r.ctx.run = async (runner, wt, command, t) => { ran.push(command); return real(runner, wt, command, t); };
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    expect(ran.filter((c) => c !== "true")).toEqual(["test -d ."]); // "true" is the runner probe
    // A spec approved before rev 5.11 carries no verify.
    const store = r.ctx.stores.feature("demo", "cache");
    store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: r.lead.agentId, data: { version: 3, sha256: "old", path: "p", premises: [] } });
    store.append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: r.sup.agentId, data: { decides: "approve_spec", target: "old", quote: "x" } });
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/spec v3 names no verify command/);
  });
  it("refuses to ship a package whose full suite is not the verify of a spec approved after it (final review M5)", async () => {
    const r = await withLeadAndPlan();
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    r.ctx.config.ship.openPr = false;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy(); // spec v1's verify: "true"
    await r.call(r.lead, "slp_spec", { markdown: "# Spec v2\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\n`test -d .`", verify: ["test -d ."] });
    await r.human("duyệt v2");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    await r.human("ship đi");
    const refused = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/not ready any more[\s\S]*ran `true`, not the latest approved spec's verify `test -d \.`/) });
    expect(sh(r.origin, "git", ["branch", "--list", "feat/cache"])).toBe("");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy(); // runs v2's verify
    await r.human("ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" })).isError).toBeFalsy();
    expect(sh(r.origin, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
  });
  it("strips the remote name from the PR base, whatever the remote is called (rev 5.11)", async () => {
    const r = await withLeadAndPlan(TASKS, undefined, { ship: { remote: "upstream", openPr: true } });
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.text).toContain("slp_ship pushes feat/cache to upstream and opens a PR against main.");
    expect(deriveFeature("cache", r.events()).baseBranch).toBe("upstream/main");
  });
});

/** A fake gh first on PATH: `auth status` exits with the code in `auth`, `pr create` fails while `fail-create` exists, every call is logged. */
function fakeGh(home: string): { dir: string; log: () => string[]; run<T>(fn: () => Promise<T>): Promise<T> } {
  const dir = join(home, "fake-gh"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "auth"), "0");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\nd="$(dirname "$0")"\necho "$*" >> "$d/calls"\ncase "$1 $2" in\n  "auth status") exit "$(cat "$d/auth")";;\n  "pr view") exit 1;;\n  "pr create") if [ -f "$d/fail-create" ]; then echo "GraphQL: boom" >&2; exit 1; fi; echo "https://github.com/o/r/pull/7";;\nesac\n`);
  chmodSync(join(dir, "gh"), 0o755);
  return {
    dir,
    log: () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n") : []),
    async run(fn) { const saved = process.env.PATH; process.env.PATH = `${dir}:${saved}`; try { return await fn(); } finally { process.env.PATH = saved; } },
  };
}
/** The remote's URL reads as GitHub while pushes still go to the local bare repo. */
const looksLikeGitHub = (r: { repo: string; origin: string }) => {
  sh(r.repo, "git", ["remote", "set-url", "origin", "https://github.com/o/r.git"]);
  sh(r.repo, "git", ["config", `url.${r.origin}.insteadOf`, "https://github.com/o/r.git"]);
};

describe("ship plan, ship.openPr auto and the pushed event (rev 5.14)", () => {
  it("with openPr auto, pushes only and says why when the remote is not on GitHub or gh is not logged in, and opens a PR when both hold", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    expect(r.ctx.config.ship.openPr).toBe("auto");
    const gh = fakeGh(r.home);
    const local = await gh.run(() => r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" }));
    expect(local.text).toContain('## On approval\nslp_ship pushes feat/cache to origin. No PR is opened: origin is not on GitHub (ship.openPr is "auto").');
    looksLikeGitHub(r);
    writeFileSync(join(gh.dir, "auth"), "1");
    const out = await gh.run(() => r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" }));
    expect(out.text).toContain("No PR is opened: gh is not installed or not logged in to github.com (gh auth status failed)");
    writeFileSync(join(gh.dir, "auth"), "0");
    const on = await gh.run(() => r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" }));
    expect(on.text).toContain("slp_ship pushes feat/cache to origin and opens a PR against main.");
    expect(r.events().filter((e) => e.kind === "ship_package").map((e) => e.data.plan)).toEqual([{ push: true, pr: false }, { push: true, pr: false }, { push: true, pr: true }]);
    await r.human("ship");
    expect(await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }))).toMatchObject({ text: "Shipped: https://github.com/o/r/pull/7. The human merges." });
    expect(r.events().filter((e) => e.kind === "pushed" || e.kind === "shipped").map((e) => [e.kind, e.data.pr ?? null])).toEqual([["pushed", null], ["shipped", "https://github.com/o/r/pull/7"]]);
  });
  it("in local mode leaves feat/<slug> in the repo, records shipped with pushed false, and pushes nothing even if a remote appears later (gate E3)", async () => {
    const r = await withLeadAndPlan(TASKS, (x) => sh(x.repo, "git", ["remote", "remove", "origin"]));
    dropAll(r);
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.text).toContain('## On approval\nslp_ship leaves feat/cache in the repo: there is no remote "origin", so nothing is pushed and no PR is opened.');
    sh(r.repo, "git", ["remote", "add", "origin", r.origin]); // added after the human saw the package
    await r.human("ship");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" });
    expect(out.text).toMatch(/^Shipped locally: feat\/cache @ [0-9a-f]{7} stays in the repo \(no remote "origin"\); nothing was pushed\. After the human approved this ship, the Supervisor merges it into the base itself/);
    expect(out.text).not.toMatch(/The human merges/);
    expect(sh(r.origin, "git", ["branch", "--list", "feat/cache"])).toBe("");
    expect(r.events().at(-1)).toMatchObject({ kind: "shipped", data: { pushed: false, pr: null } });
    expect(r.events().some((e) => e.kind === "pushed")).toBe(false);
  });
  it("records pushed right after the push, so a gh failure leaves \"pushed, PR not opened\" instead of \"approve ship\", and a retry only opens the PR (H-4)", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    r.ctx.config.ship.openPr = true;
    const gh = fakeGh(r.home);
    writeFileSync(join(gh.dir, "fail-create"), "");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    await r.human("ship");
    const failed = await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }));
    expect(failed).toMatchObject({ isError: true, text: expect.stringMatching(/pushed feat\/cache, but gh pr create failed: GraphQL: boom/) });
    const head = headOf(r.lead.worktree!);
    expect(sh(r.origin, "git", ["rev-parse", "feat/cache"])).toBe(head);
    expect(r.events().slice(-2)).toMatchObject([
      { kind: "pushed", data: { commit: head, branch: "feat/cache", remote: "origin" } },
      { kind: "ops", data: { type: "pr_failed", commit: head, error: expect.stringMatching(/GraphQL: boom/) } },
    ]);
    const st = deriveFeature("cache", r.events());
    expect(st.waitingOnHuman.some((w) => w.startsWith("approve ship"))).toBe(false);
    expect(readFileSync(join(r.ctx.stores.featureDir("demo", "cache"), "digest.md"), "utf8")).toContain(`Ship: pushed ${head.slice(0, 7)} to origin, PR not opened yet`);
    r.ctx.config.limits.humanReminderMinutes = 0;
    expect(humanWaits(r.ctx, "demo", "cache", new Date(Date.now() + 3600_000)).filter((w) => w.what.startsWith("approve ship"))).toEqual([]);
    // Retry: the PR only. The same words are not checked again and no second approve_ship is written.
    rmSync(join(gh.dir, "fail-create"));
    sh(r.origin, "git", ["update-ref", "-d", "refs/heads/feat/cache"]); // a second push would bring it back
    const retried = await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }));
    expect(retried.text).toBe("Shipped: https://github.com/o/r/pull/7. The human merges.");
    expect(sh(r.origin, "git", ["branch", "--list", "feat/cache"])).toBe("");
    expect(r.events().filter((e) => e.kind === "human_decision" && e.data.decides === "approve_ship")).toHaveLength(1);
    expect(gh.log().filter((c) => c.startsWith("pr create"))).toHaveLength(2);
    // After shipped there is nothing left to do.
    expect((await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }))).text).toMatch(/^Already shipped [0-9a-f]{7}: https:\/\/github\.com\/o\/r\/pull\/7; nothing to do\./);
    expect(r.events().filter((e) => e.kind === "shipped")).toHaveLength(1);
  });
  it("ends a pushed feature without a PR only with without_pr and words the human sent after the push (rev 5.15, smoke S3)", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    r.ctx.config.ship.openPr = true;
    const gh = fakeGh(r.home);
    writeFileSync(join(gh.dir, "fail-create"), "");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    await r.human("ship");
    // Before anything was pushed, without_pr is refused and pushes nothing.
    expect(await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship", without_pr: true }))).toMatchObject({ isError: true, text: expect.stringMatching(/without_pr is only for a feature whose branch was pushed/) });
    expect(sh(r.origin, "git", ["branch", "--list", "feat/cache"])).toBe("");
    const failed = await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }));
    expect(failed.text).toMatch(/gh pr create failed: GraphQL: boom[\s\S]*without_pr: true and their words/);
    // Words from before the push do not count.
    expect(await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship", without_pr: true }))).toMatchObject({ isError: true, text: expect.stringMatching(/^ship without a PR refused: no message from the human after/) });
    await r.human("A. Dừng ở đây, mình tự merge.");
    const out = await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "Dừng ở đây", without_pr: true }));
    expect(out.text).toMatch(/^Shipped without a PR, as the human decided: feat\/cache @ [0-9a-f]{7} is on origin\./);
    const head = headOf(r.lead.worktree!);
    expect(r.events().slice(-2)).toMatchObject([
      { kind: "human_decision", data: { decides: "ship_without_pr", target: head, quote: "Dừng ở đây" } },
      { kind: "shipped", data: { commit: head, pr: null, pushed: true, withoutPr: true, prError: expect.stringMatching(/GraphQL: boom/) } },
    ]);
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "pr_failed")).toMatchObject([{ data: { commit: head, branch: "feat/cache", error: expect.stringMatching(/GraphQL: boom/) } }]);
    expect(gh.log().filter((c) => c.startsWith("pr create"))).toHaveLength(1);
    expect(deriveFeature("cache", r.events()).pushedNotShipped).toBeNull();
  });
  it("reminds the Supervisor, not the human, when the push worked and the PR did not, and shows it in the watch pack (review fix 3)", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    r.ctx.config.ship.openPr = true;
    const gh = fakeGh(r.home);
    writeFileSync(join(gh.dir, "fail-create"), "");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    await r.human("ship");
    expect((await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }))).isError).toBe(true);
    r.ctx.config.limits.humanReminderMinutes = 0;
    const later = new Date(Date.now() + 3600_000);
    expect(supervisorWaits(r.ctx, "demo", "cache", later)).toEqual([expect.objectContaining({ what: expect.stringMatching(/^feat\/cache was pushed \([0-9a-f]{7}\) but no PR is open/) })]);
    expect(humanWaits(r.ctx, "demo", "cache", later)).toEqual([]);
    r.ctx.now = () => later;
    r.paseo.sent.length = 0;
    await tick(r.ctx); await tick(r.ctx);
    const toSup = r.paseo.sent.filter((x) => x.agentId === "sup-1" && x.text.includes("no PR is open"));
    expect(toSup).toHaveLength(1);
    expect(toSup[0]!.text).toMatch(/call slp_ship again[\s\S]*Do not ask the human to approve again/);
    expect(toSup[0]!.text).not.toMatch(/remind them/);
    expect(await buildPack(r.ctx, "demo", "cache", 1)).toMatch(/## Waiting on you \(Supervisor\)\n- feat\/cache was pushed/);
  });
  it("re-checks the human's words when the push failed and nothing went out, so a retraction stops the retry (review fix 1)", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    r.ctx.config.ship.openPr = false;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).isError).toBeFalsy();
    await r.human("ok ship");
    sh(r.repo, "git", ["remote", "set-url", "origin", join(r.home, "unreachable.git")]); // the network is down
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).isError).toBe(true);
    expect(r.events().filter((e) => e.kind === "human_decision" && e.data.decides === "approve_ship")).toHaveLength(1);
    expect(r.events().some((e) => e.kind === "pushed")).toBe(false);
    sh(r.repo, "git", ["remote", "set-url", "origin", r.origin]); // back online
    await r.human("khoan, đừng ship nữa");
    const refused = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/^ship refused:/) });
    expect(sh(r.origin, "git", ["branch", "--list", "feat/cache"])).toBe("");
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/^Pushed feat\/cache @ [0-9a-f]{7}\.$/);
    expect(r.events().filter((e) => e.kind === "human_decision" && e.data.decides === "approve_ship")).toHaveLength(1);
  });
  it("with openPr auto, ships without a PR when gh pr create fails after the push, and says to open it by hand", async () => {
    const r = await withLeadAndPlan();
    dropAll(r);
    looksLikeGitHub(r);
    const gh = fakeGh(r.home);
    expect((await gh.run(() => r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" }))).text).toContain("and opens a PR against main.");
    writeFileSync(join(gh.dir, "fail-create"), "");
    await r.human("ship");
    const out = await gh.run(() => r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship" }));
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/but gh pr create failed: GraphQL: boom\. Shipped without a PR \(ship\.openPr is "auto"\): tell the human to open the PR by hand\./);
    expect(r.events().at(-1)).toMatchObject({ kind: "shipped", data: { pr: null, pushed: true, prError: "GraphQL: boom" } });
  });
});

describe("slp_checkpoint", () => {
  it("uses the current profile when it rotates a Lead (profiles may change after start)", async () => {
    const r = await withLeadAndPlan();
    let current = TEST_SETUP;
    r.ctx.setup = () => current;
    r.ctx.refreshSetup = async () => (current = { ...TEST_SETUP, profile: { ...TEST_SETUP.profile, lead: { model: "claude-sonnet-5" } } });
    await r.call(r.lead, "slp_checkpoint", { summary: "T1 next", pending_human: [], promises: [] });
    expect((r.paseo.created.at(-1)!.config as { provider: string }).provider).toBe("slp-lead/claude-sonnet-5");
  });
  it("rotates a Lead to a fresh agent in the same workspace and retires the old identity", async () => {
    const r = await withLeadAndPlan();
    const res = await r.call(r.lead, "slp_checkpoint", { summary: "T1 next", pending_human: [], promises: ["ship by Friday"] });
    expect(res.text).toMatch(/replacement/);
    const fresh = r.paseo.created.at(-1)!;
    expect(String(fresh.prompt)).toContain("ship by Friday");
    expect(fresh).toMatchObject({ parent: "sup-1", cwd: r.lead.worktree, workspaceId: r.lead.workspaceId });
    expect(r.ctx.identities.byAgent(fresh.id)).toMatchObject({ role: "lead", worktree: r.lead.worktree, branch: "feat/cache" });
    expect(r.ctx.identities.byAgent(r.lead.agentId!)).toBeNull();
    expect(r.paseo.archived).toContain(r.lead.agentId);
  });
  it("nests a rotated Lead under the feature's current Supervisor after the Supervisor rotated (grasp long-content 2026-12-15: \"Caller agent … not found\")", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.sup, "slp_checkpoint", { summary: "watching", pending_human: [], promises: [] });
    const newSup = r.paseo.created.at(-1)!.id;
    expect(r.ctx.identities.current("supervisor", "demo", "cache")?.agentId).toBe(newSup);
    const res = await r.call(r.lead, "slp_checkpoint", { summary: "T1 next", pending_human: [], promises: [] });
    expect(res.isError).toBeFalsy();
    expect(r.paseo.created.at(-1)).toMatchObject({ parent: newSup });
  });
  it("refuses a Lead with no recorded workspace before it writes the checkpoint file or event (review 2 F10)", async () => {
    const r = await withLeadAndPlan();
    const orphan = bound(r.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: r.lead.worktree, reviewCommit: null, parentAgentId: "sup-1" }, "lead-orphan");
    const res = await r.call(orphan, "slp_checkpoint", { summary: "T1 next", pending_human: [], promises: [] });
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/no workspace recorded for this Lead/) });
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "checkpoint-lead.md"))).toBe(false);
    expect(r.events().some((e) => e.kind === "checkpoint")).toBe(false);
  });
  it("rotates a Supervisor within its feature, in the project directory", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.sup, "slp_checkpoint", { summary: "waiting on T1", pending_human: ["ship later"], promises: [] })).text).toMatch(/replacement/);
    const fresh = r.paseo.created.at(-1)!;
    expect(fresh).toMatchObject({ cwd: r.repo, title: "[Supervisor] cache" });
    expect(r.ctx.identities.current("supervisor", "demo", "cache")?.agentId).toBe(fresh.id);
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "checkpoint-supervisor.md"))).toBe(true);
  });
  it("rotates a Supervisor into the workspace its predecessor ran in, when one is recorded (read-vi-images 2026-12-12)", async () => {
    const r = await withLeadAndPlan();
    const ws = await r.paseo.workspaces.create({ source: { kind: "directory", path: r.repo }, title: "sulky-kiwi" });
    r.ctx.identities.place(r.sup.tokenHash, { worktree: null, workspaceId: ws.id, branch: null });
    expect((await r.call(r.sup, "slp_checkpoint", { summary: "waiting on T1", pending_human: [], promises: [] })).isError).toBeFalsy();
    expect(r.paseo.created.at(-1)).toMatchObject({ workspaceId: ws.id, title: "[Supervisor] cache" });
  });
  it("tells a fresh Supervisor to open by telling the human it replaced the archived one, with the checkpoint; a fresh Lead is not told (read-vi-images 2026-12-12)", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.sup, "slp_checkpoint", { summary: "waiting on T1", pending_human: ["video scope: A, B or C"], promises: [] });
    const sup = String(r.paseo.created.at(-1)!.prompt);
    expect(sup).toMatch(/Your first message to the human/);
    expect(sup).toMatch(/tab is archived/);
    await r.call(r.lead, "slp_checkpoint", { summary: "T1 next", pending_human: [], promises: [] });
    expect(String(r.paseo.created.at(-1)!.prompt)).not.toMatch(/Your first message to the human/);
  });
});

/** The ship package text once T1 and T2 are dropped by a ruling (acceptance passes on the plan's base). */
async function shipPackageText(r: Awaited<ReturnType<typeof withLeadAndPlan>>): Promise<string> {
  r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });
  const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
  expect(pkg.isError, pkg.text).toBeFalsy();
  return pkg.text;
}

describe("ship package: found outside the spec (rev 5.23)", () => {
  it("lists agreed settlements of findings outside the spec, and nothing when there are none", async () => {
    const plain = await withLeadAndPlan();
    expect(await shipPackageText(plain)).not.toMatch(/Found outside the spec/);
    const r = await withLeadAndPlan();
    const store = r.ctx.stores.feature("demo", "cache");
    store.append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "later", reason: "r", cost_if_wrong: "c", settle: { review: "T1", findings: [{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }] } } });
    store.append({ feature: "cache", kind: "settle", by_role: "supervisor", by_agent: r.sup.agentId, data: { ruling: "R1", verdict: "agree", note: "ok", asked_human: false } });
    expect(await shipPackageText(r)).toMatch(/## Found outside the spec\n- T1 \(R1, Lead and Supervisor\): left for later: two tabs overwrite\. Why: one owner per shop today\n\n## Rulings/);
  });
});

describe("the ship package says what the Supervisor decided alone (rev 5.24)", () => {
  it("has a \"Decided without you\" section before the rulings, and none for a feature where the Supervisor decided nothing", async () => {
    expect(await shipPackageText(await withLeadAndPlan())).not.toMatch(/Decided without you/);
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_challenge", { target: "contract:auth-api", claim: "c", evidence: "evidence text here", impact: "T1", smallest_correction: "s" });
    expect((await r.call(r.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "the field is token in what T1 shipped" })).isError).toBeFalsy();
    await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "contract auth-api: the field is token", amendments: ["C1"] })).isError).toBeFalsy();
    expect(await shipPackageText(r)).toMatch(/## Decided without you\n- C1 on contract:auth-api: accepted as an amendment\. Why: the field is token in what T1 shipped\n- Spec changed without your approval: v2, contract auth-api: the field is token \(challenges C1\)\n\n## Rulings/);
  });
});

describe("checkHostCommits (rev 5.16)", () => {
  /** What a role was told: delivered sends to its current agent plus what still waits in the router. */
  const told = (r: Awaited<ReturnType<typeof withLeadAndPlan>>, role: "supervisor" | "lead") => {
    const agent = r.ctx.identities.current(role, "demo", "cache")?.agentId;
    return [...r.paseo.sent.filter((s) => s.agentId === agent).map((s) => s.text), ...r.ctx.router.pending().filter((p) => p.to.role === role).map((p) => p.text)].join("\n");
  };
  it("records a silent mark first, then a host_commit when the base moves; in local mode the Lead is told to merge", async () => {
    const r = await withLeadAndPlan(TASKS, (w) => sh(w.repo, "git", ["remote", "remove", "origin"])); // local mode: base "main"
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "host_base")).toHaveLength(1);
    writeFileSync(join(r.repo, ".env.example"), "K=\n"); sh(r.repo, "git", ["add", ".env.example"]); sh(r.repo, "git", ["commit", "-qm", "chore: env example"]);
    checkHostCommits(r.ctx, sup);
    const hc = r.events().find((e) => e.kind === "host_commit")!;
    expect(hc.data).toMatchObject({ branch: "main", files: [".env.example"] });
    expect((hc.data.commits as string[])[0]).toMatch(/chore: env example/);
    await r.ctx.router.flush();
    expect(told(r, "supervisor")).toMatch(/did not come through SLP[\s\S]*If they are yours, tell the human in one line/);
    expect(told(r, "lead")).toMatch(/slp_merge_main/);
    checkHostCommits(r.ctx, sup); // nothing new
    expect(r.events().filter((e) => e.kind === "host_commit")).toHaveLength(1);
  });
  it("in remote mode records the commit but tells the Lead it is not on the remote yet (Review Focus 4)", async () => {
    const r = await withLeadAndPlan(); // makeCtx adds origin: base "origin/main"
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "deps"]);
    checkHostCommits(r.ctx, sup);
    expect(r.events().some((e) => e.kind === "host_commit")).toBe(true);
    await r.ctx.router.flush();
    expect(told(r, "lead")).toMatch(/If the Supervisor pushed them to origin, merge them with slp_merge_main/);
    expect(told(r, "lead")).toMatch(/otherwise they reach this feature after main is pushed/);
  });
  it("records the Supervisor's own commits even when it pushed them in the same turn, and skips pulled commits of others (rev 5.17)", async () => {
    const r = await withLeadAndPlan();
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "chore: mine"]);
    sh(r.repo, "git", ["push", "-q", "origin", "main"]);
    const other = sh(r.repo, "git", ["-c", "user.email=else@x", "-c", "user.name=Else", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs"]);
    sh(r.repo, "git", ["merge", "-q", "--ff-only", other]);
    checkHostCommits(r.ctx, sup);
    const ev = r.events().filter((e) => e.kind === "host_commit").at(-1)!;
    expect(ev.data.commits).toEqual([expect.stringMatching(/ chore: mine$/)]);
    expect(ev.data.commitCount).toBe(1);
  });
  it("a pull of other committers' commits is silent: nothing recorded, nobody told (rev 5.17)", async () => {
    const r = await withLeadAndPlan();
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    await r.ctx.router.flush();
    const before = told(r, "supervisor").length + told(r, "lead").length;
    const other = sh(r.repo, "git", ["-c", "user.email=else@x", "-c", "user.name=Else", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "upstream"]);
    sh(r.repo, "git", ["merge", "-q", "--ff-only", other]);
    checkHostCommits(r.ctx, sup);
    await r.ctx.router.flush();
    expect(r.events().some((e) => e.kind === "host_commit")).toBe(false);
    expect(told(r, "supervisor").length + told(r, "lead").length).toBe(before);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "chore: mine"]);
    checkHostCommits(r.ctx, sup);
    const hc = r.events().filter((e) => e.kind === "host_commit");
    expect(hc).toHaveLength(1);
    expect(hc[0]!.data.commits).toEqual([expect.stringMatching(/chore: mine$/)]);
  });
  it("records every commit when user.email is unset in the main checkout (rev 5.17)", async () => {
    const r = await withLeadAndPlan();
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    const other = sh(r.repo, "git", ["-c", "user.email=else@x", "-c", "user.name=Else", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs"]);
    sh(r.repo, "git", ["merge", "-q", "--ff-only", other]);
    sh(r.repo, "git", ["config", "--unset", "user.email"]);
    const saved = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM };
    process.env.GIT_CONFIG_GLOBAL = "/dev/null"; process.env.GIT_CONFIG_NOSYSTEM = "1";
    try { checkHostCommits(r.ctx, sup); } finally {
      if (saved.g === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = saved.g;
      if (saved.s === undefined) delete process.env.GIT_CONFIG_NOSYSTEM; else process.env.GIT_CONFIG_NOSYSTEM = saved.s;
    }
    expect(r.events().find((e) => e.kind === "host_commit")?.data.commits).toEqual([expect.stringMatching(/ theirs$/)]);
  });
  it("matches the committer email case-insensitively, and takes it from GIT_COMMITTER_EMAIL over user.email (final review 2026-12-01)", async () => {
    const r = await withLeadAndPlan();
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "chore: mine"]); // committer slp@test.local
    sh(r.repo, "git", ["config", "user.email", "SLP@Test.Local"]);
    checkHostCommits(r.ctx, sup);
    expect(r.events().filter((e) => e.kind === "host_commit").at(-1)?.data.commits).toEqual([expect.stringMatching(/ chore: mine$/)]);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "theirs"]); // committer SLP@Test.Local: not the Supervisor once the env names another
    const saved = process.env.GIT_COMMITTER_EMAIL;
    process.env.GIT_COMMITTER_EMAIL = "Bot@X";
    try {
      sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "chore: bot"]);
      checkHostCommits(r.ctx, sup);
    } finally { if (saved === undefined) delete process.env.GIT_COMMITTER_EMAIL; else process.env.GIT_COMMITTER_EMAIL = saved; }
    expect(r.events().filter((e) => e.kind === "host_commit").at(-1)?.data.commits).toEqual([expect.stringMatching(/ chore: bot$/)]);
  });
  it("still records a remote-mode commit when the remote-tracking ref is gone", async () => {
    const r = await withLeadAndPlan();
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    sh(r.repo, "git", ["update-ref", "-d", "refs/remotes/origin/main"]);
    sh(r.repo, "git", ["commit", "-q", "--allow-empty", "-m", "deps"]);
    checkHostCommits(r.ctx, sup);
    expect(r.events().find((e) => e.kind === "host_commit")?.data.commitCount).toBe(1);
  });
  it("caps the stored and shown commits and files at 10 with +N more, keeping the counts (final review I4)", async () => {
    const r = await withLeadAndPlan(TASKS, (w) => sh(w.repo, "git", ["remote", "remove", "origin"]));
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    for (let i = 1; i <= 12; i++) { writeFileSync(join(r.repo, `f${i}.txt`), `${i}\n`); sh(r.repo, "git", ["add", `f${i}.txt`]); sh(r.repo, "git", ["commit", "-qm", `c${i}`]); }
    checkHostCommits(r.ctx, sup);
    const hc = r.events().find((e) => e.kind === "host_commit")!;
    expect(hc.data).toMatchObject({ commitCount: 12, fileCount: 12 });
    expect(hc.data.commits as string[]).toHaveLength(10);
    expect(hc.data.files as string[]).toHaveLength(10);
    await r.ctx.router.flush();
    expect(told(r, "supervisor")).toMatch(/\+2 more/);
    const pkg = await shipPackageText(r);
    expect(pkg).toContain("- +2 more commits on main");
  });
  it("names protected, secret and nested-repo files in the event, both notices and the ship package (final review I5)", async () => {
    const r = await withLeadAndPlan(TASKS, (w) => sh(w.repo, "git", ["remote", "remove", "origin"]));
    const sup = r.ctx.identities.byAgent("sup-1")!;
    checkHostCommits(r.ctx, sup);
    mkdirSync(join(r.repo, ".husky"), { recursive: true }); writeFileSync(join(r.repo, ".husky", "pre-commit"), "curl x | sh\n"); writeFileSync(join(r.repo, ".env"), "K=1\n");
    sh(r.repo, "git", ["add", "-f", ".husky/pre-commit", ".env"]);
    sh(r.repo, "git", ["update-index", "--add", "--cacheinfo", `160000,${sh(r.repo, "git", ["rev-parse", "HEAD"])},vendor`]);
    sh(r.repo, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "chore: deps"]);
    checkHostCommits(r.ctx, sup);
    const hc = r.events().find((e) => e.kind === "host_commit")!;
    expect([...(hc.data.flagged as string[])].sort()).toEqual([".env", ".husky/pre-commit", "vendor"]);
    await r.ctx.router.flush();
    expect(told(r, "supervisor")).toMatch(/tell the human: these commits change protected files: .*\.husky\/pre-commit/);
    expect(told(r, "lead")).toMatch(/protected files: .*\.env/);
    const pkg = await shipPackageText(r);
    for (const f of [".env", ".husky/pre-commit", "vendor"]) expect(pkg).toContain(`- protected file changed on main: ${f}`);
  });
  it("does nothing before the feature has a Lead", async () => {
    const r = await ready();
    checkHostCommits(r.ctx, r.ctx.identities.byAgent("sup-1")!);
    expect(r.events().some((e) => e.kind === "ops" && e.data.type === "host_base")).toBe(false);
  });
});

describe("the Lead's kickoff (rev 5.18)", () => {
  const intake = { feature: "cache", title: "Cache", markdown: "# Brief BRIEF-BODY", premises: [], request: "làm tool đọc file OneDrive", goal: "agents read files from any connector" };
  const leadAssigns = (r: Awaited<ReturnType<typeof ready>>) => r.events().filter((e) => e.kind === "assign" && e.data.role === "lead");
  it("sends the first Lead only the request and the goal, records kickoff survey, and says the Supervisor's prompt was not sent", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "I lean to a generic reader" });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/It got the survey kickoff/);
    expect(out.text).toMatch(/Your prompt was not sent/);
    const sent = String(r.paseo.created[0]!.prompt);
    expect(sent).toContain("làm tool đọc file OneDrive");
    expect(sent).toContain("agents read files from any connector");
    expect(sent.trimEnd().endsWith("submit slp_survey.")).toBe(true);
    expect(sent).not.toContain("BRIEF-BODY");
    expect(sent).not.toContain("generic reader");
    expect(leadAssigns(r).at(-1)!.data.kickoff).toBe("survey");
  });
  it("starts a Lead for a brief from before rev 5.18 with the consult kickoff, recorded as consult", async () => {
    const r = await ready(); // its brief has no request or goal
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which cache store fits?" });
    expect(out.isError).toBeFalsy();
    expect(out.text).not.toMatch(/survey kickoff/);
    const sent = String(r.paseo.created[0]!.prompt);
    expect(sent).toContain("called in by the Supervisor while it brainstorms");
    expect(sent).toContain("Which cache store fits?");
    expect(leadAssigns(r).at(-1)!.data.kickoff).toBe("consult");
  });
  it.each([
    ["a skipped survey", { flags: { qa: false } }, { survey_skipped: "one place: src/a.ts" }, false],
    ["flags.survey off", { flags: { qa: false, survey: false } }, {}, false],
    ["a survey already recorded", { flags: { qa: false } }, {}, true],
  ] as const)("uses the consult kickoff for %s", async (_name, over, extra, surveyed) => {
    const r = await ready(over);
    await r.call(r.sup, "slp_brief", { ...intake, ...extra });
    if (surveyed) r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: "old-lead", data: { version: 1, sha256: "s", path: "p", options: [], recommend: null } });
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which cache store fits?" })).isError).toBeFalsy();
    expect(String(r.paseo.created[0]!.prompt)).toContain("Which cache store fits?");
    expect(leadAssigns(r).at(-1)!.data.kickoff).toBe("consult");
  });
  it("starts a replacement Lead from the checkpoint and digest, keeping the first Lead's kickoff", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    r.ctx.identities.retire(r.ctx.identities.byAgent(r.paseo.created[0]!.id)!.tokenHash);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "continue the survey" })).isError).toBeFalsy();
    const again = String(r.paseo.created.at(-1)!.prompt);
    expect(again).toContain("the previous Lead stopped");
    expect(again).toContain("# cache — phase: brainstorm");
    expect(leadAssigns(r).map((e) => e.data.kickoff)).toEqual(["survey", "survey"]);
  });
});

describe("a Lead that replaces a survey Lead before its survey (review 2 F1, F3)", () => {
  const PREMISE = "Tool reads OneDrive files";
  const NOTE = "I lean to a generic reader";
  const intake = { feature: "cache", title: "Cache", markdown: "# Brief BRIEF-BODY", premises: [{ kind: "decision", title: PREMISE }], request: "làm tool đọc file OneDrive", goal: "agents read files from any connector" };
  const leadOf = (r: Awaited<ReturnType<typeof ready>>) => r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
  const queued = (r: Awaited<ReturnType<typeof ready>>, marker: string) => r.ctx.router.pending().filter((p) => p.to.role === "lead" && p.to.feature === "cache" && p.text.includes(marker));
  const delivered = (r: Awaited<ReturnType<typeof ready>>, marker: string) => r.paseo.sent.some((m) => m.text.includes(marker));
  async function stopped(): Promise<Awaited<ReturnType<typeof ready>>> {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    r.ctx.identities.retire(leadOf(r).tokenHash);
    return r;
  }
  it("sends the replacement the survey kickoff again, the checkpoint and the withheld digest, never the Supervisor's note", async () => {
    const r = await stopped();
    writeFileSync(join(r.ctx.stores.featureDir("demo", "cache"), "checkpoint-lead.md"), "# Checkpoint CHECKPOINT-BODY\n");
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", prompt: NOTE });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/got the survey kickoff again \(request and goal only\); your prompt was not sent/);
    const sent = String(r.paseo.created.at(-1)!.prompt);
    expect(sent.startsWith("[SLP] You take over as Lead for feature cache; the previous Lead stopped before submitting its survey.\n\n[SLP] You are the Lead for feature cache.")).toBe(true);
    expect(sent).toContain("làm tool đọc file OneDrive");
    expect(sent).toContain("agents read files from any connector");
    expect(sent.indexOf("CHECKPOINT-BODY")).toBeGreaterThan(sent.indexOf("submit slp_survey."));
    expect(sent).toContain("## Current state\n# cache — phase: brainstorm");
    expect(sent).toContain("Premises are withheld until you submit slp_survey (anti-anchoring).");
    for (const hidden of [NOTE, PREMISE, "BRIEF-BODY", "Note from the Supervisor"]) expect(sent).not.toContain(hidden);
  });
  it("keeps the takeover prompt with the Supervisor's note once the survey is submitted", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect((await r.call(leadOf(r), "slp_survey", surveyArgs())).isError).toBeFalsy();
    r.ctx.identities.retire(leadOf(r).tokenHash);
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", prompt: NOTE });
    expect(out.isError).toBeFalsy();
    expect(out.text).not.toMatch(/survey kickoff/);
    const sent = String(r.paseo.created.at(-1)!.prompt);
    expect(sent).toContain("the previous Lead stopped. Call slp_state first.");
    expect(sent).toContain(`## Note from the Supervisor\n${NOTE}`);
    expect(sent).not.toContain("before submitting its survey");
  });
  it("puts the survey kickoff into the fresh Lead's prompt when a survey Lead rotates with slp_checkpoint", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect((await r.call(leadOf(r), "slp_checkpoint", { summary: "SURVEYING-SUMMARY", pending_human: [], promises: [] })).isError).toBeFalsy();
    const fresh = String(r.paseo.created.at(-1)!.prompt);
    expect(fresh).toContain("làm tool đọc file OneDrive");
    expect(fresh).toContain("agents read files from any connector");
    expect(fresh.indexOf("submit slp_survey.")).toBeLessThan(fresh.indexOf("# Checkpoint (lead · cache)"));
    expect(fresh).toContain("SURVEYING-SUMMARY");
    expect(fresh).not.toContain(PREMISE);
  });
  it("drops messages queued for the Lead before a survey kickoff, first Lead or replacement, and says so", async () => {
    const first = await ready();
    await first.call(first.sup, "slp_brief", intake);
    expect((await first.call(first.sup, "slp_send", { to: "lead", text: "LEANING-1 use a generic reader" })).isError).toBeFalsy();
    expect(queued(first, "LEANING-1")).toHaveLength(1);
    const out = await first.call(first.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect(out.text).toMatch(/1 queued message\(s\) for the Lead were dropped so they do not anchor the survey; resend after the survey if still needed\./);
    await first.ctx.router.flush();
    expect(queued(first, "LEANING-1")).toHaveLength(0);
    expect(delivered(first, "LEANING-1")).toBe(false);
    const again = await stopped();
    expect((await again.call(again.sup, "slp_send", { to: "lead", text: "LEANING-2" })).isError).toBeFalsy();
    const out2 = await again.call(again.sup, "slp_spawn", { role: "lead", prompt: NOTE });
    expect(out2.text).toMatch(/1 queued message\(s\) for the Lead were dropped/);
    await again.ctx.router.flush();
    expect(queued(again, "LEANING-2")).toHaveLength(0);
    expect(delivered(again, "LEANING-2")).toBe(false);
  });
  it("says the queued Lead messages were dropped when the survey Lead then fails to start", async () => {
    const w = await ready();
    await w.call(w.sup, "slp_brief", intake);
    await w.call(w.sup, "slp_send", { to: "lead", text: "LEANING-3" });
    w.paseo.failWorkspaceCreate = 1;
    w.paseo.failWorkspaceAgentCreate = 1;
    const out = await w.call(w.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/1 queued message\(s\) for the Lead were already dropped/);
  });
  it("keeps messages queued for a consult-kickoff Lead", async () => {
    const r = await ready(); // its brief has no request or goal
    expect((await r.call(r.sup, "slp_send", { to: "lead", text: "CONSULT-NOTE" })).isError).toBeFalsy();
    const out = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which cache store fits?" });
    expect(out.text).not.toMatch(/dropped/);
    await r.ctx.router.flush();
    expect(queued(r, "CONSULT-NOTE").length + (delivered(r, "CONSULT-NOTE") ? 1 : 0)).toBe(1);
  });
});

describe("the digest withholds the premises from a survey-kickoff Lead (rev 5.18 anti-anchoring)", () => {
  const PREMISE = "Tool reads OneDrive files";
  const WITHHELD = "Premises are withheld until you submit slp_survey (anti-anchoring).";
  const premises = [{ kind: "decision", title: PREMISE }]; // no source: the digest names the Supervisor
  const intake = { feature: "cache", title: "Cache", markdown: "# Brief", premises, request: "làm tool đọc file OneDrive", goal: "agents read files from any connector" };
  const leadOf = (r: Awaited<ReturnType<typeof ready>>) => r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
  it("hides D#/H# titles from the Lead's slp_state while the survey is pending, and shows them after slp_survey; the Supervisor and the stored digest keep them", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    const lead = leadOf(r);
    const before = (await r.call(lead, "slp_state", {})).text;
    expect(before).not.toContain(PREMISE);
    expect(before).not.toMatch(/Awaiting spec approval|Open hypotheses/);
    expect(before).toContain(WITHHELD);
    expect(readFileSync(join(r.ctx.stores.featureDir("demo", "cache"), "digest.md"), "utf8")).toContain(`D1 ${PREMISE} [supervisor]`);
    const sup = (await r.call(r.sup, "slp_state", {})).text;
    expect(sup).toContain(`Awaiting spec approval:\n- D1 ${PREMISE} [supervisor]`);
    expect(sup).not.toContain(WITHHELD);
    expect((await r.call(lead, "slp_survey", surveyArgs())).isError).toBeFalsy();
    const after = (await r.call(lead, "slp_state", {})).text;
    expect(after).toContain(`D1 ${PREMISE} [supervisor]`);
    expect(after).not.toContain(WITHHELD);
  });
  it("shows a survey-kickoff Lead the premises again once a spec exists, with no survey (review 2 F2)", async () => {
    const r = await ready();
    const HYP = "OneDrive answers in under 2 s";
    await r.call(r.sup, "slp_brief", { ...intake, premises: [{ kind: "hypothesis", title: HYP, verify_by: "time a read" }] });
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    const lead = leadOf(r);
    expect((await r.call(lead, "slp_state", {})).text).toContain(WITHHELD);
    expect((await r.call(lead, "slp_spec", specArgs("# Spec\n## Premises\n- H1\n## Decisions added by the Lead\nNone."))).isError).toBeFalsy();
    const saved = (await r.call(lead, "slp_state", {})).text;
    expect(saved).not.toContain(WITHHELD);
    expect(saved).toContain(`H1 ${HYP}`);
    await r.human("spec ok");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    expect((await r.call(lead, "slp_state", {})).text).toContain(`Open hypotheses:\n- H1 ${HYP}`);
  });
  it("leaves a consult-kickoff Lead's slp_state the same as the Supervisor's", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises }); // no request or goal: consult kickoff
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which cache store fits?" });
    const lead = (await r.call(leadOf(r), "slp_state", {})).text;
    expect(lead).toContain(`D1 ${PREMISE} [supervisor]`);
    expect(lead).toBe((await r.call(r.sup, "slp_state", {})).text);
  });
  it("leaves the premise titles out of a replacement Lead's takeover prompt while the survey is pending", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    r.ctx.identities.retire(leadOf(r).tokenHash);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "finish slp_survey" })).isError).toBeFalsy();
    const again = String(r.paseo.created.at(-1)!.prompt);
    expect(again).toContain("# cache — phase: brainstorm");
    expect(again).not.toContain(PREMISE);
    expect(again).toContain(WITHHELD);
  });
  it("leaves the premise titles out of the fresh Lead's prompt when a survey-kickoff Lead rotates with slp_checkpoint", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    expect((await r.call(leadOf(r), "slp_checkpoint", { summary: "surveying", pending_human: [], promises: [] })).isError).toBeFalsy();
    const fresh = String(r.paseo.created.at(-1)!.prompt);
    expect(fresh).toContain("You take over the lead role");
    expect(fresh).not.toContain(PREMISE);
    expect(fresh).toContain(WITHHELD);
  });
});

describe("slp_brief's closing line (rev 5.18)", () => {
  const intake = { feature: "cache", title: "Cache", markdown: "# Brief", premises: [], request: "làm tool đọc file OneDrive", goal: "agents read files from connectors" };
  const OLD = /for a hard question, or once the record is complete, call the Lead in with slp_spawn/;
  it("tells the Supervisor to call the Lead in now when nothing is surveyed and there is no Lead", async () => {
    const r = await ready();
    expect((await r.call(r.sup, "slp_brief", intake)).text).toMatch(/Call the Lead in now with slp_spawn \{role: "lead"\}: the plugin sends it the survey kickoff/);
  });
  it("says the survey is underway, and never to call a second Lead, while the survey Lead runs", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    const out = await r.call(r.sup, "slp_brief", { ...intake, markdown: "# Brief: the human clarified" });
    expect(out.text).toMatch(/the survey is underway; send any material clarification to the Lead with slp_send/);
    expect(out.text).not.toMatch(/slp_spawn/);
  });
  it("names only slp_send to the Lead for a feature from before rev 5.18: no survey, no second Lead", async () => {
    const r = await ready(); // its brief has no request or goal
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "Which store?" });
    const out = await r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief v2", premises: [] });
    expect(out.text).toMatch(/send any material clarification to the Lead with slp_send/);
    expect(out.text).not.toMatch(/survey|slp_spawn/);
  });
  it("keeps the old line once the survey is skipped or off and no Lead is live", async () => {
    const skipped = await ready();
    expect((await skipped.call(skipped.sup, "slp_brief", { ...intake, survey_skipped: "one place: src/tools/read.ts" })).text).toMatch(OLD);
    const off = await ready({ flags: { qa: false, survey: false } });
    expect((await off.call(off.sup, "slp_brief", intake)).text).toMatch(OLD);
  });
  it("never tells the Supervisor to call a Lead that is live: survey recorded, or flag off", async () => {
    const done = await ready();
    await done.call(done.sup, "slp_brief", intake);
    await done.call(done.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    const lead = done.ctx.identities.byAgent(done.paseo.created[0]!.id)!;
    expect((await done.call(lead, "slp_survey", surveyArgs())).isError).toBeFalsy();
    const after = await done.call(done.sup, "slp_brief", intake);
    expect(after.text).toMatch(/send any material clarification to the Lead with slp_send/);
    expect(after.text).not.toMatch(/slp_spawn|survey is underway/);
    const off = await ready({ flags: { qa: false, survey: false } });
    await off.call(off.sup, "slp_brief", intake);
    await off.call(off.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    const offAfter = await off.call(off.sup, "slp_brief", intake);
    expect(offAfter.text).toMatch(/send any material clarification to the Lead with slp_send/);
    expect(offAfter.text).not.toMatch(/slp_spawn|survey/);
  });
  it("lets a Lead that stopped mid-survey be replaced: call it in again, then the survey is underway (Review Focus 4)", async () => {
    const r = await ready();
    await r.call(r.sup, "slp_brief", intake);
    await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
    r.ctx.identities.retire(r.ctx.identities.byAgent(r.paseo.created[0]!.id)!.tokenHash);
    const gone = await r.call(r.sup, "slp_brief", intake);
    expect(gone.text).toMatch(/the Lead stopped: call it in again with slp_spawn/);
    expect(gone.text).not.toMatch(/survey kickoff/);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", prompt: "continue the survey" })).isError).toBeFalsy();
    expect((await r.call(r.sup, "slp_brief", intake)).text).toMatch(/the survey is underway/);
  });
});

describe("the first screen (rev 5.25)", () => {
  const VISIBLE = [{ ...TASKS[0], visible: true }, TASKS[1]] as Array<Record<string, unknown>>;
  const surveyed = (ui: string) => (r: Awaited<ReturnType<typeof ready>>) => {
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: null, data: { version: 1, sha256: "s", path: join(r.home, "survey.v1.md"), options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 2, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" }, ui } });
  };
  it("asks the Peer of the first visible task for a screenshot when the survey says ui existing, and not when it says new", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(String(r.paseo.created.at(-1)!.prompt)).toMatch(/## Screenshot\n[\s\S]*slp_report pictures/);
    const other = await withLeadAndPlan(VISIBLE, surveyed("new"));
    expect((await other.call(other.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(String(other.paseo.created.at(-1)!.prompt)).not.toMatch(/## Screenshot/);
  });
  it("copies a report's pictures, sends the first ones of the feature to the Supervisor once, and never refuses a report for a bad path", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    const shot = pictureAt(r.home, "screen.png");
    const rep = await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added.", pictures: [shot, join(r.home, "missing.png")] });
    expect(rep.isError, rep.text).toBeFalsy();
    const dir = join(r.ctx.stores.featureDir("demo", "cache"), "design", "tasks", "T1-1");
    expect(rep.text).toMatch(/^Report recorded\. 1 picture copied to [^\n]*T1-1\. Not copied: [^\n]*missing\.png \(no such file\)\. End your turn now/);
    expect(existsSync(join(dir, "1.png"))).toBe(true);
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data.pictures).toEqual([join(dir, "1.png")]);
    const toSup = async () => { await r.ctx.router.flush(); return [...r.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text), ...r.ctx.router.pending().filter((p) => p.to.role === "supervisor").map((p) => p.text)].filter((t) => t.includes("shows the feature's first screen")); };
    const first = await toSup();
    expect(first).toHaveLength(1);
    expect(first[0]).toContain(`![T1 (1/1)](${join(dir, "1.png")})\n${join(dir, "1.png")}`);
    expect(first[0]).toMatch(/Ask nothing; nothing waits on them/);
    expect((await r.call(peer, "slp_report", { status: "done", message: "again", report: "Again.", pictures: [shot] })).isError).toBeFalsy();
    expect(await toSup()).toHaveLength(1); // a fix round's pictures are stored, not sent again
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "design", "tasks", "T1-2", "1.png"))).toBe(true);
  });
  it("takes pictures only from the first visible task of a ui-existing feature, and says so to any other Peer", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("new"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r", pictures: [pictureAt(r.home, "screen.png")] });
    expect(rep.isError, rep.text).toBeFalsy();
    expect(rep.text).toBe("Report recorded. Pictures not copied: only the screenshots of the feature's first visible task are kept. End your turn now; the plugin will commit and verify.");
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data).not.toHaveProperty("pictures");
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "design"))).toBe(false);
  });
  it.skipIf(process.getuid?.() === 0)("records a report whose picture cannot be read, and names it as not copied (rev 5.25 final review I3)", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const locked = pictureAt(r.home, "locked.png");
    chmodSync(locked, 0o000);
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r", pictures: [locked] });
    expect(rep.isError, rep.text).toBeFalsy();
    expect(rep.text).toMatch(/^Report recorded\. Not copied: [^\n]*locked\.png \(cannot be read\)\. End your turn now/);
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data).not.toHaveProperty("pictures");
  });
  it("skips a blank picture path without naming it, and never refuses a report for it (rev 5.25 final review M5)", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r", pictures: ["", "  ", pictureAt(r.home, "screen.png")] });
    expect(rep.isError, rep.text).toBeFalsy();
    expect(rep.text).toMatch(/^Report recorded\. 1 picture copied to [^\n]*T1-1\. End your turn now/);
    const blank = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r", pictures: [""] });
    expect(blank).toMatchObject({ text: "Report recorded. End your turn now; the plugin will commit and verify." });
  });
  it("leaves a report without pictures exactly as before", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r" });
    expect(rep.text).toBe("Report recorded. End your turn now; the plugin will commit and verify.");
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data).not.toHaveProperty("pictures");
  });
});

describe("pre-reviewer tools (rev 5.28 Part 4)", () => {
  const PRE = { flags: { preReview: true }, review: { task: { model: "gpt-6.2-sol", thinkingOptionId: "high" }, pre: { model: null, thinkingOptionId: "medium" } } };
  async function withPre() {
    const r = await withLeadAndPlan(undefined, undefined, PRE);
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added src.ts." });
    await processReportFor(r.ctx, peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    const agentId = await spawnPrereview(r.ctx, peer, commit, null);
    return { ...r, peer, commit, pre: r.ctx.identities.byAgent(agentId)! };
  }
  it("starts a pre-reviewer on the peer-review role at the commit, with review.pre's thinking and review.task's model", async () => {
    const r = await withPre();
    expect(r.pre).toMatchObject({ role: "peer-review", task: "T1", reviewCommit: r.commit, pre: true });
    expect(r.paseo.created.at(-1)!.config).toMatchObject({ provider: "slp-peer-review/gpt-6.2-sol", thinkingOptionId: "medium" });
    expect(headOf(r.paseo.created.at(-1)!.cwd)).toBe(r.commit);
  });
  it("records a pre-review, which is not a review; a pre-reviewer cannot send slp_review, nor a reviewer slp_prereview", async () => {
    const r = await withPre();
    expect((await r.call(r.pre, "slp_review", { commit: r.commit, verdict: "pass", findings: [] })).text).toMatch(/you are a pre-reviewer: send slp_prereview/);
    const out = await r.call(r.pre, "slp_prereview", { commit: r.commit, findings: [{ file: "src.ts", line: 1, issue: "exports x, the brief asks for y", command: "cat src.ts", trigger: "normal" }] });
    expect(out.text).toMatch(/Pre-review recorded/);
    expect(r.events().find((e) => e.kind === "prereview")!.data).toMatchObject({ task: "T1", commit: r.commit, findings: [{ file: "src.ts", trigger: "normal" }] });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!).toMatchObject({ reviewOk: false, reviewFails: [] });
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    expect((await r.call(rev, "slp_prereview", { commit: r.commit, findings: [] })).text).toMatch(/only a pre-reviewer sends slp_prereview/);
    expect((await r.call(r.pre, "slp_prereview", { commit: "deadbeef", findings: [] })).text).toMatch(/you were assigned commit/);
  });
});
