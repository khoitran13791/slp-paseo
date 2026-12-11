# SLP rev 5.23: review findings tied to the spec or outside it — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A review finding blocks a task only when the reviewer names the spec line the code breaks. Findings outside the spec are settled by the Lead and the Supervisor together, and reach the human only in three named cases.

**Architecture:**
- A new pure module `server/outsideSpec.ts` reads the event log and answers three questions: which findings outside the spec the counted reviews of a commit hold, whether a ruling settles them, and what the ship package and the next reviewer should be told.
- `slp_review` gets a third severity, `outside_spec`, and a `spec` field that a `blocking` finding must carry.
- The Lead settles with `slp_rule {settle}`. The Supervisor answers with a new tool, `slp_settle`, recorded as a new event kind `settle`.
- `slp_accept`, `slp_qa` and `slp_ship_package` wait for the settlement through one blocker function.
- Old events are untouched: a review recorded before this revision has no `outside_spec` finding, so every new check returns "nothing to settle".

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types).

**Spec:** `research_notes/rev523-decisions.md`, Part 1 (approved by the human on 2026-12-12). The main spec `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` gets its rev 5.23 text in Task 7 of this plan. Parts 2 to 4 of the decisions file have their own plans.

## Global Constraints

- Work in `plugin/`. Run `npm run typecheck` and `npm test` there. The suite is green before you start (767 passed, 1 skipped with the two uncommitted bug fixes of 2026-12-11; 763 without them).
- Three severities, exact strings: `blocking`, `outside_spec`, `non_blocking`.
- A `blocking` finding without `spec` is refused by `slp_review`.
- The verdict is `fail` only when a finding is `blocking`.
- The three cases that reach the human (decisions file, decision 2), word for word in the Supervisor's prompt: the Supervisor and the Lead do not agree; the fix changes something the human decided, or adds a task or goes over the estimate; the two want to leave lost data or a security hole unfixed.
- Exactly two new refusals: `blocking` needs `spec`; `slp_accept` (and the final review gate) waits for the settlement. Do not add others.
- Medium and low findings stay `non_blocking` and stay the Lead's alone (rev 5.20).
- Files, prompts, tool messages and commit messages are in English. The main spec is in Vietnamese; edit it in Vietnamese.
- The plugin loads from this checkout. Do not reload it in Paseo while an SLP agent is in a turn; Task 8 says when.

## Before you start

The working tree holds two bug fixes from 2026-12-11 that are not committed: `plugin/server/tools/decisions.ts` (`slp_send` reaches a reviewer and refuses an address nobody holds), `plugin/server/hooks.ts` (no close notice for a reviewer whose review already counted), and their tests in `plugin/test/tools.decisions.test.ts` and `plugin/test/hooks.test.ts`. Task 3 edits `decisions.ts` too. Commit those four files first under their own message, with the human's go-ahead, or stash them. Never fold them into a rev 5.23 commit: every `git add plugin/server plugin/test` below would sweep them in.

## Rulings (where the decisions file leaves it to the plan)

1. **The human's answer is recorded on the settlement.** `slp_settle` takes an optional `quote`. With a quote the plugin checks it against the human's messages sent after the ruling, appends a `human_decision` event with `decides: "settle"`, and marks the settlement `asked_human: true`. `slp_human_decision` itself is not changed.
2. **One answer per ruling.** A second `slp_settle` on the same ruling is refused. After an objection the Lead records a new ruling with `settle` for the same review, and that one gets its own answer.
3. **A ruling settles only the reviews that exist when it is recorded.** A new commit brings new reviews, and an older ruling does not cover them.
4. **`settle.findings` must have one entry per open finding.** The Lead cannot leave one out.
5. **A settlement with a "fix" item still blocks `slp_accept`** on that commit, with a message that says to fix and review again. The plugin does not check the fix itself; the next review does.
6. **QA points outside the E# rows** get one sentence in the Supervisor's prompt and no gate.
7. **The digest is not changed.** The Lead and the Supervisor are told by message; `slp_accept` names the missing step.

## Review Focus

1. **A feature that was running before the reload.** Its old reviews have `blocking` findings with no `spec`. They must still fail the task as before, and no settlement may be asked for them. Test in Task 1 (old-format events) and Task 4 (accept still refused by the old failing review).
2. **A reviewer that sends `fail` with only findings outside the spec.** Without a clear refusal the task is stuck with a failing review nobody can fix. Test in Task 2.
3. **A new commit after an agreed settlement.** The old ruling must not open the gate for the new commit's findings. Test in Task 1 and Task 4.
4. **Two reviewers on one commit.** The ruling must cover the findings of both. Test in Task 1.
5. **The Supervisor does not answer.** `slp_accept` must say which step is missing and who owes it, so the Lead can remind the Supervisor. Test in Task 4.

---

### Task 1: `outsideSpec.ts`, the pure state of findings outside the spec

**Files:**
- Create: `plugin/server/outsideSpec.ts`
- Test: `plugin/test/outsideSpec.test.ts`

**Interfaces:**
- Consumes: `SlpEvent` from `server/store/events.ts` (fields used: `kind`, `id`, `seq`, `by_agent`, `data`).
- Produces:
  - `type Disposition = "fix" | "later" | "drop"`
  - `interface SettleItem { finding: string; do: Disposition; why: string }`
  - `interface OutsideFinding { file?: string; line?: number; issue?: string; command?: string }`
  - `interface OutsideState { findings: OutsideFinding[]; ruling: SlpEvent | null; answer: "agree" | "object" | null; fix: number }`
  - `countedTaskReviews(events: readonly SlpEvent[], task: string, commit: string): SlpEvent[]`
  - `outsideSpecState(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[]): OutsideState`
  - `outsideSpecBlocker(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[], at: string): string | null`
  - `outsideSpecLines(events: readonly SlpEvent[]): string[]`
  - `settledForBrief(events: readonly SlpEvent[], review: string): string[]`
  - `review` is a task id, or `"final"` for the final review.

- [ ] **Step 1: Write the failing tests**

Create `plugin/test/outsideSpec.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { countedTaskReviews, outsideSpecBlocker, outsideSpecLines, outsideSpecState, settledForBrief } from "../server/outsideSpec";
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
    expect(blocker(events)).toMatch(/T1 has 1 finding outside the spec on c1 that nobody settled[\s\S]*slp_rule with settle[\s\S]*slp_settle/);
    events.push(ruling("R1", [{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]));
    expect(blocker(events)).toMatch(/R1 settles them, and the Supervisor has not answered yet[\s\S]*slp_settle \{ruling: "R1"\}[\s\S]*slp_send/);
    events.push(answer("R1", "agree"));
    expect(state(events)).toMatchObject({ answer: "agree", fix: 0 });
    expect(blocker(events)).toBeNull();
  });
  it("keeps blocking after an objection, and after an agreed ruling that says fix", () => {
    const base = [review("rev-1", "c1", [outside("prints a key")]), checked("rev-1", "c1")];
    const objected = [...base, ruling("R1", [{ finding: "prints a key", do: "drop", why: "rare" }]), answer("R1", "object")];
    expect(blocker(objected)).toMatch(/the Supervisor objected to R1[\s\S]*Revise it once[\s\S]*asks the human/);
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
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd plugin && npx vitest run test/outsideSpec.test.ts`
Expected: FAIL, "Failed to resolve import ../server/outsideSpec".

- [ ] **Step 3: Write the module**

Create `plugin/server/outsideSpec.ts`:

```ts
import type { SlpEvent } from "./store/events";

/** Rev 5.23: a review finding outside the spec does not block. The Lead settles it with a ruling and the Supervisor answers once. */
export type Disposition = "fix" | "later" | "drop";
export interface SettleItem { finding: string; do: Disposition; why: string }
export interface OutsideFinding { file?: string; line?: number; issue?: string; command?: string }
export interface OutsideState {
  /** The outside_spec findings of the counted reviews. */
  findings: OutsideFinding[];
  /** The newest ruling that settles them, recorded after the newest counted review. */
  ruling: SlpEvent | null;
  /** The Supervisor's answer to that ruling. */
  answer: "agree" | "object" | null;
  /** Items an agreed ruling marks "fix". */
  fix: number;
}

type Settle = { review?: string; findings?: SettleItem[] };
const settleOf = (e: SlpEvent): Settle | undefined => (e.kind === "ruling" ? (e.data.settle as Settle | undefined) : undefined);
const answerTo = (events: readonly SlpEvent[], ruling: string): SlpEvent | undefined => events.find((e) => e.kind === "settle" && e.data.ruling === ruling);

/** Each reviewer's latest review of `commit` for `task` that the plugin checked after the reviewer's turn (spec §5.3). */
export function countedTaskReviews(events: readonly SlpEvent[], task: string, commit: string): SlpEvent[] {
  const latest = new Map<string, SlpEvent>();
  const counted = new Map<string, SlpEvent>();
  for (const e of events) {
    if (e.data.task !== task || e.data.commit !== commit) continue;
    if (e.kind === "review") latest.set(String(e.by_agent), e);
    else if (e.kind === "ops" && e.data.type === "review_checked") {
      const r = latest.get(String(e.data.agentId));
      if (r) counted.set(String(e.data.agentId), r);
    }
  }
  return [...counted.values()];
}

export function outsideSpecState(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[]): OutsideState {
  const findings = counted.flatMap((r) => ((r.data.findings as Array<OutsideFinding & { severity?: string }> | undefined) ?? []).filter((f) => f.severity === "outside_spec"));
  const since = Math.max(0, ...counted.map((r) => r.seq));
  const ruling = [...events].reverse().find((e) => e.seq > since && settleOf(e)?.review === review) ?? null;
  const reply = ruling ? answerTo(events, String(ruling.id)) : undefined;
  const answer = reply ? (reply.data.verdict as "agree" | "object") : null;
  const fix = answer === "agree" ? (settleOf(ruling!)?.findings ?? []).filter((i) => i.do === "fix").length : 0;
  return { findings, ruling, answer, fix };
}

/** Why slp_accept (a task) or slp_qa and slp_ship_package (the final review) wait, or null when nothing outside the spec is open. */
export function outsideSpecBlocker(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[], at: string): string | null {
  const s = outsideSpecState(events, review, counted);
  const n = s.findings.length;
  if (!n) return null;
  const what = `${review === "final" ? "the final review" : review} has ${n} finding${n > 1 ? "s" : ""} outside the spec on ${at.slice(0, 7)}`;
  if (!s.ruling) return `${what} that nobody settled: decide each one (fix, later or drop) in one slp_rule with settle: {review: "${review}", findings: [...]}; the Supervisor then answers with slp_settle`;
  if (s.answer === null) return `${what}; ${s.ruling.id} settles them, and the Supervisor has not answered yet (slp_settle {ruling: "${s.ruling.id}"}). Remind it with slp_send if it stays silent`;
  if (s.answer === "object") return `${what}; the Supervisor objected to ${s.ruling.id}. Revise it once with a new slp_rule settle; if you still disagree, tell the Supervisor, who asks the human`;
  if (s.fix) return `${s.ruling.id} settles ${s.fix} finding${s.fix > 1 ? "s" : ""} of ${review} as "fix": have ${s.fix > 1 ? "them" : "it"} fixed and reviewed again`;
  return null;
}

const DONE: Record<Disposition, string> = { fix: "fix now", later: "left for later", drop: "dropped" };

/** The ship package's "Found outside the spec" lines: every agreed settlement, oldest first. */
export function outsideSpecLines(events: readonly SlpEvent[]): string[] {
  return events.flatMap((r) => {
    const settle = settleOf(r);
    const reply = settle ? answerTo(events, String(r.id)) : undefined;
    if (!settle || reply?.data.verdict !== "agree") return [];
    const who = reply.data.asked_human === true ? "the human" : "Lead and Supervisor";
    return (settle.findings ?? []).map((i) => `- ${settle.review} (${r.id}, ${who}): ${DONE[i.do]}: ${i.finding}. Why: ${i.why}`);
  });
}

/** What agreed settlements of this review left unfixed on purpose, for the next reviewer's brief. */
export function settledForBrief(events: readonly SlpEvent[], review: string): string[] {
  return events.flatMap((r) => {
    const settle = settleOf(r);
    if (settle?.review !== review || answerTo(events, String(r.id))?.data.verdict !== "agree") return [];
    return (settle.findings ?? []).filter((i) => i.do !== "fix").map((i) => `- ${i.do} (${r.id}): ${i.finding}`);
  });
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `cd plugin && npx vitest run test/outsideSpec.test.ts && npm run typecheck`
Expected: 8 tests pass; typecheck prints nothing after the `tsc --noEmit` line.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/outsideSpec.ts plugin/test/outsideSpec.test.ts
git commit -m "feat(plugin): state of review findings outside the spec (rev 5.23)"
```

---

### Task 2: `slp_review` takes three severities and a spec line

**Files:**
- Modify: `plugin/server/tools/work.ts` (the `slp_review` tool, near line 641)
- Test: `plugin/test/tools.work.test.ts` (inside the `describe` that defines `reported()`, near line 420)
- Modify: existing calls of `slp_review` in `plugin/test/*.ts` that send a `blocking` finding or `verdict: "fail"` with no findings

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: a `review` event whose `data` is `{ task, commit, verdict, blocking: number, outside: number, findings: Array<{ severity: "blocking" | "outside_spec" | "non_blocking"; spec?: string; file: string; line?: number; issue: string; command?: string }> }`.

- [ ] **Step 1: Write the failing tests**

Add next to the other review tests in `plugin/test/tools.work.test.ts`:

```ts
  async function withReviewer() {
    const r = await reported();
    await processReportFor(r.ctx, r.peer);
    const commit = deriveFeature("cache", r.events()).tasks.get("T1")!.lastCommit!;
    await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "review" });
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    return { ...r, commit, rev };
  }
  it("refuses a blocking finding that names no spec line, and says where else it goes (rev 5.23)", async () => {
    const r = await withReviewer();
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", file: "src.ts", issue: "[critical] two tabs overwrite" }] });
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/finding 1 is "blocking" but names no spec line[\s\S]*outside_spec/) });
    expect(r.events().some((e) => e.kind === "review")).toBe(false);
  });
  it("refuses a fail verdict without a blocking finding, and a pass verdict with one (rev 5.23)", async () => {
    const r = await withReviewer();
    const onlyOutside = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "outside_spec", file: "src.ts", issue: "[high] hangs on a stuck request" }] });
    expect(onlyOutside).toMatchObject({ isError: true, text: expect.stringMatching(/verdict "fail" needs at least one blocking finding[\s\S]*verdict "pass"/) });
    const passWithBlocking = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "[high] wrong" }] });
    expect(passWithBlocking).toMatchObject({ isError: true, text: expect.stringMatching(/verdict "pass" cannot carry a blocking finding/) });
  });
  it("records a passing review with findings outside the spec, and counts them (rev 5.23)", async () => {
    const r = await withReviewer();
    const out = await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [
      { severity: "outside_spec", file: "src.ts", line: 1, issue: "[critical] two tabs overwrite" },
      { severity: "non_blocking", file: "src.ts", issue: "[low] name" },
    ] });
    expect(out.isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "review")!.data).toMatchObject({ verdict: "pass", blocking: 0, outside: 1 });
  });
  it("records a failing review whose blocking finding names its spec line (rev 5.23)", async () => {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "fail", findings: [{ severity: "blocking", spec: "C3", file: "src.ts", issue: "[high] Save sends the wrong revision" }] });
    expect(r.events().find((e) => e.kind === "review")!.data).toMatchObject({ verdict: "fail", blocking: 1, outside: 0, findings: [{ spec: "C3" }] });
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "rev 5.23"`
Expected: 4 FAIL. The first two because the tool accepts the input (`isError` is undefined); the third because zod rejects `outside_spec`; the fourth because `outside` is missing from the event.

- [ ] **Step 3: Change the tool**

In `plugin/server/tools/work.ts`, replace the `slp_review` tool's `input` and the first lines of `run` with:

```ts
      input: z.object({ commit: z.string(), verdict: z.enum(["pass", "fail"]), findings: z.array(z.object({ severity: z.enum(["blocking", "outside_spec", "non_blocking"]), spec: z.string().min(1).optional(), file: z.string(), line: z.number().int().optional(), issue: z.string(), command: z.string().optional() })).default([]) }),
      run(who, a) {
        if (a.commit !== who.reviewCommit) throw new ToolError(`you were assigned commit ${who.reviewCommit}, not ${a.commit}`);
        // Rev 5.23: a finding blocks only when it names the spec line the code breaks.
        const unnamed = a.findings.findIndex((f) => f.severity === "blocking" && !f.spec);
        if (unnamed >= 0) throw new ToolError(`finding ${unnamed + 1} is "blocking" but names no spec line: set spec to the contract, Example, decision or verify command the code breaks (C3, E18, D11, "verify"), or file it as "outside_spec"`);
        const blocking = a.findings.filter((f) => f.severity === "blocking").length;
        const outside = a.findings.filter((f) => f.severity === "outside_spec").length;
        if (a.verdict === "fail" && blocking === 0) throw new ToolError('verdict "fail" needs at least one blocking finding (one that names the spec line it breaks). Findings outside the spec do not fail a review: file them as "outside_spec" and send verdict "pass"; the Lead and the Supervisor settle them');
        if (a.verdict === "pass" && blocking > 0) throw new ToolError('verdict "pass" cannot carry a blocking finding: send verdict "fail", or change the finding to "outside_spec" when no spec line covers it');
        appendAs(ctx, who, who.feature!, { kind: "review", data: { task: who.task, commit: a.commit, verdict: a.verdict, blocking, outside, findings: a.findings } });
```

Keep the two lines after it (`ctx.toolCalls.set`, the return) as they are.

- [ ] **Step 4: Bring the existing tests in line**

Run: `cd plugin && grep -n 'slp_review"' test/*.ts`
For each call that sends `severity: "blocking"`, add `spec: "C1"` to that finding. For each call that sends `verdict: "fail", findings: []` (one is in `test/tools.work.test.ts`, in the test that reviews twice), send `findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "wrong" }]`. Do not change tests that append `review` events straight to the store: old events stay valid.

- [ ] **Step 5: Run the whole suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: typecheck clean; every test passes (the count grows by 4).

- [ ] **Step 6: Commit**

```bash
git add plugin/server/tools/work.ts plugin/test
git commit -m "feat(plugin): a review finding blocks only when it names the spec line it breaks (rev 5.23)"
```

---

### Task 3: the Lead settles with `slp_rule`, the Supervisor answers with `slp_settle`

**Files:**
- Modify: `plugin/server/store/events.ts` (`EVENT_KINDS`)
- Modify: `plugin/server/authority.ts` (who may write `settle`)
- Modify: `plugin/server/tools/decisions.ts` (`slp_rule`, new tool `slp_settle`)
- Test: `plugin/test/tools.work.test.ts` (same `describe` as Task 2)

**Interfaces:**
- Consumes from Task 1: `countedTaskReviews`, `outsideSpecState`, `SettleItem`, `OutsideFinding`. From Task 2: reviews with `outside_spec` findings.
- Produces:
  - a `ruling` event whose `data.settle` is `{ review: string; findings: SettleItem[] }`;
  - a `settle` event with `data: { ruling: string; verdict: "agree" | "object"; note: string; asked_human: boolean }`, written by the Supervisor;
  - with a quote, a `human_decision` event with `data.decides === "settle"` and `data.target` the ruling id.

- [ ] **Step 1: Write the failing tests**

Add to `plugin/test/tools.work.test.ts`, after `withReviewer()`:

```ts
  async function withOutsideFinding() {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [{ severity: "outside_spec", file: "src.ts", line: 1, issue: "[critical] two tabs overwrite" }] });
    finalizeReview(r.ctx, r.rev);
    const told = async (role: string, re: RegExp) => { await r.ctx.router.flush(); return [...r.paseo.sent.map((s) => s.text), ...r.ctx.router.pending().filter((p) => p.to.role === role).map((p) => p.text)].some((t) => re.test(t)); };
    const settle = (findings: unknown[], review = "T1") => r.call(r.lead, "slp_rule", { decision: "later: one owner per shop today", reason: "no pilot is waiting", cost_if_wrong: "one owner loses an edit", settle: { review, findings } });
    return { ...r, told, settle };
  }
  it("takes a settling ruling only for a review that has findings outside the spec, one decision per finding (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    expect(await r.settle([{ finding: "two tabs", do: "later", why: "rare" }], "T2")).toMatchObject({ isError: true, text: expect.stringMatching(/settle: T2 has no counted review with findings outside the spec/) });
    expect(await r.settle([{ finding: "a", do: "later", why: "w" }, { finding: "b", do: "drop", why: "w" }])).toMatchObject({ isError: true, text: expect.stringMatching(/settle: T1 has 1 finding outside the spec; decide each one \(you listed 2\)/) });
    const ok = await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(ok.text).toMatch(/Recorded R1\.[\s\S]*slp_settle/);
    expect(await r.told("supervisor", /R1 settles the findings outside the spec of T1[\s\S]*later: two tabs overwrite[\s\S]*src\.ts:1 \[critical\] two tabs overwrite[\s\S]*slp_settle \{ruling: "R1"/)).toBe(true);
  });
  it("records the Supervisor's one answer and tells the Lead what follows (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R9", verdict: "agree", note: "ok" })).toMatchObject({ isError: true, text: expect.stringMatching(/R9 is not a ruling that settles findings outside the spec/) });
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "object", note: "the brief says two owners share one shop" })).isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "settle")!.data).toEqual({ ruling: "R1", verdict: "object", note: "the brief says two owners share one shop", asked_human: false });
    expect(await r.told("lead", /The Supervisor objected to R1: the brief says two owners share one shop[\s\S]*Revise it once/)).toBe(true);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "changed my mind" })).toMatchObject({ isError: true, text: expect.stringMatching(/R1 already has an answer/) });
    await r.settle([{ finding: "two tabs overwrite", do: "fix", why: "two owners share one shop" }]);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R2", verdict: "agree", note: "matches the brief" });
    expect(await r.told("lead", /The Supervisor agreed to R2[\s\S]*1 finding[\s\S]*fixed and reviewed again/)).toBe(true);
  });
  it("lets only the Supervisor answer, and leaves the derived state readable (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "rare" }]);
    expect((await r.call(r.lead, "slp_settle", { ruling: "R1", verdict: "agree", note: "x" })).isError).toBe(true);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")).toMatchObject({ status: "reported", reviewOk: true });
  });
```

Add one test for the human's words. Use the file's existing way of making the human speak (search this file for `humanSays(`; the helper comes from `./helpers`):

```ts
  it("checks the human's words when the Supervisor asked them first, and records who decided (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "drop", why: "rare" }]);
    expect(await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "the human accepts the risk", quote: "words nobody said" })).toMatchObject({ isError: true, text: expect.stringMatching(/quote rejected/) });
    humanSays(r.paseo, r.sup.agentId!)("bỏ qua cái đó đi");
    expect((await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "the human accepts the risk", quote: "bỏ qua cái đó đi" })).isError).toBeFalsy();
    expect(r.events().find((e) => e.kind === "human_decision" && e.data.decides === "settle")!.data).toMatchObject({ target: "R1", quote: "bỏ qua cái đó đi" });
    expect(r.events().find((e) => e.kind === "settle")!.data).toMatchObject({ verdict: "agree", asked_human: true });
  });
```

If `humanSays` is not yet imported in this file, add it to the import from `./helpers`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "rev 5.23"`
Expected: the four new tests FAIL (zod strips or rejects `settle`; `slp_settle` is not a tool: "not available" or `Cannot read properties of undefined`). The Task 2 tests still pass.

- [ ] **Step 3: Add the event kind**

In `plugin/server/store/events.ts`, add `"settle"` to `EVENT_KINDS` after `"ruling"`:

```ts
  "challenge", "challenge_resolved", "ask", "answer", "ruling", "settle", "confirms",
```

In `plugin/server/authority.ts`, after the `ruling: ["lead"],` line:

```ts
  settle: ["supervisor"], // rev 5.23: the Supervisor's answer to a ruling that settles findings outside the spec
```

- [ ] **Step 4: Extend `slp_rule`**

In `plugin/server/tools/decisions.ts` add to the imports:

```ts
import { countedTaskReviews, outsideSpecState, type OutsideFinding, type SettleItem } from "../outsideSpec";
```

Add this function above `decisionTools` (next to the other small helpers):

```ts
/** What the Supervisor reads before it answers a settling ruling (rev 5.23). */
function settleRequest(id: string, a: { reason: string; cost_if_wrong: string; settle: { review: string; findings: SettleItem[] } }, open: OutsideFinding[]): string {
  return [
    `${id} settles the findings outside the spec of ${a.settle.review === FINAL ? "the final review" : a.settle.review}.`,
    "The Lead's decision for each:",
    ...a.settle.findings.map((i) => `- ${i.do}: ${i.finding}. Why: ${i.why}`),
    `Reason: ${a.reason}`,
    `Cost if wrong: ${a.cost_if_wrong}`,
    "The findings as the reviewer wrote them:",
    ...open.map((f) => `- ${f.file ?? "?"}${f.line ? `:${f.line}` : ""} ${f.issue ?? ""}`),
    `Answer once: slp_settle {ruling: "${id}", verdict: "agree" | "object", note}. Judge from the human's side: the brief, what the human decided, the budget.`,
    "Ask the human first, in one question, when the fix changes something the human decided, adds a task or goes over the estimate, or when the ruling leaves lost data or a security hole unfixed; then pass their exact words as quote.",
  ].join("\n");
}
```

In the `slp_rule` tool: extend the description's end with ` settle: decide every finding outside the spec of one review (a task id or "final"): fix, later or drop; the Supervisor answers with slp_settle.`, add to `input`:

```ts
settle: z.object({ review: z.string().min(1), findings: z.array(z.object({ finding: z.string().min(1), do: z.enum(["fix", "later", "drop"]), why: z.string().min(1) })).min(1) }).optional(),
```

and replace the tool's last line (`return \`Recorded ${appendAs(...).id}.\`;`) with:

```ts
        let open: OutsideFinding[] = [];
        if (a.settle) {
          const events = ctx.stores.feature(who.project, who.feature!).all();
          const review = a.settle.review;
          const counted = review === FINAL
            ? (who.worktree ? finalReviewOn(events, headOf(who.worktree)).reviews.map((r) => r.review) : [])
            : countedTaskReviews(events, review, deriveFeature(who.feature!, events).tasks.get(review)?.lastCommit ?? "");
          open = outsideSpecState(events, review, counted).findings;
          if (!open.length) throw new ToolError(`settle: ${review} has no counted review with findings outside the spec on its current commit`);
          if (a.settle.findings.length !== open.length) throw new ToolError(`settle: ${review} has ${open.length} finding${open.length > 1 ? "s" : ""} outside the spec; decide each one (you listed ${a.settle.findings.length})`);
        }
        const id = appendAs(ctx, who, who.feature!, { kind: "ruling", idPrefix: "R", data: a }).id!;
        if (a.settle) notify(ctx, supervisorAddress(who.project, who.feature!), settleRequest(id, { reason: a.reason, cost_if_wrong: a.cost_if_wrong, settle: a.settle }, open));
        return `Recorded ${id}.${a.settle ? " The Supervisor answers with slp_settle; slp_accept waits for its answer." : ""}`;
```

- [ ] **Step 5: Add `slp_settle`**

In `plugin/server/tools/decisions.ts`, add this tool right after `slp_rule`:

```ts
    defineTool({
      name: "slp_settle", description: 'Answer a ruling that settles review findings outside the spec: "agree" or "object", once per ruling. quote: the human\'s exact words, when you asked them first.',
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), ruling: z.string().regex(/^R\d+$/), verdict: z.enum(["agree", "object"]), note: z.string().min(1), quote: z.string().min(1).optional() }),
      async run(who, a) {
        if (a.quote) await syncHumanMessages(ctx, who);
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const ruling = events.find((e) => e.kind === "ruling" && e.id === a.ruling);
        const settle = ruling?.data.settle as { review: string; findings: SettleItem[] } | undefined;
        if (!ruling || !settle) throw new ToolError(`${a.ruling} is not a ruling that settles findings outside the spec`);
        if (events.some((e) => e.kind === "settle" && e.data.ruling === a.ruling)) throw new ToolError(`${a.ruling} already has an answer; a revised ruling from the Lead gets its own`);
        if (a.quote) {
          const q = findHumanQuote(humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, after: ruling.ts, affirm: false, extraWords: [feature] });
          if (!q.ok) throw new ToolError(`quote rejected: ${q.reason}`);
          appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "settle", target: a.ruling, quote: a.quote, reason: a.note, messageSeq: q.seq, messageId: q.messageId } });
        }
        appendAs(ctx, who, feature, { kind: "settle", data: { ruling: a.ruling, verdict: a.verdict, note: a.note, asked_human: Boolean(a.quote) } });
        const fix = settle.findings.filter((i) => i.do === "fix").length;
        const where = settle.review === FINAL ? "the final review" : settle.review;
        routeFrom(ctx, who, leadAddress(who.project, feature), a.verdict === "agree"
          ? `The Supervisor agreed to ${a.ruling}${a.quote ? " (the human decided)" : ""}: ${a.note}. ${fix ? `${fix} finding${fix > 1 ? "s" : ""} of ${where} ${fix > 1 ? "are" : "is"} marked fix: have ${fix > 1 ? "them" : "it"} fixed and reviewed again.` : `Nothing outside the spec is open on ${where}.`}`
          : `The Supervisor objected to ${a.ruling}: ${a.note}. Revise it once (a new slp_rule with settle for ${settle.review}); if you still disagree, say so and the Supervisor asks the human.`);
        return `Recorded ${a.verdict} on ${a.ruling}.`;
      },
    }),
```

`findHumanQuote`, `humanMessagesFor`, `syncHumanMessages`, `leadAddress`, `routeFrom`, `notify`, `supervisorAddress`, `finalReviewOn`, `headOf`, `FINAL` and `deriveFeature` are already imported in this file. If typecheck says `ruling.ts` is not a string, use `String(ruling.ts)`.

- [ ] **Step 6: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/tools.work.test.ts test/events.test.ts test/authority.test.ts`
Expected: all pass. If `test/events.test.ts` or `test/authority.test.ts` lists every event kind, add `settle` there with the Supervisor as its only writer.

- [ ] **Step 7: Commit**

```bash
git add plugin/server plugin/test
git commit -m "feat(plugin): the Lead settles findings outside the spec and the Supervisor answers once (rev 5.23)"
```

---

### Task 4: `slp_accept` and the final review wait for the settlement

**Files:**
- Modify: `plugin/server/tools/work.ts` (`slp_accept`, near line 653; `finalizeReview`, near line 340)
- Modify: `plugin/server/finalReview.ts` (`finalReviewMissing`)
- Test: `plugin/test/tools.work.test.ts`, `plugin/test/outsideSpec.test.ts`

**Interfaces:**
- Consumes from Task 1: `countedTaskReviews`, `outsideSpecBlocker`. From Task 3: `settle` on rulings and `settle` events.
- Produces: `finalReviewMissing` returns the blocker text for the final review; the message `finalizeReview` sends to the Lead names the count of findings outside the spec and the step that follows.

- [ ] **Step 1: Write the failing tests**

Add to `plugin/test/tools.work.test.ts`:

```ts
  it("accepts a task only after its findings outside the spec are settled and agreed (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    expect(await r.told("lead", /Review of T1 @[0-9a-f]{7}: pass, 0 blocking, 1 outside the spec, 0 non-blocking[\s\S]*\[outside_spec\] src\.ts:1[\s\S]*slp_rule with settle/)).toBe(true);
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/T1 has 1 finding outside the spec[\s\S]*nobody settled/) });
    await r.settle([{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }]);
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/the Supervisor has not answered yet \(slp_settle \{ruling: "R1"\}\)/) });
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 accepted and merged/);
  });
  it("keeps a task with an agreed fix out of the feature branch (rev 5.23)", async () => {
    const r = await withOutsideFinding();
    await r.settle([{ finding: "two tabs overwrite", do: "fix", why: "two owners share one shop" }]);
    await r.call(r.sup, "slp_settle", { feature: "cache", ruling: "R1", verdict: "agree", note: "ok" });
    expect(await r.call(r.lead, "slp_accept", { task: "T1" })).toMatchObject({ isError: true, text: expect.stringMatching(/R1 settles 1 finding of T1 as "fix"/) });
  });
```

Add to `plugin/test/outsideSpec.test.ts` (new `describe`, and add `finalReviewMissing` to the imports from `../server/finalReview`):

```ts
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts test/outsideSpec.test.ts -t "rev 5.23"`
Expected: the three new ones FAIL (`slp_accept` merges at once; the Lead's message has no "outside the spec"; `finalReviewMissing` returns null). The "old failing final review" test passes already; it guards the old path.

- [ ] **Step 3: Gate `slp_accept`**

In `plugin/server/tools/work.ts` add to the imports:

```ts
import { countedTaskReviews, outsideSpecBlocker, outsideSpecLines, settledForBrief } from "../outsideSpec";
```

In `slp_accept`, right after the line that throws `has no clean review ... spawn a peer-review first`:

```ts
        // Rev 5.23: findings outside the spec do not fail a review, but the Lead and the Supervisor settle them before the merge.
        const events = ctx.stores.feature(who.project, who.feature!).all();
        const outside = outsideSpecBlocker(events, t.id, countedTaskReviews(events, t.id, t.lastCommit), t.lastCommit);
        if (outside) throw new ToolError(outside);
```

(`outsideSpecLines` and `settledForBrief` are used in Tasks 5 and 6; if the linter rejects the unused names now, import them in those tasks.)

- [ ] **Step 4: Gate the final review**

In `plugin/server/finalReview.ts` add `import { outsideSpecBlocker } from "./outsideSpec";` and change the first lines of `finalReviewMissing` to:

```ts
  const s = finalReviewOn(events, head, heads);
  // Rev 5.23: a clean final review can still hold findings outside the spec that nobody settled.
  if (s.ok) return outsideSpecBlocker(events, FINAL, s.reviews.map((r) => r.review), head);
```

- [ ] **Step 5: Say it in the Lead's message**

In `finalizeReview` (`plugin/server/tools/work.ts`), replace from `const blocking = ...` to the `notify(...)` call with:

```ts
  const blocking = Number(review.data.blocking ?? 0);
  const outside = findings.filter((f) => f.severity === "outside_spec").length;
  const final = rev.task === FINAL;
  const clean = review.data.verdict === "pass" && blocking === 0;
  const settleFirst = outside ? `\nFindings outside the spec do not block. Decide each one (fix, later or drop) in one slp_rule with settle: {review: "${rev.task}", findings: [...]}; the Supervisor answers with slp_settle, and ${final ? "QA" : "slp_accept"} waits for it.` : "";
  // Rev 5.19: a final review ends in a step of the Lead's that no task review has.
  const next = !final ? "" : clean
    ? `\n${outside ? "Once that is settled, tell" : "Tell"} the Supervisor the feature is ready for QA (slp_send to "supervisor").`
    : "\nFix it with new tasks (a new plan version), accept them, then run the final review again; or overrule it with slp_rule dismiss_review: [\"final\"] and your reason (it shows in the ship package).";
  const label = (f: { severity: string; spec?: string }) => (f.severity === "blocking" && f.spec ? `blocking ${f.spec}` : f.severity);
  notify(ctx, leadAddress(rev.project, rev.feature!), `${final ? "Final review" : `Review of ${rev.task}`} @${String(review.data.commit).slice(0, 7)}: ${String(review.data.verdict)}, ${blocking} blocking, ${outside} outside the spec, ${findings.length - blocking - outside} non-blocking.\n${findings.map((f) => `- [${label(f)}] ${f.file}${f.line ? `:${f.line}` : ""} ${f.issue}${f.command ? ` (ran: ${f.command})` : ""}`).join("\n")}${settleFirst}${next}`);
```

Add `spec?: string` to the type of `findings` two lines above (`Array<{ severity: string; spec?: string; file: string; ... }>`).

- [ ] **Step 6: Bring the existing tests in line and run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Existing tests that match the Lead's message as `N blocking, M non-blocking` now see `N blocking, 0 outside the spec, M non-blocking`: update those expectations (search the tests for `non-blocking`). Expected after that: everything passes.

- [ ] **Step 7: Commit**

```bash
git add plugin/server plugin/test
git commit -m "feat(plugin): slp_accept and the final review wait until findings outside the spec are settled (rev 5.23)"
```

---

### Task 5: prompts for the reviewer, the Lead and the Supervisor

**Files:**
- Modify: `plugin/server/prompts/peerReview.ts` (the severity rules, which appear twice; `reviewBrief`; `finalReviewBrief`)
- Modify: `plugin/server/prompts/lead.ts` (the three review bullets near line 57)
- Modify: `plugin/server/prompts/supervisor.ts`
- Modify: `plugin/server/tools/work.ts` (the two places that build a review brief)
- Test: `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes from Task 1: `settledForBrief`.
- Produces: `reviewBrief(feature, task, commit, leadBrief, earlier?, settled?: readonly string[])`; `finalReviewBrief` takes `settled?: readonly string[]` in its options object.

- [ ] **Step 1: Write the failing test**

Add to `plugin/test/prompts.test.ts`, next to the tests of `reviewBrief` (the `describe` "re-review carries the earlier blocking findings"). Reuse that block's way of building a `TaskState` for the call; the new arguments are the last two:

```ts
  it("tells the next reviewer what an agreed settlement left unfixed, so it is not reported again (rev 5.23)", () => {
    const brief = reviewBrief("cache", task, "eeeeeee1", "lead says", [], ["- later (R1): two tabs overwrite"]);
    expect(brief).toMatch(/## Settled outside the spec\n[\s\S]*- later \(R1\): two tabs overwrite/);
    expect(brief).toMatch(/Report one of these again only if this diff changes it/);
    expect(reviewBrief("cache", task, "eeeeeee1", "lead says")).not.toMatch(/Settled outside the spec/);
  });
```

If the block has no `task` value in scope, build one the way the neighbouring test does.

- [ ] **Step 2: Run it to see it fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts -t "rev 5.23"`
Expected: FAIL, the brief has no "Settled outside the spec" section.

- [ ] **Step 3: The review brief**

In `plugin/server/prompts/peerReview.ts`, give `reviewBrief` a sixth parameter `settled: readonly string[] = []`, build the section, and put it right after `earlierSection` in the returned text:

```ts
  // Rev 5.23: what the Lead and the Supervisor agreed to leave, so a later review does not open it again.
  const settledSection = settled.length ? `\n## Settled outside the spec\nThe Lead and the Supervisor agreed to leave these. Report one of these again only if this diff changes it.\n${settled.join("\n")}\n` : "";
```

Do the same in `finalReviewBrief`: add `settled?: readonly string[]` to its options type and the same section after its list of earlier reviews.

In `plugin/server/tools/work.ts`, pass the new argument at both call sites:
- the task review (`reviewBrief(feature, task, task.lastCommit, a.prompt, earlierReviews(...))`): add `, settledForBrief(ctx.stores.feature(who.project, feature).all(), task.id)` as the last argument;
- the final review (`finalReviewBrief({ ... earlier: earlierReviews(events, FINAL, head), ... })`): add `settled: settledForBrief(events, FINAL),`.

- [ ] **Step 4: The reviewer's rules**

In `plugin/server/prompts/peerReview.ts` the rules appear twice (one prompt for each reviewer vendor). In both places replace the bullet that starts `- Severity "blocking" is for critical and high findings only` with:

```
- Severity says whether the spec covers the finding (rev 5.23):
  - "blocking": the code breaks a line of the spec. Set spec to that line: a contract (C3), an Example (E18), a decision (D11), "verify" for the verify command, or the line of the spec that keeps old behaviour. The plugin refuses a blocking finding without spec. A variant the spec does not describe is not that line.
  - "outside_spec": you rate it critical or high and cannot name a spec line. It does not fail the review: the Lead and the Supervisor decide whether to fix it now, later, or not at all.
  - "non_blocking": medium and low. The Lead decides them.
- The verdict is "fail" only when a finding is blocking, and "pass" otherwise. The implementer's design reasoning never lowers a level.
```

and replace the `high:` line above it (also twice) with:

```
  - high: a user gets a wrong result, or the verify command, a test or a contract fails.
```

- [ ] **Step 5: The Lead's rules**

In `plugin/server/prompts/lead.ts` replace the bullet `- Reviewers block only critical and high findings (rev 5.20). ...` with:

```
- A finding blocks only when the reviewer names the spec line the code breaks (rev 5.23): have the Peer fix it. Medium and low findings are yours to decide: fix now, note as follow-up work, or drop (rev 5.20).
- Findings marked outside_spec are serious but not covered by the spec. They do not fail the review and are not automatic fixes. Decide each one with the Supervisor: weigh who meets the case and how often, how bad it is, what the fix costs now against later, and what the brief says is at stake. Record one slp_rule with settle: {review: "<task id or final>", findings: [{finding, do: "fix" | "later" | "drop", why}]}, one entry per finding. The Supervisor answers once with slp_settle; slp_accept (QA, for the final review) waits for "agree". On "object", revise the ruling once; if you still disagree, tell the Supervisor, who asks the human. An item marked "fix" goes to the Peer as the next round.
```

In the same file, in the bullet that starts `- When a task's third review still has blocking findings`, leave the text as it is: it now applies to findings that name a spec line.

- [ ] **Step 6: The Supervisor's rules**

In `plugin/server/prompts/supervisor.ts`, add after the bullet that starts `- Escalating to the human only:`:

```
- Findings outside the spec (rev 5.23). When the plugin sends you a ruling that settles them, answer once with slp_settle {ruling, verdict: "agree" | "object", note}. Judge from the human's side: the brief, what the human decided, the budget. Ask the human first, in one bundled question, only in these cases: you and the Lead do not agree after the Lead revised the ruling once; the fix changes something the human decided, or adds a task or goes over the estimate; or the two of you want to leave lost data or a security hole unfixed. Then pass the human's exact words as quote. Treat a QA point outside the E# rows the same way: settle it with the Lead before you bring it to the human.
```

- [ ] **Step 7: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass. If a test in `test/prompts.test.ts` asserts the removed sentence (`Severity "blocking" is for critical and high findings only` or `Reviewers block only critical and high findings`), change it to assert the behaviour the new text states: `"outside_spec"` is named in the reviewer prompt, and `slp_settle` in the Lead's and the Supervisor's.

- [ ] **Step 8: Commit**

```bash
git add plugin/server plugin/test
git commit -m "feat(plugin): reviewer, Lead and Supervisor prompts for findings outside the spec (rev 5.23)"
```

---

### Task 6: the ship package lists what was found outside the spec

**Files:**
- Modify: `plugin/server/tools/work.ts` (`slp_ship_package`, where `rulings` is built, near line 766, and the `text` template below it)
- Test: `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes from Task 1: `outsideSpecLines`.
- Produces: a `## Found outside the spec` section in the ship package text, before `## Rulings`, present only when a settlement was agreed.

- [ ] **Step 1: Write the failing test**

`plugin/test/tools.work.test.ts` has a helper `shipPackageText(r)` (near line 956) that builds a package on a world from `withLeadAndPlan()`. Add next to the tests that use it:

```ts
  it("lists agreed settlements of findings outside the spec in the ship package, and nothing when there are none (rev 5.23)", async () => {
    const plain = await withLeadAndPlan();
    expect(await shipPackageText(plain)).not.toMatch(/Found outside the spec/);
    const r = await withLeadAndPlan();
    const store = r.ctx.stores.feature("demo", "cache");
    store.append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "later", reason: "r", cost_if_wrong: "c", settle: { review: "T1", findings: [{ finding: "two tabs overwrite", do: "later", why: "one owner per shop today" }] } } });
    store.append({ feature: "cache", kind: "settle", by_role: "supervisor", by_agent: r.sup.agentId, data: { ruling: "R1", verdict: "agree", note: "ok", asked_human: false } });
    expect(await shipPackageText(r)).toMatch(/## Found outside the spec\n- T1 \(R1, Lead and Supervisor\): left for later: two tabs overwrite\. Why: one owner per shop today\n\n## Rulings/);
  });
```

If `shipPackageText` needs the tasks accepted or dropped first, it already does that for its other callers; a ruling appended before the call does not change that.

- [ ] **Step 2: Run it to see it fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "Found outside the spec"`
Expected: FAIL, the package has no such section.

- [ ] **Step 3: Add the section**

In `slp_ship_package`, after the line that builds `rulings`:

```ts
        // Rev 5.23: what the Lead and the Supervisor (or the human) decided about findings outside the spec.
        const outsideLines = outsideSpecLines(events);
        const outsideSection = outsideLines.length ? `## Found outside the spec\n${outsideLines.join("\n")}\n\n` : "";
```

In the `text` template on the lines below, put `${outsideSection}` directly before `## Rulings`:

```ts
${finalSection}${qaSection}${outsideSection}## Rulings\n
```

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/work.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): the ship package lists what was found outside the spec (rev 5.23)"
```

---

### Task 7: the main spec and the README say what rev 5.23 does

**Files:**
- Modify: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`
- Modify: `README.md` (only if it lists the tools or the review rule; search it for `slp_rule` and `blocking`)

**Interfaces:** none.

- [ ] **Step 1: Add the revision entry**

Open the spec and find the revision log near the top (search for `rev 5.22`). Add the next entry in the same form, in Vietnamese:

```
- **Rev 5.23 (2026-12-12): finding dính spec hay ngoài spec.** Nguồn: `research_notes/rev523-decisions.md`, Phần 1 (anh duyệt 2026-12-12). Reviewer chỉ chặn task khi ghi được dòng spec bị code vi phạm (trường `spec` của finding). Finding nặng mà không ghi được dòng spec thì là `outside_spec`: không làm review fail. Lead chốt từng finding loại này trong một ruling (`slp_rule {settle}`: sửa ngay, để sau, bỏ), Supervisor trả lời một lần bằng `slp_settle`. `slp_accept`, `slp_qa` và `slp_ship_package` chờ tới khi ruling được đồng ý. Ba loại ca lên tới anh: hai vai không thống nhất; cách sửa đổi điều anh đã chốt hoặc thêm task, vượt ước lượng; hai vai muốn để lại lỗi mất dữ liệu hoặc hở bảo mật. Gói ship có mục "Found outside the spec".
```

- [ ] **Step 2: Edit the sections the change touches**

In each place, add the sentence given, in Vietnamese, next to the text it changes:

- §5.2 "Loại event và ai được ghi": a row for `settle`: `settle` — Supervisor — "trả lời một ruling có `settle`: `agree` hoặc `object`, một lần cho mỗi ruling (rev 5.23)". In the row of `ruling`, add: "có thể mang `settle: {review, findings}` (rev 5.23)". In the row of `review`, add: "finding có `severity` là `blocking` (bắt buộc kèm `spec`), `outside_spec` hoặc `non_blocking` (rev 5.23)".
- §5.3 "Trạng thái suy ra": "Rev 5.23: một task chỉ được accept khi các finding `outside_spec` của những review đã tính trên commit hiện tại được một ruling ghi sau các review đó chốt và Supervisor đồng ý, và ruling không còn mục `fix`. Review ghi trước rev 5.23 không có finding loại này nên không bị hỏi gì thêm."
- §6.5 "Feedback ngược lên": the paragraph about review severity (rev 5.20): "Rev 5.23 thay điều kiện chặn: không còn chặn theo mức critical/high, mà theo việc finding có chỉ ra được dòng spec hay không. Mức medium và low vẫn do Lead quyết như rev 5.20."
- §6.7 "Ship": "Gói ship có thêm mục `## Found outside the spec`, đứng trước `## Rulings`: mỗi finding ngoài spec đã chốt, cách xử, lý do, và ai quyết (Lead và Supervisor, hoặc anh)."
- §7.2 "Tool MCP theo vai": Supervisor gains `slp_settle {ruling, verdict, note, quote?}`; Lead's `slp_rule` gains `settle`; reviewer's `slp_review` gains `spec` and the third severity.
- §9 "Xử lý lỗi": the two new refusals, with their messages copied from `outsideSpec.ts` and `slp_review`.
- §11: a new subsection "11.10 Kiểm thử rev 5.23" that lists the tests of Tasks 1 to 6 by their `it(...)` names.

- [ ] **Step 3: Check the spec against the code**

Run: `cd plugin && grep -n '"outside_spec"\|slp_settle\|kind: "settle"' server -r | wc -l` and read the spec edits once more against `server/outsideSpec.ts`: every refusal text and tool field named in the spec must exist in the code with the same spelling.

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-10-21-slp-paseo-design.md README.md
git commit -m "docs: findings tied to the spec or outside it (rev 5.23)"
```

---

### Task 8: live check on a throwaway repo

**Files:**
- Create: `docs/research/smoke-2026-12-rev523.md`

**Interfaces:** none.

The human does not run smokes; drive this through the Paseo CLI as `docs/research/smoke-2026-12-rev521.md` did. Keep the throwaway repo under `$HOME` (for example `~/.slp-smoke/rev523`), never under `/tmp`.

- [ ] **Step 1: Reload the plugin only when it is safe**

Check that no SLP agent is in a turn (`~/.slp/*/features/*/digest.md` of the running features show no task "assigned" with a recent report, and the Paseo app shows no running SLP agent). Then reload the plugin in Paseo. If a real feature is running and cannot wait, stop here and ask the human when to reload.

- [ ] **Step 2: Run one small feature whose code has a flaw the spec does not describe**

Use a throwaway copy of a small repo (the grasp clone used by earlier smokes works). Ask for a tiny CLI flag. In the Supervisor's brainstorm, keep the spec to two Examples. Let the Peer build it. In the Lead's review brief add nothing special. A capable reviewer usually finds at least one flaw outside two Examples (an empty value, a repeated flag); if it finds none, send the task back once with a brief that asks the Peer to keep the flag's value in a module-level variable, which is such a flaw.

- [ ] **Step 3: Record what happened**

Write `docs/research/smoke-2026-12-rev523.md` with, for each line, what the event log shows (`~/.slp/<project>/features/<slug>/events.jsonl`):

1. The review's findings: at least one `outside_spec`; every `blocking` finding has `spec`. Verdict `pass` when no finding is `blocking`.
2. `slp_accept` before the ruling: refused, with the "nobody settled" text.
3. The Lead's `ruling` with `settle`; the message the Supervisor got.
4. The Supervisor's `settle` event, and whether it asked the human (it should not, unless one of the three cases holds).
5. `slp_accept` after "agree": merged.
6. The ship package: the "Found outside the spec" section.
7. How many times the human was asked about the finding: expected 0.

Mark each line pass, fail, or not reached, and say plainly what was not exercised (the objection path, the human path, the final review path are covered by unit tests only unless the run happened to reach them).

- [ ] **Step 4: Commit**

```bash
git add docs/research/smoke-2026-12-rev523.md
git commit -m "docs: rev 5.23 live check"
```
