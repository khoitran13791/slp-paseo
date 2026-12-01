import { describe, expect, it } from "vitest";
import { failRounds, latestQaResult, qaBases, recheckList, renderQa, type QaResult } from "../server/qa";
import type { SlpEvent } from "../server/store/events";

const res = (round: number, ex: Array<[string, string]>, fi: Array<[string, string]> = []): QaResult => ({
  round, commit: `c${round}000000`, evidenceDir: `/e/${round}`, checked: ["login works"],
  examples: ex.map(([id, verdict]) => ({ id, verdict: verdict as QaResult["examples"][number]["verdict"], did: `did ${id}`, saw: `saw ${id}`, evidence: [] })),
  findings: fi.map(([id, kind]) => ({ id, kind: kind as QaResult["findings"][number]["kind"], spec: `spec ${id}`, did: "d", saw: `saw ${id}`, evidence: ["shot.png"] })),
});
const ev = (r: QaResult, seq: number): SlpEvent => ({ seq, ts: "", feature: "f", kind: "qa_result", id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data: r as unknown as Record<string, unknown> });
const ops = (seq: number, data: Record<string, unknown>): SlpEvent => ({ seq, ts: "", feature: "f", kind: "ops", id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data });

describe("QA helpers (rev 5.17)", () => {
  it("counts rounds in a row with a fail; a round with only blocked points is skipped, a clean round ends the count", () => {
    expect(failRounds([ev(res(1, [["E1", "fail"]]), 1), ev(res(2, [["E1", "blocked"]]), 2), ev(res(3, [["E1", "pass"]], [["F1", "fail"]]), 3)])).toBe(2);
    expect(failRounds([ev(res(1, [["E1", "fail"]]), 1), ev(res(2, [["E1", "pass"]]), 2)])).toBe(0);
  });
  it("lists fail and unclear first, then blocked, then notes, then every example and what was checked", () => {
    const text = renderQa(res(1, [["E1", "pass"], ["E2", "blocked"]], [["F1", "note"], ["F2", "fail"], ["F3", "unclear"]]));
    const order = ["F2 [fail]", "F3 [unclear]", "E2 [blocked]", "F1 [note]", "Examples:", "Checked from the spec:"].map((s) => text.indexOf(s));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
    expect(text).toContain("(evidence: shot.png)");
  });
  it("finds the latest result, on a commit if given, and the fail points of the latest one to run again", () => {
    const events = [ev(res(1, [["E1", "fail"]], [["F1", "fail"], ["F2", "note"]]), 1), ev(res(2, [["E1", "pass"]]), 2)];
    expect(latestQaResult(events)!.seq).toBe(2);
    expect(latestQaResult(events, "c1000000")!.seq).toBe(1);
    expect(latestQaResult(events, "nope")).toBeUndefined();
    expect(recheckList(events.slice(0, 1))).toEqual(["E1: saw E1", "F1 (spec F1): saw F1"]);
    expect(recheckList(events)).toEqual([]);
  });
  it("lists the base worktrees of one QA agent", () => {
    const events = [ops(1, { type: "qa_base", agentId: "a", worktree: "/w1", branch: "b1", commit: "c" }), ops(2, { type: "qa_base", agentId: "b", worktree: "/w2", branch: "b2", commit: "c" })];
    expect(qaBases(events, "a")).toEqual([{ worktree: "/w1", branch: "b1", commit: "c" }]);
  });
});
