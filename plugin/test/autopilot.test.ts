import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onTurnEnded, onTurnStarted } from "../server/hooks";
import { afterAccepted } from "../server/autopilot";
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
});
