import { describe, expect, it } from "vitest";
import type { SlpEvent } from "../server/store/events";
import { acceptanceBlockers, chosenDirection, defCovers, deriveFeature, specBlocker, specWait, surveyPending, uiOf, type PlanTask } from "../server/store/derive";

let seq = 0;
function ev(kind: SlpEvent["kind"], data: Record<string, unknown> = {}, extra: Partial<SlpEvent> = {}): SlpEvent {
  seq += 1;
  return { seq, ts: new Date(Date.UTC(2026, 9, 22, 0, seq)).toISOString(), feature: "f", kind, id: null, by_role: "lead", by_agent: "lead-1", refs: [], supersedes: null, data, ...extra };
}
const task = (id: string, dependsOn: string[] = [], verifies: string[] = []): PlanTask => ({ id, title: id, dependsOn, verifies, touchSet: ["src/"], verify: "npm test" });
const premise = (id: string, kind: "decision" | "hypothesis", by: SlpEvent["by_role"] = "supervisor") => ev("premise", { kind, title: id }, { id, by_role: by });
const accepted = (t: string, commit: string) => [
  ev("assign", { task: t, agentId: `p-${t}`, worktree: `/w/${t}`, branch: `b/${t}`, base: "base", attempt: 1 }),
  ev("report", { task: t, status: "done", message: "m" }, { by_role: "peer-impl" }),
  ev("commit", { task: t, hash: commit }, { by_role: "plugin" }),
  ev("evidence", { scope: "task", task: t, commit, exitCode: 0, timedOut: false }, { by_role: "plugin" }),
  ev("review", { task: t, commit, blocking: 0, verdict: "pass" }, { by_role: "peer-review", by_agent: `r-${t}` }),
  ev("ops", { type: "review_checked", task: t, commit, agentId: `r-${t}` }, { by_role: "plugin" }),
  ev("release", { task: t, outcome: "accepted" }),
];

describe("deriveFeature", () => {
  it("takes the chosen direction from the latest brief that names one, and finds it in its round (rev 5.25)", () => {
    const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "p", ...data }, { by_role: "supervisor" });
    const round = (n: number) => ev("design", { round: n, dir: `/h/f/design/${n}`, handed: false, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: [`/h/f/design/${n}/1-1.png`] }, { n: 2, name: "Dense table", summary: "s", pictures: [`/h/f/design/${n}/2-1.png`] }] });
    expect(chosenDirection(deriveFeature("f", [brief(), round(1)]))).toBeNull();
    const st = deriveFeature("f", [brief(), round(1), brief({ design: { round: 1, direction: 2 } }), round(2), brief({})]);
    expect(st.designChosen).toEqual({ round: 1, direction: 2 }); // a new round and a brief without design do not move the pick (Review Focus 4)
    expect(chosenDirection(st)).toEqual({ n: 2, name: "Dense table", summary: "s", pictures: ["/h/f/design/1/2-1.png"], round: 1, handed: false, dir: "/h/f/design/1" });
    expect(chosenDirection(deriveFeature("f", [brief({ design: { round: 9, direction: 1 } })]))).toBeNull(); // a pick whose round is not in the log
    expect(st.designSkipped).toBeNull();
    expect(deriveFeature("f", [brief(), brief({ design_skipped: "the human: build it as is" }), brief()]).designSkipped).toBe("the human: build it as is");
  });
  it("keeps every design round and the latest one; a design the human handed in is a round (rev 5.25)", () => {
    const round = (n: number, handed = false) => ev("design", { round: n, dir: `/h/f/design/${n}`, handed, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: [`/h/f/design/${n}/1-1.png`] }] });
    expect(deriveFeature("f", []).design).toBeNull();
    const st = deriveFeature("f", [round(1), round(2, true)]);
    expect([...st.designs.keys()]).toEqual([1, 2]);
    expect(st.design).toMatchObject({ round: 2, handed: true, dir: "/h/f/design/2", directions: [{ n: 1, name: "Calm cards" }] });
    expect(st.designs.get(1)!.handed).toBe(false);
  });
  it("reads ui from a survey and null from one recorded before rev 5.25; uiOf follows the chosen survey, else the latest (rev 5.25)", () => {
    const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "p", ...data }, { by_role: "supervisor" });
    const survey = (v: number, ui?: string) => ev("survey", { version: v, sha256: `s${v}`, path: `s${v}`, options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" }, ...(ui ? { ui } : {}) });
    const old = deriveFeature("f", [brief(), survey(1)]);
    expect(old.survey!.ui).toBeNull();
    expect(uiOf(old)).toBeNull();
    expect(uiOf(deriveFeature("f", [brief()]))).toBeNull();
    expect(uiOf(deriveFeature("f", [brief(), survey(1, "new")]))).toBe("new");
    expect(uiOf(deriveFeature("f", [brief(), survey(1, "existing"), survey(2, "new")]))).toBe("new");
    expect(uiOf(deriveFeature("f", [brief(), survey(1, "existing"), survey(2, "new"), brief({ chosen: { survey: 1, option: "O1" } })]))).toBe("existing");
    expect(deriveFeature("f", [brief(), survey(1, "purple")]).survey!.ui).toBeNull();
  });
  it("reads the Lead's kickoff from its first assign; an assign without one is consult (rev 5.18)", () => {
    expect(deriveFeature("f", []).leadKickoff).toBeNull();
    expect(deriveFeature("f", [ev("assign", { role: "lead", agentId: "l1", baseBranch: "origin/main" }, { by_role: "supervisor" })]).leadKickoff).toBe("consult");
    expect(deriveFeature("f", [ev("assign", { role: "lead", agentId: "l1", kickoff: "survey" }, { by_role: "supervisor" }), ev("assign", { role: "lead", agentId: "l2", kickoff: "survey" }, { by_role: "supervisor" })]).leadKickoff).toBe("survey");
  });
  it("expects a survey only with the flag on, none recorded and no skip (rev 5.18)", () => {
    const brief = (data: Record<string, unknown>) => ev("brief", { version: 1, sha256: "b", path: "p", ...data }, { by_role: "supervisor" });
    const survey = ev("survey", { version: 1, sha256: "s", path: "s1", options: [], recommend: null });
    expect(surveyPending(deriveFeature("f", [brief({})]), true)).toBe(true);
    expect(surveyPending(deriveFeature("f", [brief({})]), false)).toBe(false);
    expect(surveyPending(deriveFeature("f", [brief({ survey_skipped: "one place" })]), true)).toBe(false);
    expect(surveyPending(deriveFeature("f", [brief({}), survey]), true)).toBe(false);
  });
  it("expects no survey once a spec exists, even with none recorded and no skip (rev 5.18 review 2 F2)", () => {
    const brief = ev("brief", { version: 1, sha256: "b", path: "p", request: "r", goal: "g" }, { by_role: "supervisor" });
    const spec = ev("spec", { version: 1, sha256: "s", path: "spec.v1.md", premises: [] });
    expect(surveyPending(deriveFeature("f", [brief]), true)).toBe(true);
    expect(surveyPending(deriveFeature("f", [brief, spec]), true)).toBe(false);
  });
  it("takes request and goal from the latest brief, chosen from the latest brief that has it, and drops the skip once a survey exists (rev 5.18)", () => {
    const brief = (data: Record<string, unknown>) => ev("brief", { version: 1, sha256: "b", path: "p", ...data }, { by_role: "supervisor" });
    const survey = ev("survey", { version: 1, sha256: "s", path: "s1", options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" } });
    const old = deriveFeature("f", [brief({ request: "r1", goal: "g1" }), brief({})]);
    expect(old.brief).not.toHaveProperty("request");
    expect(deriveFeature("f", [brief({ survey_skipped: "one place" })]).surveySkipped).toBe("one place");
    const st = deriveFeature("f", [brief({ survey_skipped: "one place" }), survey, brief({ chosen: { survey: 1, option: "O1" } }), brief({})]);
    expect(st.surveySkipped).toBeNull();
    expect(st.chosen).toEqual({ survey: 1, option: "O1" });
  });
  it("activates the replacement the human chose in a supersede at once", () => {
    const st = deriveFeature("f", [premise("D1", "decision"), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["D1"] }), ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" }),
      premise("D2", "decision"), ev("supersede", {}, { supersedes: "D1", refs: ["D2"], by_role: "supervisor" })]);
    expect(st.premises.get("D2")?.status).toBe("active");
  });
  it("tracks premise statuses, including lead proposals activated by spec approval", () => {
    const events = [premise("D1", "decision"), premise("H1", "hypothesis"), premise("D2", "decision", "lead"), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["D1", "H1", "D2"] }),
      ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" })];
    const st = deriveFeature("f", events);
    expect(st.premises.get("D1")?.status).toBe("active");
    expect(st.premises.get("H1")?.status).toBe("open");
    expect(st.premises.get("D2")?.status).toBe("active");
    expect(deriveFeature("f", events.slice(0, 4)).premises.get("D1")?.status).toBe("proposed");
    expect(deriveFeature("f", events.slice(0, 4)).premises.get("D2")?.status).toBe("proposed");
  });
  it("does not activate a premise proposed with a spec version that was dropped", () => {
    const events = [premise("D2", "decision", "lead"), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["D2"] }),
      premise("D3", "decision", "lead"), ev("spec", { version: 2, sha256: "s2", path: "p", premises: ["D3"] }),
      ev("human_decision", { decides: "approve_spec", target: "s2" }, { by_role: "supervisor" })];
    const st = deriveFeature("f", events);
    expect(st.premises.get("D2")?.status).toBe("proposed");
    expect(st.premises.get("D3")?.status).toBe("active");
  });

  it("marks accepted work stale when a premise it depends on is superseded later, directly or via a task", () => {
    const events = [premise("D1", "decision"), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["D1"] }), ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" }),
      ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1", ["D1"]), task("T2", ["T1"]), task("T3")] }),
      ...accepted("T1", "c1"), ...accepted("T2", "c2"), ...accepted("T3", "c3"),
      premise("D2", "decision"), ev("supersede", {}, { supersedes: "D1", refs: ["D2"], by_role: "supervisor" })];
    const st = deriveFeature("f", events);
    expect(st.premises.get("D1")).toMatchObject({ status: "superseded", supersededBy: "D2" });
    expect(st.tasks.get("T1")?.status).toBe("stale");
    expect(st.tasks.get("T2")?.status).toBe("stale");
    expect(st.tasks.get("T3")?.status).toBe("accepted");
  });

  it("does not mark work stale when it was accepted after the supersede", () => {
    const events = [premise("D1", "decision"), premise("D2", "decision"), ev("supersede", {}, { supersedes: "D1", refs: ["D2"] }),
      ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1", ["D1"])] }), ...accepted("T1", "c1")];
    expect(deriveFeature("f", events).tasks.get("T1")?.status).toBe("accepted");
  });

  it("confirms a hypothesis and keeps dependent work accepted", () => {
    const events = [premise("H1", "hypothesis"), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["H1"] }), ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" }),
      ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1", [], ["H1"]), task("T2", ["H1"])] }),
      ...accepted("T2", "c2"), ev("confirms", { evidence: "x" }, { refs: ["H1"] })];
    const st = deriveFeature("f", events);
    expect(st.premises.get("H1")?.status).toBe("confirmed");
    expect(st.tasks.get("T2")?.status).toBe("accepted");
  });

  it("parks unaccepted work behind an open spec-level challenge and unparks on resolution", () => {
    const open = [premise("D1", "decision"), ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1", ["D1"]), task("T2")] }),
      ev("challenge", { target: "D1", level: "spec", claim: "c" }, { id: "C1", by_role: "lead" })];
    let st = deriveFeature("f", open);
    expect(st.tasks.get("T1")?.status).toBe("parked");
    expect(st.tasks.get("T2")?.status).toBe("pending");
    st = deriveFeature("f", [...open, ev("challenge_resolved", { outcome: "rejected" }, { refs: ["C1"] })]);
    expect(st.tasks.get("T1")?.status).toBe("pending");
    const contract = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [{ ...task("T1"), touchSet: ["contract:auth-api"] }, task("T2")] }),
      ev("challenge", { target: "contract:auth-api", level: "spec", claim: "c" }, { id: "C1", by_role: "peer-impl" })];
    expect(deriveFeature("f", contract).tasks.get("T1")?.status).toBe("parked");
    expect(deriveFeature("f", contract).tasks.get("T2")?.status).toBe("pending");
  });

  it("drops tasks named by a ruling", () => {
    const events = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }), ev("ruling", { decision: "d", drop: ["T1"] }, { id: "R1" })];
    expect(deriveFeature("f", events).tasks.get("T1")?.status).toBe("dropped");
  });

  it("ties evidence and review to the latest commit and honors review invalidation", () => {
    const events = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }),
      ev("assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "base", attempt: 1 }),
      ev("commit", { task: "T1", hash: "old" }, { by_role: "plugin" }),
      ev("evidence", { scope: "task", task: "T1", commit: "old", exitCode: 0, timedOut: false }, { by_role: "plugin" }),
      ev("commit", { task: "T1", hash: "new" }, { by_role: "plugin" })];
    let t = deriveFeature("f", events).tasks.get("T1")!;
    expect(t).toMatchObject({ lastCommit: "new", evidenceOk: false });
    const more = [...events, ev("evidence", { scope: "task", task: "T1", commit: "new", exitCode: 0, timedOut: false }, { by_role: "plugin" }),
      ev("review", { task: "T1", commit: "new", blocking: 0, verdict: "pass" }, { by_role: "peer-review", by_agent: "r1" })];
    t = deriveFeature("f", more).tasks.get("T1")!;
    expect(t).toMatchObject({ evidenceOk: true, reviewOk: false });
    const checked = [...more, ev("ops", { type: "review_checked", task: "T1", commit: "new", agentId: "r1" }, { by_role: "plugin" })];
    expect(deriveFeature("f", checked).tasks.get("T1")!.reviewOk).toBe(true);
    t = deriveFeature("f", [...checked, ev("ops", { type: "review_invalidated", task: "T1", commit: "new" }, { by_role: "plugin" })]).tasks.get("T1")!;
    expect(t.reviewOk).toBe(false);
  });
  it("never counts a failing verdict, a dirty verify, or an unchecked review", () => {
    const base = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }),
      ev("assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "base", attempt: 1 }), ev("commit", { task: "T1", hash: "c" }, { by_role: "plugin" })];
    const failNoFindings = [...base, ev("review", { task: "T1", commit: "c", blocking: 0, verdict: "fail" }, { by_role: "peer-review", by_agent: "r1" }), ev("ops", { type: "review_checked", task: "T1", commit: "c", agentId: "r1" }, { by_role: "plugin" })];
    expect(deriveFeature("f", failNoFindings).tasks.get("T1")!.reviewOk).toBe(false);
    const dirty = [...base, ev("evidence", { scope: "task", task: "T1", commit: "c", exitCode: 0, timedOut: false, dirty: ["src.ts"] }, { by_role: "plugin" })];
    expect(deriveFeature("f", dirty).tasks.get("T1")!.evidenceOk).toBe(false);
  });
  it("keeps a checked blocking review in force when another reviewer passes the same commit (rev 5.14, H-3)", () => {
    const base = [ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }),
      ev("assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "base", attempt: 1 }), ev("commit", { task: "T1", hash: "c" }, { by_role: "plugin" })];
    const review = (agent: string, verdict: string, blocking: number) => [
      ev("review", { task: "T1", commit: "c", blocking, verdict }, { by_role: "peer-review", by_agent: agent }),
      ev("ops", { type: "review_checked", task: "T1", commit: "c", agentId: agent }, { by_role: "plugin" })];
    const t = (events: SlpEvent[]) => deriveFeature("f", events).tasks.get("T1")!;
    const aFails = [...base, ...review("rA", "fail", 2)];
    expect(t([...aFails, ...review("rB", "pass", 0)])).toMatchObject({ reviewOk: false, reviewFails: [{ agentId: "rA", blocking: 2 }] });
    expect(t([...aFails, ...review("rA", "pass", 0)])).toMatchObject({ reviewOk: true, reviewFails: [] }); // the same reviewer reviewed again
    const dismissed = [...aFails, ev("ruling", { decision: "the findings are out of scope", drop: [], dismiss_review: ["T1"] }, { id: "R1" })];
    expect(t(dismissed)).toMatchObject({ reviewOk: true, reviewFails: [] });
    expect(t([...dismissed, ...review("rB", "pass", 0)]).reviewOk).toBe(true);
    expect(t([...dismissed, ...review("rC", "fail", 1)])).toMatchObject({ reviewOk: false, reviewFails: [{ agentId: "rC", blocking: 1 }] }); // after the ruling
    expect(t([...aFails, ev("commit", { task: "T1", hash: "d" }, { by_role: "plugin" })])).toMatchObject({ lastCommit: "d", reviewOk: false, reviewFails: [] });
    // A ruling about another task leaves this one alone.
    expect(t([...aFails, ev("ruling", { decision: "x", drop: [], dismiss_review: ["T2"] }, { id: "R1" })]).reviewOk).toBe(false);
  });
  it("ties evidence to the task definition, keeps a delivery across a takeover, and spreads staleness to dependents", () => {
    const def = { verify: "npm test", touchSet: ["src/"], dependsOn: [], verifies: [] };
    const base = [ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1")] }),
      ev("assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "base", attempt: 1 }), ev("commit", { task: "T1", hash: "c1" }, { by_role: "plugin" }),
      ev("evidence", { scope: "task", task: "T1", commit: "c1", exitCode: 0, timedOut: false, dirty: [], def }, { by_role: "plugin" })];
    expect(deriveFeature("f", base).tasks.get("T1")!.evidenceOk).toBe(true);
    const changed = [...base, ev("plan", { version: 2, sha256: "p2", path: "p", tasks: [{ ...task("T1"), verify: "npm run strict" }] })];
    expect(deriveFeature("f", changed).tasks.get("T1")!.evidenceOk).toBe(false);
    const defB = { ...def, verify: "npm run strict" };
    const back = [...changed, ev("evidence", { scope: "task", task: "T1", commit: "c1", exitCode: 1, timedOut: false, dirty: [], def: defB }, { by_role: "plugin" }),
      ev("plan", { version: 3, sha256: "p3", path: "p", tasks: [task("T1")] })];
    expect(deriveFeature("f", back).tasks.get("T1")!.evidenceOk).toBe(true); // A → B → A: A's green evidence counts again
    const taken = [...base, ev("assign", { task: "T1", agentId: "p2", takeover: true }), ev("report", { task: "T1", status: "done", message: "m" }, { by_role: "peer-impl" })];
    expect(deriveFeature("f", taken).tasks.get("T1")).toMatchObject({ agentId: "p2", lastCommit: "c1", evidenceOk: true, status: "reported" });
    const two = [ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1"), task("T2", ["T1"])] }),
      ...accepted("T1", "c1").slice(0, -1), ev("release", { task: "T1", outcome: "accepted", def }), ...accepted("T2", "c2")];
    const v2 = [...two, ev("plan", { version: 2, sha256: "p2", path: "p", tasks: [{ ...task("T1"), verify: "npm run strict" }, task("T2", ["T1"])] })];
    expect(deriveFeature("f", v2).tasks.get("T2")!.status).toBe("stale");
    expect(deriveFeature("f", two).tasks.get("T2")!.status).toBe("accepted");
  });
  it("marks accepted work stale when a later plan changes what the task promises", () => {
    const def = { verify: "npm test", touchSet: ["src/"], dependsOn: [], verifies: [] };
    const acc = [...accepted("T1", "c1").slice(0, -1), ev("release", { task: "T1", outcome: "accepted", def })];
    const v1 = [ev("plan", { version: 1, sha256: "p1", path: "p", tasks: [task("T1")] }), ...acc];
    expect(deriveFeature("f", v1).tasks.get("T1")!.status).toBe("accepted");
    const v2 = [...v1, ev("plan", { version: 2, sha256: "p2", path: "p", tasks: [{ ...task("T1"), verify: "npm test -- --strict" }] })];
    expect(deriveFeature("f", v2).tasks.get("T1")!.status).toBe("stale");
    const v3 = [...v1, ev("plan", { version: 3, sha256: "p3", path: "p", tasks: [{ ...task("T1"), title: "renamed" }] })];
    expect(deriveFeature("f", v3).tasks.get("T1")!.status).toBe("accepted");
  });

  it("flags reopened work and lists what waits on the human", () => {
    const events = [ev("brief", { version: 1, sha256: "b1", path: "p" }, { by_role: "supervisor" }), ev("spec", { version: 1, sha256: "s1", path: "p" }),
      ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1")] }), ...accepted("T1", "c1"),
      ev("assign", { task: "T1", agentId: "p2", worktree: "/w2", branch: "b2", base: "c1", attempt: 2 }),
      ev("challenge", { target: "D9", level: "spec" }, { id: "C1", by_role: "supervisor" }),
      ev("ship_package", { commit: "abcdef123" }, { by_role: "supervisor" })];
    const st = deriveFeature("f", events);
    expect(st.tasks.get("T1")).toMatchObject({ status: "assigned", reopened: true, attempt: 2 });
    expect(st.waitingOnHuman).toEqual(["approve spec v1", "decide C1 on D9", "approve ship abcdef1"]);
  });
  it("drops a brief's pending premise that a later brief leaves out, never an active or a Lead premise (rev 5.10 F1)", () => {
    const brief = (v: number, premises?: string[]) => ev("brief", { version: v, sha256: `b${v}`, path: "p", ...(premises ? { premises } : {}) }, { by_role: "supervisor" });
    const fromBrief = (id: string) => ev("premise", { kind: "decision", title: id, origin: "brief" }, { id, by_role: "supervisor" });
    const events = [
      fromBrief("D1"), fromBrief("D2"), brief(1, ["D1", "D2"]),
      ev("premise", { kind: "decision", title: "lead pick", spec: "s1" }, { id: "D3" }), ev("spec", { version: 1, sha256: "s1", path: "p", premises: ["D1", "D3"] }),
      ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" }),
      ev("premise", { kind: "decision", title: "lead pending", spec: "s2" }, { id: "D4" }),
      fromBrief("D5"),
    ];
    const latest = brief(2, ["D5"]);
    const st = deriveFeature("f", [...events, latest]);
    expect(st.premises.get("D1")?.status).toBe("active"); // approved: only a human decision changes it
    expect(st.premises.get("D2")).toMatchObject({ status: "superseded", supersededBy: null, supersededAtSeq: latest.seq });
    expect(st.premises.get("D3")?.status).toBe("active");
    expect(st.premises.get("D4")?.status).toBe("proposed"); // the Lead's, from a spec
    expect(st.premises.get("D5")?.status).toBe("proposed");
  });
  it("leaves premises alone for a brief without a premise list, and treats a legacy Supervisor premise as from the brief", () => {
    const legacy = premise("D1", "decision"); // supervisor, no origin, no spec
    const old = ev("brief", { version: 1, sha256: "b1", path: "p" }, { by_role: "supervisor" });
    expect(deriveFeature("f", [legacy, old]).premises.get("D1")?.status).toBe("proposed");
    const listing = ev("brief", { version: 2, sha256: "b2", path: "p", premises: [] }, { by_role: "supervisor" });
    expect(deriveFeature("f", [legacy, old, listing]).premises.get("D1")?.status).toBe("superseded");
  });
  it("keeps the verify commands of the latest approved spec, not of a newer unapproved one (rev 5.11)", () => {
    const s1 = ev("spec", { version: 1, sha256: "s1", path: "p1", verify: ["npm test"] });
    const ok1 = ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" });
    const s2 = ev("spec", { version: 2, sha256: "s2", path: "p2", verify: ["make check"] });
    const ok2 = ev("human_decision", { decides: "approve_spec", target: "s2" }, { by_role: "supervisor" });
    expect(deriveFeature("f", [s1]).approvedVerify).toBeNull();
    expect(deriveFeature("f", [s1, ok1]).approvedVerify).toEqual(["npm test"]);
    expect(deriveFeature("f", [s1, ok1, s2]).approvedVerify).toEqual(["npm test"]);
    expect(deriveFeature("f", [s1, ok1, s2, ok2]).approvedVerify).toEqual(["make check"]);
  });
  it("keeps the E# ids of the approved spec version only (rev 5.17)", () => {
    const s1 = ev("spec", { version: 1, sha256: "s1", path: "p1", examples: ["E1"] });
    const ok1 = ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" });
    const s2 = ev("spec", { version: 2, sha256: "s2", path: "p2", examples: ["E1", "E2"] });
    expect(deriveFeature("f", [s1]).approvedExamples).toBeNull();
    expect(deriveFeature("f", [s1, ok1]).approvedExamples).toEqual(["E1"]);
    const st = deriveFeature("f", [s1, ok1, s2]);
    expect(st.approvedExamples).toEqual(["E1"]);
    expect(st.spec?.examples).toEqual(["E1", "E2"]);
  });
  it("takes setup from the latest approved spec, and none when that spec has none (rev 5.13)", () => {
    const v1 = [ev("spec", { version: 1, sha256: "s1", path: "p", premises: [], verify: ["true"], setup: "npm ci --offline" }), ev("human_decision", { decides: "approve_spec", target: "s1" }, { by_role: "supervisor" })];
    expect(deriveFeature("f", v1).approvedSetup).toBe("npm ci --offline");
    const v2 = [...v1, ev("spec", { version: 2, sha256: "s2", path: "p", premises: [], verify: ["true"] })];
    expect(deriveFeature("f", v2).approvedSetup).toBe("npm ci --offline"); // v2 is not approved yet
    expect(deriveFeature("f", [...v2, ev("human_decision", { decides: "approve_spec", target: "s2" }, { by_role: "supervisor" })]).approvedSetup).toBeNull();
  });
  it("keeps the feature's base branch from the first Lead assign that names one (rev 5.11)", () => {
    const a1 = ev("assign", { role: "lead", agentId: "l1", baseBranch: "origin/main" }, { by_role: "supervisor" });
    const a2 = ev("assign", { role: "lead", agentId: "l2", baseBranch: "origin/other" }, { by_role: "supervisor" });
    expect(deriveFeature("f", []).baseBranch).toBeNull();
    expect(deriveFeature("f", [a1, a2]).baseBranch).toBe("origin/main");
  });
});

describe("a spec version the Supervisor approves (rev 5.24)", () => {
  const humanOk = (sha: string) => ev("human_decision", { decides: "approve_spec", target: sha, quote: "ok" }, { by_role: "supervisor" });
  const supOk = (sha: string, version: number) => ev("spec_approved", { sha256: sha, version, changes: "wording", amendments: [] }, { by_role: "supervisor" });
  it("counts like the human's approval: verify, setup, examples and the version's premises take effect", () => {
    const events = [
      ev("spec", { version: 1, sha256: "s1", path: "p", verify: ["npm test"], examples: ["E1"], premises: [] }), humanOk("s1"),
      premise("D1", "decision", "lead"),
      ev("spec", { version: 2, sha256: "s2", path: "p", verify: ["npm test -- --run"], setup: "npm ci", examples: ["E1", "E2"], premises: ["D1"] }),
    ];
    let st = deriveFeature("f", events);
    expect(st.spec).toMatchObject({ version: 2, approved: false });
    expect(st).toMatchObject({ approvedSpec: { version: 1, by: "human", path: "p" }, approvedVerify: ["npm test"] });
    expect(st.premises.get("D1")!.status).toBe("proposed");
    st = deriveFeature("f", [...events, supOk("s2", 2)]);
    expect(st.spec).toMatchObject({ version: 2, approved: true });
    expect(st).toMatchObject({ approvedSpec: { version: 2, by: "supervisor" }, approvedVerify: ["npm test -- --run"], approvedSetup: "npm ci", approvedExamples: ["E1", "E2"], waitingOnHuman: [] });
    expect(st.premises.get("D1")!.status).toBe("active");
    expect(specWait(st)).toBeNull();
    expect(specBlocker(st)).toBeNull();
  });
  it("says who a waiting version waits for: the human for the first approval, the Supervisor or the human after it", () => {
    const first = [ev("spec", { version: 1, sha256: "s1", path: "p" })];
    expect(specWait(deriveFeature("f", first))).toEqual({ what: "approve spec v1", supervisorMay: false });
    expect(specBlocker(deriveFeature("f", first))).toBe("the spec is not approved yet: v1 waits for the human");
    expect(specBlocker(deriveFeature("f", []))).toBe("the spec is not approved yet: there is no spec");
    const later = deriveFeature("f", [...first, humanOk("s1"), ev("spec", { version: 2, sha256: "s2", path: "p" })]);
    expect(specWait(later)).toEqual({ what: "approve spec v2 (the Supervisor approves it instead when it only carries its amendments)", supervisorMay: true });
    expect(later.waitingOnHuman).toEqual(["approve spec v2 (the Supervisor approves it instead when it only carries its amendments)"]);
    expect(specBlocker(later)).toBe("the spec is not approved yet: v2 waits for the Supervisor (slp_approve_spec, when it only carries its amendments) or for the human");
  });
  it("does not let an approval of an older version approve the latest one, and reads an old log as before", () => {
    const events = [ev("spec", { version: 1, sha256: "s1", path: "p" }), humanOk("s1"), ev("spec", { version: 2, sha256: "s2", path: "p" }), ev("spec", { version: 3, sha256: "s3", path: "p" }), supOk("s2", 2)];
    expect(deriveFeature("f", events)).toMatchObject({ spec: { version: 3, approved: false }, approvedSpec: { version: 1, by: "human" } });
    const old = deriveFeature("f", [ev("spec", { version: 1, sha256: "s1", path: "p" }), humanOk("s1")]);
    expect(old).toMatchObject({ spec: { approved: true }, approvedSpec: { version: 1, by: "human" }, waitingOnHuman: [] });
  });
});

describe("acceptanceBlockers", () => {
  it("requires every task accepted, no open challenge, and green full-suite evidence on head", () => {
    const approvedDocs = [ev("brief", { version: 1, sha256: "b", path: "p" }, { by_role: "supervisor" }),
      ev("spec", { version: 1, sha256: "s", path: "p" }), ev("human_decision", { decides: "approve_spec", target: "s" }, { by_role: "supervisor" })];
    const events = [...approvedDocs, ev("plan", { version: 1, sha256: "p", path: "p", tasks: [task("T1"), task("T2")] }), ev("plan_approved", { sha256: "p" }, { by_role: "supervisor" }), ...accepted("T1", "c1"),
      ev("challenge", { target: "T1", level: "plan" }, { id: "C1", by_role: "peer-impl" })];
    const st = deriveFeature("f", events);
    expect(acceptanceBlockers(st, events, "head1")).toEqual(["T2 is pending", "C1 is open", "no green full-suite evidence on head1"]);
    const dropped = [...events, ev("plan", { version: 2, sha256: "p2", path: "p", tasks: [task("T1")] })];
    expect(acceptanceBlockers(deriveFeature("f", dropped), dropped, "head1")).toContain("plan v2 is not approved");
    const done = [...events, ...accepted("T2", "c2"), ev("challenge_resolved", { outcome: "rejected" }, { refs: ["C1"] }),
      ev("evidence", { scope: "feature", commit: "head1", exitCode: 0, timedOut: false }, { by_role: "plugin" })];
    expect(acceptanceBlockers(deriveFeature("f", done), done, "head1")).toEqual([]);
  });
});

describe("watch results", () => {
  it("keeps the latest watch result", () => {
    const events = [ev("watch_result", { tick: 1, verdicts: [] }, { by_role: "supervisor" }), ev("watch_result", { tick: 2, verdicts: [{ agent: "T1", verdict: "watch", note: "slow" }] }, { by_role: "supervisor" })];
    expect(deriveFeature("f", events).lastWatch).toMatchObject({ tick: 2, verdicts: [{ agent: "T1", verdict: "watch" }] });
    expect(deriveFeature("f", []).lastWatch).toBeNull();
  });
});

describe("slots and the merge queue (rev 5.27)", () => {
  const plan = { kind: "plan", data: { version: 1, sha256: "s", path: "p", tasks: [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }] } };
  const ev = (seq: number, kind: string, data: Record<string, unknown>, by_role = "plugin") => ({ seq, ts: new Date(seq * 1000).toISOString(), feature: "f", kind, id: null, by_role, by_agent: null, refs: [], supersedes: null, data }) as SlpEvent;
  it("tracks slot, queued, mergeCommit and mergePending through a conflict, a fix and a green check", () => {
    const events = [
      ev(1, plan.kind, plan.data, "lead"),
      ev(2, "assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "c0", attempt: 1, slot: 2 }, "lead"),
      ev(3, "report", { task: "T1", status: "done" }, "peer-impl"),
      ev(4, "commit", { task: "T1", hash: "c1" }),
      ev(5, "merge_queued", { task: "T1", commit: "c1", featHead: "h1" }, "lead"),
    ];
    let t = deriveFeature("f", events).tasks.get("T1")!;
    expect(t).toMatchObject({ slot: 2, queued: true, status: "reported", mergeCommit: null, mergePending: false });
    events.push(ev(6, "merge_check", { task: "T1", outcome: "conflict", featHead: "h1", files: ["x.ts"] }));
    t = deriveFeature("f", events).tasks.get("T1")!;
    expect(t).toMatchObject({ queued: false, status: "assigned", mergePending: true, slot: 2 });
    events.push(ev(7, "report", { task: "T1", status: "done" }, "peer-impl"), ev(8, "commit", { task: "T1", hash: "m1", merge: true }));
    t = deriveFeature("f", events).tasks.get("T1")!;
    expect(t).toMatchObject({ status: "reported", lastCommit: "m1", mergeCommit: "m1", mergePending: true });
    events.push(ev(9, "merge_queued", { task: "T1", commit: "m1", featHead: "h1" }, "lead"), ev(10, "merge_check", { task: "T1", outcome: "green", featHead: "h1", commit: "m1" }));
    t = deriveFeature("f", events).tasks.get("T1")!;
    expect(t).toMatchObject({ queued: false, mergePending: false });
    events.push(ev(11, "release", { task: "T1", outcome: "accepted", commit: "m1" }));
    expect(deriveFeature("f", events).tasks.get("T1")!.status).toBe("accepted");
  });
  it("a plugin merge commit (scope merge) becomes lastCommit and mergeCommit; a new assign clears the merge state", () => {
    const events = [
      ev(1, plan.kind, plan.data, "lead"),
      ev(2, "assign", { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "c0", attempt: 1, slot: 1 }, "lead"),
      ev(3, "commit", { task: "T1", hash: "c1" }),
      ev(4, "commit", { task: "T1", hash: "m1", scope: "merge", featHead: "h1", files: [] }),
      ev(5, "merge_check", { task: "T1", outcome: "red", featHead: "h1", commit: "m1", command: "true", tail: "x" }),
    ];
    expect(deriveFeature("f", events).tasks.get("T1")!).toMatchObject({ lastCommit: "m1", mergeCommit: "m1", mergePending: true, status: "assigned" });
    events.push(ev(6, "release", { task: "T1", outcome: "returned", reason: "r" }, "lead"), ev(7, "assign", { task: "T1", agentId: "p2", worktree: "/w2", branch: "b2", base: "c5", attempt: 2, slot: 3 }, "lead"));
    expect(deriveFeature("f", events).tasks.get("T1")!).toMatchObject({ slot: 3, mergeCommit: null, mergePending: false, queued: false });
  });
});

describe("touch additions by ruling (rev 5.35 Part 2)", () => {
  const planEvent = (seq: number, tasks: unknown[], version = 1) => ({ seq, kind: "plan", by_role: "lead", ts: new Date().toISOString(), data: { version, sha256: `p${version}`, path: `/p${version}`, tasks } });
  it("adds a ruling's touch paths to the task until the next plan version", () => {
    const ev = [
      planEvent(1, [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "true" }]),
      { seq: 2, kind: "ruling", id: "R1", by_role: "lead", data: { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["tests/helpers/x.ts"] }], planVersion: 1 } },
    ];
    expect(deriveFeature("f", ev as never).tasks.get("T1")!.touchSet).toEqual(["src.ts", "tests/helpers/x.ts"]);
    const next = [...ev, planEvent(3, [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "true" }], 2)];
    expect(deriveFeature("f", next as never).tasks.get("T1")!.touchSet).toEqual(["src.ts"]);
  });
  it("keeps green evidence when only the touch set grew", () => {
    const a = { verify: "true", touchSet: ["a.ts"], dependsOn: [], verifies: [] };
    expect(defCovers(a, { ...a, touchSet: ["a.ts", "b.ts"] })).toBe(true);
    expect(defCovers({ ...a, touchSet: ["a.ts", "b.ts"] }, a)).toBe(false);
    expect(defCovers(a, { ...a, verify: "false" })).toBe(false);
  });
  it("counts evidence that ran before the touch set grew", () => {
    const t1 = { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" };
    const ev = [
      planEvent(1, [t1]),
      { seq: 2, kind: "assign", by_role: "lead", data: { task: "T1", agentId: "p1", worktree: "/w", branch: "b", base: "c0", attempt: 1 } },
      { seq: 3, kind: "commit", by_role: "plugin", data: { task: "T1", hash: "c1" } },
      { seq: 4, kind: "evidence", by_role: "plugin", data: { task: "T1", scope: "task", commit: "c1", exitCode: 0, def: { verify: "true", touchSet: ["a.ts"], dependsOn: [], verifies: [] } } },
      { seq: 5, kind: "ruling", id: "R1", by_role: "lead", data: { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["b.ts"] }], planVersion: 1 } },
    ];
    expect(deriveFeature("f", ev as never).tasks.get("T1")!.evidenceOk).toBe(true);
  });
});
