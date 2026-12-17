import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { headOf } from "../server/git";
import { onTurnEnded, onTurnStarted, reconcile } from "../server/hooks";
import { featureBase, finalizeReview } from "../server/tools/work";
import { approveSetup, dropAll, EXAMPLES, pictureAt, sh, TEST_SETUP, withLeadAndPlan } from "./helpers";

type World = Awaited<ReturnType<typeof withLeadAndPlan>>;
const qaIdent = (r: World) => r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
const result = (commit: string, examples = [{ id: "E1", verdict: "fail", did: "ran it", saw: "it crashed", evidence: ["e1.png"] }]) => ({ commit, examples, findings: [{ kind: "note", spec: "outside the spec", did: "looked", saw: "slow" }], checked: ["runs"] });
const qaDir = (r: World) => join(r.ctx.stores.featureDir("demo", "cache"), "qa");
const ops = (r: World, type: string) => r.events().filter((e) => e.kind === "ops" && e.data.type === type);
const toSup = (r: World) => r.paseo.sent.filter((s) => s.agentId === "sup-1" && s.text.startsWith("[SLP qa #"));

describe("slp_qa (rev 5.17)", () => {
  it("gives QA the spec's Design section and the chosen direction's pictures (rev 5.25)", async () => {
    const r = await withLeadAndPlan();
    const shot = pictureAt(r.home, "a.png");
    expect((await r.call(r.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "cards", pictures: [shot] }, { name: "Dense table", summary: "one table", pictures: [shot] }] })).isError).toBeFalsy();
    expect((await r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises: [], design: { round: 1, direction: 2 } })).isError).toBeFalsy();
    const md = `# Spec v2\n## Decisions added by the Lead\nNone.\n## Design\nDirection 2, Dense table. Fixed: one table, 14px type. E1 is checked against its picture.\n${EXAMPLES}## Verify\n\`true\`\n`;
    expect((await r.call(r.lead, "slp_spec", { markdown: md, verify: ["true"] })).isError).toBeFalsy();
    await r.human("duyệt v2");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    dropAll(r);
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain("## Design (from the approved spec)\nDirection 2, Dense table. Fixed: one table, 14px type. E1 is checked against its picture.");
    expect(prompt).toContain(`Pictures of the chosen direction (round 1, direction 2 — Dense table):\n- ${join(r.ctx.stores.featureDir("demo", "cache"), "design", "1", "2-1.png")}`);
  });
  it("waits for a clean final review of the feature head when flags.finalReview is on (rev 5.19)", async () => {
    const r = await withLeadAndPlan(undefined, undefined, { flags: { finalReview: true } }); dropAll(r);
    expect(await r.call(r.sup, "slp_qa", { feature: "cache" })).toMatchObject({ isError: true, text: expect.stringMatching(/no clean final review on [0-9a-f]{7}[\s\S]*final: true/) });
    await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "x" });
    const rev = qaIdent(r);
    await r.call(rev, "slp_review", { commit: rev.reviewCommit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, rev);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).isError).toBeFalsy();
  });
  it("refuses while tasks are open, then starts a background QA in Bypass in a worktree at the feature head, with a brief from the spec", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/T1 is pending/);
    dropAll(r);
    let recordedFirst: boolean | null = null;
    const create = r.paseo.beforeCreate!;
    r.paseo.beforeCreate = (req) => { recordedFirst ??= r.events().some((e) => e.kind === "qa"); return create(req); };
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    expect(recordedFirst).toBe(true); // spec §6.8: "ghi qa, rồi tạo agent QA"
    const qa = qaIdent(r); const made = r.paseo.created.at(-1)!;
    expect(qa.role).toBe("qa");
    expect(headOf(qa.worktree!)).toBe(headOf(r.lead.worktree!));
    expect((made.finalConfig as { modeId?: string }).modeId).toBe("bypassPermissions");
    expect(r.paseo.createdWorkspaces.at(-1)!.background).toBe(true);
    expect(String(made.prompt)).toMatch(/QA round 1[\s\S]*\| E1 \| run it \| it works \|/);
    expect(qa.branch).toMatch(/^slp\/cache\/qa-1-[0-9a-f]{8}$/);
    const qaEv = r.events().find((e) => e.kind === "qa")!;
    expect(qaEv.data).toMatchObject({ round: 1, commit: headOf(r.lead.worktree!), branch: qa.branch, worktree: qa.worktree });
    expect(qaEv.data.evidenceDir).toBe(join(qaDir(r), "1"));
    expect(existsSync(String(qaEv.data.evidenceDir))).toBe(true);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/already running/);
  });
  it("says QA is off when flags.qa is false", async () => {
    const r = await withLeadAndPlan(undefined, undefined, { flags: { qa: false } });
    dropAll(r);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/QA is off/);
  });
  it("refuses with the provider to add when ~/.paseo/config.json has no slp-qa, recording nothing", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    const setup = { ...TEST_SETUP, missing: ["qa" as const] };
    r.ctx.setup = () => setup; r.ctx.refreshSetup = async () => setup;
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/slp-qa is not in ~\/\.paseo\/config\.json/);
    expect(r.events().some((e) => e.kind === "qa")).toBe(false);
    expect(existsSync(qaDir(r))).toBe(false);
  });
  it("refuses on a stale task, a parked task and an open challenge (spec §6.8)", async () => {
    const r = await withLeadAndPlan();
    const store = r.ctx.stores.feature("demo", "cache");
    store.append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T2"] } });
    // Accepted under another definition than the latest plan's: derive makes it stale.
    store.append({ feature: "cache", kind: "release", by_role: "lead", by_agent: r.lead.agentId, data: { task: "T1", outcome: "accepted", def: { verify: "old", touchSet: [], dependsOn: [], verifies: [] } } });
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/not ready for QA:\n- T1 is stale$/);
    store.append({ feature: "cache", kind: "release", by_role: "lead", by_agent: r.lead.agentId, data: { task: "T1", outcome: "returned", reason: "redo" } });
    store.append({ feature: "cache", kind: "challenge", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "C", data: { target: "T1", level: "spec" } });
    const text = (await r.call(r.sup, "slp_qa", { feature: "cache" })).text;
    expect(text).toMatch(/- T1 is parked/);
    expect(text).toMatch(/- C1 is open/);
    expect(r.paseo.created.some((c) => /\[QA/.test(String(c.title)))).toBe(false);
  });
  it("runs the approved setup in the QA worktree before QA exists; a failed setup starts nothing and records nothing", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await approveSetup(r, "test -f README.md");
    const agentsAtSetup: number[] = []; const real = r.ctx.run;
    r.ctx.run = async (runner, wt, command, t) => { if (command === "test -f README.md") agentsAtSetup.push(r.paseo.created.length); return real(runner, wt, command, t); };
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).isError).toBeFalsy();
    expect(agentsAtSetup).toEqual([1]); // only the Lead existed when setup ran
    expect(ops(r, "setup").at(-1)!.data).toMatchObject({ ok: true, role: "qa", worktree: qaIdent(r).worktree });

    const f = await withLeadAndPlan(); dropAll(f);
    await approveSetup(f, "exit 9");
    const before = f.paseo.created.length;
    expect((await f.call(f.sup, "slp_qa", { feature: "cache" })).text).toMatch(/setup `exit 9` failed \(exit 9\)/);
    expect(f.paseo.created).toHaveLength(before);
    expect(f.events().some((e) => e.kind === "qa")).toBe(false);
    expect(existsSync(qaDir(f))).toBe(false);
    expect(sh(f.repo, "git", ["branch", "--list", "slp/cache/qa-*"])).toBe("");
  });
  it("is not wedged by a qa event whose agent never started (a crash between the two)", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "qa", by_role: "supervisor", by_agent: "sup-1", data: { round: 1, commit: headOf(r.lead.worktree!), branch: "slp/cache/qa-1-deadbeef", evidenceDir: join(qaDir(r), "1") } });
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.text).toMatch(/QA round 2 started/);
    const qa = qaIdent(r);
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().filter((e) => e.kind === "qa_result").map((e) => e.data.round)).toEqual([2]);
    expect(toSup(r).map((s) => s.text.slice(0, 20))).toEqual(["[SLP qa #2 · cache] "]);
  });
  it("starts one QA when called twice at once", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    const outs = await Promise.all([r.call(r.sup, "slp_qa", { feature: "cache" }), r.call(r.sup, "slp_qa", { feature: "cache" })]);
    expect(outs.map((o) => o.isError ?? false).sort()).toEqual([false, true]);
    expect(outs.find((o) => o.isError)!.text).toMatch(/already running/);
    expect(r.events().filter((e) => e.kind === "qa")).toHaveLength(1);
  });
  it("retires a QA whose round was already closed, so the next slp_qa can start", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ops", by_role: "plugin", by_agent: null, data: { type: "qa_invalid", round: 1, agentId: "other", reason: "closed elsewhere" } });
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(r.ctx.identities.byAgent(qa.agentId!)).toBeNull();
    expect(r.paseo.archived).toContain(qa.agentId);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/QA round 2 started/);
  });
  it("gives the next step of this round: a blocked-only round is not a fail round and does not escalate (spec §6.8)", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    const blocked = [{ id: "E1", verdict: "blocked", did: "tried", saw: "no .env", evidence: [] }];
    const runRound = async (examples?: typeof blocked) => {
      await r.call(r.sup, "slp_qa", { feature: "cache" });
      const qa = qaIdent(r);
      await r.call(qa, "slp_qa_result", result(qa.reviewCommit!, examples));
      await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
      return toSup(r).at(-1)!.text;
    };
    expect(await runRound()).toMatch(/send all of them to the Lead in one slp_send \(round 1 of 2 with a fail\)/);
    const second = await runRound(blocked);
    expect(second).toMatch(/No fail, but some points are blocked[\s\S]*call slp_qa again; this round does not count toward limits\.qaRounds/);
    expect(second).not.toMatch(/send all of them to the Lead/);
    expect(await runRound()).toMatch(/2 QA rounds in a row still fail \(limits\.qaRounds 2\): tell the human/);
    const fourth = await runRound(blocked);
    expect(fourth).toMatch(/No fail, but some points are blocked/);
    expect(fourth).not.toMatch(/tell the human and let them choose/);
  });
  it("lets the Supervisor read QA's activity", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect((await r.call(r.sup, "slp_activity", { agent: "qa" })).text).toBe("No recent activity.");
    expect((await r.call(r.lead, "slp_activity", { agent: "qa" })).isError).toBe(true);
  });
});

describe("slp_qa_result and QA's turn end (rev 5.17)", () => {
  it("refuses a result that misses or adds E# rows, records one that lists each, then on a clean turn end records qa_result, tells the Supervisor once and retires QA", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r); const head = headOf(r.lead.worktree!);
    expect((await r.call(qa, "slp_qa_result", { ...result(head), examples: [] })).text).toMatch(/Invalid arguments|missing E1/);
    expect((await r.call(qa, "slp_qa_result", result(head, [{ id: "E9", verdict: "pass", did: "x", saw: "y", evidence: [] }]))).text).toMatch(/missing E1; not in the table E9/);
    expect(ops(r, "qa_submitted")).toHaveLength(0);
    expect((await r.call(qa, "slp_qa_result", result(head))).isError).toBeFalsy();
    expect(r.events().some((e) => e.kind === "qa_result")).toBe(false); // counts only after the turn
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    // Review Focus 3: a later turn (someone wrote to QA) and a reconcile replay change nothing.
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" }, replay: true });
    const recorded = r.events().filter((e) => e.kind === "qa_result");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.data).toMatchObject({ round: 1, commit: head, findings: [{ id: "F1", kind: "note" }] });
    expect(existsSync(join(String(recorded[0]!.data.evidenceDir), "result.json"))).toBe(true);
    expect(toSup(r)).toHaveLength(1);
    expect(toSup(r)[0]!.text).toMatch(/^\[SLP qa #1 · cache\] /);
    expect(toSup(r)[0]!.text).toMatch(/E1 \[fail\] example row: it crashed/);
    expect(r.paseo.archived).toContain(qa.agentId);
    expect(existsSync(qa.worktree!)).toBe(false);
    expect(readdirSync(qaDir(r))).toEqual(["1"]); // the evidence folder stays
  });
  it("records a result submitted before a plugin restart once, when reconcile replays the turn", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await reconcile(r.ctx);
    await reconcile(r.ctx);
    expect(r.events().filter((e) => e.kind === "qa_result")).toHaveLength(1);
    expect(toSup(r)).toHaveLength(1);
  });
  it("waits for a canceled turn, and discards a run whose turn failed even after it submitted", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "canceled" } });
    expect(r.events().some((e) => e.kind === "qa_result")).toBe(false);
    expect(r.ctx.identities.byAgent(qa.agentId!)).not.toBeNull();
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/already running .*last turn was canceled.*slp_send \{to: "qa"\} to resume it/);
    await new Promise((ok) => setTimeout(ok, 5));
    await onTurnStarted(r.ctx, qa.agentId!); // a message reached it: the plain refusal again
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).text).toMatch(/already running \(agent [\w-]+\); wait for its result$/);
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "failed", error: { message: "app-server died" } } });
    expect(r.events().some((e) => e.kind === "qa_result")).toBe(false);
    expect(ops(r, "qa_invalid").at(-1)!.data).toMatchObject({ round: 1, reason: expect.stringMatching(/turn ended with an error \(app-server died\)/) });
    expect(r.paseo.sent.some((s) => s.agentId === "sup-1" && /QA round 1 of cache is invalid/.test(s.text))).toBe(true);
    expect(r.ctx.identities.byAgent(qa.agentId!)).toBeNull();
  });
  it("discards a run that changed tracked files, and one that ends twice without a result", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    writeFileSync(join(qa.worktree!, "README.md"), "changed");
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(ops(r, "qa_invalid")[0]!.data.reason).toMatch(/changed tracked files \(README\.md\)/);
    expect(r.events().some((e) => e.kind === "qa_result")).toBe(false);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa2 = qaIdent(r);
    await onTurnEnded(r.ctx, { agent: { id: qa2.agentId! }, outcome: { kind: "completed" } });
    expect(r.paseo.sent.some((s) => s.agentId === qa2.agentId && /without slp_qa_result/.test(s.text))).toBe(true);
    await onTurnEnded(r.ctx, { agent: { id: qa2.agentId! }, outcome: { kind: "completed" } });
    expect(ops(r, "qa_invalid").at(-1)!.data).toMatchObject({ round: 2, reason: expect.stringMatching(/without slp_qa_result after a reminder/) });
  });
  it("gives QA one base worktree at the merge-base, with setup run, the same one on a second call, removed with QA", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await approveSetup(r, "test -f README.md");
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    const a = await r.call(qa, "slp_qa_base", {}); const b = await r.call(qa, "slp_qa_base", {});
    expect(a.isError, a.text).toBeFalsy();
    const path = /Base worktree: (\S+)/.exec(a.text)![1]!;
    expect(b.text).toContain(path);
    expect(headOf(path)).toBe(sh(r.repo, "git", ["merge-base", qa.reviewCommit!, featureBase(r.ctx, "demo", "cache")]));
    expect(ops(r, "setup").filter((e) => e.data.worktree === path).map((e) => e.data)).toEqual([expect.objectContaining({ ok: true, role: "qa", base: true })]);
    expect(ops(r, "qa_base")).toHaveLength(1);
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(existsSync(path)).toBe(false);
    expect(sh(r.repo, "git", ["branch", "--list", "slp/cache/qa-*"])).toBe("");
  });
  it("discards a run that changed tracked files in its base worktree", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    const path = /Base worktree: (\S+)/.exec((await r.call(qa, "slp_qa_base", {})).text)![1]!;
    writeFileSync(join(path, "README.md"), "changed");
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(ops(r, "qa_invalid")[0]!.data.reason).toMatch(/changed tracked files \(base README\.md\)/);
    expect(r.events().some((e) => e.kind === "qa_result")).toBe(false);
  });
  it("keeps the base worktree when QA could not be stopped", async () => {
    const r = await withLeadAndPlan(); dropAll(r);
    await r.call(r.sup, "slp_qa", { feature: "cache" });
    const qa = qaIdent(r);
    const path = /Base worktree: (\S+)/.exec((await r.call(qa, "slp_qa_base", {})).text)![1]!;
    const ref = r.paseo.agents.ref;
    r.paseo.agents.ref = (id) => ({ ...ref(id), archive: async () => { throw new Error("daemon busy"); } });
    await r.call(qa, "slp_qa_result", result(qa.reviewCommit!));
    await onTurnEnded(r.ctx, { agent: { id: qa.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().filter((e) => e.kind === "qa_result")).toHaveLength(1);
    expect(existsSync(qa.worktree!)).toBe(true);
    expect(existsSync(path)).toBe(true);
  });
});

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
