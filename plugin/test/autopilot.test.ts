import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onTurnEnded, onTurnStarted } from "../server/hooks";
import { afterAccepted, readyTasks } from "../server/autopilot";
import { withFeatureLock } from "../server/mergeQueue";
import { deriveFeature } from "../server/store/derive";
import { REAL, withLeadAndPlan } from "./helpers";

const done = { kind: "completed" as const };
const AUTO = { flags: { leadAutopilot: true } };

async function reported(status = "done", over: Record<string, unknown> = AUTO) {
  const r = await withLeadAndPlan(undefined, undefined, over);
  await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
  const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
  writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
  onTurnStarted(r.ctx, peer.agentId!);
  await r.call(peer, "slp_report", { status, message: "add src", report: "Added src.ts. Concern: none." });
  await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
  await r.ctx.router.flush();
  const toLead = () => r.paseo.sent.filter((s) => s.agentId === r.lead.agentId).map((s) => s.text);
  const toPeer = () => r.paseo.sent.filter((s) => s.agentId === peer.agentId).map((s) => s.text);
  const reviewer = () => r.ctx.identities.active("demo").find((i) => i.role === "peer-review" && !i.pre) ?? null;
  const review = async (data: Record<string, unknown>) => {
    const rev = reviewer()!;
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: rev.agentId, data: { task: "T1", commit: rev.reviewCommit, ...data } }, new Date());
    r.ctx.toolCalls.set(rev.agentId!, Date.now() + 1);
    await onTurnEnded(r.ctx, { agent: { id: rev.agentId! }, outcome: done });
    await r.ctx.router.flush();
  };
  return { ...r, peer, toLead, toPeer, reviewer, review };
}
const ops = (r: { events: () => ReadonlyArray<{ kind: string; data: Record<string, unknown> }> }, type: string) => r.events().filter((e) => e.kind === "ops" && e.data.type === type);

describe("Lead autopilot (rev 5.35 Part 1)", () => {
  it("spawns the task reviewer after a green commit and does not wake the Lead", async () => {
    const r = await reported();
    expect(r.reviewer()).not.toBeNull();
    expect(r.toLead().some((t) => /T1 committed/.test(t))).toBe(false);
    expect(ops(r, "auto_review")).toHaveLength(1);
  });
  it("passes a done_with_concerns report's concern to the reviewer", async () => {
    const r = await reported("done_with_concerns");
    const created = r.paseo.created.find((c) => /\[Review T1\]/.test(String(c.title)))!;
    expect(String(created.prompt)).toContain("done_with_concerns");
    expect(String(created.prompt)).toContain("Added src.ts. Concern: none."); // the report body, not only its one-line message
  });
  it("leaves the reviewer to the Lead while a new plan version waits for approval", async () => {
    const r = await withLeadAndPlan(undefined, undefined, AUTO);
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    await r.call(r.lead, "slp_plan", { base: 1, changes: "notes", sections: [{ heading: "## N", markdown: "## N\nx\n" }] });
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    onTurnStarted(r.ctx, peer.agentId!);
    await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added src.ts." });
    await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
    await r.ctx.router.flush();
    expect(r.ctx.identities.active("demo").some((i) => i.role === "peer-review")).toBe(false);
    expect(r.paseo.sent.some((x) => x.agentId === r.lead.agentId && /T1 committed[\s\S]*could not start the reviewer: the plan is not approved yet/.test(x.text))).toBe(true);
  });
  it("accepts a clean pass, records non-blocking findings as open items, and does not wake the Lead with the review", async () => {
    const r = await reported();
    await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "non_blocking", file: "src.ts", line: 1, issue: "name could be clearer" }] });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("accepted");
    expect(ops(r, "open_item")).toHaveLength(1);
    expect(ops(r, "auto_accept")).toHaveLength(1);
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(false);
  });
  it("sends a first failed review to the Peer with the filter line, not to the Lead", async () => {
    const r = await reported();
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", line: 1, issue: "wrong value", ...REAL }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(false);
    const msg = r.toPeer().find((t) => t.includes("Review of T1"))!;
    expect(msg).toContain("wrong value");
    expect(msg).toMatch(/fix the rule of each finding/i);
    expect(msg).toMatch(/slp_challenge/);
    expect(ops(r, "fail_forwarded")).toHaveLength(1);
  });
  it("wakes the Lead at the third failed review", async () => {
    const r = await reported();
    const store = r.ctx.stores.feature("demo", "cache");
    for (const who of ["old-1", "old-2"]) {
      const e = store.append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: who, data: { task: "T1", commit: "0000000", verdict: "fail", blocking: 1, findings: [] } }, new Date());
      store.append({ feature: "cache", kind: "ops", by_role: "plugin", by_agent: null, data: { type: "review_checked", task: "T1", commit: "0000000", agentId: who, reviewSeq: e.seq } }, new Date());
    }
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "x", ...REAL }] });
    expect(r.toLead().some((t) => t.includes("Review of T1") && t.includes("has failed 3 reviews"))).toBe(true);
    expect(r.toPeer().some((t) => t.includes("Review of T1"))).toBe(false);
  });
  it("wakes the Lead for a pass with a finding outside the spec", async () => {
    const r = await reported();
    await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "outside_spec", file: "src.ts", issue: "slow on big input" }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(true);
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).not.toBe("accepted");
  });
  it("wakes the Lead for a clean pass of a done_with_concerns report", async () => {
    const r = await reported("done_with_concerns");
    await r.review({ verdict: "pass", blocking: 0, findings: [] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(true);
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).not.toBe("accepted");
  });
  it("wakes the Lead with the reason when the auto-accept is refused", async () => {
    const r = await reported();
    writeFileSync(join(r.peer.worktree!, "stray.ts"), "x"); // uncommitted changes refuse slp_accept
    await r.review({ verdict: "pass", blocking: 0, findings: [] });
    expect(r.toLead().some((t) => t.includes("Review of T1") && t.includes("uncommitted changes"))).toBe(true);
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("reported");
  });
  it("wakes the Lead when the failed task's Peer is gone", async () => {
    const r = await reported();
    r.ctx.identities.retire(r.peer.tokenHash);
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "x", ...REAL }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(true);
  });
  it("hands the failed review to the Lead when the closed Peer does not reopen for it", async () => {
    const r = await reported();
    r.paseo.statuses.set(r.peer.agentId!, "closed");
    r.paseo.failSend.add(r.peer.agentId!);
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "wrong value", ...REAL }] });
    await r.ctx.router.flush();
    expect(r.toLead().some((t) => t.includes("Review of T1") && t.includes("wrong value"))).toBe(true);
  });
  it("behaves as rev 5.34 with the flag off", async () => {
    const r = await reported("done", {});
    expect(r.toLead().some((t) => /T1 committed [0-9a-f]{7}, verify exit 0/.test(t))).toBe(true);
    expect(r.reviewer()).toBeNull();
  });

  it("after an auto-accept, tells the Lead once which tasks are ready", async () => {
    const r = await reported();
    await r.review({ verdict: "pass", blocking: 0, findings: [] });
    expect(r.toLead().filter((t) => t.includes("Ready to start: T2"))).toHaveLength(1);
    await afterAccepted(r.ctx, "demo", "cache");
    await r.ctx.router.flush();
    expect(r.toLead().filter((t) => t.includes("Ready to start"))).toHaveLength(1);
  });
  it("after the last task, asks the Lead for the final review with the open items", async () => {
    const r = await reported("done", { flags: { leadAutopilot: true, finalReview: true } });
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "drop T2", reason: "r", cost_if_wrong: "c", drop: ["T2"] } }, new Date());
    await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "non_blocking", file: "src.ts", issue: "rename x" }] });
    const msg = r.toLead().find((t) => t.includes("All tasks are accepted or dropped"))!;
    expect(msg).toContain("rename x");
    expect(msg).toContain("final: true");
    await afterAccepted(r.ctx, "demo", "cache");
    await r.ctx.router.flush();
    expect(r.toLead().filter((t) => t.includes("All tasks are accepted or dropped"))).toHaveLength(1);
  });
  it("rechecks the gates once it holds the feature lock: a challenge opened while it waited stops the accept", async () => {
    const r = await reported();
    let release!: () => void;
    const held = new Promise<void>((res) => { release = res; });
    const lock = withFeatureLock("demo", "cache", () => held);
    const pending = r.review({ verdict: "pass", blocking: 0, findings: [] });
    await new Promise((res) => setTimeout(res, 50));
    expect((await r.call(r.peer, "slp_challenge", { target: "T1", level: "plan", claim: "the plan step is wrong", evidence: "ran test -f src.ts: exit 1 on main", impact: "T1 ships a wrong step", smallest_correction: "fix the plan step" })).isError).toBeFalsy();
    release(); await lock; await pending;
    await r.ctx.router.flush();
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).not.toBe("accepted");
    expect(r.toLead().some((t) => t.includes("Review of T1") && t.includes("open challenge"))).toBe(true);
  });
});

describe("readyTasks agrees with slp_spawn (rev 5.35 final review)", () => {
  const ev = (seq: number, kind: string, data: Record<string, unknown>) => ({ seq, ts: new Date(seq * 1000).toISOString(), feature: "f", kind, id: null, by_role: "lead", by_agent: null, refs: [], supersedes: null, data });
  const task = (id: string, touchSet: string[], dependsOn: string[] = [], repo?: string) => ({ id, title: id, dependsOn, verifies: [], touchSet, verify: "true", ...(repo ? { repo } : {}) });
  it("ignores a running task of another repo, and leaves out a task whose dependency was dropped", () => {
    const st = deriveFeature("f", [
      ev(1, "plan", { version: 1, sha256: "s", path: "p", tasks: [task("T1", ["src/x.ts"], [], "api"), task("T2", ["src/x.ts"]), task("T3", ["c.ts"], ["T4"]), task("T4", ["d.ts"])] }),
      ev(2, "assign", { task: "T1", agentId: "p1", worktree: "/nowhere", branch: "b", base: "c0", attempt: 1 }),
      ev(3, "ruling", { decision: "d", reason: "r", cost_if_wrong: "c", drop: ["T4"] }),
    ] as never);
    expect(readyTasks(st, "demo")).toEqual(["T2"]);
  });
});
