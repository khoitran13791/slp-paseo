import { describe, expect, it } from "vitest";
import { checkPlan, contractQueues, contractsOf, holderOf, touchOverlaps } from "../server/planCheck";
import type { PlanTask, PremiseState } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";

const t = (id: string, o: Partial<PlanTask> = {}): PlanTask => ({ id, title: id, dependsOn: [], verifies: [], touchSet: ["src/a/"], verify: "npm test", ...o });
const p = (id: string, kind: "decision" | "hypothesis", status: PremiseState["status"]): [string, PremiseState] =>
  [id, { id, kind, title: id, status, supersededBy: null, supersededAtSeq: null, seq: 1, byRole: "supervisor" }];
const premises = new Map([p("D1", "decision", "active"), p("D0", "decision", "superseded"), p("H1", "hypothesis", "open"), p("H2", "hypothesis", "confirmed")]);
const codes = (tasks: PlanTask[], others: Array<{ slug: string; touchSet: string[] }> = [], allowed: string[] = []) =>
  checkPlan(tasks, { premises, others, modelsAllowed: allowed }).map((i) => `${i.severity}:${i.code}:${i.task ?? ""}`);

describe("checkPlan", () => {
  it("warns size_over_estimate only above 1.5 × the chosen option's size.tasks (rev 5.18)", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => t(`T${i + 1}`, { touchSet: [] }));
    const run = (n: number) => checkPlan(many(n), { premises, others: [], modelsAllowed: [], sizeEstimate: { tasks: 4, option: "v1/O2" } });
    expect(run(7)).toEqual([{ severity: "warning", code: "size_over_estimate", message: "the plan has 7 tasks not yet accepted, more than 1.5 × the 4 the chosen option v1/O2 estimated. Which task moves the outcome?" }]);
    expect(run(6)).toEqual([]);
    expect(checkPlan(many(9), { premises, others: [], modelsAllowed: [] })).toEqual([]);
  });
  it("counts only the tasks not yet accepted, so a fix round after QA does not warn again (review 2 F4)", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => t(`T${i + 1}`, { touchSet: [] }));
    const ids = (n: number) => new Set(Array.from({ length: n }, (_, i) => `T${i + 1}`));
    expect(checkPlan(many(7), { premises, others: [], modelsAllowed: [], sizeEstimate: { tasks: 4, option: "v1/O2", accepted: ids(6) } })).toEqual([]);
    expect(checkPlan(many(9), { premises, others: [], modelsAllowed: [], sizeEstimate: { tasks: 4, option: "v1/O2", accepted: ids(2) } })).toEqual([{ severity: "warning", code: "size_over_estimate", message: "the plan has 7 tasks not yet accepted, more than 1.5 × the 4 the chosen option v1/O2 estimated. Which task moves the outcome?" }]);
  });
  it("says a dependency was dropped from the brainstorm record when no premise replaced it", () => {
    const issue = checkPlan([t("T1", { dependsOn: ["D0"] })], { premises, others: [], modelsAllowed: [] }).find((i) => i.code === "superseded_dependency");
    expect(issue?.message).toBe("T1 depends on D0, dropped from the brainstorm record");
  });
  it("accepts a clean plan", () => {
    expect(codes([t("T1", { verifies: ["H1"] }), t("T2", { dependsOn: ["D1", "H1", "T1", "H2"] })])).toEqual([]);
  });
  it("flags structural errors", () => {
    expect(codes([t("T1"), t("T1")])).toContain("error:duplicate_task:T1");
    expect(codes([t("T1", { verify: " " })])).toContain("error:empty_verify:T1");
    expect(codes([t("T1", { dependsOn: ["D9"] })])).toContain("error:unknown_dependency:T1");
    expect(codes([t("T1", { dependsOn: ["T2"] }), t("T2")])).toContain("error:forward_dependency:T1");
    expect(codes([t("T1", { dependsOn: ["D0"] })])).toContain("error:superseded_dependency:T1");
    expect(codes([t("T1", { verifies: ["D1"] })])).toContain("error:verifies_unknown:T1");
  });
  it("requires an earlier verify task before depending on an open hypothesis", () => {
    expect(codes([t("T1", { dependsOn: ["H1"] }), t("T2", { verifies: ["H1"] })])).toContain("error:unverified_hypothesis:T1");
  });
  it("rejects a task that relies on a premise no approved spec version activated", () => {
    const withProposed = new Map([...premises, p("D3", "decision", "proposed"), p("H3", "hypothesis", "proposed")]);
    const run = (tasks: PlanTask[]) => checkPlan(tasks, { premises: withProposed, others: [], modelsAllowed: [] }).map((i) => `${i.severity}:${i.code}:${i.task ?? ""}`);
    expect(run([t("T1", { dependsOn: ["D3"] })])).toEqual(["error:unapproved_premise:T1"]);
    expect(run([t("T1", { dependsOn: ["H3"] })])).toEqual(["error:unapproved_premise:T1"]);
    expect(run([t("T1", { verifies: ["H3"] })])).toEqual(["error:unapproved_premise:T1"]);
    expect(checkPlan([t("T1", { dependsOn: ["D3"] })], { premises: withProposed, others: [], modelsAllowed: [] })[0]!.message).toBe("T1 relies on D3, which no approved spec version activated");
    expect(run([t("T1", { verifies: ["H1"] }), t("T2", { dependsOn: ["D1", "H1", "H2"] })])).toEqual([]); // active, open and confirmed still pass
  });
  it("enforces the model allowlist only when a task names a model", () => {
    expect(codes([t("T1", { model: "claude-opus-5-5" })], [], ["claude-sonnet-5"])).toContain("error:model_not_allowed:T1");
    expect(codes([t("T1", { model: "claude/claude-sonnet-5" })], [], ["claude-sonnet-5"])).toEqual([]);
  });
  it("warns about touch-set overlap with other features", () => {
    expect(codes([t("T1", { touchSet: ["src/a/x.ts"] })], [{ slug: "other", touchSet: ["src/a/"] }])).toEqual(["warning:touch_set_overlap:T1"]);
  });
  it("requires waitsOn for a contract another feature holds", () => {
    const run = (tasks: PlanTask[]) => checkPlan(tasks, { premises, others: [], modelsAllowed: [], heldBy: new Map([["contract:auth-api", "login"]]) }).map((i) => `${i.code}:${i.task}`);
    expect(run([t("T1", { touchSet: ["contract:auth-api"] })])).toEqual(["contract_held:T1"]);
    expect(run([t("T1", { touchSet: ["contract:auth-api"], waitsOn: ["login"] })])).toEqual([]);
    expect(run([t("T1", { touchSet: ["contract:billing"] })])).toEqual([]);
  });
  it("rejects waits that close a loop between features", () => {
    const run = (waits: Map<string, string[]>) => checkPlan([t("T1", { touchSet: ["contract:x"], waitsOn: ["login"] })], { premises, others: [], modelsAllowed: [], heldBy: new Map([["contract:x", "login"]]), feature: "cache", waits }).map((i) => i.code);
    expect(run(new Map([["login", ["cache"]]]))).toEqual(["contract_cycle"]);
    expect(run(new Map([["login", ["billing"]], ["billing", ["cache"]]]))).toEqual(["contract_cycle"]);
    expect(run(new Map([["login", []]]))).toEqual([]);
  });
});

describe("contract queues", () => {
  const ev = (seq: number, kind: SlpEvent["kind"], contract: string, feature: string): SlpEvent =>
    ({ seq, ts: "", feature: null, kind, id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data: { contract, feature } });
  it("hands a contract to the next feature in claim order when the holder releases it", () => {
    const events = [ev(1, "contract_claim", "contract:a", "login"), ev(2, "contract_claim", "contract:a", "cache"), ev(3, "contract_claim", "contract:a", "login")];
    expect(holderOf(contractQueues(events), "contract:a")).toBe("login");
    expect(holderOf(contractQueues([...events, ev(4, "contract_release", "contract:a", "login")]), "contract:a")).toBe("cache");
    expect(holderOf(contractQueues([]), "contract:a")).toBeNull();
  });
  it("lists the contracts a plan touches once each", () => {
    expect(contractsOf([t("T1", { touchSet: ["contract:a", "src/"] }), t("T2", { touchSet: ["contract:a", "contract:b"] })])).toEqual(["contract:a", "contract:b"]);
  });
});

describe("touchOverlaps", () => {
  it("handles files, directory prefixes and /** suffixes", () => {
    expect(touchOverlaps("src/a/", "src/a/b.ts")).toBe(true);
    expect(touchOverlaps("src/a/**", "src/a/b.ts")).toBe(true);
    expect(touchOverlaps("src/a.ts", "src/a.ts")).toBe(true);
    expect(touchOverlaps("src/a/", "src/ab/c.ts")).toBe(false);
  });
});

describe("repos (rev 5.21)", () => {
  it("refuses a task in a repo the approved spec does not list, and allows the home repo and the listed ones", () => {
    const t = (id: string, repo?: string) => ({ id, title: id, dependsOn: [], verifies: [], touchSet: [], verify: "true", ...(repo ? { repo } : {}) });
    const issues = checkPlan([t("T1"), t("T2", "demo"), t("T3", "api"), t("T4", "web")], { premises: new Map(), others: [], modelsAllowed: [], repos: { home: "demo", allowed: ["api"] } });
    expect(issues.filter((i) => i.code === "repo_not_in_spec").map((i) => i.task)).toEqual(["T4"]);
  });
});

describe("visible tasks (rev 5.25)", () => {
  const bare = (id: string, o: Partial<PlanTask> = {}) => t(id, { touchSet: [], ...o });
  const late = (tasks: PlanTask[], accepted: string[] = []) => checkPlan(tasks, { premises, others: [], modelsAllowed: [], accepted: new Set(accepted) }).filter((i) => i.code === "visible_late");
  it("warns, never refuses, when a task a person can see runs after tasks it does not need", () => {
    expect(late([bare("T1"), bare("T2"), bare("T3", { visible: true, dependsOn: ["T1"] })])).toEqual([
      { severity: "warning", code: "visible_late", message: "T3 could run before T2: a task that shows something a person sees comes as early as its dependencies allow. Move it up, or say in the plan why it stays." },
    ]);
    expect(late([bare("T1"), bare("T2", { visible: true }), bare("T3"), bare("T4", { visible: true })])[0]!.message).toMatch(/^T2 could run before T1; T4 could run before T1, T3: /);
  });
  it("is silent when a visible task follows only what it needs: a task, a task behind that task, or the task that verifies its hypothesis", () => {
    expect(late([bare("T1"), bare("T2", { dependsOn: ["T1"] }), bare("T3", { visible: true, dependsOn: ["T2"] })])).toEqual([]);
    expect(late([bare("T1", { verifies: ["H1"] }), bare("T2", { visible: true, dependsOn: ["H1"] })])).toEqual([]);
    expect(late([bare("T1", { visible: true }), bare("T2", { visible: true })])).toEqual([]);
    expect(late([bare("T1"), bare("T2")])).toEqual([]);
  });
  it("does not count tasks that are already accepted", () => {
    expect(late([bare("T1"), bare("T2", { visible: true })], ["T1"])).toEqual([]);
    expect(late([bare("T1"), bare("T2", { visible: true })], ["T2"])).toEqual([]);
  });
  it("does not count what an earlier visible task needs, so two visible tasks with separate prerequisites have an order with no warning (rev 5.25 final review I2)", () => {
    const api = (id: string) => bare(id);
    const screen = (id: string, needs: string) => bare(id, { visible: true, dependsOn: [needs] });
    expect(late([api("T1"), screen("T2", "T1"), api("T3"), screen("T4", "T3")])).toEqual([]);
    expect(late([api("T1"), api("T3"), screen("T2", "T1"), screen("T4", "T3")]).map((i) => i.message)).toEqual([
      "T2 could run before T3: a task that shows something a person sees comes as early as its dependencies allow. Move it up, or say in the plan why it stays.",
    ]);
  });
});

describe("survey gaps (rev 5.26)", () => {
  const open = [{ id: "G1", text: "did not read HoursDaySheet internals" }, { id: "G2", text: "did not run the migration on real data" }];
  const run = (tasks: PlanTask[], statuses: Array<{ gap: string; status: "closed" | "carried" | "accepted"; note: string; hypothesis?: string }>, gaps = open) =>
    checkPlan(tasks, { premises, others: [], modelsAllowed: [], gaps: { survey: 2, open: gaps, statuses } });
  it("refuses a plan that leaves a survey gap without a status, naming each gap and the three statuses", () => {
    expect(run([t("T1")], [])).toEqual([{ severity: "error", code: "gap_without_status", message: 'survey v2 left 2 gaps this plan gives no status: G1 "did not read HoursDaySheet internals"; G2 "did not run the migration on real data". Pass each in slp_plan gaps as {gap, status, note}: "closed" (note: what you read or ran, and the result), "carried" (hypothesis: the H# a task of this plan verifies), or "accepted" (note: why it cannot change the size or the design)' }]);
    const one = run([t("T1")], [{ gap: "G2", status: "accepted", note: "only O1 migrates" }]);
    expect(one).toHaveLength(1);
    expect(one[0]!.message).toMatch(/^survey v2 left a gap this plan gives no status: G1 "did not read HoursDaySheet internals"\. Pass each/);
  });
  it("passes when every gap has a status: closed, accepted, or carried by an H# a task verifies or that is already confirmed", () => {
    expect(run([t("T1", { verifies: ["H1"] }), t("T2", { dependsOn: ["H1"] })], [{ gap: "G1", status: "carried", note: "T1 opens two tabs", hypothesis: "H1" }, { gap: "G2", status: "closed", note: "ran it: 0 rows change" }])).toEqual([]);
    expect(run([t("T1")], [{ gap: "G1", status: "carried", note: "confirmed before the plan", hypothesis: "H2" }, { gap: "G2", status: "accepted", note: "only O1 migrates" }])).toEqual([]);
  });
  it("warns, and does not refuse, when a carried gap has no H# that a task of the plan verifies", () => {
    const rest = { gap: "G2", status: "accepted" as const, note: "n" };
    const warned = (statuses: Parameters<typeof run>[1]) => run([t("T1")], [...statuses, rest]);
    expect(warned([{ gap: "G1", status: "carried", note: "n", hypothesis: "H1" }])).toEqual([{ severity: "warning", code: "gap_carried_unverified", message: "G1 is carried but no task of this plan verifies H1: a carried gap names an H# that a task of the plan verifies" }]);
    expect(warned([{ gap: "G1", status: "carried", note: "n" }])[0]).toMatchObject({ severity: "warning", message: expect.stringMatching(/G1 is carried but names no hypothesis/) });
    expect(warned([{ gap: "G1", status: "carried", note: "n", hypothesis: "D1" }])[0]).toMatchObject({ severity: "warning", message: expect.stringMatching(/G1 is carried but D1 is not a hypothesis of this feature/) });
    expect(warned([{ gap: "G1", status: "carried", note: "n", hypothesis: "H9" }])[0]).toMatchObject({ severity: "warning", message: expect.stringMatching(/H9 is not a hypothesis of this feature/) });
  });
  it("asks for nothing when the survey has no numbered gaps: no gaps passed (an old survey), or an empty list", () => {
    expect(checkPlan([t("T1")], { premises, others: [], modelsAllowed: [] })).toEqual([]);
    expect(run([t("T1")], [], [])).toEqual([]);
    expect(run([t("T1")], [{ gap: "G7", status: "closed", note: "a status for a gap the survey does not have" }], [])).toEqual([]);
  });
});
