import { describe, expect, it } from "vitest";
import { deriveFeature, type PlanTask } from "../server/store/derive";
import { phaseOf, renderDigest } from "../server/store/digest";
import type { SlpEvent } from "../server/store/events";

let seq = 0;
const ev = (kind: SlpEvent["kind"], data: Record<string, unknown> = {}, extra: Partial<SlpEvent> = {}): SlpEvent =>
  ({ seq: ++seq, ts: "2026-10-22T10:00:00.000Z", feature: "f", kind, id: null, by_role: "lead", by_agent: null, refs: [], supersedes: null, data, ...extra });
const task = (id: string): PlanTask => ({ id, title: `title ${id}`, dependsOn: [], verifies: [], touchSet: [], verify: "x" });

describe("renderDigest", () => {
  it("lists premises awaiting spec approval with who chose them, one per line", () => {
    const d1 = ev("premise", { kind: "decision", title: "Redis", source: "human" }, { id: "D1", by_role: "supervisor" });
    const b = ev("brief", { version: 1, sha256: "b", path: "p" }, { by_role: "supervisor" });
    expect(renderDigest(deriveFeature("f", [d1, b]), [], new Date())).toContain("Awaiting spec approval:\n- D1 Redis [human]\n");
  });
  it("withholds the premises when asked, in one line instead of the two sections (rev 5.18 anti-anchoring)", () => {
    const d1 = ev("premise", { kind: "decision", title: "Redis", source: "human" }, { id: "D1", by_role: "supervisor" });
    const b = ev("brief", { version: 1, sha256: "b", path: "p" }, { by_role: "supervisor" });
    const st = deriveFeature("f", [d1, b]);
    const text = renderDigest(st, [], new Date(), { withholdPremises: true });
    expect(text).not.toMatch(/Redis|Awaiting spec approval|Open hypotheses/);
    expect(text).toContain("Premises are withheld until you submit slp_survey (anti-anchoring).\n");
    expect(renderDigest(st, [], new Date(), { withholdPremises: false })).toBe(renderDigest(st, [], new Date()));
  });
  it("leaves empty fields out and puts what waits on the human right after the phase (rev 5.10)", () => {
    const events = [ev("brief", { version: 1, sha256: "b", path: "p" }, { by_role: "supervisor" }), ev("spec", { version: 1, sha256: "s", path: "p" })];
    const lines = renderDigest(deriveFeature("f", events), [], new Date()).trimEnd().split("\n");
    expect(lines[1]).toBe("Waiting on human: approve spec v1");
    expect(lines.slice(1).some((l) => /: —$/.test(l) || l.includes("Parked: —"))).toBe(false);
  });
  it("leaves out an empty Stale or Parked side instead of printing — (final review #2)", () => {
    const events = [
      ev("premise", { kind: "decision", title: "d" }, { id: "D1", by_role: "supervisor" }),
      ev("spec", { version: 1, sha256: "s", path: "p", premises: ["D1"] }), ev("human_decision", { decides: "approve_spec", target: "s" }, { by_role: "supervisor" }),
      ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [{ ...task("T1"), dependsOn: ["D1"] }] }), ev("plan_approved", { sha256: "p1" }),
      ev("assign", { task: "T1", agentId: "a", worktree: "/w", branch: "b", base: "base", attempt: 1 }),
      ev("report", { task: "T1", status: "done", message: "m" }, { by_role: "peer-impl" }),
      ev("commit", { task: "T1", hash: "c1" }, { by_role: "plugin" }),
      ev("evidence", { scope: "task", task: "T1", commit: "c1", exitCode: 0, timedOut: false }, { by_role: "plugin" }),
      ev("review", { task: "T1", commit: "c1", blocking: 0, verdict: "pass" }, { by_role: "peer-review", by_agent: "r" }),
      ev("ops", { type: "review_checked", task: "T1", commit: "c1", agentId: "r" }, { by_role: "plugin" }),
      ev("release", { task: "T1", outcome: "accepted" }),
      ev("premise", { kind: "decision", title: "d2" }, { id: "D2", by_role: "supervisor" }),
      ev("supersede", {}, { supersedes: "D1", refs: ["D2"], by_role: "supervisor" }),
    ];
    const st = deriveFeature("f", events);
    expect(st.tasks.get("T1")?.status).toBe("stale");
    const text = renderDigest(st, [], new Date());
    expect(text).toContain("\nStale: T1\n");
    expect(text).not.toContain("Parked");
    expect(text).not.toContain(": —");
  });
  it("shows at most 8 pending premises, and none once the spec is approved or the feature halted (Review Focus)", () => {
    const ps = Array.from({ length: 10 }, (_, i) => ev("premise", { kind: "decision", title: `d${i + 1}`, source: "human" }, { id: `D${i + 1}`, by_role: "supervisor" }));
    const b = ev("brief", { version: 1, sha256: "b", path: "p" }, { by_role: "supervisor" });
    const pending = renderDigest(deriveFeature("f", [...ps, b]), [], new Date());
    expect(pending).toContain("- D8 d8 [human]\n- … +2 more");
    const approved = [...ps, b, ev("spec", { version: 1, sha256: "s", path: "p", premises: ["D1"] }), ev("human_decision", { decides: "approve_spec", target: "s" }, { by_role: "supervisor" })];
    expect(renderDigest(deriveFeature("f", approved), [], new Date())).not.toContain("Awaiting spec approval");
    const halted = [...ps, b, ev("human_decision", { decides: "change_goal" }, { by_role: "supervisor" })];
    expect(renderDigest(deriveFeature("f", halted), [], new Date())).not.toContain("Awaiting spec approval");
  });
  it("keeps room for the task list when many challenges are open (Review Focus)", () => {
    const tasks = Array.from({ length: 10 }, (_, i) => task(`T${i + 1}`));
    const challenges = Array.from({ length: 12 }, (_, i) => ev("challenge", { target: `T${i + 1}`, level: "plan" }, { id: `C${i + 1}` }));
    const text = renderDigest(deriveFeature("f", [ev("plan", { version: 1, sha256: "p", path: "p", tasks }), ...challenges]), [], new Date());
    expect(text).toContain("- C5 (plan, T5,");
    expect(text).toContain("- … +7 more");
    expect(text).toMatch(/Tasks:\n- T1 pending/);
  });
  it("marks a task whose pre-review is still running, and drops the mark once it is checked (rev 5.28 Part 4)", () => {
    const base = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }), ev("assign", { task: "T1", agentId: "a", worktree: "/w", branch: "b", base: "base", attempt: 1 })];
    const start = ev("ops", { type: "prereview_start", task: "T1", attempt: 1, agentId: "pre-1", commit: "c1" }, { by_role: "plugin" });
    const open = [...base, start];
    expect(renderDigest(deriveFeature("f", open), open.filter((e) => e.kind === "ops"), new Date())).toMatch(/- T1 assigned @?\S* ?\(pre-review\) — title T1/);
    const unstarted = [...base, ev("ops", { type: "prereview_start", task: "T1", attempt: 1, agentId: null, commit: "c1" }, { by_role: "plugin" })];
    expect(renderDigest(deriveFeature("f", unstarted), unstarted.filter((e) => e.kind === "ops"), new Date())).not.toContain("(pre-review)");
    const checked = [...open, ev("ops", { type: "prereview_checked", task: "T1", attempt: 1, agentId: "pre-1", findings: 0 }, { by_role: "plugin" })];
    expect(renderDigest(deriveFeature("f", checked), checked.filter((e) => e.kind === "ops"), new Date())).not.toContain("(pre-review)");
  });
  it("names the phase as the feature moves forward", () => {
    expect(phaseOf(deriveFeature("f", []))).toBe("intake");
    const b = [ev("brief", { version: 1, sha256: "b", path: "p" })];
    expect(phaseOf(deriveFeature("f", b))).toBe("brainstorm");
    const s = [...b, ev("spec", { version: 1, sha256: "s", path: "p" })];
    expect(phaseOf(deriveFeature("f", s))).toBe("spec-review");
    const p = [...s, ev("human_decision", { decides: "approve_spec", target: "s" }), ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1")] })];
    expect(phaseOf(deriveFeature("f", p))).toBe("plan-review");
    expect(phaseOf(deriveFeature("f", [...p, ev("plan_approved", { sha256: "p1" })]))).toBe("executing");
  });
  it("stays within 30 lines with many tasks and shows open challenges with their age", () => {
    const tasks = Array.from({ length: 50 }, (_, i) => task(`T${i + 1}`));
    const events = [ev("plan", { version: 2, sha256: "p", path: "p", tasks }), ev("challenge", { target: "T1", level: "plan" }, { id: "C1", ts: "2026-10-22T09:48:00.000Z" })];
    const text = renderDigest(deriveFeature("f", events), [ev("ops", { type: "limit_hit", summary: "claude until 11:00" }, { by_role: "plugin" })], new Date("2026-10-22T10:00:00.000Z"));
    const lines = text.trimEnd().split("\n");
    expect(lines.length).toBeLessThanOrEqual(30);
    expect(text).toContain("Open challenges:\n- C1 (plan, T1, 12 min)");
    expect(text).toContain("limit_hit claude until 11:00");
    expect(lines.at(-1)).toMatch(/^- … \+\d+ more$/);
  });
  it("shows contracts, waits and the last watch result, and keeps watch ops out of recent ops", () => {
    const events = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [{ ...task("T1"), touchSet: ["contract:auth-api"], waitsOn: ["login"] }] }),
      ev("watch_result", { tick: 3, verdicts: [{ agent: "lead", verdict: "ok" }, { agent: "T1", verdict: "watch", note: "slow" }] }, { by_role: "supervisor" })];
    const text = renderDigest(deriveFeature("f", events), [ev("ops", { type: "watch_sent", summary: "#3" }, { by_role: "plugin" })], new Date("2026-10-22T10:00:00.000Z"));
    expect(text).toContain("Contracts: contract:auth-api; T1 waits on login");
    expect(text).toContain("Watch: #3 10:00 — lead ok; T1 watch");
    expect(text).not.toContain("watch_sent");
  });
  it("shows a reported task's status when it is not plain done, so a restarted Lead sees blockers", () => {
    const events = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1"), task("T2")] }),
      ev("assign", { task: "T1", agentId: "a1" }), ev("report", { task: "T1", status: "blocked", message: "x" }, { by_role: "peer-impl" }),
      ev("assign", { task: "T2", agentId: "a2" }), ev("report", { task: "T2", status: "done", message: "y" }, { by_role: "peer-impl" })];
    const text = renderDigest(deriveFeature("f", events), [], new Date("2026-10-22T10:00:00.000Z"));
    expect(text).toContain("- T1 reported (blocked) — title T1");
    expect(text).toContain("- T2 reported — title T2");
  });
  it("keeps free text on one line and caps each field at 160 characters", () => {
    const tasks = [{ ...task("T1"), title: "line one\nline two" }, { ...task("T2"), title: "x".repeat(200) }, ...Array.from({ length: 40 }, (_, i) => task(`T${i + 3}`))];
    const events = [ev("plan", { version: 1, sha256: "p", path: "p", tasks }), ev("premise", { kind: "hypothesis", title: "h1\nh2" }, { id: "H1", by_role: "supervisor" }),
      ev("spec", { version: 1, sha256: "s", path: "p", premises: ["H1"] }), ev("human_decision", { decides: "approve_spec", target: "s" })];
    const text = renderDigest(deriveFeature("f", events), [ev("ops", { type: "limit_hit", summary: "claude\nuntil 11:00" }, { by_role: "plugin" })], new Date("2026-10-22T10:00:00.000Z"));
    expect(text.trimEnd().split("\n").length).toBeLessThanOrEqual(30);
    expect(text).toContain("Open hypotheses:\n- H1 h1 h2");
    expect(text).toContain("- T1 pending — line one line two");
    expect(text).toContain("limit_hit claude until 11:00");
    expect(text.split("\n")).toContain(`- T2 pending — ${"x".repeat(160)}`);
  });

  it("prints one Survey line: the latest version and the chosen one, or skipped (rev 5.18)", () => {
    const opt = { id: "O2", name: "small", smallest: true, size: { tasks: 4, newArtifacts: 0 } };
    const survey = (v: number) => ev("survey", { version: v, sha256: `s${v}`, path: `p${v}`, options: [opt], recommend: { option: "O2", reason: "r" } });
    const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "p", ...data }, { by_role: "supervisor" });
    const digest = (events: SlpEvent[]) => renderDigest(deriveFeature("f", events), [], new Date());
    expect(digest([brief(), survey(1)])).toContain("\nSurvey: v1 (latest)\n");
    expect(digest([brief(), survey(1), brief({ chosen: { survey: 1, option: "O2" } }), survey(2)])).toContain("\nSurvey: v2 (latest), chosen v1/O2\n");
    expect(digest([brief({ survey_skipped: "one place: src/a.ts" })])).toContain("\nSurvey: skipped\n");
    expect(digest([brief()])).not.toContain("Survey:");
  });
  it("prints one UI line: the survey's ui, the design state and the design folder; none for a survey from before rev 5.25", () => {
    const opt = { id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } };
    const survey = (ui?: string) => ev("survey", { version: 1, sha256: "s", path: "/h/f/survey.v1.md", options: [opt], recommend: { option: "O1", reason: "r" }, ...(ui ? { ui } : {}) });
    const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "/h/f/brief.v1.md", ...data }, { by_role: "supervisor" });
    const round = (handed = false) => ev("design", { round: 1, dir: "/h/f/design/1", handed, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: ["/h/f/design/1/1-1.png"] }] });
    const digest = (events: SlpEvent[]) => renderDigest(deriveFeature("f", events), [], new Date());
    expect(digest([brief(), survey()])).not.toContain("UI:");
    expect(digest([brief(), survey("none")])).toContain("\nUI: none\n");
    expect(digest([brief(), survey("existing")])).toContain("\nUI: existing\n");
    expect(digest([brief(), survey("new")])).toContain("\nUI: new; no design round yet; design folder /h/f/design\n");
    expect(digest([brief(), survey("new"), brief({ design_skipped: "the human: no design" })])).toContain("\nUI: new; design step skipped (the human: no design); design folder /h/f/design\n");
    expect(digest([brief(), survey("new"), round()])).toContain("\nUI: new; round 1 is in, no direction chosen yet; design folder /h/f/design\n");
    expect(digest([brief(), survey("new"), round(), brief({ design: { round: 1, direction: 1 } })])).toContain("\nUI: new; chosen round 1 / direction 1 (Calm cards); design folder /h/f/design\n");
    expect(digest([brief(), round(true), brief({ design: { round: 1, direction: 1 } })])).toContain("\nUI: not stated; chosen round 1 / direction 1 (Calm cards), handed in by the human; design folder /h/f/design\n");
  });
});

describe("open items in the digest (rev 5.35 Part 1)", () => {
  it("counts open items from passed reviews until the final review is checked", () => {
    const st = deriveFeature("f", [ev("plan", { version: 1, sha256: "s", path: "p", tasks: [task("T1")] })]);
    const items = [ev("ops", { type: "open_item", task: "T1", finding: { issue: "a" } }), ev("ops", { type: "open_item", task: "T1", finding: { issue: "b" } })];
    expect(renderDigest(st, items, new Date())).toContain("Open items: 2 (from passed reviews; decide before the final review)");
    expect(renderDigest(st, [...items, ev("ops", { type: "review_checked", task: "final" })], new Date())).not.toContain("Open items");
    expect(renderDigest(st, [], new Date())).not.toContain("Open items");
  });
});
