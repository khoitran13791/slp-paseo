import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onAgentArchived, onAgentClosed, onPermissionRequested, onPermissionResolved, onTurnEnded, onTurnStarted, reconcile, tick } from "../server/hooks";
import { humanMessagesFor } from "../server/context";
import { PersistedSet } from "../server/jsonFile";
import { verifyShipApproval } from "../server/quote";
import { deriveFeature } from "../server/store/derive";
import { bound, makeCtx, sh, tmpDir } from "./helpers";

function world(over: Record<string, unknown> = {}) {
  const w = makeCtx(over);
  const sup = bound(w.ctx, { role: "supervisor", project: "demo", feature: "cache", task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-1");
  const lead = bound(w.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: w.repo, reviewCommit: null, parentAgentId: "sup-1" }, "lead-1");
  const wt = join(w.home, "wt-T1"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "-b", "slp/cache/T1-1", wt, "main"]);
  const peer = bound(w.ctx, { role: "peer-impl", project: "demo", feature: "cache", task: "T1", worktree: wt, reviewCommit: null, parentAgentId: "lead-1" }, "peer-1");
  const store = w.ctx.stores.feature("demo", "cache");
  store.append({ feature: "cache", kind: "plan", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "p", path: "p", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts" }] } });
  store.append({ feature: "cache", kind: "assign", by_role: "lead", by_agent: "lead-1", data: { task: "T1", agentId: "peer-1", worktree: wt, branch: "slp/cache/T1-1", base: sh(wt, "git", ["rev-parse", "HEAD"]), attempt: 1 } });
  return { ...w, sup, lead, peer, wt, store };
}
const done = { kind: "completed" as const };

describe("turn_ended", () => {
  it("does not record history that an agent reload replays with new ids (T21 B-4)", async () => {
    const w = world();
    w.paseo.timelines.set("lead-1", [{ type: "user_message", text: "duyệt", messageId: "msg_1", timestamp: "2026-10-23T04:12:41.000Z" }]);
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    w.paseo.epochs.set("lead-1", "e2");
    w.paseo.timelines.set("lead-1", [
      { type: "user_message", text: "duyệt", messageId: "4347d244", timestamp: "2026-10-23T04:17:51.864Z" },
      { type: "user_message", text: "[SLP from supervisor · cache] Observation: plan v1 is not approved yet.", messageId: "d73f1998", timestamp: "2026-10-23T04:17:51.864Z" },
    ]);
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(w.store.all().filter((e) => e.kind === "human_message").map((e) => e.data.text)).toEqual(["duyệt"]);
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "human_replay_skipped")).toBe(true);
  });
  it("a reload after the ship package cannot turn an old \"duyệt\" into a ship approval (T21 B-4)", async () => {
    // Event times are fixed and ordered, so a recorded replay would come strictly after the package (review Codex 2026-10-23).
    const w = world();
    w.ctx.now = () => new Date("2026-10-23T05:00:00.000Z");
    w.paseo.timelines.set("sup-1", [{ type: "user_message", text: "duyệt", messageId: "msg_s1", timestamp: "2026-10-23T04:12:41.000Z" }]);
    await onTurnEnded(w.ctx, { agent: { id: "sup-1" }, outcome: done }); // the human approved the spec earlier
    w.store.append({ feature: "cache", kind: "ship_package", by_role: "lead", by_agent: "lead-1", data: { commit: "abc1234" } }, new Date("2026-10-23T06:00:00.000Z"));
    w.ctx.now = () => new Date("2026-10-23T07:00:00.000Z");
    w.paseo.epochs.set("sup-1", "e2"); // agent reload: the same history, new ids, new timestamps
    w.paseo.timelines.set("sup-1", [{ type: "user_message", text: "duyệt", messageId: "uuid-replayed", timestamp: "2026-10-23T07:00:00.000Z" }]);
    await onTurnEnded(w.ctx, { agent: { id: "sup-1" }, outcome: done });
    expect(humanMessagesFor(w.ctx, w.sup).some((e) => e.data.messageId === "uuid-replayed")).toBe(false);
    const q = verifyShipApproval(w.store.all(), humanMessagesFor(w.ctx, w.sup), { agentId: "sup-1", quote: "duyệt", commit: "abc1234", extraWords: ["cache"] });
    expect(q.ok).toBe(false);
  });
  it("names the reviewer, not a Peer, when the human messages it (T21 B-6)", async () => {
    const w = world();
    const rwt = join(w.home, "rev3"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-3");
    w.paseo.timelines.set("rev-3", [{ type: "user_message", text: "cat this", messageId: "h-r" }]);
    await onTurnEnded(w.ctx, { agent: { id: "rev-3" }, outcome: done });
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("The human messaged the reviewer of T1 directly"))).toBe(true);
  });
  it("tells the Supervisor, once, about an ordinary message the human sent to the Lead (spec §6.1)", async () => {
    const w = world();
    w.paseo.timelines.set("lead-1", [{ type: "user_message", text: "đơn vị lạ thì báo lỗi", messageId: "h-l1", timestamp: "2026-10-23T06:00:00.000Z" }]);
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    await w.ctx.router.flush();
    const toSup = [...w.paseo.sent.filter((s) => s.agentId === "sup-1"), ...w.ctx.router.pending().filter((p) => p.to.role === "supervisor")].filter((s) => s.text.includes("The human wrote to the Lead directly"));
    expect(toSup).toHaveLength(1);
  });
  it("records a human message to a Peer and tells its Lead", async () => {
    const w = world();
    w.paseo.timelines.set("peer-1", [{ type: "user_message", text: "đổi sang Redis đi", messageId: "h-1" }]);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.store.all().find((e) => e.kind === "human_message")!.data).toMatchObject({ agentId: "peer-1", text: "đổi sang Redis đi" });
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("The human messaged Peer T1 directly"))).toBe(true);
  });
  it("records human messages to the Supervisor in the project store", async () => {
    const w = world();
    w.paseo.timelines.set("sup-1", [{ type: "user_message", text: "ok duyệt", messageId: "h-2" }]);
    await onTurnEnded(w.ctx, { agent: { id: "sup-1" }, outcome: done });
    expect(w.ctx.stores.project("demo").all().map((e) => e.kind)).toEqual(["human_message"]);
  });
  it("schedules a resume on a limit stop and skips the rest of the pipeline", async () => {
    const w = world();
    w.paseo.usage = { requestId: "r", fetchedAt: "", providers: [{ providerId: "claude", displayName: "Claude", status: "available", planLabel: null, windows: [{ id: "5h", label: "5h", usedPct: 100, resetsAt: new Date(Date.now() + 3600_000).toISOString() }] }] };
    w.paseo.timelines.set("peer-1", [{ type: "assistant_message", text: "You've hit your usage limit · resets at 3pm" }]);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.ctx.resumes.jobs()).toHaveLength(1);
    expect(Date.parse(w.ctx.resumes.jobs()[0]!.at)).toBeGreaterThan(Date.now() + 3500_000);
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "limit_hit")).toBe(true);
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1")).toEqual([]);
  });
  it("counts resume attempts across resumes and tells the Supervisor once the cap is reached", async () => {
    const w = world({ limits: { resumeMaxAttempts: 1 } });
    const limited = { kind: "failed" as const, error: { message: "429 Too Many Requests" } };
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: limited });
    expect(w.ctx.resumes.due(new Date(Date.now() + 3 * 3600_000)).map((j) => j.attempt)).toEqual([1]);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: limited });
    await w.ctx.router.flush();
    expect(w.ctx.resumes.jobs()).toEqual([]);
    expect(w.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("still blocked"))).toBe(true);
  });
  it("commits and verifies after a reported turn and tells the Lead, with the Peer's status and report", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    const reportPath = join(w.home, "T1-1.md"); writeFileSync(reportPath, "Added a.ts. Concern: the TTL may be too short under load.");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done_with_concerns", message: "add a", reportPath } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(deriveFeature("cache", w.store.all()).tasks.get("T1")).toMatchObject({ evidenceOk: true });
    const toLead = w.paseo.sent.find((s) => s.agentId === "lead-1" && /T1 committed [0-9a-f]{7}, verify exit 0/.test(s.text))!;
    expect(toLead.text).toContain("Peer status: done_with_concerns — add a");
    expect(toLead.text).toContain("the TTL may be too short under load");
  });
  it("sends a blocked report with no changes to the Lead, not back to the Peer", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    const reportPath = join(w.home, "T1-1.md"); writeFileSync(reportPath, "Spec says TTL 60s, the contract says 300s. Which one?");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "blocked", message: "TTL conflict", reportPath } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    const toLead = w.paseo.sent.find((s) => s.agentId === "lead-1")!;
    expect(toLead.text).toContain("T1 is blocked; the Peer changed no files.");
    expect(toLead.text).toContain("the contract says 300s");
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1")).toEqual([]);
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "report_rejected")).toBe(false);
  });
  it("handles one agent's turn ends one at a time, so overlapping runs commit and verify once", async () => {
    const w = world();
    await onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await Promise.all([onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done }), onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done })]);
    expect(w.store.all().filter((e) => e.kind === "commit")).toHaveLength(1);
    expect(w.store.all().filter((e) => e.kind === "evidence")).toHaveLength(1);
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "report_rejected")).toBe(false);
  });
  it("tells the Supervisor, not the Peer, when the sandbox runner is broken", async () => {
    const w = world({ sandbox: { runner: ["/nonexistent/runner"] } });
    await onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("sandbox runner"))).toBe(true);
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1")).toEqual([]);
  });
  it("records a human message at turn start, before any tool runs", async () => {
    const w = world();
    w.paseo.timelines.set("sup-1", [{ type: "user_message", text: "ship đi", messageId: "h-9" }]);
    await onTurnStarted(w.ctx, "sup-1");
    expect(w.ctx.stores.project("demo").all().map((e) => e.data.text)).toEqual(["ship đi"]);
  });
  it("sends a failing verify back to the Peer", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "b.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add b" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("Verify failed"))).toBe(true);
  });
  it("does not nudge a Peer whose turn the human canceled", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: { kind: "canceled" } });
    expect(w.paseo.sent).toEqual([]);
  });
  it("tells another feature's Supervisor when a commit touches files in that feature's touch set", async () => {
    const w = world();
    const supL = bound(w.ctx, { role: "supervisor", project: "demo", feature: "login", task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-2");
    w.paseo.statuses.set(supL.agentId!, "running");
    w.ctx.stores.feature("demo", "login").append({ feature: "login", kind: "plan", by_role: "lead", by_agent: "lead-2", data: { version: 1, sha256: "q", path: "q", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }] } });
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.to.feature === "login" && p.text.includes("cache T1 committed files in your touch set: a.ts"))).toBe(true);
  });
  it("nudges a Peer that ended without a report, then tells the Lead", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "peer-1", text: expect.stringContaining("without slp_report") });
    onTurnStarted(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "lead-1", text: expect.stringContaining("stopped without reporting") });
  });
  it("invalidates a review that changed tracked files and retires the reviewer", async () => {
    const w = world();
    const rwt = join(w.home, "rev"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-1");
    writeFileSync(join(rwt, "README.md"), "tampered");
    w.ctx.toolCalls.set("rev-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "rev-1" }, outcome: done });
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "review_invalidated" && e.data.commit === "abc")).toBe(true);
    expect(w.ctx.identities.byAgent("rev-1")).toBeNull();
    expect(w.paseo.archived).toContain("rev-1");
  });
  it("passes a review to the Lead only after the reviewer's turn ends with a clean worktree", async () => {
    const w = world();
    const rwt = join(w.home, "rev2"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-2");
    w.store.append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: "rev-2", data: { task: "T1", commit: "abc", verdict: "pass", blocking: 0, findings: [] } });
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1")).toBe(false);
    w.ctx.toolCalls.set("rev-2", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "rev-2" }, outcome: done });
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.agentId === "rev-2")).toBe(true);
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("Review of T1 @abc: pass"))).toBe(true);
  });
  it("asks a Lead to checkpoint once when its context passes the ratio", async () => {
    const w = world();
    w.paseo.usageOf.set("lead-1", { contextWindowUsedTokens: 130_000, contextWindowMaxTokens: 200_000 });
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("slp_checkpoint"))).toHaveLength(1);
  });
  it("asks a Lead to checkpoint at rotation.contextTokens even when the ratio of a 1M window is low (rev 5.30: Opus 5.5 compacted at ~366K, never asked)", async () => {
    const w = world();
    w.paseo.usageOf.set("lead-1", { contextWindowUsedTokens: 260_000, contextWindowMaxTokens: 1_000_000 });
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("slp_checkpoint"))).toHaveLength(1);
  });
  it("does not ask below both thresholds", async () => {
    const w = world();
    w.paseo.usageOf.set("lead-1", { contextWindowUsedTokens: 240_000, contextWindowMaxTokens: 1_000_000 });
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("slp_checkpoint"))).toHaveLength(0);
  });
  it("ignores agents that are not SLP roles", async () => {
    const w = world();
    await onTurnEnded(w.ctx, { agent: { id: "stranger" }, outcome: done });
    expect(w.paseo.sent).toEqual([]);
  });
});

describe("permissions, archive, tick", () => {
  it("tells the Supervisor once when the spec or a permission has waited on the human too long", async () => {
    const w = world();
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s1", path: "p", premises: [] } });
    w.ctx.pendingPermissions.set("peer-1", { name: "Read", since: Date.now() });
    const later = new Date(Date.now() + 31 * 60_000);
    w.ctx.now = () => later;
    await tick(w.ctx);
    await tick(w.ctx);
    const toSup = w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("waited on the human")).map((p) => p.text);
    const sent = w.paseo.sent.filter((s) => s.agentId === "sup-1" && s.text.includes("waited on the human")).map((s) => s.text);
    const all = [...toSup, ...sent];
    expect(all.filter((t) => t.includes("approve spec v1"))).toHaveLength(1);
    expect(all.filter((t) => t.includes("permission Read"))).toHaveLength(1);
  });
  it("notifies the human at once, once per wait, and opens the Supervisor for the spec and the agent that asks for a permission", async () => {
    const w = world();
    const got: Array<{ title: string; body: string; key: string; open?: string }> = [];
    w.ctx.notifyHuman = (n) => { got.push(n); };
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s1", path: "p", premises: [] } });
    w.ctx.pendingPermissions.set("peer-1", { name: "Read", since: Date.now() });
    await tick(w.ctx);
    await tick(w.ctx);
    expect(got).toHaveLength(2);
    const spec = got.find((n) => n.body.includes("approve spec v1"));
    expect(spec?.open).toBe("sup-1");
    expect(spec?.title).toContain("cache");
    expect(got.find((n) => n.body.includes("permission Read"))?.open).toBe("peer-1");
    expect(new Set(got.map((n) => n.key)).size).toBe(2);
  });
  it("notifies the human a second time when the reminder to the Supervisor goes out", async () => {
    const w = world();
    const got: Array<{ title: string; body: string; key: string; open?: string }> = [];
    w.ctx.notifyHuman = (n) => { got.push(n); };
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s1", path: "p", premises: [] } });
    await tick(w.ctx);
    w.ctx.now = () => new Date(Date.now() + 31 * 60_000);
    await tick(w.ctx);
    await tick(w.ctx);
    expect(got).toHaveLength(2);
    expect(got[1]!.body).toContain("31 min");
    expect(got[1]!.key).not.toBe(got[0]!.key);
  });
  it("nudges about a spec-level challenge in words that are true now that the Supervisor decides it, and about a plan-level one as before (rev 5.24)", async () => {
    const w = world();
    w.store.append({ feature: "cache", kind: "challenge", by_role: "lead", by_agent: "lead-1", idPrefix: "C", data: { target: "D1", level: "spec", claim: "c" } });
    w.store.append({ feature: "cache", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "T1", level: "plan", claim: "c" } });
    const told = (agentId: string, role: string) => [...w.ctx.router.pending().filter((p) => p.to.role === role).map((p) => p.text), ...w.paseo.sent.filter((s) => s.agentId === agentId).map((s) => s.text)];
    w.ctx.now = () => new Date(Date.now() + 31 * 60_000);
    await tick(w.ctx);
    const lead = told("lead-1", "lead");
    expect(lead.filter((t) => /C1 on D1 is spec-level and has waited 31 min\. You cannot resolve it: if the Supervisor has not seen it, escalate it[\s\S]*otherwise remind the Supervisor/.test(t))).toHaveLength(1);
    expect(lead.filter((t) => /C2 has waited 31 min\. Resolve it \(slp_resolve \/ slp_rule\) or escalate it\./.test(t))).toHaveLength(1);
    w.ctx.now = () => new Date(Date.now() + 61 * 60_000);
    await tick(w.ctx);
    await tick(w.ctx);
    const sup = told("sup-1", "supervisor");
    expect(sup.filter((t) => /cache: spec-level challenge C1 on D1 has waited 61 min\. Decide it with slp_resolve when its outcome stays on your side, or take it to the human\./.test(t))).toHaveLength(1);
    expect(sup.filter((t) => /cache: challenge C2 on T1 has waited 61 min without an answer from the Lead\./.test(t))).toHaveLength(1);
  });
  it("does not ping the human at once for a spec version that follows an approved one, and reminds once, saying the Supervisor may approve it (rev 5.24)", async () => {
    const w = world();
    const got: Array<{ title: string; body: string; key: string; open?: string }> = [];
    w.ctx.notifyHuman = (n) => { got.push(n); };
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s1", path: "p", premises: [] } });
    w.store.append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "approve_spec", target: "s1", quote: "duyệt" } });
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 2, sha256: "s2", path: "p", premises: [] } });
    await tick(w.ctx);
    await tick(w.ctx);
    expect(got).toEqual([]);
    w.ctx.now = () => new Date(Date.now() + 31 * 60_000);
    await tick(w.ctx);
    await tick(w.ctx);
    await tick(w.ctx);
    const toSup = [...w.ctx.router.pending().filter((p) => p.to.role === "supervisor").map((p) => p.text), ...w.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text)].filter((t) => t.includes("the latest spec version has waited"));
    expect(toSup).toHaveLength(1);
    expect(toSup[0]).toMatch(/has waited 31 min for an approval[\s\S]*approve it now with slp_approve_spec[\s\S]*remind them in one line/);
    expect(got).toHaveLength(1);
    expect(got[0]!.body).toBe("Still waiting after 31 min: approve spec v2 (the Supervisor approves it instead when it only carries its amendments)");
  });

  it("does not remind the human about a feature that was halted or shipped", async () => {
    const w = world();
    const got: unknown[] = [];
    w.ctx.notifyHuman = (n) => { got.push(n); };
    w.store.append({ feature: "cache", kind: "spec", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s1", path: "p", premises: [] } });
    w.store.append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "đổi hướng" } });
    w.ctx.now = () => new Date(Date.now() + 31 * 60_000);
    await tick(w.ctx);
    await w.ctx.router.flush();
    expect([...w.ctx.router.pending(), ...w.paseo.sent].some((m) => m.text.includes("waited on the human"))).toBe(false);
    expect(got).toEqual([]);
  });
  it("finds a permission that was already pending when the plugin restarted (T21 row 24)", async () => {
    const w = world();
    w.paseo.pendingOf.set("lead-1", [{ id: "perm-1", name: "Read" }]);
    await reconcile(w.ctx);
    expect(w.ctx.pendingPermissions.get("lead-1")?.name).toBe("Read");
  });
  it("denies a Peer's paseo CLI at once and leaves a Lead's push to the human", async () => {
    const w = world();
    await onPermissionRequested(w.ctx, "peer-1", { id: "r1", name: "Bash", input: { command: "paseo ls" } });
    await onPermissionRequested(w.ctx, "lead-1", { id: "r2", name: "Bash", input: { command: "git push" } });
    expect(w.paseo.responses.map((r) => `${r.requestId}:${r.behavior}`)).toEqual(["r1:deny"]);
    expect(w.ctx.pendingPermissions.has("peer-1")).toBe(false);
    expect(w.ctx.pendingPermissions.has("lead-1")).toBe(true);
  });
  it("retires the identity of an archived agent", () => {
    const w = world();
    onAgentArchived(w.ctx, "sup-1");
    expect(w.ctx.identities.byAgent("sup-1")).toBeNull();
  });
  it("records a permission left to the human until it is resolved", async () => {
    const w = world();
    await onPermissionRequested(w.ctx, "lead-1", { id: "r3", name: "Read", input: { file_path: "/etc/hosts" } });
    expect(w.ctx.pendingPermissions.get("lead-1")?.name).toBe("Read");
    onPermissionResolved(w.ctx, "lead-1");
    expect(w.ctx.pendingPermissions.has("lead-1")).toBe(false);
  });
  it("retires agents the daemon lost, freeing their writer slot, and tells the parent role", async () => {
    const w = world();
    w.paseo.gone.add("peer-1");
    await reconcile(w.ctx);
    expect(w.ctx.identities.byAgent("peer-1")).toBeNull();
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("peer-impl T1 is gone"))).toBe(true);
    w.paseo.statuses.set("lead-1", "closed");
    await onAgentClosed(w.ctx, "lead-1");
    expect(w.ctx.identities.byAgent("lead-1")).toBeNull();
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("lead of cache is gone"))).toBe(true);
  });
  it("tells the Supervisor when its QA is lost before it submitted (rev 5.17)", async () => {
    const w = world();
    bound(w.ctx, { role: "qa", project: "demo", feature: "cache", task: null, worktree: w.repo, reviewCommit: "abc", parentAgentId: "sup-1" }, "qa-1");
    w.paseo.gone.add("qa-1");
    await reconcile(w.ctx);
    expect(w.ctx.identities.byAgent("qa-1")).toBeNull();
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("QA of cache is gone") && s.text.includes("Call slp_qa again"))).toBe(true);
  });
  it("keeps an agent whose runtime Paseo closed with a saved session, tells its parent in one line, and still delivers to it (rev 5.14, M-26)", async () => {
    const w = world();
    w.paseo.statuses.set("lead-1", "closed");
    w.paseo.persistenceOf.set("lead-1", { provider: "claude", sessionId: "s-1" });
    await onAgentClosed(w.ctx, "lead-1");
    expect(w.ctx.identities.byAgent("lead-1")).not.toBeNull();
    expect(w.store.all().at(-1)).toMatchObject({ kind: "ops", data: { type: "agent_closed", agentId: "lead-1", resumable: true } });
    w.ctx.router.enqueue({ role: "lead", project: "demo", feature: "cache" }, "[SLP plugin] the human approved");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1").map((s) => s.text)).toEqual(["[SLP plugin] the human approved"]);
    const told = w.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/runtime of the lead of cache closed[\s\S]*next message should reopen it[\s\S]*the plugin retires it and tells you/);
  });
  it("tells the Lead when a Peer's runtime closes and is kept, with what to do if it does not come back (review fix 2a)", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "closed");
    w.paseo.persistenceOf.set("peer-1", { provider: "claude", sessionId: "s-p" });
    await onAgentClosed(w.ctx, "peer-1");
    await w.ctx.router.flush();
    expect(w.ctx.identities.byAgent("peer-1")).not.toBeNull();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && /runtime of peer-impl T1 closed[\s\S]*slp_release T1/.test(s.text))).toHaveLength(1);
  });
  it("tells the Lead when a reviewer's runtime closes before its review counted", async () => {
    const w = world();
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: null, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-6");
    w.paseo.statuses.set("rev-6", "closed");
    w.paseo.persistenceOf.set("rev-6", { provider: "codex", sessionId: "s-r6" });
    await onAgentClosed(w.ctx, "rev-6");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("runtime of peer-review T1 closed"))).toHaveLength(1);
  });
  it("does not tell the Lead when a reviewer closes after its review counted: it is an idle close of a finished reviewer (huskit scheduling-1b4, 2026-12-11: 11 such notices, 3 read as the running reviewer dying)", async () => {
    const w = world();
    const rwt = join(w.home, "rev7"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-7");
    w.store.append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: "rev-7", data: { task: "T1", commit: "abc", verdict: "fail", blocking: 1, findings: [] } });
    w.ctx.toolCalls.set("rev-7", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "rev-7" }, outcome: done }); // the plugin counts the review and passes it to the Lead
    w.paseo.statuses.set("rev-7", "closed");
    w.paseo.persistenceOf.set("rev-7", { provider: "codex", sessionId: "s-r7" });
    await onAgentClosed(w.ctx, "rev-7");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("Review of T1 @abc: fail"))).toHaveLength(1);
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("runtime of peer-review T1 closed"))).toHaveLength(0);
    expect(w.store.all().filter((e) => e.kind === "ops" && e.data.type === "agent_closed" && e.data.agentId === "rev-7")).toMatchObject([{ data: { resumable: true, notified: false } }]);
    expect(w.ctx.identities.byAgent("rev-7")).not.toBeNull(); // kept: a message from the Lead still reopens it
  });
  it("tells the parent once while the closed agent runs no turn, records the repeat close, and still reports it gone (rev 5.22)", async () => {
    const w = world();
    w.paseo.statuses.set("lead-1", "closed");
    w.paseo.persistenceOf.set("lead-1", { provider: "claude", sessionId: "s-1" });
    await onAgentClosed(w.ctx, "lead-1");
    await onAgentClosed(w.ctx, "lead-1");
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done, replay: true }); // a reconcile replay is not a turn the agent ran
    await onAgentClosed(w.ctx, "lead-1");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "sup-1" && s.text.includes("runtime of the lead of cache closed"))).toHaveLength(1);
    const closes = w.store.all().filter((e) => e.kind === "ops" && e.data.type === "agent_closed" && e.data.agentId === "lead-1");
    expect(closes.map((e) => e.data.notified)).toEqual([undefined, false, false]);
    w.paseo.persistenceOf.delete("lead-1");
    await onAgentClosed(w.ctx, "lead-1");
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("lead of cache is gone"))).toBe(true);
  });
  it("still knows the parent heard of a close after a plugin reload (huskit check 2026-12-06)", async () => {
    const w = world();
    w.paseo.statuses.set("lead-1", "closed");
    w.paseo.persistenceOf.set("lead-1", { provider: "claude", sessionId: "s-1" });
    await onAgentClosed(w.ctx, "lead-1");
    w.ctx.flags.closeNotified = new PersistedSet(join(w.home, "close-notified.json")); // what a reload loads
    expect(w.ctx.flags.closeNotified.has("lead-1")).toBe(true);
    await onAgentClosed(w.ctx, "lead-1");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "sup-1" && s.text.includes("runtime of the lead of cache closed"))).toHaveLength(1);
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(new PersistedSet(join(w.home, "close-notified.json")).has("lead-1")).toBe(false);
  });
  it("keeps only the newest entries of a persisted set", () => {
    const file = join(tmpDir(), "s.json");
    const s = new PersistedSet(file, undefined, 2);
    s.add("a"); s.add("b"); s.add("c");
    expect([...new PersistedSet(file)]).toEqual(["b", "c"]);
  });
  it("tells the parent again after the closed agent ran a turn (rev 5.22)", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "closed");
    w.paseo.persistenceOf.set("peer-1", { provider: "claude", sessionId: "s-p" });
    await onAgentClosed(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await onAgentClosed(w.ctx, "peer-1");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("runtime of peer-impl T1 closed"))).toHaveLength(2);
  });
  it("retires a closed agent when a message to it fails, tells its parent it is gone, and drops the message (review fix 2b)", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "closed");
    w.paseo.persistenceOf.set("peer-1", { provider: "claude", sessionId: "s-p" });
    w.paseo.failSend.add("peer-1");
    w.ctx.router.enqueue({ role: "peer-impl", project: "demo", feature: "cache", task: "T1" }, "[SLP plugin] continue");
    await w.ctx.router.flush();
    await w.ctx.router.flush();
    expect(w.ctx.identities.byAgent("peer-1")).toBeNull();
    expect(w.ctx.router.pending().some((p) => p.text.includes("continue"))).toBe(false);
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("peer-impl T1 is gone"))).toHaveLength(1);
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "agent_closed" && e.data.agentId === "peer-1" && e.data.resumable === false)).toBe(true);
  });
  it("retires a closed agent with no saved session, and keeps one the daemon could not be asked about", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "closed"); // persistence null
    await onAgentClosed(w.ctx, "peer-1");
    expect(w.ctx.identities.byAgent("peer-1")).toBeNull();
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "agent_closed" && e.data.resumable === false)).toBe(true);
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("peer-impl T1 is gone"))).toBe(true);
    w.paseo.failRefresh.add("lead-1");
    await onAgentClosed(w.ctx, "lead-1");
    expect(w.ctx.identities.byAgent("lead-1")).not.toBeNull();
  });
  it("keeps a closed agent with a saved session on reconcile, and replays a closed Peer's turn end like an idle one's", async () => {
    const w = world();
    for (const id of ["lead-1", "peer-1"]) { w.paseo.statuses.set(id, "closed"); w.paseo.persistenceOf.set(id, { provider: "claude", sessionId: id }); }
    writeFileSync(join(w.wt, "a.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    await reconcile(w.ctx);
    expect(w.ctx.identities.byAgent("lead-1")).not.toBeNull();
    expect(w.ctx.identities.byAgent("peer-1")).not.toBeNull();
    expect(w.store.all().some((e) => e.kind === "commit" && e.data.task === "T1")).toBe(true);
  });
  it("leaves a Peer that waits for a resume alone on reconcile, so its old limit reply does not burn an attempt", async () => {
    const w = world({ limits: { resumeMaxAttempts: 1 } });
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() + 3600_000).toISOString(), attempt: 1 });
    w.paseo.timelines.set("peer-1", [{ type: "assistant_message", text: "You've hit your usage limit · resets at 3pm" }]);
    w.paseo.statuses.set("peer-1", "idle");
    await reconcile(w.ctx);
    await reconcile(w.ctx);
    expect(w.ctx.resumes.jobs().map((j) => [j.agentId, j.attempt])).toEqual([["peer-1", 1]]);
    expect(w.paseo.sent.some((s) => s.text.includes("still blocked"))).toBe(false);
  });
  it("delivers due resumes and nudges the Lead about unanswered challenges", async () => {
    const w = world();
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() - 1000).toISOString(), attempt: 1 });
    w.store.append({ feature: "cache", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "T1", level: "plan" } }, new Date(Date.now() - 31 * 60_000));
    await tick(w.ctx);
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("usage limit has reset"))).toBe(true);
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("C1 has waited"))).toBe(true);
  });
  it("never sends a resume into a running turn, and drops it when the agent starts working again", async () => {
    const w = world();
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() - 1000).toISOString(), attempt: 1 });
    w.paseo.statuses.set("peer-1", "running");
    await tick(w.ctx);
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("usage limit has reset"))).toBe(false);
    expect(w.ctx.resumes.jobs()).toEqual([]);
    w.ctx.resumes.schedule({ agentId: "lead-1", vendor: "claude", at: new Date(Date.now() + 3600_000).toISOString(), attempt: 2 });
    await onTurnStarted(w.ctx, "lead-1");
    expect(w.ctx.resumes.jobs()).toEqual([]);
    expect(w.ctx.resumes.attemptOf("lead-1")).toBe(2);
  });
  it("runs one tick at a time, so a resume is sent once even when ticks overlap", async () => {
    const w = world();
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() - 1000).toISOString(), attempt: 1 });
    await Promise.all([tick(w.ctx), tick(w.ctx)]);
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1" && s.text.includes("usage limit has reset"))).toHaveLength(1);
  });
  it("does not let one failing resume hold back the others", async () => {
    const w = world();
    const past = new Date(Date.now() - 1000).toISOString();
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() - 2000).toISOString(), attempt: 1 });
    w.ctx.resumes.schedule({ agentId: "lead-1", vendor: "claude", at: past, attempt: 1 });
    w.paseo.failSend.add("peer-1");
    await tick(w.ctx);
    await tick(w.ctx);
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("usage limit has reset"))).toBe(true);
    expect(w.ctx.resumes.jobs().map((j) => j.agentId)).toEqual(["peer-1"]);
  });
  it("keeps a resume whose send failed and delivers it on a later tick", async () => {
    const w = world();
    w.ctx.resumes.schedule({ agentId: "peer-1", vendor: "claude", at: new Date(Date.now() - 1000).toISOString(), attempt: 1 });
    w.paseo.failSend.add("peer-1");
    await tick(w.ctx);
    expect(w.ctx.resumes.jobs().map((j) => j.agentId)).toEqual(["peer-1"]);
    w.paseo.failSend.delete("peer-1");
    w.ctx.resumes.schedule({ ...w.ctx.resumes.jobs()[0]!, at: new Date(Date.now() - 1000).toISOString() }); // the minute of back-off has passed
    await tick(w.ctx);
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("usage limit has reset"))).toBe(true);
    expect(w.ctx.resumes.jobs()).toEqual([]);
    expect(w.ctx.resumes.attemptOf("peer-1")).toBe(1);
  });
  it("nudges about an overdue C1 in each feature, not only the first", async () => {
    const w = world();
    bound(w.ctx, { role: "lead", project: "demo", feature: "login", task: null, worktree: w.repo, reviewCommit: null, parentAgentId: null }, "lead-2");
    const old = new Date(Date.now() - 31 * 60_000);
    for (const f of ["cache", "login"]) w.ctx.stores.feature("demo", f).append({ feature: f, kind: "challenge", by_role: "peer-impl", by_agent: "p", idPrefix: "C", data: { target: "T1", level: "plan" } }, old);
    await tick(w.ctx);
    expect(w.paseo.sent.filter((s) => s.text.includes("C1 has waited")).map((s) => s.agentId).sort()).toEqual(["lead-1", "lead-2"]);
  });
});

describe("tick with a corrupt feature log", () => {
  it("still nudges the other features and flushes the router", async () => {
    const w = world();
    const logs: string[] = []; w.ctx.log = (m) => { logs.push(m); };
    const bad = w.ctx.stores.featureDir("demo", "aaa"); mkdirSync(bad, { recursive: true }); // sorts before "cache"
    writeFileSync(join(bad, "events.jsonl"), "not json\n");
    w.store.append({ feature: "cache", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "T1", level: "plan" } }, new Date(Date.now() - 31 * 60_000));
    await tick(w.ctx);
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && s.text.includes("C1 has waited"))).toBe(true);
    expect(logs.some((m) => m.includes("demo/aaa"))).toBe(true);
  });
});

describe("reconcile after a restart", () => {
  it("opens every feature store, so a torn last line is logged even when no agent is left", async () => {
    const w = makeCtx();
    const dir = w.ctx.stores.featureDir("demo", "cache"); mkdirSync(dir, { recursive: true });
    const file = join(dir, "events.jsonl");
    appendFileSync(file, '{"seq":1,"ts":"2026'); // the plugin died mid-append
    await reconcile(w.ctx);
    // Read the file, not the store: asking the registry would open the store and log the cut itself.
    expect(readFileSync(file, "utf8")).toContain('"type":"log_truncated"');
    expect(w.ctx.stores.feature("demo", "cache").all().some((e) => e.kind === "ops" && e.data.type === "log_truncated")).toBe(true);
  });
  it("opens the other feature stores even when one feature's log is corrupt", async () => {
    const w = makeCtx();
    const logs: string[] = []; w.ctx.log = (m) => { logs.push(m); };
    const bad = w.ctx.stores.featureDir("demo", "aaa"); mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "events.jsonl"), "not json\n");
    const torn = w.ctx.stores.featureDir("demo", "bbb"); mkdirSync(torn, { recursive: true });
    appendFileSync(join(torn, "events.jsonl"), '{"seq":1,"ts":"2026');
    await expect(reconcile(w.ctx)).resolves.toBeUndefined();
    expect(logs.some((m) => m.includes("demo/aaa"))).toBe(true);
    expect(readFileSync(join(torn, "events.jsonl"), "utf8")).toContain('"type":"log_truncated"');
    expect(w.ctx.stores.project("demo").all().some((e) => e.kind === "ops" && e.data.type === "reconcile")).toBe(true);
  });
  it("keeps reconciling the other agents when one agent's reconcile throws", async () => {
    const w = world();
    const logs: string[] = []; w.ctx.log = (m) => { logs.push(m); };
    writeFileSync(join(w.wt, "a.ts"), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    rmSync(w.wt, { recursive: true, force: true }); // the first Peer's worktree is gone
    bound(w.ctx, { role: "supervisor", project: "demo", feature: "login", task: null, worktree: null, reviewCommit: null, parentAgentId: null }, "sup-2");
    bound(w.ctx, { role: "lead", project: "demo", feature: "login", task: null, worktree: w.repo, reviewCommit: null, parentAgentId: "sup-2" }, "lead-2");
    const wt2 = join(w.home, "wt-login-T1"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "-b", "slp/login/T1-1", wt2, "main"]);
    bound(w.ctx, { role: "peer-impl", project: "demo", feature: "login", task: "T1", worktree: wt2, reviewCommit: null, parentAgentId: "lead-2" }, "peer-2");
    const login = w.ctx.stores.feature("demo", "login");
    login.append({ feature: "login", kind: "plan", by_role: "lead", by_agent: "lead-2", data: { version: 1, sha256: "q", path: "q", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" }] } });
    login.append({ feature: "login", kind: "assign", by_role: "lead", by_agent: "lead-2", data: { task: "T1", agentId: "peer-2", worktree: wt2, branch: "slp/login/T1-1", base: sh(wt2, "git", ["rev-parse", "HEAD"]), attempt: 1 } });
    writeFileSync(join(wt2, "b.ts"), "y");
    login.append({ feature: "login", kind: "report", by_role: "peer-impl", by_agent: "peer-2", data: { task: "T1", status: "done", message: "add b" } });
    await expect(reconcile(w.ctx)).resolves.toBeUndefined();
    // Rev 5.14 (M-8): the replayed turn's failure is recorded and reported, not only logged.
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "report_failed" && e.data.agentId === "peer-1")).toBe(true);
    expect(logs.some((m) => m.includes("after the turn of peer-impl peer-1"))).toBe(true);
    expect(login.all().some((e) => e.kind === "commit")).toBe(true);
    expect(w.ctx.stores.project("demo").all().some((e) => e.kind === "ops" && e.data.type === "reconcile")).toBe(true);
  });
  it("does not nudge an idle Peer for a missing report after a restart, and keeps its nudge budget", async () => {
    const w = world(); // fresh ctx maps: toolCalls and turnStarts are empty, as after a restart
    await reconcile(w.ctx);
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1")).toEqual([]);
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1")).toBe(false);
    await onTurnStarted(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.paseo.sent.at(-1)).toMatchObject({ agentId: "peer-1", text: expect.stringContaining("without slp_report") });
  });
});

describe("messages to SLP agents go through the router", () => {
  function reportFailingVerify(w: ReturnType<typeof world>) {
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "b.ts"), "x"); // verify wants a.ts
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add b" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
  }
  const heldFor = (w: ReturnType<typeof world>, agentId: string, role: string, needle: string) => ({
    sentNow: w.paseo.sent.filter((s) => s.agentId === agentId),
    pending: w.ctx.router.pending().some((p) => p.to.role === role && p.text.startsWith("[SLP plugin] ") && p.text.includes(needle)),
  });
  it("holds a failing-verify message for a Peer that is running again, then delivers it when idle", async () => {
    const w = world();
    reportFailingVerify(w);
    w.paseo.statuses.set("peer-1", "running");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(heldFor(w, "peer-1", "peer-impl", "Verify failed")).toEqual({ sentNow: [], pending: true });
    w.paseo.statuses.set("peer-1", "idle");
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("Verify failed"))).toBe(true);
    expect(w.ctx.router.pending()).toEqual([]);
  });
  it("holds a rejected-report message for a Peer that is running again", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "nothing" } }); // no changes: rejected
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    w.paseo.statuses.set("peer-1", "running");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(heldFor(w, "peer-1", "peer-impl", "was not committed")).toEqual({ sentNow: [], pending: true });
    w.paseo.statuses.set("peer-1", "idle");
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("was not committed"))).toBe(true);
  });
  it("holds the no-report nudge for a Peer that is running again", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    w.paseo.statuses.set("peer-1", "running");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(heldFor(w, "peer-1", "peer-impl", "without slp_report")).toEqual({ sentNow: [], pending: true });
    w.paseo.statuses.set("peer-1", "idle");
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("without slp_report"))).toBe(true);
  });
  it("holds the checkpoint request for a Lead that is running again", async () => {
    const w = world();
    w.paseo.usageOf.set("lead-1", { contextWindowUsedTokens: 130_000, contextWindowMaxTokens: 200_000 });
    w.paseo.statuses.set("lead-1", "running");
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: done });
    expect(heldFor(w, "lead-1", "lead", "slp_checkpoint")).toEqual({ sentNow: [], pending: true });
    w.paseo.statuses.set("lead-1", "idle");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1" && s.text.includes("slp_checkpoint"))).toHaveLength(1);
  });
  it("still tells the Lead and the Peer when the touch-set alert cannot read a sibling feature's log", async () => {
    const w = world();
    const dir = w.ctx.stores.featureDir("demo", "login"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "events.jsonl"), "not json\n"); // a corrupt sibling log makes featuresTouching throw
    reportFailingVerify(w);
    await expect(onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done })).resolves.toBeUndefined();
    expect(w.paseo.sent.some((s) => s.agentId === "lead-1" && /T1 committed [0-9a-f]{7}, verify failed \(exit 1\) ✗/.test(s.text))).toBe(true);
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("Verify failed"))).toBe(true);
  });
});

describe("post-turn failures and verify reasons (rev 5.14, M-8, M-18)", () => {
  const reportT1 = (w: ReturnType<typeof world>, file = "a.ts") => {
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, file), "x");
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
  };
  const to = (w: ReturnType<typeof world>, agentId: string, needle: string) => w.paseo.sent.filter((s) => s.agentId === agentId && s.text.includes(needle));
  it("records a failed commit as ops report_failed and tells the Lead and the Peer once", async () => {
    const w = world();
    reportT1(w);
    const gitDir = sh(w.wt, "git", ["rev-parse", "--absolute-git-dir"]);
    writeFileSync(join(gitDir, "index.lock"), ""); // a git that died mid-write
    await expect(onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done })).resolves.toBeUndefined();
    const failed = w.store.all().filter((e) => e.kind === "ops" && e.data.type === "report_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.data).toMatchObject({ task: "T1", agentId: "peer-1", error: expect.stringMatching(/index\.lock/) });
    expect(to(w, "lead-1", "could not commit or verify the Peer's report")).toHaveLength(1);
    expect(to(w, "peer-1", "could not commit or verify your report")).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 5));
    onTurnStarted(w.ctx, "peer-1");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done }); // the same report fails the same way: no second notice
    await w.ctx.router.flush();
    expect(w.store.all().filter((e) => e.kind === "ops" && e.data.type === "report_failed")).toHaveLength(1);
    expect(to(w, "lead-1", "could not commit or verify")).toHaveLength(1);
    expect(to(w, "peer-1", "could not commit or verify")).toHaveLength(1);
  });
  it("records report_failed naming a secret the Peer committed itself, and tells the Lead and the Peer (rev 5.17)", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x"); writeFileSync(join(w.wt, ".env"), "K=1");
    sh(w.wt, "git", ["add", "-f", "."]); sh(w.wt, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "peer"]);
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add" } });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.store.all().some((e) => e.kind === "commit")).toBe(false);
    expect(w.store.all().find((e) => e.kind === "ops" && e.data.type === "report_failed")!.data.error).toMatch(/own commits .*include files the plugin never commits: \.env\./);
    expect(to(w, "lead-1", "never commits: .env")).toHaveLength(1);
    expect(to(w, "peer-1", "never commits: .env")[0]!.text).toMatch(/must not run git/);
    // Not the generic "fix it" notices: the Peer cannot fix its own git without git (final review 2026-12-01).
    const lead = to(w, "lead-1", "never commits: .env")[0]!.text;
    expect(lead).toMatch(/slp_release the task, then slp_spawn a new Peer/);
    expect(lead).not.toMatch(/have the Peer fix it/);
    const peer = to(w, "peer-1", "never commits: .env")[0]!.text;
    expect(peer).toMatch(/Do not run git; the Lead has been told and will release the task\. End your turn\./);
    expect(peer).not.toMatch(/fix it and slp_report again/);
  });
  it("names a timeout and tracked files the verify changed, to the Peer and the Lead", async () => {
    const w = world({ limits: { verifyTimeoutSeconds: 42 } });
    const real = w.ctx.run;
    w.ctx.run = async (runner, wt, command, t) => (command.includes("test -f a.ts") ? { exitCode: null, timedOut: true, durationMs: 42_000, stdoutTail: "", stderrTail: "still running" } : real(runner, wt, command, t));
    reportT1(w);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(to(w, "peer-1", "Verify failed on")[0]!.text).toMatch(/\(timed out after 42 s\)/);
    expect(to(w, "lead-1", "verify failed (timed out after 42 s) ✗")).toHaveLength(1);
    const v = world();
    const realV = v.ctx.run;
    v.ctx.run = async (runner, wt, command, t) => { if (command.includes("test -f a.ts")) writeFileSync(join(wt, "README.md"), "rewritten by verify\n"); return realV(runner, wt, command, t); };
    reportT1(v);
    await onTurnEnded(v.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(to(v, "peer-1", "Verify failed on")[0]!.text).toMatch(/\(verify changed tracked files: README\.md\)/);
    expect(to(v, "lead-1", "verify failed (verify changed tracked files: README.md) ✗")).toHaveLength(1);
  });
  it("does not take a challenge's repro exit code for the task's verify on the same commit", async () => {
    const w = world();
    reportT1(w, "b.ts"); // verify wants a.ts: exit 1
    w.store.append({ feature: "cache", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", refs: ["T1"], data: { target: "T1", level: "plan", claim: "c", evidence: "e", repro_command: "exit 7", task: "T1" } });
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.store.all().some((e) => e.kind === "evidence" && e.data.scope === "challenge" && e.data.exitCode === 7)).toBe(true);
    expect(to(w, "peer-1", "Verify failed on")[0]!.text).toMatch(/\(exit 1\)/);
  });
});

describe("report notices (T21 B-5, B-7)", () => {
  const reportT1 = (w: ReturnType<typeof world>, extra: Record<string, unknown> = {}) =>
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a", ...extra } });
  const turn = async (w: ReturnType<typeof world>, reported = false) => {
    await new Promise((r) => setTimeout(r, 5));
    onTurnStarted(w.ctx, "peer-1");
    if (reported) w.ctx.toolCalls.set("peer-1", Date.now() + 1);
  };
  const leadNotices = (w: ReturnType<typeof world>, re: RegExp) => w.paseo.sent.filter((s) => s.agentId === "lead-1" && re.test(s.text)).length;

  it("tells the Lead about a commit once, and does not nudge a Peer that already reported (T21 B-5, B-7)", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    reportT1(w);
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(leadNotices(w, /T1 committed/)).toBe(1);
    for (let i = 0; i < 2; i++) { await turn(w); await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done }); } // the human chats with the Peer
    await w.ctx.router.flush();
    expect(leadNotices(w, /T1 committed/)).toBe(1);
    expect(w.ctx.router.pending().filter((p) => p.text.includes("T1 committed"))).toHaveLength(0);
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("without slp_report"))).toBe(false);
    expect(w.store.all().filter((e) => e.kind === "ops" && e.data.type === "report_notified")).toHaveLength(1);
  });
  it("nudges a Peer that keeps changing files after its report without reporting, then escalates to the Lead", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    reportT1(w);
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    const limit = w.ctx.config.limits.noReportNudges;
    for (let i = 0; i <= limit; i++) { // the Lead asked for a fix; the Peer edits but never calls slp_report
      await turn(w);
      writeFileSync(join(w.wt, "a.ts"), `y${i}`);
      await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    }
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1" && s.text.includes("without slp_report"))).toHaveLength(limit);
    expect(leadNotices(w, /stopped without reporting/)).toBe(1);
  });
  it("does not count files the plugin deliberately left uncommitted as new work", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    writeFileSync(join(w.wt, ".env"), "TOKEN=fake");
    reportT1(w);
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await turn(w); // a chat turn with no edits; .env is still there, excluded by the plugin
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await w.ctx.router.flush();
    expect(w.paseo.sent.some((s) => s.agentId === "peer-1" && s.text.includes("without slp_report"))).toBe(false);
  });
  it("tells the Lead again on a new report of an unchanged commit (it carries the Peer's answer)", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    reportT1(w);
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await turn(w, true);
    reportT1(w, { report: "edge case 2d checked, no change needed" });
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await w.ctx.router.flush();
    expect(leadNotices(w, /T1 committed/)).toBe(2);
  });
  it("tells the Lead about a blocked report once", async () => {
    const w = world();
    onTurnStarted(w.ctx, "peer-1");
    reportT1(w, { status: "blocked", report: "needs the Redis contract" });
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    for (let i = 0; i < 2; i++) { await turn(w); await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done }); }
    await w.ctx.router.flush();
    expect(leadNotices(w, /T1 is blocked/)).toBe(1);
  });
  it("records no notice key while the router queue is not on disk, so the notice is sent again", async () => {
    const w = world();
    const file = join(w.home, "router.json");
    rmSync(file, { force: true }); mkdirSync(file); // every write of router.json now fails
    onTurnStarted(w.ctx, "peer-1");
    writeFileSync(join(w.wt, "a.ts"), "x");
    reportT1(w);
    w.ctx.toolCalls.set("peer-1", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "report_notified")).toBe(false);
    await turn(w);
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    await w.ctx.router.flush();
    expect(leadNotices(w, /T1 committed/)).toBe(2);
  });
  it("does not nudge a reviewer whose review already counted", async () => {
    const w = world();
    const rwt = join(w.home, "rev4"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-4");
    w.store.append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: "rev-4", data: { task: "T1", commit: "abc", verdict: "pass", blocking: 0, findings: [] } });
    w.ctx.toolCalls.set("rev-4", Date.now() + 1);
    await onTurnEnded(w.ctx, { agent: { id: "rev-4" }, outcome: done });
    await new Promise((r) => setTimeout(r, 5));
    onTurnStarted(w.ctx, "rev-4");
    await onTurnEnded(w.ctx, { agent: { id: "rev-4" }, outcome: done });
    expect(w.paseo.sent.some((s) => s.agentId === "rev-4" && s.text.includes("without slp_report"))).toBe(false);
  });
  it("tells a reviewer to finish with slp_review, not slp_report (rev 5.10 F4)", async () => {
    const w = world();
    const rwt = join(w.home, "rev5"); sh(w.repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", rwt, "main"]);
    bound(w.ctx, { role: "peer-review", project: "demo", feature: "cache", task: "T1", worktree: rwt, reviewCommit: "abc", parentAgentId: "lead-1" }, "rev-5");
    onTurnStarted(w.ctx, "rev-5");
    await onTurnEnded(w.ctx, { agent: { id: "rev-5" }, outcome: done });
    await w.ctx.router.flush();
    const nudge = w.paseo.sent.find((s) => s.agentId === "rev-5")?.text ?? "";
    expect(nudge).toContain("without slp_review, slp_challenge or slp_ask");
    expect(nudge).not.toContain("slp_report");
  });
});

describe("rev 5.15: smoke 2026-11-22 fixes", () => {
  it("records a failed turn, tells the Supervisor when it was the Lead's, and the next message restarts the agent in error (S1)", async () => {
    const w = world();
    w.paseo.statuses.set("lead-1", "error");
    await onTurnEnded(w.ctx, { agent: { id: "lead-1" }, outcome: { kind: "failed", error: { message: "Codex app-server exited with code null and signal SIGKILL" } } });
    expect(w.store.all().at(-1)).toMatchObject({ kind: "ops", data: { type: "turn_failed", agentId: "lead-1", role: "lead", error: expect.stringContaining("SIGKILL") } });
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "sup-1" && /lead of cache stopped with an error[\s\S]*next message to it restarts it/.test(s.text))).toHaveLength(1);
    w.ctx.router.enqueue({ role: "lead", project: "demo", feature: "cache" }, "[SLP plugin] go on");
    await w.ctx.router.flush();
    expect(w.paseo.sent.filter((s) => s.agentId === "lead-1").map((s) => s.text)).toEqual(["[SLP plugin] go on"]);
  });
  it("nudges a Peer in error after a failed turn, and the nudge reaches it (S1)", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "error");
    writeFileSync(join(w.wt, "a.ts"), "x");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: { kind: "failed", error: { message: "exited" } } });
    await w.ctx.router.flush();
    expect(w.store.all().some((e) => e.kind === "ops" && e.data.type === "turn_failed" && e.data.agentId === "peer-1")).toBe(true);
    expect(w.paseo.sent.filter((s) => s.agentId === "peer-1" && s.text.includes("You ended your turn without slp_report"))).toHaveLength(1);
  });
  it("records a close the daemon could not be asked about, but tells nobody: quitting Paseo does that to every agent (S2)", async () => {
    const w = world();
    w.paseo.failRefresh.add("lead-1");
    await onAgentClosed(w.ctx, "lead-1");
    await w.ctx.router.flush();
    expect(w.store.all().at(-1)).toMatchObject({ kind: "ops", data: { type: "agent_closed", agentId: "lead-1", resumable: null } });
    expect(w.ctx.identities.byAgent("lead-1")).not.toBeNull();
    expect(w.paseo.sent.filter((s) => s.agentId === "sup-1")).toEqual([]);
    expect(w.ctx.router.pending()).toEqual([]);
  });
  it("drops a Peer's queued nudge once its report is committed (S4)", async () => {
    const w = world();
    w.paseo.statuses.set("peer-1", "running");
    writeFileSync(join(w.wt, "a.ts"), "x");
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done });
    expect(w.ctx.router.pending().filter((p) => p.key === "nudge:peer-1")).toHaveLength(1);
    w.store.append({ feature: "cache", kind: "report", by_role: "peer-impl", by_agent: "peer-1", data: { task: "T1", status: "done", message: "add a" } });
    await onTurnEnded(w.ctx, { agent: { id: "peer-1" }, outcome: done, replay: true });
    expect(w.store.all().some((e) => e.kind === "commit" && e.data.task === "T1")).toBe(true);
    expect(w.ctx.router.pending().filter((p) => p.key === "nudge:peer-1")).toEqual([]);
  });
  it("sends no reminders for a feature with no agent left, and drops its queued messages once, with an event (S5)", async () => {
    const w = world();
    w.store.append({ feature: "cache", kind: "challenge", by_role: "peer-impl", by_agent: "peer-1", idPrefix: "C", data: { target: "T1", level: "plan" } }, new Date(Date.now() - 10 * 24 * 3600_000));
    for (const i of [w.sup, w.lead, w.peer]) w.ctx.identities.retire(i.tokenHash);
    w.ctx.router.enqueue({ role: "lead", project: "demo", feature: "cache" }, "[SLP plugin] C1 has waited");
    await tick(w.ctx); await tick(w.ctx);
    expect(w.ctx.router.pending()).toEqual([]);
    expect(w.paseo.sent).toEqual([]);
    expect(w.store.all().filter((e) => e.kind === "ops" && e.data.type === "messages_dropped").map((e) => e.data.count)).toEqual([1]);
  });
});

describe("permission decisions by role (rev 5.17)", () => {
  it("leaves a Supervisor's request pending for the human", async () => {
    const { ctx, paseo } = makeCtx();
    bound(ctx, { role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null }, "sup-1");
    await onPermissionRequested(ctx, "sup-1", { id: "q1", name: "Bash", input: { command: "pnpm add zod" } });
    expect(paseo.responses.find((r) => r.requestId === "q1")).toBeUndefined();
    expect(ctx.pendingPermissions.has("sup-1")).toBe(true);
  });
  it("denies a Peer's request at once instead of leaving it to a tab nobody watches", async () => {
    const { ctx, paseo } = makeCtx();
    bound(ctx, { role: "peer-impl", project: "demo", feature: "f", task: "T1", reviewCommit: null, parentAgentId: "lead-1", worktree: "/w" }, "peer-1");
    await onPermissionRequested(ctx, "peer-1", { id: "q3", name: "WebFetch", input: { url: "https://docs.example.com/" } });
    expect(paseo.responses.find((r) => r.requestId === "q3")).toMatchObject({ behavior: "deny", message: expect.stringMatching(/slp_ask/) });
    expect(ctx.pendingPermissions.has("peer-1")).toBe(false);
  });
});
