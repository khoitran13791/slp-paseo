import { describe, expect, it } from "vitest";
import { finalReviewMissing } from "../server/finalReview";
import { agreedFixesForBrief, countedTaskReviews, outsideSpecBlocker, outsideSpecLines, outsideSpecState, settledForBrief } from "../server/outsideSpec";
import type { SlpEvent } from "../server/store/events";

let seq = 0;
const ev = (kind: string, data: Record<string, unknown>, by_agent: string | null = null, id: string | null = null): SlpEvent =>
  ({ seq: ++seq, ts: `2026-12-12T00:00:${String(seq).padStart(2, "0")}.000Z`, feature: "cache", kind, id, by_role: "plugin", by_agent, refs: [], supersedes: null, data }) as unknown as SlpEvent;
const review = (agent: string, commit: string, findings: unknown[], task = "T1") => ev("review", { task, commit, verdict: "pass", blocking: 0, findings }, agent);
const checked = (agent: string, commit: string, task = "T1") => ev("ops", { type: "review_checked", task, commit, agentId: agent });
const outside = (issue: string) => ({ severity: "outside_spec", file: "a.ts", line: 3, issue });
const ruling = (id: string, findings: unknown[], reviewOf = "T1") => ev("ruling", { decision: "d", reason: "r", cost_if_wrong: "c", settle: { review: reviewOf, findings } }, "lead-1", id);
const answer = (id: string, verdict: "agree" | "object", asked_human = false) => ev("settle", { ruling: id, verdict, note: "n", asked_human }, "sup-1");
const state = (events: SlpEvent[], commit = "c1") => outsideSpecState(events, "T1", countedTaskReviews(events, "T1", commit));
const blocker = (events: SlpEvent[], commit = "c1") => outsideSpecBlocker(events, "T1", countedTaskReviews(events, "T1", commit), commit);

describe("findings outside the spec (rev 5.23)", () => {
  it("counts a review only after the plugin checked it, and only the latest of each reviewer", () => {
    const first = review("rev-1", "c1", [outside("old")]);
    const events = [first, checked("rev-1", "c1"), review("rev-1", "c1", [outside("new")])];
    expect(countedTaskReviews(events, "T1", "c1")).toEqual([first]);
    const second = events[2]!;
    expect(countedTaskReviews([...events, checked("rev-1", "c1")], "T1", "c1")).toEqual([second]);
    expect(countedTaskReviews(events, "T1", "c2")).toEqual([]);
  });
  it("asks for nothing when no counted review holds a finding outside the spec, old reviews included", () => {
    const old = [review("rev-1", "c1", [{ severity: "blocking", file: "a.ts", issue: "no spec field: recorded before rev 5.23" }, { severity: "non_blocking", file: "a.ts", issue: "name" }]), checked("rev-1", "c1")];
    expect(state(old).findings).toEqual([]);
    expect(blocker(old)).toBeNull();
    expect(blocker([])).toBeNull();
  });
  it("blocks until a ruling settles every finding and the Supervisor agrees", () => {
    const events = [review("rev-1", "c1", [outside("two tabs overwrite")]), checked("rev-1", "c1")];
    expect(blocker(events)).toMatch(/T1 has 1 finding outside the spec on c1 that nobody settled: the Lead decides each one[\s\S]*slp_rule with settle[\s\S]*the Supervisor then answers with slp_settle/);
    events.push(ruling("R1", [{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]));
    expect(blocker(events)).toMatch(/R1 settles them, and the Supervisor has not answered yet \(slp_settle \{ruling: "R1"\}\); the Lead can remind it with slp_send$/);
    events.push(answer("R1", "agree"));
    expect(state(events)).toMatchObject({ answer: "agree", fix: 0 });
    expect(blocker(events)).toBeNull();
  });
  it("keeps blocking after an objection, and after an agreed ruling that says fix", () => {
    const base = [review("rev-1", "c1", [outside("prints a key")]), checked("rev-1", "c1")];
    const objected = [...base, ruling("R1", [{ finding: "prints a key", do: "drop", why: "rare" }]), answer("R1", "object")];
    expect(blocker(objected)).toMatch(/; the Supervisor objected to R1\. The Lead records a revised ruling \(slp_rule with settle\); if the two still disagree, the Supervisor asks the human and the Lead records the ruling that follows the answer$/);
    const revised = [...objected, ruling("R2", [{ finding: "prints a key", do: "fix", why: "a credential must not reach a log" }]), answer("R2", "agree")];
    expect(state(revised)).toMatchObject({ answer: "agree", fix: 1 });
    expect(blocker(revised)).toMatch(/R2 settles 1 finding of T1 as "fix"[\s\S]*reviewed again/);
  });
  it("does not let a ruling recorded before a review settle that review", () => {
    const events = [
      review("rev-1", "c1", [outside("a")]), checked("rev-1", "c1"), ruling("R1", [{ finding: "a", do: "later", why: "w" }]), answer("R1", "agree"),
      review("rev-2", "c2", [outside("b")]), checked("rev-2", "c2"),
    ];
    expect(blocker(events, "c1")).toBeNull();
    expect(blocker(events, "c2")).toMatch(/nobody settled/);
  });
  it("sums the findings of every reviewer of the commit", () => {
    const events = [review("rev-1", "c1", [outside("a")]), checked("rev-1", "c1"), review("rev-2", "c1", [outside("b"), outside("c")]), checked("rev-2", "c1")];
    expect(state(events).findings).toHaveLength(3);
    expect(blocker(events)).toMatch(/T1 has 3 findings outside the spec/);
  });
  it("lists agreed settlements for the ship package, and names the human when they were asked", () => {
    const events = [
      review("rev-1", "c1", [outside("a"), outside("b")]), checked("rev-1", "c1"),
      ruling("R1", [{ finding: "a", do: "later", why: "rare" }, { finding: "b", do: "drop", why: "not a bug" }]), answer("R1", "agree"),
      review("rev-9", "h1", [outside("c")], "final"), checked("rev-9", "h1", "final"),
      ruling("R2", [{ finding: "c", do: "fix", why: "loses data" }], "final"), answer("R2", "agree", true),
      ruling("R3", [{ finding: "never answered", do: "drop", why: "w" }]),
    ];
    expect(outsideSpecLines(events)).toEqual([
      "- T1 (R1, Lead and Supervisor): left for later: a. Why: rare",
      "- T1 (R1, Lead and Supervisor): dropped: b. Why: not a bug",
      "- final (R2, the human): fix now: c. Why: loses data",
    ]);
  });
  it("tells the next reviewer what was left unfixed on purpose, not what was sent back to fix", () => {
    const events = [
      review("rev-1", "c1", [outside("a"), outside("b")]), checked("rev-1", "c1"),
      ruling("R1", [{ finding: "a", do: "later", why: "rare" }, { finding: "b", do: "fix", why: "data" }]), answer("R1", "agree"),
    ];
    expect(settledForBrief(events, "T1")).toEqual(["- later (R1): a"]);
    expect(settledForBrief(events, "T2")).toEqual([]);
  });
  it("tells the next reviewer what an agreed settlement sent back to fix, and nothing from a ruling not agreed", () => {
    const events = [
      review("rev-1", "c1", [outside("a"), outside("b")]), checked("rev-1", "c1"),
      ruling("R1", [{ finding: "a", do: "later", why: "rare" }, { finding: "b", do: "fix", why: "data" }]), answer("R1", "agree"),
      ruling("R2", [{ finding: "a", do: "fix", why: "w" }, { finding: "b", do: "fix", why: "w" }]), answer("R2", "object"),
      ruling("R3", [{ finding: "a", do: "fix", why: "w" }, { finding: "b", do: "fix", why: "w" }]),
    ];
    expect(agreedFixesForBrief(events, "T1")).toEqual(["- fix (R1): b"]);
    expect(agreedFixesForBrief(events, "T2")).toEqual([]);
  });
  it("does not let a ruling settle findings it never listed: a second reviewer's review checked after the ruling", () => {
    const events = [
      review("rev-1", "c1", [outside("a")]), checked("rev-1", "c1"),
      review("rev-2", "c1", [outside("b"), outside("c")]),
      ruling("R1", [{ finding: "a", do: "later", why: "rare" }]), answer("R1", "agree"),
      checked("rev-2", "c1"),
    ];
    expect(state(events)).toMatchObject({ ruling: null, answer: null });
    expect(blocker(events)).toMatch(/T1 has 3 findings outside the spec on c1 that nobody settled/);
  });
});

describe("the final review waits for the settlement (rev 5.23)", () => {
  it("is missing while a clean final review holds an unsettled finding outside the spec, and clean after the agreed ruling", () => {
    const events = [review("rev-9", "h1", [outside("deploy hook prints a key")], "final"), checked("rev-9", "h1", "final")];
    expect(finalReviewMissing(events, "h1")).toMatch(/the final review has 1 finding outside the spec on h1[\s\S]*nobody settled/);
    events.push(ruling("R1", [{ finding: "deploy hook prints a key", do: "later", why: "single operator" }], "final"), answer("R1", "agree"));
    expect(finalReviewMissing(events, "h1")).toBeNull();
  });
  it("still reports an old failing final review the old way", () => {
    const failing = ev("review", { task: "final", commit: "h1", verdict: "fail", blocking: 1, findings: [{ severity: "blocking", file: "a.ts", issue: "old" }] }, "rev-9");
    expect(finalReviewMissing([failing, checked("rev-9", "h1", "final")], "h1")).toMatch(/still has a failing final review \(1 blocking\)/);
  });
});
