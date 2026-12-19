import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseContracts, type Ctx } from "../server/context";
import type { Identity } from "../server/identity";
import { contractQueues, holderOf } from "../server/planCheck";
import { chosenDirection, chosenOption, deriveFeature, taskDef } from "../server/store/derive";
import { EVENT_KINDS } from "../server/store/events";
import { decisionTools, touchRefusal } from "../server/tools/decisions";
import { decidedAloneLines, LINE_A } from "../server/decidedAlone";
import { trustRepo } from "../server/git";
import { bound, dropAll, TASKS as PLAN_TASKS, EXAMPLES, humanSays, initRepo, makeCtx, pictureAt, specArgs, surveyArgs, withLeadAndPlan } from "./helpers";

function world() {
  const w = makeCtx();
  // The Supervisor of feature "cache" (its first brief bound it; see "one Supervisor per feature").
  const sup = bound(w.ctx, { role: "supervisor", project: "demo", feature: "cache", task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-1");
  const lead = bound(w.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: "/l", reviewCommit: null, parentAgentId: "sup-1" }, "lead-1");
  const peer = bound(w.ctx, { role: "peer-impl", project: "demo", feature: "cache", task: "T1", worktree: "/p", reviewCommit: null, parentAgentId: "lead-1" }, "peer-1");
  // Keep every agent "running" so routed messages stay in the queue and tests can inspect them deterministically.
  for (const a of ["sup-1", "lead-1", "peer-1"]) w.paseo.statuses.set(a, "running");
  const tools = decisionTools(w.ctx);
  const call = async (who: Identity, name: string, args: unknown) => {
    const t = tools.find((x) => x.name === name)!;
    if (!t.roles.includes(who.role)) return { text: `not available to ${who.role}`, isError: true };
    try { return await t.handler(who, args); } catch (e) { return { text: (e as Error).message, isError: true }; }
  };
  const human = (who: Identity, text: string) => humanSays(w.paseo, who.agentId!)(text);
  const events = () => w.ctx.stores.feature("demo", "cache").all();
  return { ...w, sup, lead, peer, call, human, events };
}

describe("brief and human decisions", () => {
  it("tells the Supervisor when the human approves the spec in the Lead's tab", async () => {
    const w = await world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.human(w.lead, "duyệt");
    expect((await w.call(w.lead, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("The human decided in the Lead's tab: approve_spec"))).toBe(true);
  });
  it("asks the Supervisor to walk the human through the spec in their language (rev 5.10 F2)", async () => {
    const w = world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("walk the human through it in their language"))).toBe(true);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("the verify command and its baseline"))).toBe(true);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("what makes it fail when no test runs"))).toBe(true); // rev 5.12 K2
  });
  it("stores a brief as the brainstorm record, with no approval step", async () => {
    const w = await world();
    const r = await w.call(w.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises: [{ kind: "decision", title: "Redis", source: "human" }, { kind: "decision", title: "TTL 60s" }] });
    expect(r.text).toMatch(/brainstorm record: there is no approval step/);
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_brief", quote: "duyệt" })).isError).toBe(true);
    const premises = w.events().filter((e) => e.kind === "premise").map((e) => e.data.source);
    expect(premises).toEqual(["human", "supervisor"]);
    expect(deriveFeature("cache", w.events()).premises.get("D1")).toMatchObject({ status: "proposed", source: "human" });
  });
  it("stores a Lead's spec premise as the Lead's, even when it claims the human chose it (smoke G1 H2)", async () => {
    const w = await world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\n- D1 lowercase", { premises: [{ kind: "decision", title: "Output is lowercase (confirmed by human)", source: "human" }] }));
    expect(w.events().filter((e) => e.kind === "premise").map((e) => e.data.source)).toEqual(["lead"]);
    expect(deriveFeature("cache", w.events()).premises.get("D1")).toMatchObject({ status: "proposed", source: "lead" });
  });
  it("lets no premise govern a plan until an approved spec lists it, Supervisor premises included (spec §5.2)", async () => {
    const w = await world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises: [{ kind: "decision", title: "Redis", source: "human" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Premises\n- D1 Redis\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" });
    expect(deriveFeature("cache", w.events()).premises.get("D1")?.status).toBe("active");
    // A later brief adds D2 after the human approved the spec: it stays proposed, and a plan that relies on it is refused.
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief v2", premises: [{ kind: "decision", title: "TTL 60s" }] });
    expect(deriveFeature("cache", w.events()).premises.get("D2")?.status).toBe("proposed");
    const plan = await w.call(w.lead, "slp_plan", { markdown: "# Plan", tasks: [{ id: "T1", title: "t", dependsOn: ["D2"], verifies: [], touchSet: ["a.ts"], verify: "true" }] });
    expect(plan.text).toMatch(/D2, which no approved spec version activated/);
  });
  it("refuses a spec without the Lead's added-decisions section", async () => {
    const w = await world();
    expect(await w.call(w.lead, "slp_spec", specArgs("# Spec only"))).toMatchObject({ isError: true, text: expect.stringMatching(/Decisions added by the Lead/) });
    expect((await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\n- empty input returns \"\""))).isError).toBeFalsy();
  });
  it("rejects a hypothesis without verify_by and a brief from a non-supervisor", async () => {
    const w = world();
    expect((await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "hypothesis", title: "h" }] })).isError).toBe(true);
    expect((await w.call(w.lead, "slp_brief", { feature: "cache", title: "C", markdown: "x" })).isError).toBe(true);
  });
  it("supersedes a premise from a quoted human decision and resolves its open challenges", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "memory cache" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nD1\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt spec");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt spec" });
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", claim: "memory cache breaks retries", evidence: "test retry.spec fails: expected same body", impact: "T4,T6", smallest_correction: "Redis TTL" });
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", claim: "ask human", evidence: "see C1 evidence from lead", impact: "T4", smallest_correction: "Redis" });
    await w.human(w.sup, "supersede D1, dùng Redis");
    const r = await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D1", quote: "dùng Redis", replacement: { kind: "decision", title: "Redis with TTL" } });
    expect(r.isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect(st.premises.get("D1")).toMatchObject({ status: "superseded", supersededBy: "D2" });
    expect([...st.challenges.values()].every((c) => !c.open)).toBe(true);
    expect(w.ctx.router.pending().some((d) => d.to.role === "lead" && d.text.includes("D1 superseded by D2"))).toBe(true);
  });
  it("closes an accepted spec challenge whose target is not a premise, with the replacement as a new premise (grasp-clone smoke)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "usage says pnpm ping" }] });
    const target = 'D1 usage line "Usage: pnpm ping ..." and success criterion 1';
    await w.call(w.lead, "slp_challenge", { target, claim: "pnpm ping runs npm ping", evidence: "pnpm ping --help prints npm's help, rc 0", impact: "help names the wrong command", smallest_correction: "say pnpm run ping" });
    await w.human(w.sup, "A.");
    const r = await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target, quote: "A.", replacement: { kind: "decision", title: "usage says pnpm run ping", source: "human" } });
    expect(r).toMatchObject({ text: "C1 accepted; new premise D2." });
    const st = deriveFeature("cache", w.events());
    expect(st.challenges.get("C1")).toMatchObject({ open: false, outcome: "accepted" });
    expect(st.premises.get("D2")).toMatchObject({ title: "usage says pnpm run ping", source: "human" });
    expect(w.ctx.router.pending().some((d) => d.to.role === "lead" && d.text.includes("C1 accepted") && d.text.includes("D2"))).toBe(true);
  });
  it("writes no human decision when the decision is refused", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "memory cache" }] });
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", claim: "memory cache breaks retries", evidence: "test retry.spec fails: expected same body", impact: "T4", smallest_correction: "Redis TTL" });
    await w.call(w.lead, "slp_challenge", { target: "the retry contract", claim: "x", evidence: "seen in test output", impact: "T4", smallest_correction: "y" });
    await w.human(w.sup, "dùng Redis");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D1", quote: "dùng Redis" })).text).toMatch(/needs a replacement premise/);
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "the retry contract", quote: "dùng Redis", replacement: { kind: "decision", title: "r" } })).isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "human_decision")).toHaveLength(1);
  });
  it("requires the full-suite verify command in the spec, inside its ## Verify section (rev 5.11)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n" + EXAMPLES;
    expect((await w.call(w.lead, "slp_spec", { markdown: md })).text).toMatch(/Invalid arguments[\s\S]*verify/);
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).text).toMatch(/needs a "## Verify" section/);
    expect((await w.call(w.lead, "slp_spec", { markdown: `${md}\n## Verify\nbaseline: 3 pass\n## Notes\nnpm test`, verify: ["npm test"] })).text).toMatch(/not in the "## Verify" section: npm test/);
    const ok = await w.call(w.lead, "slp_spec", { markdown: `${md}\n## Verify\n\`\`\`sh\nnpm test -- --run\n\`\`\`\nbaseline at abc1234: 3 pass, 0 fail\n### Notes\nnone`, verify: ["npm test -- --run"] });
    expect(ok.isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data.verify).toEqual(["npm test -- --run"]);
  });
  it("refuses a spec without an Examples table and records the E# ids of one that has it (rev 5.17)", async () => {
    const w = world();
    const bare = { markdown: "# Spec\n## Decisions added by the Lead\nNone.\n## Verify\n`true`\n", verify: ["true"] };
    expect((await w.call(w.lead, "slp_spec", bare)).text).toMatch(/needs a "## Examples" section/);
    const ok = await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    expect(ok.text).toMatch(/examples E1/);
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data.examples).toEqual(["E1"]);
    expect(w.ctx.router.pending().some((d) => d.to.role === "supervisor" && d.text.includes('its "## Examples" table (E1)'))).toBe(true);
  });
  it("records an optional setup command, which must also appear in ## Verify (rev 5.13)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\n`npm test`\nbaseline: 3 pass";
    const setup = "corepack pnpm install --frozen-lockfile --offline --store-dir ~/Library/pnpm/store";
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"], setup })).text).toMatch(/the setup command is not in the "## Verify" section/);
    expect((await w.call(w.lead, "slp_spec", { markdown: `${md}\nsetup: \`${setup}\``, verify: ["npm test"], setup })).isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data).toMatchObject({ verify: ["npm test"], setup });
    expect(w.ctx.router.pending().some((d) => d.to.role === "supervisor" && d.text.includes("the verify command and its baseline, what makes it fail when no test runs, the setup command (if any), the path"))).toBe(true);
    expect(w.ctx.router.pending().some((d) => d.to.role === "supervisor" && d.text.includes(`The setup command, which the plugin runs in every new Peer, reviewer and QA worktree and before the ship verify: \`${setup}\``))).toBe(true);
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).isError).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data.setup).toBeUndefined();
  });
  it("takes a verify command only as a whole line or code span of ## Verify, and tells the Supervisor the recorded commands (final review I1)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\nRun `npm run lint && npm test`. Baseline: 3 pass, it is true.";
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).text).toMatch(/not in the "## Verify" section: npm test/);
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: [":"] })).text).toMatch(/not in the "## Verify" section: :/);
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["true"] })).isError).toBe(true);
    expect((await w.call(w.lead, "slp_spec", { markdown: `${md}\n$ make check`, verify: ["npm run lint && npm test", "make check"] })).isError).toBeFalsy();
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("`npm run lint && npm test`; `make check`"))).toBe(true);
  });
  it("reads a \"## \" line inside a fenced block of ## Verify as text, not as the next section (final review M6)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\nOutput of the baseline run:\n```\n## Summary\n3 pass\n```\nnpm test";
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).isError).toBeFalsy();
  });
  it("ends ## Verify at the next heading of level 1 too, so a command only in a later \"# \" section is refused (final review M6)", async () => {
    const w = world();
    const md = "# Spec\n## Decisions added by the Lead\nNone.\n" + EXAMPLES + "## Verify\nbaseline: 3 pass\n# Appendix\nnpm test";
    expect((await w.call(w.lead, "slp_spec", { markdown: md, verify: ["npm test"] })).text).toMatch(/not in the "## Verify" section: npm test/);
  });
});

describe("brief premises are a snapshot (rev 5.10 F1)", () => {
  const brief = (w: ReturnType<typeof world>, markdown: string, premises: unknown[]) => w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown, premises });
  const premiseIds = (w: ReturnType<typeof world>) => w.events().filter((e) => e.kind === "premise").map((e) => e.id);
  it("keeps a resent premise, by id or by title, instead of recording it again", async () => {
    const w = world();
    expect((await brief(w, "v1", [{ kind: "decision", title: "Redis", source: "human" }])).text).toContain("Premises in this version: D1 Redis");
    await brief(w, "v2", [{ id: "D1", kind: "decision", title: "Redis", source: "human" }, { kind: "decision", title: "TTL 60s", source: "human" }]);
    await brief(w, "v3", [{ kind: "decision", title: "  redis ", source: "human" }, { id: "D2", kind: "decision", title: "TTL 60s", source: "human" }]);
    expect(premiseIds(w)).toEqual(["D1", "D2"]);
    expect(w.events().filter((e) => e.kind === "brief").map((e) => e.data.premises)).toEqual([["D1"], ["D1", "D2"], ["D1", "D2"]]);
  });
  it("keeps both premises when the Supervisor's own labels drift from the plugin's ids (Review Focus)", async () => {
    const w = world();
    await brief(w, "v1", [{ kind: "decision", title: "purpose: config" }, { kind: "decision", title: "invalid input throws" }]);
    await brief(w, "v2", [{ id: "D2", kind: "decision", title: "purpose: config" }, { id: "D1", kind: "decision", title: "invalid input throws" }]);
    expect(premiseIds(w)).toEqual(["D1", "D2"]);
    expect(deriveFeature("cache", w.events()).premises.get("D1")?.status).toBe("proposed");
  });
  it("records one premise for a repeated title in one call, and a new one for an unknown id (Review Focus)", async () => {
    const w = world();
    await brief(w, "v1", [{ id: "D99", kind: "decision", title: "Use Redis" }, { kind: "decision", title: "use  REDIS" }]);
    const ps = w.events().filter((e) => e.kind === "premise");
    expect(ps.map((e) => e.id)).toEqual(["D1"]);
    expect(ps[0]!.data).not.toHaveProperty("id");
    expect(ps[0]!.data.origin).toBe("brief");
  });
  it("drops a premise the latest brief leaves out, so the spec cannot carry it", async () => {
    const w = world();
    await brief(w, "v1", [{ kind: "decision", title: "memory cache" }, { kind: "decision", title: "TTL 60s" }]);
    const r = await brief(w, "v2", [{ id: "D2", kind: "decision", title: "TTL 60s" }]);
    expect(r.text).toContain("Dropped: D1.");
    expect(deriveFeature("cache", w.events()).premises.get("D1")?.status).toBe("superseded");
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nD1 and D2\n## Decisions added by the Lead\nNone."));
    expect(w.events().filter((e) => e.kind === "spec").at(-1)!.data.premises).toEqual(["D2"]);
  });
  it("keeps a hypothesis resent by id without verify_by; a new hypothesis still needs one (final review #1)", async () => {
    const w = world();
    await brief(w, "v1", [{ kind: "hypothesis", title: "p95 under 50ms", verify_by: "bench" }]);
    const r = await brief(w, "v2", [{ id: "H1", kind: "hypothesis", title: "p95 under 50ms" }]);
    expect(r.isError).toBeFalsy();
    expect(premiseIds(w)).toEqual(["H1"]);
    expect((await brief(w, "v3", [{ id: "H1", kind: "hypothesis", title: "p95 under 50ms" }, { kind: "hypothesis", title: "cold start under 1s" }])).text).toMatch(/needs verify_by/);
    expect(premiseIds(w)).toEqual(["H1"]);
  });
  it("records a renamed premise as new and drops the old one", async () => {
    const w = world();
    await brief(w, "v1", [{ kind: "decision", title: "TTL 60s" }]);
    await brief(w, "v2", [{ id: "D1", kind: "decision", title: "TTL 90s" }]);
    const st = deriveFeature("cache", w.events());
    expect(st.premises.get("D1")?.status).toBe("superseded");
    expect(st.premises.get("D2")).toMatchObject({ title: "TTL 90s", status: "proposed" });
  });
});

describe("spec and plan", () => {
  async function approvedSpec(w: ReturnType<typeof world>) {
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "hypothesis", title: "h", verify_by: "bench" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nH1\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" });
  }
  it("refuses a plan before the spec is approved and a plan with structural errors", async () => {
    const w = world();
    const plan = { markdown: "# Plan", tasks: [{ id: "T1", title: "t", dependsOn: ["H1"], verifies: [], touchSet: ["src/"], verify: "npm test" }] };
    expect((await w.call(w.lead, "slp_plan", plan)).text).toMatch(/spec is not approved/);
    await approvedSpec(w);
    const r = await w.call(w.lead, "slp_plan", plan);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/unverified_hypothesis/);
  });
  it("stores a valid plan, routes it to the Supervisor, and approves by sha", async () => {
    const w = world();
    await approvedSpec(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# Plan", tasks: [{ id: "T1", title: "verify h", dependsOn: [], verifies: ["H1"], touchSet: ["bench/"], verify: "npm run bench" }] });
    expect(r.isError).toBeFalsy();
    const sha = deriveFeature("cache", w.events()).plan!.sha256;
    expect(w.ctx.router.pending().some((d) => d.to.role === "supervisor" && d.text.includes("Plan v1"))).toBe(true);
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: "wrong" })).isError).toBe(true);
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: sha })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).plan!.approved).toBe(true);
  });
  it("hashes the tasks with the prose, so the same markdown with another verify command is a different plan", async () => {
    const w = world();
    await approvedSpec(w);
    const task = { id: "T1", title: "verify h", dependsOn: [], verifies: ["H1"], touchSet: ["bench/"], verify: "npm run bench" };
    await w.call(w.lead, "slp_plan", { markdown: "# Plan", tasks: [task] });
    const v1 = deriveFeature("cache", w.events()).plan!;
    await w.call(w.lead, "slp_plan", { markdown: "# Plan", tasks: [{ ...task, verify: "true" }] });
    const v2 = deriveFeature("cache", w.events()).plan!;
    expect(v2.sha256).not.toBe(v1.sha256);
    expect(readFileSync(v2.path, "utf8")).toContain('"verify": "true"');
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: v1.sha256 })).isError).toBe(true);
  });
  it("activates on spec approval only the Lead premises that spec version lists or names", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x" });
    await w.call(w.lead, "slp_spec", specArgs("# Spec v1\n## Decisions added by the Lead\nNone.", { premises: [{ kind: "decision", title: "memory cache" }, { kind: "decision", title: "TTL 60s" }] }));
    await w.call(w.lead, "slp_spec", specArgs("# Spec v2 keeps D2 only\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" });
    const st = deriveFeature("cache", w.events());
    expect(st.premises.get("D1")?.status).toBe("proposed");
    expect(st.premises.get("D2")?.status).toBe("active");
  });
  it("refuses an approval that names another spec version, and says which version it approved (rev 5.14, H-1)", async () => {
    const w = world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec v1\n## Decisions added by the Lead\nNone."));
    await w.call(w.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt v1");
    const refused = await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v1" });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/names v1, but the spec under approval is v2/) });
    expect(w.events().some((e) => e.kind === "human_decision")).toBe(false);
    await w.human(w.sup, "duyệt v2");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).text).toMatch(/^Recorded approve_spec for spec v2 \([0-9a-f]{12}\)\.$/);
  });
  it("says which version a bare approval approved when there is more than one", async () => {
    const w = world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec v1\n## Decisions added by the Lead\nNone."));
    await w.call(w.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" })).text).toMatch(/spec v2 .*named no version; if the human read an earlier version, tell them v2 is what they approved/);
  });
  it("records the Supervisor's messages before a new spec, so an \"ok\" typed earlier cannot approve it (rev 5.14, H-1)", async () => {
    const w = world();
    await w.human(w.sup, "ok"); // typed before the spec exists; no turn_started synced it
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "ok" })).text).toMatch(/no message from the human after the item under approval/);
  });
  it("keeps the time the human sent a message, so one recorded late still counts as sent before the spec (rev 5.14, H-1)", async () => {
    const w = world();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    // Seen only now (a dropped hook), but sent an hour ago.
    w.paseo.timelines.set("sup-1", [{ type: "user_message", text: "ok", messageId: "h-late", timestamp: new Date(Date.now() - 3600_000).toISOString() }]);
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "ok" })).text).toMatch(/no message from the human after the item under approval/);
    expect(w.ctx.stores.project("demo").all().find((e) => e.kind === "human_message")!.data.sentAt).toBe((w.paseo.timelines.get("sup-1")![0] as { timestamp: string }).timestamp);
  });
  it("lets one human message back only one decision", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "memory cache" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    await w.human(w.sup, "ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "ok" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D1", quote: "ok", reason: "r" })).text).toMatch(/already backs another decision/);
  });
  it("lets one human message back two keep decisions and a supersede, each quoted from its own clause (rev 5.24)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "memory cache" }, { kind: "decision", title: "TTL 60s" }, { kind: "decision", title: "keys are lowercase" }] });
    for (const target of ["D1", "D2", "D3"]) await w.call(w.sup, "slp_challenge", { feature: "cache", target, level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    await w.human(w.sup, "giữ D1, giữ D2, còn D3 thì cho phép chữ hoa");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D1", quote: "giữ D1", reason: "r" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D2", quote: "giữ D2", reason: "r" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D3", quote: "còn D3 thì cho phép chữ hoa", replacement: { kind: "decision", title: "keys keep their case", source: "human" } })).isError).toBeFalsy();
    const decisions = w.events().filter((e) => e.kind === "human_decision");
    expect(decisions.map((e) => e.data.decides)).toEqual(["keep", "keep", "supersede"]);
    expect(new Set(decisions.map((e) => e.data.messageId)).size).toBe(1);
    expect([...deriveFeature("cache", w.events()).challenges.values()].every((c) => !c.open)).toBe(true);
    // A question raised after that reply cannot use it: the answer must come after the item.
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D9", level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D9", quote: "giữ D1", reason: "r" })).text).toMatch(/no message from the human after the item under approval/);
  });
  it("auto-approves when supervisorPlanApproval is off", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await approvedSpec(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "v", dependsOn: [], verifies: ["H1"], touchSet: [], verify: "x" }] });
    expect(deriveFeature("cache", w.events()).plan!.approved).toBe(true);
  });
  it("keeps a halted feature out of the spec, plan and contract queue", async () => {
    const w = world();
    await approvedSpec(w);
    const task = { id: "T1", title: "verify h", dependsOn: [], verifies: ["H1"], touchSet: ["contract:auth-api"], verify: "npm run bench" };
    await w.call(w.lead, "slp_plan", { markdown: "# Plan", tasks: [task] });
    const sha = deriveFeature("cache", w.events()).plan!.sha256;
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: sha })).isError).toBeFalsy();
    expect(contractQueues(w.ctx.stores.project("demo").all()).get("contract:auth-api")).toEqual(["cache"]);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "T1", level: "spec", claim: "goal is wrong", evidence: "evidence text here", impact: "all", smallest_correction: "rethink" });
    await w.human(w.sup, "đổi goal, dừng feature này lại");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "change_goal", quote: "đổi goal" })).isError).toBeFalsy();
    expect(contractQueues(w.ctx.stores.project("demo").all()).get("contract:auth-api") ?? []).toEqual([]);

    const plan = await w.call(w.lead, "slp_plan", { markdown: "# Plan v2", tasks: [task] });
    expect(plan.isError).toBe(true);
    expect(plan.text).toMatch(/feature cache is halted/);
    const spec = await w.call(w.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect(spec.isError).toBe(true);
    expect(spec.text).toMatch(/feature cache is halted/);
    const approve = await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: sha });
    expect(approve.isError).toBe(true);
    expect(approve.text).toMatch(/feature cache is halted/);
    expect(contractQueues(w.ctx.stores.project("demo").all()).get("contract:auth-api") ?? []).toEqual([]);
    expect(w.events().filter((e) => e.kind === "plan")).toHaveLength(1);
  });
});

describe("challenges, questions, messages", () => {
  it("routes a peer challenge to its lead and lets the lead resolve plan-level ones only", async () => {
    const w = world();
    await w.call(w.peer, "slp_challenge", { target: "T1", claim: "plan step wrong", evidence: "npm test -- retry exits 1: expected 200", impact: "T1", smallest_correction: "use redis", repro_command: "npm test -- retry" });
    expect(w.ctx.router.pending().at(-1)!.to).toEqual({ role: "lead", project: "demo", feature: "cache" });
    expect(w.ctx.toolCalls.has("peer-1")).toBe(true);
    expect((await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "accepted", reason: "reproduced" })).isError).toBeFalsy();
    await w.call(w.lead, "slp_challenge", { target: "D9", level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    expect((await w.call(w.lead, "slp_resolve", { challenge: "C2", outcome: "rejected", reason: "r" })).text).toMatch(/spec-level/);
  });
  it("makes a Peer challenge on a premise or contract spec-level, whatever level it asked for, and parks tasks touching the contract", async () => {
    const w = world();
    await w.call(w.peer, "slp_challenge", { target: "D1", level: "plan", claim: "D1 is false", evidence: "npm test -- retry exits 1: expected 200", impact: "T1", smallest_correction: "Redis" });
    expect((await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "rejected", reason: "nah" })).text).toMatch(/spec-level/);
    expect(w.ctx.router.pending().at(-1)!.text).toMatch(/The Supervisor decides this, or the human when it touches their side/);
    await w.call(w.peer, "slp_challenge", { target: "contract: auth-api", claim: "contract breaks login", evidence: "npm test -- login exits 1: 401", impact: "T1", smallest_correction: "add a field" });
    const c2 = deriveFeature("cache", w.events()).challenges.get("C2")!;
    expect(c2).toMatchObject({ level: "spec", target: "contract:auth-api" });
  });
  it("halts the feature on a change of goal: Peers are told to stop and spawning is refused", async () => {
    const w = world();
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "T1", level: "spec", claim: "goal is wrong", evidence: "evidence text here", impact: "all", smallest_correction: "rethink" });
    await w.human(w.sup, "đổi goal, dừng feature này lại");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "change_goal", quote: "đổi goal" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).halted).toBe(true);
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === w.peer.agentId && s.text.includes("feature is halted"))).toBe(true);
  });
  it("rejects a challenge without evidence", async () => {
    const w = world();
    expect((await w.call(w.peer, "slp_challenge", { target: "T1", claim: "feels wrong", evidence: "hmm", impact: "?", smallest_correction: "?" })).isError).toBe(true);
  });
  it("asks and answers through the router", async () => {
    const w = world();
    const q = await w.call(w.peer, "slp_ask", { question: "Does retry include other sessions?" });
    expect(q.text).toMatch(/Q1/);
    await w.call(w.lead, "slp_answer", { question: "Q1", answer: "No, same session only." });
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "peer-impl", feature: "cache", task: "T1" } });
  });
  it("lets only the parent role resolve a challenge: nobody resolves their own, and a skipped level changes nothing", async () => {
    const w = world();
    const resolved = () => w.events().filter((e) => e.kind === "challenge_resolved");
    await w.call(w.peer, "slp_challenge", { target: "T1", claim: "plan step wrong", evidence: "npm test -- retry exits 1: expected 200", impact: "T1", smallest_correction: "use redis" });
    const bySup = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "rejected", reason: "skipping the Lead" });
    expect(bySup.isError).toBe(true);
    expect(resolved()).toHaveLength(0);
    expect(deriveFeature("cache", w.events()).challenges.get("C1")!.open).toBe(true);
    expect(bySup.text).toMatch(/raised by peer-impl; only its parent role/);
    await w.call(w.lead, "slp_challenge", { target: "T2", level: "plan", claim: "my own step is wrong", evidence: "npm test -- other exits 1: expected 1", impact: "T2", smallest_correction: "redo" });
    const own = await w.call(w.lead, "slp_resolve", { challenge: "C2", outcome: "accepted", reason: "I agree with myself" });
    expect(own.isError).toBe(true);
    expect(resolved()).toHaveLength(0);
    expect(deriveFeature("cache", w.events()).challenges.get("C2")!.open).toBe(true);
    expect(own.text).toMatch(/raised by lead; only its parent role/);
  });
  it("does not let a Lead resolve a challenge the Supervisor raised: resolving goes down the tree, never up", async () => {
    const w = world();
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "T2", level: "plan", claim: "the plan skips a step", evidence: "plan v1 lists no migration before T2", impact: "T2", smallest_correction: "add the step" });
    const r = await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "rejected", reason: "the Lead closes the Supervisor's challenge" });
    expect(r.isError).toBe(true);
    expect(w.events().filter((e) => e.kind === "challenge_resolved")).toHaveLength(0);
    expect(deriveFeature("cache", w.events()).challenges.get("C1")!.open).toBe(true);
    expect(r.text).toMatch(/C1 was raised by supervisor; only its parent role resolves it/);
  });
  it("lets only the parent role answer a question: a Supervisor cannot answer a Peer's", async () => {
    const w = world();
    await w.call(w.peer, "slp_ask", { question: "Does retry include other sessions?" });
    const r = await w.call(w.sup, "slp_answer", { feature: "cache", question: "Q1", answer: "skipping the Lead" });
    expect(r.isError).toBe(true);
    expect(w.events().filter((e) => e.kind === "answer")).toHaveLength(0);
    expect(r.text).toMatch(/Q1 was raised by peer-impl; only its parent role/);
  });
  it("still routes an answer or a resolution to the role that raised it, one level down", async () => {
    const w = world();
    await w.call(w.lead, "slp_ask", { question: "Which cache TTL?" });
    expect((await w.call(w.sup, "slp_answer", { feature: "cache", question: "Q1", answer: "60s" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "lead", feature: "cache" } });
    await w.call(w.lead, "slp_challenge", { target: "T2", level: "plan", claim: "step is wrong", evidence: "npm test -- other exits 1: expected 1", impact: "T2", smallest_correction: "redo" });
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "agreed" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "lead", feature: "cache" } });
    expect(w.events().filter((e) => e.kind === "challenge_resolved")).toHaveLength(1);
  });
  it("lets QA read its feature, ask its Supervisor and be answered by it; the Supervisor sends to qa, the Lead cannot (rev 5.17)", async () => {
    const w = world();
    const qa = bound(w.ctx, { role: "qa", project: "demo", feature: "cache", task: null, worktree: "/q", reviewCommit: "abc", parentAgentId: "sup-1" }, "qa-1");
    expect((await w.call(qa, "slp_state", {})).isError).toBeFalsy();
    expect((await w.call(qa, "slp_ask", { question: "Which test account?" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "supervisor", feature: "cache" }, text: expect.stringContaining("[SLP from qa · cache] Question Q1") });
    expect((await w.call(w.lead, "slp_answer", { question: "Q1", answer: "x" })).text).toMatch(/Q1 was raised by qa; only its parent role/);
    expect((await w.call(w.sup, "slp_answer", { feature: "cache", question: "Q1", answer: "demo@x.dev" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "qa", feature: "cache" } });
    expect((await w.call(w.sup, "slp_send", { to: "qa", feature: "cache", text: "also try logout", mode: "steer" })).isError).toBeFalsy();
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "qa", feature: "cache" }, mode: "steer" });
    expect((await w.call(w.lead, "slp_send", { to: "qa", text: "x" })).isError).toBe(true);
  });
  it("hides slp_ask when the ask flag is off", () => {
    const w = makeCtx({ flags: { ask: false } });
    expect(decisionTools(w.ctx).find((t) => t.name === "slp_ask")!.roles).toEqual([]);
  });
  it("enforces router edges for slp_send, and steer only from a Supervisor to its Lead or a Lead to its Peers", async () => {
    const w = world();
    expect((await w.call(w.sup, "slp_send", { to: "lead", feature: "cache", text: "status?" })).isError).toBeFalsy();
    expect((await w.call(w.lead, "slp_send", { to: "T1", text: "go" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_send", { to: "T1", feature: "cache", text: "do it" })).isError).toBe(true);
    expect((await w.call(w.lead, "slp_send", { to: "supervisor", text: "x", mode: "steer" })).text).toMatch(/cannot steer/);
    expect((await w.call(w.sup, "slp_send", { to: "lead", text: "you are looping on the same test", mode: "steer" })).isError).toBeFalsy();
    await w.ctx.router.flush();
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "lead-1", behavior: "steer", text: expect.stringContaining("you are looping") });
    expect((await w.call(w.lead, "slp_send", { to: "T1", text: "stop and report", mode: "interrupt" })).isError).toBeFalsy();
    await w.ctx.router.flush();
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "peer-1", behavior: "interrupt" });
  });
  it('delivers a Lead\'s slp_send {to: "review <task id>"} to that task\'s reviewer (huskit scheduling-1b4, 2026-12-11: three such messages never left the queue)', async () => {
    const w = world();
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: "/r", reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-1");
    w.paseo.statuses.set("rev-1", "idle");
    expect((await w.call(w.lead, "slp_send", { to: "review T1", text: "resume the review" })).isError).toBeFalsy();
    await w.ctx.router.flush();
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "rev-1", text: expect.stringContaining("resume the review") });
    expect(w.ctx.router.pending()).toHaveLength(0);
    expect((await w.call(w.sup, "slp_send", { to: "review T1", feature: "cache", text: "x" })).text).toMatch(/cannot message peer-review/);
  });
  it("refuses slp_send to a task or a reviewer that no agent holds, and queues nothing", async () => {
    const w = world();
    const noPeer = await w.call(w.lead, "slp_send", { to: "T9", text: "go" });
    expect(noPeer.isError).toBe(true);
    expect(noPeer.text).toMatch(/T9/);
    const noReviewer = await w.call(w.lead, "slp_send", { to: "review T1", text: "resume" }); // T1 has a Peer-impl, no reviewer
    expect(noReviewer.isError).toBe(true);
    expect(w.ctx.router.pending()).toHaveLength(0);
  });
  it("records rulings and confirms only open hypotheses with evidence", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "hypothesis", title: "h", verify_by: "bench" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nH1\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" });
    expect((await w.call(w.lead, "slp_rule", { decision: "use LRU", reason: "simpler", cost_if_wrong: "rewrite cache module", drop: ["T9"] })).text).toMatch(/R1/);
    expect((await w.call(w.lead, "slp_confirm", { hypothesis: "H1", evidence: "bench p95 41ms on commit abc" })).isError).toBeFalsy();
    expect((await w.call(w.lead, "slp_confirm", { hypothesis: "H1", evidence: "again evidence" })).isError).toBe(true);
  });
  it("returns the digest and documents through slp_state", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# My brief", premises: [] });
    expect((await w.call(w.sup, "slp_state", {})).text).toContain("# cache — phase: brainstorm");
    expect((await w.call(w.lead, "slp_state", { doc: "brief" })).text).toContain("# My brief");
    expect((await w.call(w.peer, "slp_state", { feature: "other" })).isError).toBe(true);
  });
  it("does not count slp_state as a report", async () => {
    const w = world();
    await w.call(w.peer, "slp_state", {});
    expect(w.ctx.toolCalls.has("peer-1")).toBe(false);
  });
  it("logs and drops an incomplete last line when a feature log opens", () => {
    const w = makeCtx();
    const dir = w.ctx.stores.featureDir("demo", "cache"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "events.jsonl"), "");
    appendFileSync(join(dir, "events.jsonl"), '{"seq":1,"ts":"2026');
    expect(w.ctx.stores.feature("demo", "cache").all().map((e) => e.data.type)).toEqual(["log_truncated"]);
  });
});

describe("one Supervisor per feature", () => {
  it("binds a new Supervisor to the feature its first brief creates, and keeps it there", async () => {
    const w = world();
    const fresh = bound(w.ctx, { role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null }, "sup-2");
    expect((await w.call(fresh, "slp_approve_plan", { sha256: "x" })).text).toMatch(/write the brief first/);
    expect((await w.call(fresh, "slp_brief", { title: "L", markdown: "x" })).text).toMatch(/name the feature/);
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x" });
    expect((await w.call(fresh, "slp_brief", { feature: "cache", title: "L", markdown: "x" })).text).toMatch(/already exists/);
    expect((await w.call(fresh, "slp_brief", { feature: "login", title: "L", markdown: "x" })).isError).toBeFalsy();
    expect(w.ctx.identities.current("supervisor", "demo", "login")?.agentId).toBe("sup-2");
    expect((await w.call(fresh, "slp_brief", { feature: "other", title: "O", markdown: "x" })).text).toMatch(/own Supervisor/);
    expect((await w.call(fresh, "slp_state", { all: true })).text).toContain("# cache");
    expect((await w.call(fresh, "slp_state", { feature: "cache" })).text).toContain("# cache");
    expect((await w.call(fresh, "slp_send", { to: "lead", feature: "cache", text: "hi" })).isError).toBe(true);
  });
});

describe("shared contracts", () => {
  it("lets the first approved plan hold a contract, makes the next feature wait, and hands it over on release", async () => {
    const w = world();
    const supL = bound(w.ctx, { role: "supervisor", project: "demo", feature: "login", task: null, reviewCommit: null, parentAgentId: null }, "sup-2");
    const leadL = bound(w.ctx, { role: "lead", project: "demo", feature: "login", task: null, worktree: "/l2", reviewCommit: null, parentAgentId: "sup-2" }, "lead-2");
    for (const a of ["sup-2", "lead-2"]) w.paseo.statuses.set(a, "running");
    const plan = async (sup: Identity, lead: Identity, feature: string, task: Record<string, unknown>) => {
      await w.call(sup, "slp_brief", { feature, title: feature, markdown: "x" });
      await w.call(lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
      await w.human(sup, `spec ok ${feature}`);
      await w.call(sup, "slp_human_decision", { decides: "approve_spec", quote: `spec ok ${feature}` });
      return w.call(lead, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], verify: "true", ...task }] });
    };
    const approve = (sup: Identity, feature: string) => w.call(sup, "slp_approve_plan", { sha256: deriveFeature(feature, w.ctx.stores.feature("demo", feature).all()).plan!.sha256 });
    expect((await plan(w.sup, w.lead, "cache", { touchSet: ["contract:auth-api"] })).isError).toBeFalsy();
    expect((await approve(w.sup, "cache")).isError).toBeFalsy();
    expect((await plan(supL, leadL, "login", { touchSet: ["contract:auth-api"] })).text).toMatch(/contract_held/);
    expect((await w.call(leadL, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], verify: "true", touchSet: ["contract:auth-api"], waitsOn: ["cache"] }] })).isError).toBeFalsy();
    expect((await approve(supL, "login")).isError).toBeFalsy();
    expect(contractQueues(w.ctx.stores.project("demo").all()).get("contract:auth-api")).toEqual(["cache", "login"]);
    releaseContracts(w.ctx, "demo", "cache");
    expect(holderOf(contractQueues(w.ctx.stores.project("demo").all()), "contract:auth-api")).toBe("login");
    expect(w.ctx.router.pending().some((p) => p.to.role === "lead" && p.to.feature === "login" && p.text.includes("now held by your feature"))).toBe(true);
  });
});

describe("slp_survey ui (rev 5.25)", () => {
  it("records ui on the survey event and tells the Supervisor what it means for the next steps", async () => {
    for (const [ui, re] of [["new", /UI: the survey says "new"[\s\S]*ask the Lead for a design round/], ["existing", /UI: the survey says "existing"[\s\S]*no design round/], ["none", /UI: the survey says "none"/]] as const) {
      const w = world();
      await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
      expect((await w.call(w.lead, "slp_survey", surveyArgs({ ui, uiBasis: "the basis" }))).isError).toBeFalsy();
      expect(w.events().filter((e) => e.kind === "survey").at(-1)!.data).toMatchObject({ ui, uiBasis: "the basis" });
      expect(deriveFeature("cache", w.events()).survey!.ui).toBe(ui);
      expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && re.test(p.text) && p.text.includes(`UI: ${ui} — the basis`))).toBe(true);
    }
  });
  it("records a survey without ui (a Lead started before the reload) and asks for no new survey version: a design round by slp_send if the request shows a new screen (Review Focus 1, final review I1)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
    const args = surveyArgs();
    delete args.ui; delete args.uiBasis;
    const r = await w.call(w.lead, "slp_survey", args);
    expect(r.isError, r.text).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "survey").at(-1)!.data).not.toHaveProperty("ui");
    expect(deriveFeature("cache", w.events()).survey!.ui).toBeNull();
    const toSup = w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("Survey v1")).map((p) => p.text);
    expect(toSup).toHaveLength(1);
    expect(toSup[0]).toMatch(/UI: the survey states no ui \(the Lead may predate rev 5\.25\)\. If the request shows a person a new screen, ask the Lead for a design round before the spec by slp_send; no new survey version is needed\./);
    expect(toSup[0]).not.toMatch(/send it back for a version with ui/);
  });
});

describe("slp_design (rev 5.25)", () => {
  const two = (w: ReturnType<typeof world>) => ({ directions: [{ name: "Calm cards", summary: "Cards on a grey page.", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "One table.", pictures: [pictureAt(w.home, "b.png")] }] });
  const designDir = (w: ReturnType<typeof world>, n: number) => join(w.ctx.stores.featureDir("demo", "cache"), "design", String(n));
  it("copies the pictures, records the round, writes round.md, and sends the Supervisor the lines to show with one question", async () => {
    const w = world();
    const r = await w.call(w.lead, "slp_design", two(w));
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Saved design round 1 \(2 directions, 2 pictures\)/);
    const dir = designDir(w, 1);
    expect(existsSync(join(dir, "1-1.png")) && existsSync(join(dir, "2-1.png"))).toBe(true);
    const ev = w.events().find((e) => e.kind === "design")!;
    expect(ev.by_role).toBe("lead");
    expect(ev.data).toMatchObject({ round: 1, dir, handed: false, directions: [{ n: 1, name: "Calm cards", pictures: [join(dir, "1-1.png")] }, { n: 2, name: "Dense table", pictures: [join(dir, "2-1.png")] }] });
    expect(readFileSync(join(dir, "round.md"), "utf8")).toContain(`![1 — Calm cards (1/1)](${join(dir, "1-1.png")})\n${join(dir, "1-1.png")}`);
    const sent = w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("Design round 1 for cache"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/A weak round goes back to the Lead[\s\S]*ask one question: which direction[\s\S]*slp_brief \{design: \{round: 1, direction: <number>\}\}[\s\S]*## 2 — Dense table/);
    expect(deriveFeature("cache", w.events()).design).toMatchObject({ round: 1, handed: false });
    expect((await w.call(w.lead, "slp_design", two(w))).text).toMatch(/^Saved design round 2/);
    expect([...deriveFeature("cache", w.events()).designs.keys()]).toEqual([1, 2]);
  });
  it("writes nothing for a picture file that is missing, and stores but flags one that does not look like a picture (Review Focus 2)", async () => {
    const w = world();
    const before = w.events().length;
    const bad = two(w);
    bad.directions[1]!.pictures = [join(w.home, "nope.png")];
    const r = await w.call(w.lead, "slp_design", bad);
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/1 picture cannot be stored:\n- direction 2: [^\n]*nope\.png: no such file\nNothing was saved/) });
    expect(w.events().length).toBe(before);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "design"))).toBe(false);
    expect(w.ctx.router.pending().some((p) => p.text.includes("Design round"))).toBe(false);
    writeFileSync(join(w.home, "error.png"), "<html>502</html>");
    bad.directions[1]!.pictures = [join(w.home, "error.png")];
    const flagged = await w.call(w.lead, "slp_design", bad);
    expect(flagged.isError, flagged.text).toBeFalsy();
    expect(flagged.text).toMatch(/\nFlagged for the Supervisor:\n- direction 2: [^\n]*error\.png: does not look like a PNG/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && /Open these files before you show the round[^\n]*\n- direction 2: [^\n]*error\.png: does not look like a PNG \(a failed screenshot\?\)/.test(p.text))).toBe(true);
  });
  it.skipIf(process.getuid?.() === 0)("refuses a picture file it cannot read, names it, and writes nothing (rev 5.25 final review I3)", async () => {
    const w = world();
    const before = w.events().length;
    const bad = two(w);
    const locked = pictureAt(w.home, "locked.png");
    chmodSync(locked, 0o000);
    bad.directions[1]!.pictures = [locked];
    const r = await w.call(w.lead, "slp_design", bad);
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/^1 picture cannot be stored:\n- direction 2: [^\n]*locked\.png: cannot be read\nNothing was saved/) });
    expect(w.events().length).toBe(before);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "design"))).toBe(false);
    expect(w.ctx.router.pending().some((p) => p.text.includes("Design round"))).toBe(false);
  });
  it("records a design the human handed in, any file or a link, from the Supervisor or the Lead, and asks nobody to choose", async () => {
    const w = world();
    writeFileSync(join(w.home, "mock.pdf"), "%PDF-1.7");
    const r = await w.call(w.sup, "slp_design", { directions: [{ name: "The human's mock", summary: "Sent in the chat on 2026-12-12.", pictures: [join(w.home, "mock.pdf"), "https://www.figma.com/file/abc"] }] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Recorded the design the human handed in as round 1[\s\S]*slp_brief \{design: \{round: 1, direction: 1\}\}[\s\S]*No design round is needed\.$/);
    expect(w.events().find((e) => e.kind === "design")!.data).toMatchObject({ handed: true, directions: [{ n: 1, pictures: [join(designDir(w, 1), "1-1.pdf"), "https://www.figma.com/file/abc"] }] });
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("which direction"))).toBe(false);
    expect(w.ctx.router.pending().some((p) => p.to.role === "lead" && /The human handed in a design: round 1[\s\S]*Make no design round/.test(p.text))).toBe(true);
    const fromLead = await w.call(w.lead, "slp_design", { handed: true, directions: [{ name: "Mock v2", summary: "s", pictures: [pictureAt(w.home, "m.png")] }] });
    expect(fromLead.text).toMatch(/^Recorded the design the human handed in as round 2[\s\S]*The Supervisor records it as the chosen design/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && /The Lead recorded a design the human handed in as round 2[\s\S]*slp_brief \{design: \{round: 2, direction: 1\}\}/.test(p.text))).toBe(true);
  });
  it("tells the Lead what its prototype left in its worktrees, reads a relative picture from its worktree, and refuses a halted feature (Review Focus 5)", async () => {
    const w = world();
    const wt = initRepo(); const wt2 = initRepo();
    trustRepo(wt); trustRepo(wt2); // the plugin's git helper reads only repos SLP registered; a real Lead's worktrees belong to them
    writeFileSync(join(wt, "proto.html"), "<html>"); pictureAt(wt, "shot.png"); writeFileSync(join(wt2, "proto.css"), "a{}");
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "repo_join", by_role: "plugin", by_agent: null, data: { repo: "desktop", path: "/repos/desktop", worktree: wt2, branch: "feat/cache", baseBranch: "main" } });
    const lead2 = bound(w.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: wt, reviewCommit: null, parentAgentId: "sup-1" }, "lead-2");
    const r = await w.call(lead2, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: ["shot.png"] }] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/Your worktree still holds what git does not know or sees changed: proto\.html, shot\.png, desktop:proto\.css\. Remove these before any task is accepted: a leftover file can block a merge/);
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "q" } });
    expect(await w.call(w.lead, "slp_design", two(w))).toMatchObject({ isError: true, text: "feature cache is halted: the human changed the goal; start a new feature" });
  });
  it("is a tool of the Lead and the Supervisor only, and design is an event kind", async () => {
    const w = world();
    expect((await w.call(w.peer, "slp_design", two(w))).text).toBe("not available to peer-impl");
    expect(EVENT_KINDS).toContain("design");
  });
});

describe("slp_brief design (rev 5.25)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  const round = (w: ReturnType<typeof world>) => w.call(w.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "s", pictures: [pictureAt(w.home, "b.png")] }] });
  it("records the pick, keeps it until a brief names another, and refuses a round or a direction nobody recorded before anything is written (Review Focus 4)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } })).text).toMatch(/design: there is no design round 1; design rounds: none yet/);
    await round(w);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 3 } })).text).toMatch(/design: round 1 has no direction 3; design rounds: round 1 \(directions 1, 2\)/);
    expect(w.events().filter((e) => e.kind === "brief")).toHaveLength(1);
    const picked = await w.call(w.sup, "slp_brief", { ...base, premises: [{ kind: "decision", title: "Design: round 1, direction 2 (Dense table)", source: "human" }], design: { round: 1, direction: 2 } });
    expect(picked.isError, picked.text).toBeFalsy();
    expect(picked.text).toMatch(/ Design: round 1, direction 2 \(Dense table\); its pictures are in [^\n]*design\/1\.$/);
    expect(w.events().filter((e) => e.kind === "brief").at(-1)!.data).toMatchObject({ design: { round: 1, direction: 2 } });
    await w.call(w.sup, "slp_brief", { ...base, premises: [{ id: "D1", kind: "decision", title: "Design: round 1, direction 2 (Dense table)", source: "human" }] });
    await round(w);
    const st = deriveFeature("cache", w.events());
    expect(st.designChosen).toEqual({ round: 1, direction: 2 });
    expect(chosenDirection(st)).toMatchObject({ round: 1, n: 2, name: "Dense table", handed: false, pictures: [expect.stringMatching(/design\/1\/2-1\.png$/)] });
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 2, direction: 1 } });
    expect(chosenDirection(deriveFeature("cache", w.events()))).toMatchObject({ round: 2, n: 1 });
  });
  it("tells the Supervisor to ask for the design round once an option of a ui-new survey is chosen, and stops once a direction is", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    expect((await w.call(w.sup, "slp_brief", base)).text).not.toMatch(/Design:/); // no option chosen yet
    const chosen = await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } });
    expect(chosen.text).toMatch(/ Design: the chosen survey says ui "new" and no direction is chosen yet\. Ask the Lead for the design round now[\s\S]*slp_design \{handed: true\}\.$/);
    await round(w);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } })).text).not.toMatch(/Ask the Lead for the design round/);
    const other = world();
    await other.call(other.sup, "slp_brief", base);
    await other.call(other.lead, "slp_survey", surveyArgs({ ui: "existing", uiBasis: "the settings list, src/settings/List.tsx" }));
    expect((await other.call(other.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } })).text).not.toMatch(/Design:/);
  });
  it("says nothing about the design step once a spec version is approved: the design question is settled (rev 5.25 final review M1)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    expect((await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } })).text).toMatch(/Ask the Lead for the design round now/);
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    const after = await w.call(w.sup, "slp_brief", base);
    expect(after.isError, after.text).toBeFalsy();
    expect(after.text).not.toMatch(/Design:/);
  });
  it("records a design step the human skipped, on one line, and stops asking for the round (Review Focus 4)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    const r = await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" }, design_skipped: "the human: no design\n## round, build it" });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).not.toMatch(/Ask the Lead for the design round/);
    expect(r.text).toMatch(/ Design: skipped \(the human: no design ## round, build it\)\.$/);
    expect(w.events().filter((e) => e.kind === "brief").at(-1)!.data.design_skipped).toBe("the human: no design ## round, build it");
    expect(deriveFeature("cache", w.events()).designSkipped).toBe("the human: no design ## round, build it");
    expect((await w.call(w.sup, "slp_brief", base)).text).not.toMatch(/Ask the Lead for the design round/);
  });
  it("shows the UI line in the digest a rotated agent reads", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    await round(w);
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 2 } });
    expect((await w.call(w.lead, "slp_state", {})).text).toMatch(/\nUI: new; chosen round 1 \/ direction 2 \(Dense table\); design folder [^\n]*\/features\/cache\/design\n/);
  });
});

describe("slp_spec design check (rev 5.25)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  const spec = (design = "") => specArgs(`# Spec\n## Decisions added by the Lead\nNone.${design ? `\n## Design\n${design}` : ""}`);
  const toSup = (w: ReturnType<typeof world>) => w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("Spec v")).at(-1)!.text;
  async function surveyed(ui: string) {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui, uiBasis: "the basis" }));
    return w;
  }
  it("saves the spec of a ui-new feature with no chosen direction, and tells the Supervisor to send it back before the human is asked", async () => {
    const w = await surveyed("new");
    const r = await w.call(w.lead, "slp_spec", spec());
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Saved spec v1[\s\S]*Design check: the survey says ui "new" and no design direction is chosen[\s\S]*the spec has no "## Design" section[\s\S]*The Supervisor sends this version back instead of having it approved/);
    expect(toSup(w)).toMatch(/Design check \(rev 5\.25\): the survey says ui "new" and no design direction is chosen[\s\S]*Send this spec back to the Lead first \(slp_send\); do not approve it and do not ask the human to approve it/);
    expect(toSup(w)).not.toMatch(/its "## Design" section, after the Examples/);
    // The send-back comes before the walkthrough that ends in "ask them to approve" (rev 5.25 final review M4).
    const at = toSup(w).indexOf("Design check (rev 5.25)");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(toSup(w).indexOf("then ask them to approve the spec"));
    expect(deriveFeature("cache", w.events()).spec!.version).toBe(1);
  });
  it("is silent once a direction is chosen and the spec has its Design section, which the walkthrough shows after the Examples", async () => {
    const w = await surveyed("new");
    await w.call(w.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "s", pictures: [pictureAt(w.home, "b.png")] }] });
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } });
    expect((await w.call(w.lead, "slp_spec", spec("Direction 1, Calm cards [D1]."))).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
    expect(toSup(w)).toMatch(/QA runs exactly these rows, its "## Design" section, after the Examples, the Lead's added decisions/);
  });
  it("is silent after the human skipped the design step, and on a version after an approved one (Review Focus 4)", async () => {
    const w = await surveyed("new");
    await w.call(w.sup, "slp_brief", { ...base, design_skipped: "the human: no design round, build it" });
    expect((await w.call(w.lead, "slp_spec", spec())).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
    const later = await surveyed("new");
    expect((await later.call(later.lead, "slp_spec", spec())).text).toMatch(/Design check/);
    await later.human(later.sup, "spec ok");
    expect((await later.call(later.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    const v2 = await later.call(later.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect(v2.isError, v2.text).toBeFalsy();
    expect(v2.text).toMatch(/^Saved spec v2/);
    expect(v2.text).not.toMatch(/Design check/);
    expect(toSup(later)).toMatch(/approve it yourself now with slp_approve_spec/);
    expect(toSup(later)).not.toMatch(/Design check/);
  });
  it("skips the round for a design the human handed in", async () => {
    const w = await surveyed("new");
    expect((await w.call(w.sup, "slp_design", { directions: [{ name: "The human's mock", summary: "s", pictures: [pictureAt(w.home, "mock.png")] }] })).isError).toBeFalsy();
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } });
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("which direction"))).toBe(false);
    expect((await w.call(w.lead, "slp_spec", spec("Follows the human's mock [D1]."))).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
  });
  it("asks a ui-existing spec for its Design section, and nothing of a feature whose survey states no ui (Review Focus 1)", async () => {
    const w = await surveyed("existing");
    expect((await w.call(w.lead, "slp_spec", spec())).text).toMatch(/Design check: the survey says ui "existing" and the spec has no "## Design" section/);
    expect((await w.call(w.lead, "slp_spec", spec("Reuses the settings list (src/settings/List.tsx)."))).text).not.toMatch(/Design check/);
    const old = world();
    await old.call(old.sup, "slp_brief", base);
    old.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s", path: "/x/survey.v1.md", options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" } } });
    expect((await old.call(old.lead, "slp_spec", spec())).text).not.toMatch(/Design check/);
    expect(toSup(old)).not.toMatch(/Design check/);
  });
});

describe("visible tasks in slp_plan (rev 5.25)", () => {
  it("saves a plan whose visible task runs late, with a visible_late warning for the Lead and the Supervisor", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    const task = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, dependsOn: [], verifies: [], touchSet: [], verify: "true", ...over });
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [task("T1"), task("T2", { visible: true })] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/- visible_late: T2 could run before T1: a task that shows something a person sees comes as early as its dependencies allow/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("Plan v1") && p.text.includes("visible_late"))).toBe(true);
    expect(deriveFeature("cache", w.events()).tasks.get("T2")!.visible).toBe(true);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P2", tasks: [task("T2", { visible: true }), task("T1")] })).text).not.toMatch(/visible_late/);
  });
});

describe("slp_survey (rev 5.18)", () => {
  const surveyOf = (w: ReturnType<typeof world>) => w.events().filter((e) => e.kind === "survey").at(-1)!;
  it("saves a new survey version, records O# by position with name, smallest and size, and sends the render to the Supervisor", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
    const r = await w.call(w.lead, "slp_survey", surveyArgs());
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/^Saved survey v1 \(O1 generic file reader; O2 OneDrive only \[smallest\]\)/);
    const ev = surveyOf(w);
    expect(ev.by_role).toBe("lead");
    expect(ev.data).toMatchObject({ version: 1, capability: "read a file from a connector", recommend: { option: "O2" }, options: [{ id: "O1", name: "generic file reader", smallest: false, size: { tasks: 6, newArtifacts: 1 } }, { id: "O2", name: "OneDrive only", smallest: true, size: { tasks: 4, newArtifacts: 0 } }] });
    expect(ev.data).not.toHaveProperty("onlyOption");
    expect(String(ev.data.path)).toMatch(/survey\.v1\.md$/);
    expect(readFileSync(String(ev.data.path), "utf8")).toContain("### O2 — OneDrive only (smallest)");
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("Survey v1 for cache is at") && p.text.includes("### O1 — generic file reader") && p.text.includes("A weak survey goes back to the Lead"))).toBe(true);
    expect(deriveFeature("cache", w.events()).survey).toMatchObject({ version: 1 });
    expect((await w.call(w.lead, "slp_survey", surveyArgs())).isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect(st.survey!.version).toBe(2);
    expect([...st.surveys.keys()]).toEqual([1, 2]);
  });
  it("writes nothing for a refused survey", async () => {
    const w = world();
    const before = w.events().length;
    const pending = w.ctx.router.pending().length;
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ recommend: { option: "O9", reason: "r" } }))).text).toMatch(/is not an option/);
    const opts = surveyArgs().options as Array<Record<string, unknown>>;
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ options: [opts[0]], recommend: { option: "O1", reason: "r" } }))).text).toMatch(/one option needs onlyOption/);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ options: opts.map((o) => ({ ...o, smallest: false })) }))).text).toMatch(/no option has smallest: true/);
    expect(w.events().length).toBe(before);
    expect(w.ctx.router.pending().length).toBe(pending);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "survey.v1.md"))).toBe(false);
  });
  it("takes one option with onlyOption as the smallest, four options and duplicate names; a bad size is a schema error", async () => {
    const w = world();
    const opts = surveyArgs().options as Array<Record<string, unknown>>;
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ options: [opts[0]], onlyOption: "nothing smaller works", recommend: { option: "O1", reason: "r" } }))).isError).toBeFalsy();
    expect(surveyOf(w).data).toMatchObject({ onlyOption: "nothing smaller works", options: [{ id: "O1", smallest: true }] });
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ options: [...opts, opts[1], { ...opts[1], name: "generic file reader" }], recommend: { option: "O4", reason: "r" } }))).isError).toBeFalsy();
    expect((surveyOf(w).data.options as Array<{ id: string }>).map((o) => o.id)).toEqual(["O1", "O2", "O3", "O4"]);
    const bad = await w.call(w.lead, "slp_survey", surveyArgs({ options: [{ ...opts[0], size: { tasks: 0, newArtifacts: 0 } }, opts[1]] }));
    expect(bad).toMatchObject({ isError: true, text: expect.stringMatching(/Invalid arguments/) });
  });
  it("is the Lead's tool only, and survey is an event kind only the Lead writes", async () => {
    const w = world();
    expect((await w.call(w.sup, "slp_survey", surveyArgs())).text).toBe("not available to supervisor");
    expect((await w.call(w.peer, "slp_survey", surveyArgs())).text).toBe("not available to peer-impl");
    expect(EVENT_KINDS).toContain("survey");
  });
  it("shows absolute paths under the Lead's worktree or the main checkout repo-relative (Review Focus 2)", async () => {
    const w = world(); // the Lead's worktree is /l
    const r = await w.call(w.lead, "slp_survey", surveyArgs({ docsRead: [`${w.repo}/AGENTS.md`], searched: [{ command: `grep -rn Connector ${w.repo}/src`, result: "/l/src/connectors/types.ts:3: export interface Connector" }] }));
    expect(r.isError).toBeFalsy();
    const md = readFileSync(String(surveyOf(w).data.path), "utf8");
    expect(md).toContain("- AGENTS.md");
    expect(md).toContain("src/connectors/types.ts:3");
    expect(md).not.toContain(w.repo);
    const sent = w.ctx.router.pending().filter((p) => p.text.includes("Survey v1"));
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(sent.every((p) => !p.text.includes(w.repo))).toBe(true);
  });
  it("keeps paths intact when the Lead has no worktree", async () => {
    const w = world();
    const lead2 = bound(w.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: null, reviewCommit: null, parentAgentId: "sup-1" }, "lead-2");
    const r = await w.call(lead2, "slp_survey", surveyArgs({ docsRead: [`${w.repo}/AGENTS.md`] }));
    expect(r.isError).toBeFalsy();
    const md = readFileSync(String(surveyOf(w).data.path), "utf8");
    expect(md).toContain("- AGENTS.md");
    expect(md).toContain("src/connectors/onedrive.ts:12");
  });
  it("refuses a halted feature before anything is written (review 2 F5)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "q" } });
    const r = await w.call(w.lead, "slp_survey", surveyArgs());
    expect(r).toMatchObject({ isError: true, text: "feature cache is halted: the human changed the goal; start a new feature" });
    expect(w.events().some((e) => e.kind === "survey")).toBe(false);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "survey.v1.md"))).toBe(false);
  });
  it("never runs a command listed in searched (spec §11.7)", async () => {
    const w = world();
    const marker = join(w.home, "ran");
    const r = await w.call(w.lead, "slp_survey", surveyArgs({ searched: [{ command: `touch ${marker}`, result: "nothing" }] }));
    expect(r.isError).toBeFalsy();
    expect(existsSync(marker)).toBe(false);
  });
});

describe("slp_brief survey fields (rev 5.18)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  it("records request, goal and survey_skipped on the brief event, and ends the stored brief with the skip", async () => {
    const w = world();
    expect((await w.call(w.sup, "slp_brief", { ...base, request: "làm tool đọc file OneDrive", goal: "read files from connectors", survey_skipped: "one place: src/tools/read.ts" })).isError).toBeFalsy();
    const b = w.events().filter((e) => e.kind === "brief").at(-1)!;
    expect(b.data).toMatchObject({ request: "làm tool đọc file OneDrive", goal: "read files from connectors", survey_skipped: "one place: src/tools/read.ts" });
    expect(readFileSync(String(b.data.path), "utf8").trimEnd().endsWith("survey: skipped — one place: src/tools/read.ts")).toBe(true);
    const st = deriveFeature("cache", w.events());
    expect(st.surveySkipped).toBe("one place: src/tools/read.ts");
    expect(st.brief).toMatchObject({ request: "làm tool đọc file OneDrive", goal: "read files from connectors" });
    await w.call(w.lead, "slp_survey", surveyArgs());
    expect(deriveFeature("cache", w.events()).surveySkipped).toBeNull(); // skipped only while no survey exists (spec §5.3)
  });
  it("writes survey_skipped on one line, closing a fenced block the brief left open (review 2 F6)", async () => {
    const w = world();
    expect((await w.call(w.sup, "slp_brief", { ...base, markdown: "# B\n\n````text\nquoted ```\n```\n", survey_skipped: "one place:\n\n## Spec\nsrc/a.ts" })).isError).toBeFalsy();
    const md = readFileSync(String(w.events().filter((e) => e.kind === "brief").at(-1)!.data.path), "utf8");
    expect(md).toBe("# B\n\n````text\nquoted ```\n```\n````\n\nsurvey: skipped — one place: ## Spec src/a.ts\n");
    expect(deriveFeature("cache", w.events()).surveySkipped).toBe("one place: ## Spec src/a.ts");
    const closed = world();
    await closed.call(closed.sup, "slp_brief", { ...base, markdown: "# B\n~~~\nx\n~~~", survey_skipped: "one place" });
    expect(readFileSync(String(closed.events().filter((e) => e.kind === "brief").at(-1)!.data.path), "utf8")).toBe("# B\n~~~\nx\n~~~\n\nsurvey: skipped — one place\n");
    const inline = world();
    await inline.call(inline.sup, "slp_brief", { ...base, markdown: "# B\n```npm test``` is red on main", survey_skipped: "a  b\n c" });
    expect(readFileSync(String(inline.events().filter((e) => e.kind === "brief").at(-1)!.data.path), "utf8")).toBe("# B\n```npm test``` is red on main\n\nsurvey: skipped — a  b c\n");
  });
  it("keeps the chosen option until a brief names another, and refuses a version or O# that does not exist", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs());
    expect((await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 2, option: "O1" } })).text).toMatch(/chosen: there is no survey v2; survey versions: v1 \(O1, O2\)/);
    expect((await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O3" } })).text).toMatch(/chosen: O3 is not an option of survey v1; survey versions: v1 \(O1, O2\)/);
    expect(w.events().filter((e) => e.kind === "brief")).toHaveLength(1);
    await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } });
    await w.call(w.sup, "slp_brief", base);
    expect(deriveFeature("cache", w.events()).chosen).toEqual({ survey: 1, option: "O2" });
    expect(chosenOption(deriveFeature("cache", w.events()))).toMatchObject({ id: "O2", size: { tasks: 4 } });
    await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O1" } });
    expect(deriveFeature("cache", w.events()).chosen).toEqual({ survey: 1, option: "O1" });
  });
  it("refuses chosen on a first brief and an option written o2 or 2, before anything is written (Review Focus 3)", async () => {
    const w = world();
    const fresh = bound(w.ctx, { role: "supervisor", project: "demo", feature: null, task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-9");
    expect((await w.call(fresh, "slp_brief", { feature: "newf", title: "N", markdown: "# N", premises: [], chosen: { survey: 1, option: "O1" } })).text).toMatch(/chosen: there is no survey v1; survey versions: none yet/);
    expect(w.ctx.stores.features("demo")).not.toContain("newf");
    expect(w.ctx.identities.byAgent("sup-9")!.feature).toBeNull();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs());
    for (const option of ["o2", "2"]) expect((await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option } })).text).toMatch(new RegExp(`chosen: ${option} is not an option of survey v1`));
    expect(w.events().filter((e) => e.kind === "brief")).toHaveLength(1);
  });
});

describe("reading a survey version (rev 5.18)", () => {
  it("reads the latest survey or a given version; an unknown version, or a version on another doc, is text and not an error (Review Focus 5)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# My brief", premises: [] });
    await w.call(w.lead, "slp_survey", surveyArgs());
    await w.call(w.lead, "slp_survey", surveyArgs({ capability: "read any file from any connector" }));
    expect((await w.call(w.sup, "slp_state", { doc: "survey" })).text).toContain("Capability: read any file from any connector");
    expect((await w.call(w.sup, "slp_state", { doc: "survey", version: 1 })).text).toContain("Capability: read a file from a connector");
    const missing = await w.call(w.sup, "slp_state", { doc: "survey", version: 9 });
    expect(missing.isError).toBeFalsy();
    expect(missing.text).toContain("No survey v9. Survey versions: v1, v2.");
    const brief = await w.call(w.lead, "slp_state", { doc: "brief", version: 1 });
    expect(brief.isError).toBeFalsy();
    expect(brief.text).toContain("# My brief");
    expect(brief.text).toContain("(version is read for the survey only; this is the latest brief)");
  });
  it("says version is read with doc: \"survey\" when version comes without doc (review 2 F9)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# My brief", premises: [] });
    const digest = (await w.call(w.sup, "slp_state", {})).text;
    const r = await w.call(w.sup, "slp_state", { version: 1 });
    expect(r.isError).toBeFalsy();
    expect(r.text).toBe(`${digest}\n---\nversion is read with doc: "survey"; this is the digest only.`);
  });
});

describe("size_over_estimate (rev 5.18)", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, title: `t${i + 1}`, dependsOn: [], verifies: [], touchSet: [], verify: "true" }));
  const brief = { feature: "cache", title: "C", markdown: "x", premises: [] };
  async function specAfter(w: ReturnType<typeof world>, surveys: Array<Record<string, unknown>>, chosen?: { survey: number; option: string }) {
    await w.call(w.sup, "slp_brief", brief);
    for (const s of surveys) expect((await w.call(w.lead, "slp_survey", s)).isError).toBeFalsy();
    if (chosen) expect((await w.call(w.sup, "slp_brief", { ...brief, chosen })).isError).toBeFalsy();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
  }
  const toSupervisor = (w: ReturnType<typeof world>) => w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("size_over_estimate"));
  it("warns above 1.5 × the chosen option's size.tasks, still saves the plan, and sends the warning with it", async () => {
    const w = world();
    await specAfter(w, [surveyArgs()], { survey: 1, option: "O2" });
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: many(7) });
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/size_over_estimate: the plan has 7 tasks not yet accepted, more than 1\.5 × the 4 the chosen option v1\/O2 estimated/);
    expect(deriveFeature("cache", w.events()).plan!.version).toBe(1);
    expect(toSupervisor(w).some((p) => p.text.includes("Plan v1"))).toBe(true);
  });
  it("counts only the plan's tasks not yet accepted: a fix-round plan does not warn again (review 2 F4)", async () => {
    const accept = (w: ReturnType<typeof world>, n: number) => { for (let i = 1; i <= n; i++) w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "release", by_role: "lead", by_agent: "lead-1", data: { task: `T${i}`, outcome: "accepted" } }); };
    const fixRound = world();
    await specAfter(fixRound, [surveyArgs()], { survey: 1, option: "O2" });
    expect((await fixRound.call(fixRound.lead, "slp_plan", { markdown: "# P", tasks: many(6) })).text).not.toMatch(/size_over_estimate/);
    accept(fixRound, 6);
    expect((await fixRound.call(fixRound.lead, "slp_plan", { markdown: "# P v2", tasks: many(7) })).text).not.toMatch(/size_over_estimate/);
    const grown = world();
    await specAfter(grown, [surveyArgs()], { survey: 1, option: "O2" });
    await grown.call(grown.lead, "slp_plan", { markdown: "# P", tasks: many(2) });
    accept(grown, 2);
    expect((await grown.call(grown.lead, "slp_plan", { markdown: "# P v2", tasks: many(9) })).text).toMatch(/size_over_estimate: the plan has 7 tasks not yet accepted, more than 1\.5 × the 4/);
    const redone = world();
    await specAfter(redone, [surveyArgs()], { survey: 1, option: "O2" });
    await redone.call(redone.lead, "slp_plan", { markdown: "# P", tasks: many(6) });
    accept(redone, 6);
    const changed = many(7).map((t) => (t.id === "T7" ? t : { ...t, verify: "npm test" }));
    expect((await redone.call(redone.lead, "slp_plan", { markdown: "# P v2", tasks: changed })).text).toMatch(/size_over_estimate: the plan has 7 tasks not yet accepted/);
  });
  it("does not warn at 6 tasks for an estimate of 4", async () => {
    const w = world();
    await specAfter(w, [surveyArgs()], { survey: 1, option: "O2" });
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: many(6) })).text).not.toMatch(/size_over_estimate/);
  });
  it("sends the Supervisor one message when the plan auto-approves and runs", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w, [surveyArgs()], { survey: 1, option: "O2" });
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: many(7) });
    expect(deriveFeature("cache", w.events()).plan!.approved).toBe(true);
    expect(toSupervisor(w)).toHaveLength(1);
    expect(toSupervisor(w)[0]!.text).toMatch(/auto-approved/);
  });
  it("gives no size warning without a survey, without chosen, or with flags.survey off", async () => {
    for (const [surveys, chosen, off] of [[[], undefined, false], [[surveyArgs()], undefined, false], [[surveyArgs()], { survey: 1, option: "O2" }, true]] as const) {
      const w = world();
      if (off) w.ctx.config.flags.survey = false;
      await specAfter(w, [...surveys], chosen);
      expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: many(9) })).text).not.toMatch(/size_over_estimate/);
    }
  });
  it("recovers the chosen option of an older version: digest line, slp_state version, and the size taken from that version", async () => {
    const w = world();
    const opts = surveyArgs().options as Array<Record<string, unknown>>;
    const v2 = surveyArgs({ options: [opts[0], { ...opts[1], size: { tasks: 10, newArtifacts: 0 } }] });
    await specAfter(w, [surveyArgs(), v2], { survey: 1, option: "O2" });
    expect((await w.call(w.sup, "slp_state", {})).text).toContain("Survey: v2 (latest), chosen v1/O2");
    const rotated = bound(w.ctx, { role: "supervisor", project: "demo", feature: "cache", task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-2");
    const v1 = (await w.call(rotated, "slp_state", { doc: "survey", version: 1 })).text;
    expect(v1).toContain("### O2 — OneDrive only (smallest)");
    expect(v1).toContain("- Size: 4 tasks");
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: many(7) })).text).toMatch(/the 4 the chosen option v1\/O2 estimated/);
  });
});

describe("the Supervisor decides spec-level challenges (rev 5.24)", () => {
  const CH = { claim: "c", evidence: "evidence text here", impact: "T4", smallest_correction: "s" };
  /** Spec v1 names D1 (the human's) and D2 (the Supervisor's own choice), and the human approved it. */
  async function approved(w: ReturnType<typeof world>) {
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "Redis", source: "human" }, { kind: "decision", title: "debounce 300 ms" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nD1 D2\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" });
  }
  const toLead = (w: ReturnType<typeof world>) => w.ctx.router.pending().filter((p) => p.to.role === "lead").map((p) => p.text);
  it("rejects a spec-level challenge itself, closes every open one on that target, and asks nobody", async () => {
    const w = world();
    await approved(w);
    await w.call(w.peer, "slp_challenge", { target: "D1", ...CH });
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "supervisor" }, text: expect.stringMatching(/Challenge C2 on D1 \(spec\)[\s\S]*Decide it yourself with slp_resolve \{challenge: "C2"\}[\s\S]*goes to the human only when its outcome touches their side: /) });
    expect(w.ctx.router.pending().at(-1)!.text).toContain(LINE_A);
    expect(await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "rejected", reason: "nah" })).toMatchObject({ isError: true, text: expect.stringMatching(/C1 is spec-level: the Supervisor decides it, or the human when it touches their side/) });
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "rejected", reason: "the bench in the brief already covers retries", replacement: { kind: "decision", title: "never recorded" } });
    expect(out).toMatchObject({ text: expect.stringMatching(/^C1, C2 rejected\. Replacement ignored: a rejected challenge changes no premise\.[\s\S]*Decided without you/) });
    expect(w.events().filter((e) => e.kind === "premise")).toHaveLength(2);
    expect(out.isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect([st.challenges.get("C1"), st.challenges.get("C2")]).toMatchObject([{ open: false, outcome: "rejected" }, { open: false, outcome: "rejected" }]);
    expect(w.events().filter((e) => e.kind === "challenge_resolved").map((e) => e.data)).toEqual([
      { outcome: "rejected", reason: "the bench in the brief already covers retries", decided_by: "supervisor" },
      { outcome: "rejected", reason: "the bench in the brief already covers retries", decided_by: "supervisor" },
    ]);
    expect(st.premises.get("D1")!.status).toBe("active");
    expect(toLead(w).at(-1)).toMatch(/C1, C2 rejected by the Supervisor: the bench in the brief already covers retries\. D1 stands; tasks parked on it are free again/);
    expect(w.events().filter((e) => e.kind === "human_decision").map((e) => e.data.decides)).toEqual(["approve_spec"]);
  });
  it("accepts one as an amendment: with a replacement the old premise is replaced at once, without one only the challenge closes", async () => {
    const w = world();
    await approved(w);
    await w.call(w.lead, "slp_challenge", { target: "D2", level: "spec", ...CH });
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "200 ms is what the bench ran", replacement: { kind: "decision", title: "debounce 200 ms" } });
    expect(out).toMatchObject({ text: expect.stringMatching(/^C1 accepted\. D2 is replaced by D3 \(debounce 200 ms\)[\s\S]*slp_approve_spec \{version, changes, amendments: \["C1"\]\}/) });
    let st = deriveFeature("cache", w.events());
    expect(st.premises.get("D2")).toMatchObject({ status: "superseded", supersededBy: "D3" });
    expect(st.premises.get("D3")).toMatchObject({ status: "active", source: "supervisor", fromBrief: false });
    expect(w.events().find((e) => e.kind === "challenge_resolved")!.data).toEqual({ outcome: "accepted", reason: "200 ms is what the bench ran", decided_by: "supervisor", replacement: "D3" });
    expect(toLead(w).at(-1)).toMatch(/C1 accepted by the Supervisor as an amendment: 200 ms is what the bench ran\. D2 is replaced by D3[\s\S]*Write the next spec version[\s\S]*do not wait for the human/);
    await w.call(w.lead, "slp_challenge", { target: "the usage line of the spec", ...CH });
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "accepted", reason: "pnpm ping runs npm's ping" })).text).toMatch(/^C2 accepted\. When the Lead's next spec version/);
    st = deriveFeature("cache", w.events());
    expect(st.challenges.get("C2")).toMatchObject({ open: false, outcome: "accepted" });
    expect([...st.premises.keys()]).toEqual(["D1", "D2", "D3"]);
    expect(w.events().some((e) => e.kind === "human_decision" && e.data.decides !== "approve_spec")).toBe(false);
  });
  it("leaves replacing a decision the human made to the human, and the human's path still closes the challenge", async () => {
    const w = world();
    await approved(w);
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });
    const before = w.events().length;
    expect(await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "Postgres is enough", replacement: { kind: "decision", title: "Postgres" } }))
      .toMatchObject({ isError: true, text: expect.stringMatching(/D1 is a decision the human made: replacing it is theirs\. Raise your own slp_challenge on D1, so that the wait on the human shows and is reminded[\s\S]*slp_human_decision/) });
    expect(w.events()).toHaveLength(before);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", ...CH });
    await w.human(w.sup, "ừ, dùng Postgres");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D1", quote: "dùng Postgres", replacement: { kind: "decision", title: "Postgres", source: "human" } })).isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect([...st.challenges.values()].every((c) => !c.open && c.outcome === "accepted")).toBe(true);
    expect(st.premises.get("D1")).toMatchObject({ status: "superseded", supersededBy: "D3" });
    expect(w.events().filter((e) => e.kind === "challenge_resolved").some((e) => "decided_by" in e.data)).toBe(false);
  });
  it("never closes a question the Supervisor put to the human: that challenge stays open, still waits on the human, and cannot be resolved by its raiser", async () => {
    const w = world();
    await approved(w);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", ...CH }); // C1: the Supervisor asks the human
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });                 // C2: the Lead escalates another point on D1
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "rejected", reason: "the brief covers it" });
    expect(out.text).toMatch(/^C2 rejected\. C1 stays open: it is your question to the human, and only their answer closes it\./);
    const st = deriveFeature("cache", w.events());
    expect(st.challenges.get("C2")).toMatchObject({ open: false, outcome: "rejected" });
    expect(st.challenges.get("C1")).toMatchObject({ open: true, outcome: null });
    expect(st.waitingOnHuman).toEqual(["decide C1 on D1"]);
    expect(w.events().filter((e) => e.kind === "challenge_resolved").map((e) => e.refs)).toEqual([["C2"]]);
    expect(toLead(w).at(-1)).toMatch(/C2 rejected by the Supervisor: the brief covers it\. C1 on D1 still waits for the human's answer, so tasks parked on D1 stay parked\./);
    expect(await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "rejected", reason: "changed my mind" })).toMatchObject({ isError: true, text: expect.stringMatching(/C1 is a question you put to the human: only their answer closes it \(slp_human_decision\)/) });
    await w.human(w.sup, "giữ D1");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D1", quote: "giữ D1", reason: "r" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).challenges.get("C1")).toMatchObject({ open: false, outcome: "rejected" });
  });
  it("still lets only the parent role resolve a plan-level challenge, and says that a replacement sent with one is ignored", async () => {
    const w = world();
    await w.call(w.peer, "slp_challenge", { target: "T1", ...CH });
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "rejected", reason: "skipping the Lead" })).text).toMatch(/raised by peer-impl; only its parent role/);
    expect((await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "accepted", reason: "reproduced", replacement: { kind: "decision", title: "ignored" } })).text).toBe("C1 accepted. Replacement ignored: it applies only when the Supervisor accepts a spec-level challenge.");
    expect(w.events().some((e) => e.kind === "premise")).toBe(false);
    expect(w.events().find((e) => e.kind === "challenge_resolved")!.data).toEqual({ outcome: "accepted", reason: "reproduced" });
  });
  /** The Lead challenges `target`, the Supervisor tries to replace it (refused, nothing written), then accepts without a replacement. */
  async function replaceRefusedThenAmend(w: ReturnType<typeof world>, target: string, challenge: string) {
    await w.call(w.lead, "slp_challenge", { target, level: "spec", ...CH });
    const before = w.events().length;
    expect(await w.call(w.sup, "slp_resolve", { feature: "cache", challenge, outcome: "accepted", reason: "r", replacement: { kind: "decision", title: "debounce 100 ms" } }))
      .toMatchObject({ isError: true, text: expect.stringMatching(new RegExp(`^${target} is a decision the human made: replacing it is theirs`)) });
    expect(w.events()).toHaveLength(before);
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge, outcome: "accepted", reason: "wording only" })).text).toMatch(new RegExp(`^${challenge} accepted\\.`));
    expect(deriveFeature("cache", w.events()).premises.get(target)!.status).toBe("active");
  }
  it("counts a premise the human put in force by supersede as the human's, though it was recorded without source human", async () => {
    const w = world();
    await approved(w);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D2", level: "spec", ...CH }); // C1
    await w.human(w.sup, "đổi sang 200 ms");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D2", quote: "đổi sang 200 ms", replacement: { kind: "decision", title: "debounce 200 ms" } })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).premises.get("D3")).toMatchObject({ status: "active", source: "supervisor" });
    await replaceRefusedThenAmend(w, "D3", "C2");
  });
  it("counts a premise the human told the Supervisor to keep as the human's", async () => {
    const w = world();
    await approved(w);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D2", level: "spec", ...CH }); // C1
    await w.human(w.sup, "giữ D2");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D2", quote: "giữ D2", reason: "r" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).premises.get("D2")!.source).toBe("supervisor");
    await replaceRefusedThenAmend(w, "D2", "C2");
  });
  it("holds a replacement while its own question to the human on the same premise is open: the challenge closes, the premise stays", async () => {
    const w = world();
    await approved(w);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D2", level: "spec", ...CH }); // C1: the Supervisor asks the human
    await w.call(w.lead, "slp_challenge", { target: "D2", level: "spec", ...CH });                 // C2
    const before = w.events().length;
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "accepted", reason: "the bench ran 200 ms", replacement: { kind: "decision", title: "debounce 200 ms" } });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/^C2 accepted\. Replacement held: C1 waits on the human about D2; their answer decides it\./);
    expect(w.events().slice(before).map((e) => e.kind)).toEqual(["challenge_resolved"]);
    expect(w.events().at(-1)!.data).toEqual({ outcome: "accepted", reason: "the bench ran 200 ms", decided_by: "supervisor" });
    const st = deriveFeature("cache", w.events());
    expect(st.premises.get("D2")!.status).toBe("active");
    expect(st.challenges.get("C1")).toMatchObject({ open: true });
    expect(st.challenges.get("C2")).toMatchObject({ open: false, outcome: "accepted" });
    expect(toLead(w).at(-1)).toMatch(/Replacement held: C1 waits on the human about D2/);
    expect(toLead(w).at(-1)).toMatch(/Do not put a change to D2 in a spec version before the human answers C1\./);
    expect(toLead(w).at(-1)).not.toMatch(/do not wait for the human/);
    // The human's answer can still be recorded truthfully.
    await w.human(w.sup, "đổi sang 200 ms");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D2", quote: "đổi sang 200 ms", replacement: { kind: "decision", title: "debounce 200 ms" } })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).premises.get("D2")).toMatchObject({ status: "superseded", supersededBy: "D3" });
  });
  it("adds a replacement for a target that is not a premise as a new premise, in force once an approved spec version names it", async () => {
    const w = world();
    await approved(w);
    await w.call(w.lead, "slp_challenge", { target: "contract:auth-api", ...CH });
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "T2 shipped token", replacement: { kind: "decision", title: "the field is token" } });
    expect(out.text).toMatch(/^C1 accepted\. New premise D3 \(the field is token\), in force once an approved spec version names it\./);
    expect(w.events().some((e) => e.kind === "supersede")).toBe(false);
    expect(deriveFeature("cache", w.events()).premises.get("D3")).toMatchObject({ status: "proposed", source: "supervisor" });
  });
});

describe("the Supervisor approves an amended spec version (rev 5.24)", () => {
  const CH = { claim: "c", evidence: "evidence text here", impact: "T4", smallest_correction: "s" };
  const SPEC = (n: number) => specArgs(`# Spec v${n}\n## Decisions added by the Lead\nNone.`);
  const PLAN = { markdown: "# Plan", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }] };
  async function v1Approved(w: ReturnType<typeof world>) {
    await w.call(w.lead, "slp_spec", SPEC(1));
    await w.human(w.sup, "duyệt");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" });
  }
  const last = (w: ReturnType<typeof world>, role: string) => w.ctx.router.pending().filter((p) => p.to.role === role).at(-1)!.text;
  it("refuses a spec the human has never approved, however many versions it has", async () => {
    const w = world();
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 1, changes: "wording" })).toMatchObject({ isError: true, text: "no spec to approve" });
    await w.call(w.lead, "slp_spec", SPEC(1));
    await w.call(w.lead, "slp_spec", SPEC(2));
    expect(last(w, "supervisor")).toMatch(/Spec v2 for cache is ready[\s\S]*walk the human through it in their language[\s\S]*then ask them to approve the spec\./);
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/spec v2 is the first version to be approved, and that approval is the human's[\s\S]*slp_human_decision/) });
    expect((await w.call(w.lead, "slp_approve_spec", { version: 2, changes: "wording" })).isError).toBe(true);
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
    expect((await w.call(w.lead, "slp_plan", PLAN)).text).toMatch(/the spec is not approved yet: v2 waits for the human$/);
    expect(decisionTools(w.ctx).find((t) => t.name === "slp_approve_spec")!.description).toContain(`Their side: ${LINE_A}.`);
  });
  it("refuses a halted feature, as slp_approve_plan does", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_spec", SPEC(2));
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "đổi hướng" } });
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/feature cache is halted/) });
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
  });
  it("approves a later version that only carries its amendments, so the plan is not held, and records its statement", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_challenge", { target: "contract:auth-api", ...CH });
    await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "the field is called token in what T2 shipped" });
    const v1 = deriveFeature("cache", w.events()).spec!.path;
    expect((await w.call(w.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\n- D1 the field is token", { premises: [{ kind: "decision", title: "the field is token" }] }))).text).toMatch(/^Saved spec v2 \(examples E1\)\. The Supervisor approves it itself when it only carries its amendments, otherwise the human does/);
    expect(last(w, "supervisor")).toMatch(/Spec v2 for cache is ready[\s\S]*against spec v1, the last approved version[\s\S]*approve it yourself now with slp_approve_spec \{version, changes, amendments\}[\s\S]*Otherwise walk the human through what changed/);
    expect(last(w, "supervisor")).toContain(`the last approved version (${v1})`);
    expect(last(w, "supervisor")).toContain(`nothing in it touches the human's side (${LINE_A})`);
    expect((await w.call(w.lead, "slp_plan", PLAN)).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor \(slp_approve_spec, when it only carries its amendments\) or for the human/);
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 1, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/you named spec v1, but the latest is v2/) });
    const out = await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "contract auth-api: the field is token, as T2 shipped", amendments: ["C1", "C9", "contract 3"] });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/^Approved spec v2 \([0-9a-f]{12}\) as amended \(challenges C1\)\. It puts D1 in force\.[\s\S]*Left out of amendments: C9, contract 3 \(not a spec-level challenge you accepted/);
    expect(out.text).not.toMatch(/changes what the human approved/);
    const st = deriveFeature("cache", w.events());
    expect(w.events().find((e) => e.kind === "spec_approved")!.data).toEqual({ sha256: st.spec!.sha256, version: 2, changes: "contract auth-api: the field is token, as T2 shipped", amendments: ["C1"], activated: ["D1"] });
    expect(st.approvedSpec).toEqual({ version: 2, by: "supervisor", path: st.spec!.path });
    expect(st.premises.get("D1")).toMatchObject({ status: "active", source: "lead" });
    expect(last(w, "lead")).toMatch(/The Supervisor approved spec v2 as amended: contract auth-api: the field is token, as T2 shipped\. Carry on/);
    expect((await w.call(w.lead, "slp_plan", PLAN)).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "again" })).text).toBe("Spec v2 is already approved; nothing to do.");
    expect(w.events().filter((e) => e.kind === "spec_approved")).toHaveLength(1);
    expect(w.events().filter((e) => e.kind === "human_decision")).toHaveLength(1);
  });
  it("records and reports a change to the approved verify command, setup or Examples, without refusing it", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_spec", { markdown: "# Spec v2\n## Decisions added by the Lead\nNone.\n## Examples\n| id | do | see |\n|---|---|---|\n| E1 | run it twice | it works |\n| E2 | stop it | it stops |\n## Verify\n`npm test -- --run`\n`npm ci`\n", verify: ["npm test -- --run"], setup: "npm ci" });
    const out = await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "the suite runs once" });
    expect(out.isError).toBeFalsy();
    const gates = ["verify: `true` → `npm test -- --run`", "setup: none → `npm ci`", "examples added: E2", "examples changed: E1"];
    expect(w.events().find((e) => e.kind === "spec_approved")!.data.changedGates).toEqual(gates);
    expect(out.text).toContain(`It changes what the human approved: ${gates.join("; ")}. The human sees this in the ship package, under "Decided without you".`);
    const st = deriveFeature("cache", w.events());
    expect(decidedAloneLines(w.events(), st)).toContain(`- Spec changed without your approval: v2, the suite runs once; changes what you approved: ${gates.join("; ")}`);
  });
  it("leaves a later version with a change from the human's side to the human, whose approval works as before", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_spec", SPEC(2));
    await w.human(w.sup, "duyệt v2");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).approvedSpec).toMatchObject({ version: 2, by: "human" });
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
    expect((await w.call(w.lead, "slp_plan", PLAN)).isError).toBeFalsy();
  });
});

describe("survey gaps, concerns and the plan (rev 5.26)", () => {
  const GAPS = ["did not read HoursDaySheet internals", "did not run the migration on a copy of real data"];
  const CONCERNS = { security: "not affected: no new input reaches the server", scale: "one list query per staff row; contract C4 caps the page at 200", operations: "not affected: no new job, no new config", data: "a new column; H1 covers the backfill" };
  const brief = { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "hypothesis", title: "the day sheet keeps one draft per week", verify_by: "open two tabs and save both" }] };
  const TASKS = [{ id: "T1", title: "probe the day sheet", dependsOn: [], verifies: ["H1"], touchSet: [], verify: "true" }, { id: "T2", title: "build the hours editor", dependsOn: ["H1"], verifies: [], touchSet: [], verify: "true" }];
  const STATUSES = [{ gap: "G1", status: "carried", note: "T1 opens two tabs and saves both", hypothesis: "H1" }, { gap: "G2", status: "accepted", note: "only O1 migrates, and O2 is chosen" }];
  /** A survey event as rev 5.18 to 5.25 recorded it: no gaps on the event, so its gaps have no ids. */
  const oldSurvey = (w: ReturnType<typeof world>) => w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: "lead-1", data: { ...w.ctx.stores.writeDoc("demo", "cache", "survey", "# Survey — cache\n\n## Gaps\n- did not read HoursDaySheet internals\n"), capability: "c", options: [{ id: "O1", name: "a", smallest: false, size: { tasks: 6, newArtifacts: 1 } }, { id: "O2", name: "b", smallest: true, size: { tasks: 4, newArtifacts: 0 } }], recommend: { option: "O2", reason: "r" } } });
  async function specAfter(w: ReturnType<typeof world>, survey: () => Promise<unknown> | unknown = () => w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })), chosen?: { survey: number; option: string }) {
    await w.call(w.sup, "slp_brief", brief);
    await survey();
    if (chosen) expect((await w.call(w.sup, "slp_brief", { ...brief, chosen })).isError).toBeFalsy();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nH1\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
  }
  const planEvents = (w: ReturnType<typeof world>) => w.events().filter((e) => e.kind === "plan");
  const toSupervisor = (w: ReturnType<typeof world>, part: string) => w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes(part));

  it("records the survey's gaps as G1, G2… on the event, and tells the Supervisor which concern areas are missing", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", brief);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: { security: CONCERNS.security } }))).isError).toBeFalsy();
    const ev = w.events().filter((e) => e.kind === "survey").at(-1)!;
    expect(ev.data.gaps).toEqual([{ id: "G1", text: GAPS[0] }, { id: "G2", text: GAPS[1] }]);
    expect(deriveFeature("cache", w.events()).survey!.gaps).toEqual([{ id: "G1", text: GAPS[0] }, { id: "G2", text: GAPS[1] }]);
    expect(readFileSync(String(ev.data.path), "utf8")).toContain("- G1: did not read HoursDaySheet internals");
    expect(toSupervisor(w, "Survey v1")[0]!.text).toMatch(/Concerns: one line for each of security, scale, operations and data; this survey leaves out scale, operations, data, so send it back for those lines\./);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: [], concerns: CONCERNS }))).isError).toBeFalsy();
    expect(toSupervisor(w, "Survey v2")[0]!.text).toMatch(/Concerns: one line for each of security, scale, operations and data\. A line says "not affected" with the reason/);
    expect(toSupervisor(w, "Survey v2")[0]!.text).not.toMatch(/leaves out/);
    expect(deriveFeature("cache", w.events()).survey!.gaps).toEqual([]);
  });
  it("describes concerns in slp_survey as always sent, not as an opt-out (final review M4)", () => {
    const d = decisionTools(world().ctx).find((t) => t.name === "slp_survey")!.description;
    expect(d).toContain("concerns (rev 5.26): always send it, one line for each of security, scale, operations and data; the plugin then numbers your gaps G1, G2…, and the plan gives each one a status.");
    expect(d).not.toMatch(/with it the plugin/);
  });
  it("records no gap ids for a survey without the concerns field (a Lead started before the reload), and tells the Supervisor to ask for the lines by message (pre-flight I2)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", brief);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS }))).isError).toBeFalsy();
    const ev = w.events().filter((e) => e.kind === "survey").at(-1)!;
    expect(ev.data).not.toHaveProperty("gaps");
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    const md = readFileSync(String(ev.data.path), "utf8");
    expect(md).toContain("## Gaps\n- did not read HoursDaySheet internals\n");
    expect(md).not.toContain("## Concerns");
    expect(toSupervisor(w, "Survey v1")[0]!.text).toMatch(/Concerns: the survey has no concerns field \(the Lead may predate rev 5\.26\): ask for the four lines \(security, scale, operations, data\) by slp_send; no new version needed\./);
  });
  it("refuses a plan that leaves a survey gap without a status, names the gap, and writes nothing", async () => {
    const w = world();
    await specAfter(w);
    const none = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
    expect(none).toMatchObject({ isError: true, text: expect.stringMatching(/plan rejected:\n- gap_without_status: survey v1 left 2 gaps this plan gives no status: G1 "did not read HoursDaySheet internals"; G2 "did not run the migration on a copy of real data"/) });
    const one = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: [STATUSES[0], { gap: "G9", status: "closed", note: "not a gap of this survey" }] });
    expect(one).toMatchObject({ isError: true, text: expect.stringMatching(/survey v1 left a gap this plan gives no status: G2 /) });
    expect(planEvents(w)).toHaveLength(0);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "plan.v1.md"))).toBe(false);
  });
  it("saves a plan that gives every gap a status, prints the statuses in the plan file and sends them to the Supervisor", async () => {
    const w = world();
    await specAfter(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toMatch(/gap_/);
    const lines = "- G1 (carried by H1, which T1 verifies): did not read HoursDaySheet internals — T1 opens two tabs and saves both\n- G2 (accepted): did not run the migration on a copy of real data — only O1 migrates, and O2 is chosen";
    const plan = planEvents(w).at(-1)!;
    expect(plan.data.gaps).toEqual({ survey: 1, statuses: STATUSES });
    expect(readFileSync(String(plan.data.path), "utf8")).toContain(`# P\n\n## Survey gaps (survey v1)\n\n${lines}\n\n## Tasks the plugin runs`);
    expect(toSupervisor(w, "Plan v1")[0]!.text).toContain(`Survey gaps and what this plan says about each:\n${lines}\nParallel schedule`);
    const st = deriveFeature("cache", w.events());
    expect(st.planGaps).toEqual({ survey: 1, statuses: STATUSES });
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: st.plan!.sha256 })).isError).toBeFalsy();
  });
  it("keeps the statuses of the last plan version, so a fix-round plan need not repeat them, and lets a new status replace an old one", async () => {
    const w = world();
    await specAfter(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    const v2 = await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: [...TASKS, { id: "T3", title: "fix", dependsOn: ["T2"], verifies: [], touchSet: [], verify: "true" }] });
    expect(v2.isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data.gaps).toEqual({ survey: 1, statuses: STATUSES });
    const closed = { gap: "G2", status: "closed", note: "ran the migration on the copy: 0 rows change" };
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v3", tasks: TASKS, gaps: [closed] })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data.gaps).toEqual({ survey: 1, statuses: [STATUSES[0], closed] });
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).toContain("- G2 (closed): did not run the migration on a copy of real data — ran the migration on the copy: 0 rows change");
  });
  it("does not carry statuses over to another survey version: its G1 is another gap", async () => {
    const w = world();
    await specAfter(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: ["did not check the cron host"], concerns: CONCERNS }))).isError).toBeFalsy();
    expect(await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: TASKS })).toMatchObject({ isError: true, text: expect.stringMatching(/survey v2 left a gap this plan gives no status: G1 "did not check the cron host"/) });
  });
  it("warns, without refusing, when a carried gap has no task that verifies its H#", async () => {
    const w = world();
    await specAfter(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "build", dependsOn: [], verifies: [], touchSet: [], verify: "true" }], gaps: STATUSES });
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/Warnings:\n- gap_carried_unverified: G1 is carried but no task of this plan verifies H1/);
    expect(toSupervisor(w, "Plan v1")[0]!.text).toMatch(/- G1 \(carried by H1\): [\s\S]*Warnings:\n- gap_carried_unverified/);
  });
  it("still refuses a gap without a status when plans auto-approve, and sends the Supervisor the statuses of the plan that runs (Review Focus 4)", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).text).toMatch(/gap_without_status/);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES })).text).toMatch(/Plan v1 saved and auto-approved/);
    expect(deriveFeature("cache", w.events()).plan!.approved).toBe(true);
    const told = toSupervisor(w, "auto-approved");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toMatch(/is running\.\nSurvey gaps and what this plan says about each:\n- G1 \(carried by H1, which T1 verifies\)[\s\S]*- G2 \(accepted\)[\s\S]*A status that does not hold goes back to the Lead with slp_send\.$/);
    expect(told[0]!.text).not.toMatch(/size_over_estimate/);
  });
  it("puts a gap_carried_unverified warning in the auto-approve message, with the gap lines (final review M1)", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "build", dependsOn: [], verifies: [], touchSet: [], verify: "true" }], gaps: STATUSES })).isError).toBeFalsy();
    const told = toSupervisor(w, "auto-approved");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toMatch(/- G1 \(carried by H1\): [\s\S]*- G2 \(accepted\): [^\n]*\nWarning:\n- gap_carried_unverified: G1 is carried but no task of this plan verifies H1: a carried gap names an H# that a task of the plan verifies\nA status that does not hold goes back to the Lead with slp_send\.$/);
  });
  it("wakes the Supervisor about an auto-approved plan's gaps only when they changed: a fix round with the same statuses sends nothing (final review M2)", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    const fix = [...TASKS, { id: "T3", title: "fix", dependsOn: ["T2"], verifies: [], touchSet: [], verify: "true" }];
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: fix })).text).toMatch(/Plan v2 saved and auto-approved/);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v3", tasks: fix, gaps: STATUSES })).text).toMatch(/Plan v3 saved and auto-approved/);
    expect(toSupervisor(w, "auto-approved")).toHaveLength(1);
    const closed = { gap: "G2", status: "closed", note: "ran the migration on the copy: 0 rows change" };
    await w.call(w.lead, "slp_plan", { markdown: "# P v4", tasks: fix, gaps: [closed] });
    const told = toSupervisor(w, "auto-approved");
    expect(told).toHaveLength(2);
    expect(told[1]!.text).toMatch(/Plan v4 for cache was auto-approved [\s\S]*is running\.\nSurvey gaps and what this plan says about each:\n- G1 \(carried by H1, which T1 verifies\)[\s\S]*- G2 \(closed\): did not run the migration on a copy of real data — ran the migration on the copy: 0 rows change\nA status that does not hold/);
    // A size warning alone still sends its message, without the unchanged gap lines.
    const sized = world();
    sized.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(sized, undefined, { survey: 1, option: "O2" });
    await sized.call(sized.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    const many = [...TASKS, ...[3, 4, 5, 6, 7].map((n) => ({ id: `T${n}`, title: `t${n}`, dependsOn: ["T2"], verifies: [], touchSet: [], verify: "true" }))];
    await sized.call(sized.lead, "slp_plan", { markdown: "# P v2", tasks: many });
    const both = toSupervisor(sized, "auto-approved");
    expect(both).toHaveLength(2);
    expect(both[1]!.text).toMatch(/size_over_estimate/);
    expect(both[1]!.text).not.toMatch(/Survey gaps/);
    // Without a survey there is nothing to compare and nothing to send.
    const none = world();
    none.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(none, () => undefined);
    const r = await none.call(none.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
    expect(r.isError).toBeFalsy();
    expect(r.text.split("\nParallel schedule")[0]).toBe("Plan v1 saved and auto-approved.");
    expect(toSupervisor(none, "auto-approved")).toHaveLength(0);
  });
  it("tells the Lead in one line, without refusing, that statuses for a survey whose gaps have no ids were not recorded (final review M3)", async () => {
    const w = world();
    await specAfter(w, () => w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS })));
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    expect(r.isError).toBeFalsy();
    expect(r.text.split("\nParallel schedule")[0]).toBe("Plan v1 saved; waiting for the Supervisor.\nStatuses not recorded: survey v1's gaps have no ids (no concerns field).");
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: TASKS })).text.split("\nParallel schedule")[0]).toBe("Plan v2 saved; waiting for the Supervisor.");
    const none = world();
    await specAfter(none, () => undefined);
    expect((await none.call(none.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES })).text.split("\nParallel schedule")[0]).toBe("Plan v1 saved; waiting for the Supervisor.\nStatuses not recorded: this plan answers to no survey.");
  });
  it("tells the Lead in one line, without refusing, that statuses for a G# the survey does not have were not recorded (final review M3)", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: [...STATUSES, { gap: "G9", status: "closed", note: "not a gap of this survey" }] });
    expect(r.isError).toBeFalsy();
    expect(r.text.split("\nParallel schedule")[0]).toBe("Plan v1 saved and auto-approved.\nStatuses for G9 not recorded: survey v1 has no such gap.");
    expect(planEvents(w).at(-1)!.data.gaps).toEqual({ survey: 1, statuses: STATUSES });
  });
  it("asks an old survey's feature for nothing: a survey recorded before rev 5.26 has no gap ids (Review Focus 1)", async () => {
    const w = world();
    await specAfter(w, () => oldSurvey(w), { survey: 1, option: "O2" });
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
    expect(r.isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).not.toContain("## Survey gaps");
    expect(deriveFeature("cache", w.events()).planGaps).toBeNull();
    // statuses sent anyway are dropped, not stored
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: TASKS, gaps: STATUSES })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
  });
  it("asks a Lead started before the reload for nothing: its survey has no concerns field, so its gaps have no ids (pre-flight I2)", async () => {
    const w = world();
    await specAfter(w, () => w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS })));
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
  });
  it("follows the survey version of the chosen option, not the latest one (Review Focus 2)", async () => {
    const old = world();
    await specAfter(old, async () => { oldSurvey(old); await old.call(old.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })); }, { survey: 1, option: "O2" });
    expect((await old.call(old.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).isError).toBeFalsy(); // chosen v1 is the old survey
    const latest = world();
    await specAfter(latest, async () => { oldSurvey(latest); await latest.call(latest.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })); });
    expect((await latest.call(latest.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).text).toMatch(/survey v2 left 2 gaps/); // nothing chosen: the latest survey
  });
  it("asks for nothing without a survey, with a survey that has no gaps, or with flags.survey off", async () => {
    for (const [survey, off] of [[null, false], [surveyArgs({ gaps: [], concerns: CONCERNS }), false], [surveyArgs({ gaps: GAPS, concerns: CONCERNS }), true]] as const) {
      const w = world();
      if (off) w.ctx.config.flags.survey = false;
      await specAfter(w, () => (survey ? w.call(w.lead, "slp_survey", survey) : undefined));
      const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
      expect(r.isError).toBeFalsy();
      expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
    }
  });

  it("keeps a task's mechanism in the plan and out of the task definition, so rewording it does not make accepted work stale", async () => {
    const w = world();
    await specAfter(w, () => undefined);
    const mechanism = "reuses the week-draft pattern of src/hours/weekDraft.ts: one draft per week, the save sends the draft's revision";
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [TASKS[0], { ...TASKS[1], mechanism }] })).isError).toBeFalsy();
    const t2 = deriveFeature("cache", w.events()).tasks.get("T2")!;
    expect(t2.mechanism).toBe(mechanism);
    expect(taskDef(t2)).not.toHaveProperty("mechanism");
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).toContain('"mechanism": "reuses the week-draft pattern');
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [TASKS[0], { ...TASKS[1], mechanism: "" }] })).text).toMatch(/Invalid arguments/);
  });
});

describe("slp_rule touch (rev 5.35 Part 2)", () => {
  it("widens a task's touch set with no new plan version and tells its Peer", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const res = await r.call(r.lead, "slp_rule", { decision: "T1 may add tests/a.test.ts", reason: "split", cost_if_wrong: "low", touch: [{ task: "T1", add: ["tests/a.test.ts"] }] });
    expect(res.isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.plan!.version).toBe(1);
    expect(st.tasks.get("T1")!.touchSet).toContain("tests/a.test.ts");
    expect(r.events().find((e) => e.kind === "ruling")!.data.planVersion).toBe(1);
    await r.ctx.router.flush();
    const peer = r.paseo.created[1]!.id;
    expect(r.paseo.sent.some((s) => s.agentId === peer && s.text.includes("T1 touch set + tests/a.test.ts"))).toBe(true);
  });
  it("refuses a contract, an unknown task and a dropped task", async () => {
    const r = await withLeadAndPlan();
    const rule = (touch: unknown) => r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch });
    expect((await rule([{ task: "T1", add: ["contract:api"] }])).text).toMatch(/contract/);
    expect((await rule([{ task: "T9", add: ["x.ts"] }])).text).toMatch(/not a task/);
    dropAll(r);
    expect((await rule([{ task: "T1", add: ["x.ts"] }])).text).toMatch(/dropped/);
  });
  it("refuses a path a task that may run alongside already holds", async () => {
    const tasks = [
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true" },
    ];
    const r = await withLeadAndPlan(tasks);
    const res = await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["b.ts"] }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/T2.*b\.ts.*plan patch/s);
  });
  it("lets a task take a path of a task it depends on", async () => {
    const r = await withLeadAndPlan(); // T2 depends on T1
    const res = await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T2", add: ["src.ts"] }] });
    expect(res.isError).toBeFalsy();
  });
  it("refuses a path in another feature's touch set (touchRefusal)", () => {
    const st = deriveFeature("f", [{ seq: 1, ts: new Date().toISOString(), feature: "f", kind: "plan", id: null, by_role: "lead", by_agent: null, refs: [], supersedes: null, data: { version: 1, sha256: "s", path: "p", tasks: [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }] } }]);
    expect(touchRefusal(st, "T1", ["lib/x.ts"], [{ slug: "other", touchSet: ["lib/"] }], "demo")).toMatch(/feature other/);
    expect(touchRefusal(st, "T1", ["lib/x.ts"], [], "demo")).toBeNull();
  });
});

describe("slp_plan patch (rev 5.35 Part 2)", () => {
  it("builds the next version from the latest one and sends the Supervisor the changes", async () => {
    const r = await withLeadAndPlan();
    const res = await r.call(r.lead, "slp_plan", { base: 1, changes: "T2 verify tightened", tasks: [{ ...PLAN_TASKS[1], verify: "test -f src.ts" }], sections: [{ heading: "## Notes", markdown: "## Notes\nT2 checks src.ts\n" }] });
    expect(res.isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.plan!.version).toBe(2);
    expect(st.tasks.get("T2")!.verify).toBe("test -f src.ts");
    expect(st.tasks.get("T1")!.touchSet).toEqual(["src.ts"]);
    const file = readFileSync(st.plan!.path, "utf8");
    expect(file).toContain("# Plan\n## Notes\nT2 checks src.ts");
    expect(file.match(/## Tasks the plugin runs/g)).toHaveLength(1);
    expect(r.events().filter((e) => e.kind === "plan").at(-1)!.data.changes).toBe("T2 verify tightened");
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("Changes: T2 verify tightened"))).toBe(true);
  });
  it("refuses a stale base and a patch without changes", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.lead, "slp_plan", { base: 0, changes: "x", tasks: [] })).text).toMatch(/base 0 is not the latest plan \(v1\)/);
    expect((await r.call(r.lead, "slp_plan", { base: 1, tasks: [] })).isError).toBe(true);
    expect((await r.call(r.lead, "slp_plan", { tasks: PLAN_TASKS })).isError).toBe(true);
  });
  it("carries a ruling's touch paths into the patch and warns when a full plan drops them", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["t.ts"] }] });
    await r.call(r.lead, "slp_plan", { base: 1, changes: "notes", sections: [{ heading: "## N", markdown: "## N\nx\n" }] });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.touchSet).toContain("t.ts");
    await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["u.ts"] }] });
    const full = await r.call(r.lead, "slp_plan", { markdown: "# Plan", tasks: PLAN_TASKS });
    expect(full.text).toMatch(/touch_dropped: T1 no longer has u\.ts \(added by a ruling\)/);
  });
});

describe("slp_approve_plan note (rev 5.35 Part 3)", () => {
  it("sends the Supervisor's approval note in the approval message", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_plan", { base: 1, changes: "notes", sections: [{ heading: "## N", markdown: "## N\nx\n" }] });
    const sha = deriveFeature("cache", r.events()).plan!.sha256;
    expect((await r.call(r.sup, "slp_approve_plan", { feature: "cache", sha256: sha, note: "Start T1 and watch D3." })).isError).toBeFalsy();
    await r.ctx.router.flush();
    const msgs = r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && s.text.includes("Plan v2 approved"));
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.text).toContain("Plan v2 approved. Start T1 and watch D3.");
  });
});

describe("slp_rule touch edge cases (rev 5.35 final review)", () => {
  const planOf = (tasks: unknown[]) => deriveFeature("f", [{ seq: 1, ts: new Date().toISOString(), feature: "f", kind: "plan", id: null, by_role: "lead", by_agent: null, refs: [], supersedes: null, data: { version: 1, sha256: "s", path: "p", tasks } }]);
  it("compares a joined repo's path with another feature's qualified path", () => {
    const st = planOf([{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true", repo: "api" }]);
    expect(touchRefusal(st, "T1", ["src/x.ts"], [{ slug: "other", touchSet: ["api:src/x.ts"] }], "demo")).toMatch(/feature other/);
  });
  it("does not refuse the same relative path in a task of another repo", () => {
    const st = planOf([{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }, { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true", repo: "api" }]);
    expect(touchRefusal(st, "T1", ["src/x.ts"], [], "demo")).toBeNull();
  });
  it("refuses one ruling that gives the same new path to two tasks that may run alongside", async () => {
    const tasks = [
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true" },
    ];
    const r = await withLeadAndPlan(tasks);
    const res = await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["n.ts"] }, { task: "T2", add: ["n.ts"] }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/T1.*n\.ts/s);
  });
});

describe("small track and spec size (rev 5.36)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  const FOUR = ["T1", "T2", "T3", "T4"].map((id) => ({ id, title: id, dependsOn: [], verifies: [], touchSet: [`${id}.ts`], verify: "true" }));
  it("records the track on the brief; a small track needs no survey", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    expect(deriveFeature("cache", w.events()).track).toBe("normal");
    expect((await w.call(w.sup, "slp_brief", { ...base, track: "small" })).isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect(st.track).toBe("small");
    expect(st.surveySkipped).toBe("small track");
    // A later brief without track keeps it; another track replaces it.
    await w.call(w.sup, "slp_brief", base);
    expect(deriveFeature("cache", w.events()).track).toBe("small");
    await w.call(w.sup, "slp_brief", { ...base, track: "normal" });
    expect(deriveFeature("cache", w.events()).track).toBe("normal");
  });
  it("refuses a spec over the track's size budget (limits.specBytes)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { ...base, track: "small" });
    const pad = (n: number) => `# Spec\n## Decisions added by the Lead\nNone.\n${"x".repeat(n)}\n`;
    expect(await w.call(w.lead, "slp_spec", specArgs(pad(13000)))).toMatchObject({ isError: true, text: expect.stringMatching(/the spec is 1\d{4} bytes; the small track allows 12000 \(limits\.specBytes, rev 5\.36\)[\s\S]*current contract only/) });
    expect(w.events().some((e) => e.kind === "spec")).toBe(false);
    expect((await w.call(w.lead, "slp_spec", specArgs(pad(9000)))).isError).toBeFalsy();
    await w.call(w.sup, "slp_brief", { ...base, track: "normal" });
    expect((await w.call(w.lead, "slp_spec", specArgs(pad(13000)))).isError).toBeFalsy();
    expect(await w.call(w.lead, "slp_spec", specArgs(pad(51000)))).toMatchObject({ isError: true, text: expect.stringMatching(/the normal track allows 50000/) });
  });
  it("refuses a small-track plan with more than three tasks", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.sup, "slp_brief", { title: "C", markdown: "# B", premises: [], track: "small" })).isError).toBeFalsy();
    expect(await r.call(r.lead, "slp_plan", { markdown: "# Plan", tasks: FOUR })).toMatchObject({ isError: true, text: expect.stringMatching(/a small-track feature has 3 tasks at most \(rev 5\.36\)[\s\S]*track: "normal"/) });
    expect((await r.call(r.lead, "slp_plan", { markdown: "# Plan", tasks: FOUR.slice(0, 3) })).isError).toBeFalsy();
  });
});
