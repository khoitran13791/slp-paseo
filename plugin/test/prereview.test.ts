import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { holdForPrereview } from "../server/prereview";
import { onAgentClosed, onTurnEnded, onTurnStarted, tick } from "../server/hooks";
import { deriveFeature } from "../server/store/derive";
import { withLeadAndPlan } from "./helpers";

const done = { kind: "completed" as const };
const PRE = { flags: { preReview: true } };

async function firstReport(over: Record<string, unknown> = PRE, status = "done") {
  const r = await withLeadAndPlan(undefined, undefined, over);
  await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
  const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
  writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
  await onTurnStarted(r.ctx, peer.agentId!);
  await r.call(peer, "slp_report", { status, message: "add src", report: "Added src.ts." });
  await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
  const toLead = () => r.paseo.sent.filter((s) => s.agentId === r.lead.agentId).map((s) => s.text);
  const toPeer = () => r.paseo.sent.filter((s) => s.agentId === peer.agentId).map((s) => s.text);
  const preIdent = () => r.ctx.identities.active("demo").find((i) => i.pre === true) ?? null;
  return { ...r, peer, toLead, toPeer, preIdent };
}
const ops = (r: Awaited<ReturnType<typeof firstReport>>, type: string) => r.events().filter((e) => e.kind === "ops" && e.data.type === type);

describe("pre-review flow (rev 5.28 Part 4)", () => {
  it("holds the Lead's notice of a first green report and starts a pre-reviewer instead", async () => {
    const r = await firstReport();
    expect(r.toLead().some((t) => /T1 committed [0-9a-f]{7}, verify exit 0/.test(t))).toBe(false);
    expect(r.preIdent()).toMatchObject({ role: "peer-review", task: "T1", pre: true });
    expect(ops(r, "prereview_start")[0]!.data).toMatchObject({ task: "T1", attempt: 1, notice: expect.stringMatching(/T1 committed [0-9a-f]{7}, verify exit 0/) });
  });
  it("with no findings, sends the held notice to the Lead and retires the pre-reviewer", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    await r.call(pre, "slp_prereview", { commit: pre.reviewCommit!, findings: [] });
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    expect(r.toLead().some((t) => /T1 committed [0-9a-f]{7}, verify exit 0[\s\S]*Pre-review: no findings\./.test(t))).toBe(true);
    expect(r.ctx.identities.byAgent(pre.agentId!)).toBeNull();
    expect(ops(r, "prereview_checked")[0]!.data).toMatchObject({ task: "T1", findings: 0 });
  });
  it("sends findings to the Peer only; the Peer's next report reaches the Lead with a pre-review line, and no second pre-review starts", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    await r.call(pre, "slp_prereview", { commit: pre.reviewCommit!, findings: [{ file: "src.ts", line: 1, issue: "exports x, the brief asks for y", command: "cat src.ts", trigger: "normal" }] });
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    expect(r.toPeer().some((t) => t.includes("A fresh-context pre-review of") && t.includes("- src.ts:1 exports x, the brief asks for y (ran: cat src.ts; normal)"))).toBe(true);
    expect(r.toLead().some((t) => t.includes("T1 committed"))).toBe(false);
    writeFileSync(join(r.peer.worktree!, "src.ts"), "export const y = 1;\n");
    await onTurnStarted(r.ctx, r.peer.agentId!);
    await r.call(r.peer, "slp_report", { status: "done", message: "rename", report: "Fixed: exports y (test: src exports y)." });
    await onTurnEnded(r.ctx, { agent: { id: r.peer.agentId! }, outcome: done });
    const notice = r.toLead().find((t) => /T1 committed [0-9a-f]{7}, verify exit 0/.test(t))!;
    expect(notice).toMatch(/Pre-review of [0-9a-f]{7} found 1 problem and sent it to the Peer; its report says what it fixed and what it left, with reasons\./);
    expect(ops(r, "prereview_start")).toHaveLength(1);
  });
  it("nudges a Peer that answers pre-review findings with text only, then tells the Lead it stopped without reporting (final review)", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    await r.call(pre, "slp_prereview", { commit: pre.reviewCommit!, findings: [{ file: "src.ts", line: 1, issue: "exports x, the brief asks for y", command: "cat src.ts", trigger: "normal" }] });
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    const nudges = () => r.toPeer().filter((t) => t.includes("You ended your turn without slp_report")).length;
    const stopped = () => r.toLead().filter((t) => t.includes("peer-impl T1 stopped without reporting")).length;
    await onTurnStarted(r.ctx, r.peer.agentId!);
    await onTurnEnded(r.ctx, { agent: { id: r.peer.agentId! }, outcome: done });
    await r.ctx.router.flush();
    expect(nudges()).toBe(1);
    expect(stopped()).toBe(0);
    await onTurnStarted(r.ctx, r.peer.agentId!);
    await onTurnEnded(r.ctx, { agent: { id: r.peer.agentId! }, outcome: done });
    await r.ctx.router.flush();
    expect(nudges()).toBe(1);
    expect(stopped()).toBe(1);
  });
  it("a replayed hold for the same report and commit stays held and starts no second pre-reviewer (final review)", async () => {
    const r = await firstReport();
    const start = ops(r, "prereview_start")[0]!;
    const report = [...r.events()].reverse().find((e) => e.kind === "report")!;
    const created = r.paseo.created.length;
    expect(await holdForPrereview(r.ctx, r.peer, String(start.data.commit), report, "notice")).toBe(true);
    expect(await holdForPrereview(r.ctx, r.peer, "other-commit", report, "notice")).toBe(false);
    expect(r.paseo.created.length).toBe(created);
    expect(ops(r, "prereview_start")).toHaveLength(1);
  });
  it("does not pre-review a red, blocked or merge report, or when flags.preReview is off", async () => {
    const off = await firstReport({ flags: { preReview: false } });
    expect(off.preIdent()).toBeNull();
    expect(off.toLead().some((t) => /T1 committed/.test(t))).toBe(true);
    const blocked = await firstReport(PRE, "blocked");
    expect(blocked.preIdent()).toBeNull();
  });
  it("ends a pre-review at once when the pre-reviewer's turn ends without slp_prereview, and sends the held notice (Review Focus 1)", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    await onTurnStarted(r.ctx, pre.agentId!);
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    expect(r.toLead().some((t) => /T1 committed[\s\S]*Pre-review: skipped \(it ended its turn without slp_prereview\)\./.test(t))).toBe(true);
    expect(r.paseo.sent.some((s) => s.agentId === pre.agentId)).toBe(false);
  });
  it("sends the held notice after 30 minutes without an answer, and not at 29 (safety net)", async () => {
    const r = await firstReport();
    const t0 = Date.now();
    r.ctx.now = () => new Date(t0 + 29 * 60_000);
    await tick(r.ctx);
    await r.ctx.router.flush();
    expect(r.toLead().some((t) => /T1 committed/.test(t))).toBe(false);
    r.ctx.now = () => new Date(t0 + 31 * 60_000);
    await tick(r.ctx);
    await r.ctx.router.flush();
    expect(r.toLead().some((t) => /T1 committed[\s\S]*Pre-review: skipped \(it gave no answer in 30 minutes\)\./.test(t))).toBe(true);
  });
  it("still sends the held notice to the Lead when a spec-level challenge parked the task during the pre-review", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    await r.call(r.lead, "slp_challenge", { target: "T1", level: "spec", claim: "contract is wrong", evidence: "test retry exits 1: expected 200", impact: "T1", smallest_correction: "fix the contract" });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("parked");
    await r.call(pre, "slp_prereview", { commit: pre.reviewCommit!, findings: [] });
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    expect(r.toLead().some((t) => /T1 committed[\s\S]*Pre-review: no findings\./.test(t))).toBe(true);
  });
  it("sends the held notice when the pre-reviewer is gone (Review Focus 1)", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    r.paseo.gone.add(pre.agentId!);
    await onAgentClosed(r.ctx, pre.agentId!);
    await r.ctx.router.flush();
    expect(r.toLead().some((t) => /T1 committed[\s\S]*Pre-review: skipped \(the pre-reviewer is gone\)\./.test(t))).toBe(true);
    expect(r.toLead().some((t) => t.includes("peer-review T1 is gone"))).toBe(false);
  });
  it("a newer report reaches the Lead at once; the stale pre-review's findings still go to the Peer, and the old notice is not sent (Review Focus 2)", async () => {
    const r = await firstReport();
    const pre = r.preIdent()!;
    writeFileSync(join(r.peer.worktree!, "src.ts"), "export const z = 1;\n");
    await onTurnStarted(r.ctx, r.peer.agentId!);
    await r.call(r.peer, "slp_report", { status: "done", message: "again", report: "Changed after the human asked." });
    await onTurnEnded(r.ctx, { agent: { id: r.peer.agentId! }, outcome: done });
    expect(r.toLead().filter((t) => /T1 committed/.test(t))).toHaveLength(1);
    await r.call(pre, "slp_prereview", { commit: pre.reviewCommit!, findings: [{ file: "src.ts", line: 1, issue: "stale finding", command: "cat src.ts", trigger: "normal" }] });
    await onTurnEnded(r.ctx, { agent: { id: pre.agentId! }, outcome: done });
    expect(r.toPeer().some((t) => t.includes("- src.ts:1 stale finding"))).toBe(true);
    expect(r.toLead().filter((t) => /T1 committed/.test(t))).toHaveLength(1);
  });
  it("tells the Lead as usual when the pre-reviewer cannot start, and does not try again on the next report (Review Focus 5)", async () => {
    const r = await withLeadAndPlan(undefined, undefined, PRE);
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
    r.paseo.failWorkspaceCreate = 1;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    await onTurnStarted(r.ctx, peer.agentId!);
    await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added." });
    await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
    expect(r.paseo.sent.some((s) => s.agentId === r.lead.agentId && /T1 committed/.test(s.text))).toBe(true);
    expect(r.events().find((e) => e.kind === "ops" && e.data.type === "prereview_start")!.data).toMatchObject({ agentId: null, error: expect.any(String) });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("reported");
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 2;\n");
    await onTurnStarted(r.ctx, peer.agentId!);
    await r.call(peer, "slp_report", { status: "done", message: "again", report: "Again." });
    await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "prereview_start")).toHaveLength(1);
    expect(r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && /T1 committed/.test(s.text))).toHaveLength(2);
  });
});
