# SLP rev 5.26: the Lead closes what it does not know before the plan — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every gap the Lead's survey leaves has a status before the plan runs, the survey answers four breadth areas, a fact about something outside the repo is run once or carried as a hypothesis, and a task that is easy to get subtly wrong names its mechanism.

**Architecture:**
- `server/survey.ts` owns the new pure pieces: the `concerns` field, gap ids (`G1`, `G2`… by position, like `O#`), the gap status schema, the merge of statuses across plan versions, and the lines that print them.
- `slp_survey` records the gaps with their ids on the `survey` event when the survey carries `concerns`, and tells the Supervisor which concern areas are missing. It refuses nothing new.
- `checkPlan` gets one new error, `gap_without_status`, and one warning, `gap_carried_unverified`.
- `slp_plan` takes `gaps`, keeps the statuses of the last plan version, prints them into the plan file and sends them to the Supervisor.
- A plan task gets an optional `mechanism`, which the plugin puts into the Peer's and the reviewer's brief.
- The rest is prompt text for the Lead and reading checks for the Supervisor.
- Old events are untouched, and so is a Lead that was started before the reload: a `survey` event without gap ids (recorded before this revision, or sent without `concerns`) asks a plan for no status.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types).

**Spec:** `research_notes/rev523-decisions.md`, "Part 4: the Lead closes what it does not know before the plan" and "Open points", point B (approved by the human on 2026-12-12). The main spec `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` gets its rev 5.26 text in Task 7 of this plan. Parts 1 to 3 of the decisions file have their own plans (rev 5.23 to 5.25).

## Global Constraints

- Work in `plugin/`. Run `npm run typecheck` and `npm test` there. Base: main at `e7c1878` (Parts 1 to 3, rev 5.23 to 5.25). The suite is green before you start: 899 passed, 1 skipped. This plan adds 30 tests (929 passed at the end); each task says how many it adds.
- Exactly one new refusal: `slp_plan` refuses a plan that leaves a survey gap without a status (`gap_without_status`). Do not add another. In particular: `concerns` stays optional in the schema with no default, `mechanism` stays optional, and `gap_carried_unverified` stays a warning.
- Exact strings. Gap ids: `G1`, `G2`… by position. Statuses: `closed`, `carried`, `accepted`. Concern areas: `security`, `scale`, `operations`, `data`. Issue codes: `gap_without_status` (error), `gap_carried_unverified` (warning). Task field: `mechanism`.
- No "run it first" step for code. The only run the Lead owes before the spec is for a fact about something outside the repo, for behaviour that is not deterministic, or for the real environment (decisions file, decision 6). It is a prompt rule; the plugin checks nothing.
- A feature that was running before the plugin reload keeps working. No check may read a field that an old `survey` or `plan` event does not have and then refuse, and no check may ask a Lead with the old prompt and the old tool schema for a field it cannot send.
- Every edit to a shared file is an addition. Parts 2 and 3 are already in the files below. Add a name to an import; add a property to an object; add a bullet next to the one named. Never retype a whole line from this plan over a line that holds another part's additions: where a step prints "the line reads", it prints the line as it reads on main at `e7c1878` with this plan's edit made, to compare with, not to paste blind.
- Files, prompts, tool messages and commit messages are in English. The main spec is in Vietnamese; edit it in Vietnamese.
- The plugin loads from the main checkout, and real features are running. Do not reload it in Paseo; Task 8 says when.
- Other sessions may have uncommitted work in the same folder. Every `git add` below names its files; never `git add -A`, `git add plugin`, `git stash` or `git checkout`.

## Before you start

- This part lands last: Parts 1 to 3 (rev 5.23 to 5.25) are on main at `e7c1878`, final-review fixes of rev 5.25 included.
- The code and the docs edits in this plan were run against that commit, in a copy made with `git archive e7c1878` (`~/slp-spike/rev526-plan-check2`). Tasks 1 to 6 were run one after another: each task's new tests failed before its code and passed after it, `npm run typecheck` was clean after every task, and `npm test` went from 899 passed to 929 passed (1 skipped both times). Task 7's edits were applied to the spec and the README of that copy; every anchor it names is there once.
- Every edit is placed by the text next to it, never by a line number. If main has moved past `e7c1878`, find the bullet or the line by its opening words.
- Interplay with rev 5.25, ruled by the controller (2026-12-12): a carried gap's H# is verified by a task that the tasks of that area depend on (`dependsOn` orders them); the prompts and the spec no longer say "early in the plan", so a visible task that does not need that area may come first and `visible_late` stays silent.
- Load on this machine can be high while real features run. A failure in `repos.test.ts` or `tools.work.test.ts` that is only a timeout: run that file again before it counts.

## Rulings (where the decisions file leaves it to the plan)

1. **Gap ids belong to one survey version.** `G#` is the gap's position in that version's `gaps`, as `O#` is for options. The `survey` event stores `gaps: [{id, text}]`.
2. **Which survey a plan answers to.** The version of the chosen option (`chosen.survey`); with no chosen option, the latest survey. With `flags.survey` off, none. Part 3's `uiOf` makes the same lookup; Task 4 puts it in one function, `planSurvey`, and `uiOf` uses it.
3. **Surveys whose gaps get no ids.** Two kinds. (a) A `survey` event recorded before rev 5.26. (b) A survey sent without the `concerns` field. An agent's prompt and its tool list are fixed when the agent is created, so a Lead started before the reload cannot send `concerns`, and cannot send `slp_plan gaps` either. The plugin takes a missing `concerns` as the mark of such a Lead and records no ids. In both cases `SurveyState.gaps` is `null`, `slp_plan` asks for no status, and statuses sent anyway are dropped, not stored. Nobody is asked to submit such a survey again. A survey sent with `concerns` (even `{}`) gets ids, and the rule applies once that version is the one the plan answers to.
4. **A status is one flat object:** `{gap, status, note, hypothesis?}`. `note` is required for all three statuses: for `closed` what was read or run and the result, for `accepted` why the gap cannot change the size or the design, for `carried` what the verifying task will show. `hypothesis` is the H# of a `carried` gap.
5. **A later plan version keeps the statuses of the last one** when both answer to the same survey version; a status sent again replaces the old one by gap id. A fix-round plan after QA therefore sends no `gaps`. Statuses never carry over to another survey version: its `G1` is another gap.
6. **Whether a status is good enough is the Supervisor's call, not the plugin's.** The plugin refuses only a missing status. A `carried` gap whose H# is missing, is not a hypothesis of the feature, or has no task of the plan that verifies it (and is not already confirmed) gets the warning `gap_carried_unverified`. "Early" needs no new check: the Lead's prompt tells it to make the tasks of that area depend on the H#, and the existing rule `unverified_hypothesis` then puts the verifying task first.
7. **A status for a `G#` the survey does not have is dropped.** The refusal names the gaps that really lack a status, so a typo shows up there.
8. **`slp_approve_plan` does not check gaps again.** If a new survey version arrives between `slp_plan` and the approval, the next `slp_plan` meets the rule.
9. **Plans that auto-approve** (`flags.supervisorPlanApproval: false`): the refusal holds, and the Supervisor gets the statuses in the same message that already carries the size warning.
10. **The statuses are part of the plan that is approved.** The plugin writes them into the plan file as `## Survey gaps (survey v<N>)`, above `## Tasks the plugin runs`, so the approved sha256 covers them, and stores them on the `plan` event as `gaps: {survey, statuses}`.
11. **`concerns` is one optional object with four optional strings,** for the whole survey, not per option, and with no default. Absent: ruling 3 (b); the survey file reads as before, and the message to the Supervisor says to ask the Lead for the four lines by `slp_send`, with no new version. Present: a blank string counts as missing; the plugin prints `(not stated)` for a missing area and names the missing areas in its message. `concerns` is not stored on the event: the survey file is the record. At survey time no spec exists, so a line says where the spec *will* handle the concern; the Supervisor's spec check then looks for it there.
12. **`unknowns` is not changed.** Unknowns are questions that change the right option; the human's pick settles them. They get no ids and no status.
13. **Facts from outside the repo are a prompt rule and a reading check.** The Lead writes the command and what it returned next to the sentence, or cites an H#. No new spec section, no plugin check.
14. **The mechanism is a plan-task field, `mechanism`, not prose in the plan's markdown.** Reason: a Peer and a reviewer never read the plan; they read the brief the plugin builds from the task. A field reaches both briefs without the Lead having to repeat it, and the Supervisor sees in the plan's task list which tasks have one. In huskit `scheduling-1b4-staff-hours` the week-draft pattern was found at the fourth review of T3; with the field the first Peer starts from it. The field is optional and, like `outcome`, not part of `taskDef`, so rewording it does not make accepted work stale. For the reviewer a mechanism is not a line of the spec (rev 5.23): a deviation is rated by the harm it does, never `blocking` by itself.
15. **The digest is not changed.** The plan file and the events carry the statuses.
16. **A `carried` gap needs an H# of an approved spec.** That is the existing rule `unapproved_premise` (an H# no spec has gets `verifies_unknown`), and no code here changes it. The Lead turns a gap it cannot close into an H# when it writes the spec (`LEAD_SPEC_GAPS`). When the need shows only at plan time, the Lead submits a spec version that adds the H#; since rev 5.24 the Supervisor approves such a version itself with `slp_approve_spec` (only the first approval is the human's), unless the change touches the human's side. `LEAD_PLAN_GAPS` says so, so the Lead does not write `accepted` for want of an H#.
17. **What reaches the human about a gap is two reading rules, no code.** A gap whose closing grows the chosen option's size or adds a one-way door is listed in "## Decisions added by the Lead", which the human sees in the first-approval walkthrough. At plan review, a closed gap that adds work beyond the spec or goes over the estimate, and an accepted gap that could lose data or open a security hole, go to the human: the first by the Supervisor's "What goes to the human" line (rev 5.24), the second by the human's rule for findings left unfixed (rev 5.23, case 3).

## Review Focus

1. **A feature that was running before the reload.** Either its survey event has no gap ids, or its Lead still has the old prompt and the old tool schema and sends a new survey without `concerns`. Its next plan, fix-round plans included, must be saved as before, and nothing may be sent back for a field the Lead cannot send. Tests in Task 1 (a survey without `concerns` gets no ids), Task 2 (no ids on the event), Task 3 (no `gaps` passed to `checkPlan`) and Task 4 ("asks an old survey's feature for nothing", "asks a Lead started before the reload for nothing").
2. **A second survey version.** The chosen option may sit in v1 while v2 is the latest; the plan answers to the chosen one, and statuses given for v1 must not count for v2. Tests in Task 4 ("follows the survey version of the chosen option", "does not carry statuses over to another survey version").
3. **A fix-round plan.** Plan v2 and v3 after QA must not be refused because they do not repeat the statuses. Test in Task 4 ("keeps the statuses of the last plan version").
4. **Plans that auto-approve.** With `flags.supervisorPlanApproval` off no Supervisor approves the plan; the refusal must still hold and the Supervisor must still get the statuses. Test in Task 4 ("still refuses a gap without a status when plans auto-approve").
5. **Text the Lead writes into a gap, a note or a concern.** A line break or a `## ` heading in it goes into the survey file, the plan file and messages; it must stay on one line, and an absolute path in a concern must read repo-relative. A status for a gap id that does not exist must not hide a gap that lacks one. Tests in Task 1 (one line, relative path) and Task 4 (the refusal names G2 when G1 and a stray G9 were sent).

---

### Task 1: the `concerns` field, gap ids and gap statuses in `survey.ts`

**Files:**
- Modify: `plugin/server/survey.ts`
- Test: `plugin/test/survey.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `CONCERN_AREAS: readonly ["security", "scale", "operations", "data"]`, `type ConcernArea`
  - `SurveyInput` gains `concerns?: { security?: string; scale?: string; operations?: string; data?: string }` (optional, no default)
  - `interface SurveyGap { id: string; text: string }`
  - `gapSummaries(a: SurveyInput): SurveyGap[] | null` (`null` when the survey carries no `concerns`)
  - `missingConcerns(a: SurveyInput): ConcernArea[]`
  - `concernsNote(a: SurveyInput): string` (one part of the survey message, with a leading space)
  - `GapStatus` (zod schema and type): `{ gap: string; status: "closed" | "carried" | "accepted"; note: string; hypothesis?: string }`
  - `mergeGapStatuses(earlier: readonly GapStatus[], now: readonly GapStatus[]): GapStatus[]`
  - `gapStatusLines(gaps: readonly SurveyGap[], statuses: readonly GapStatus[], verifier?: (hypothesis: string) => string | null): string[]`
  - `renderSurvey`, for a survey with `concerns`, prints `- G1: <text>` under `## Gaps` and a `## Concerns` section between `## Gaps` and `## Options`. For a survey without `concerns` its output does not change.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/survey.test.ts`, add these six names to the import from `"../server/survey"`, keeping the names that are there: `concernsNote`, `gapStatusLines`, `gapSummaries`, `GapStatus`, `mergeGapStatuses`, `missingConcerns`. After Part 3 the line reads:

```ts
import { clipExcerpt, concernsNote, gapStatusLines, gapSummaries, GapStatus, mergeGapStatuses, missingConcerns, optionSummaries, relativize, renderSurvey, SurveyInput, surveyProblem, UI_KINDS, uiNote } from "../server/survey";
```

Add at the end of the file:

```ts
describe("survey gaps and concerns (rev 5.26)", () => {
  const GAPS = ["did not read HoursDaySheet internals", "did not run the migration\non a copy of real data"];
  it("numbers the gaps G1, G2… by position, each on one line, and prints the ids in the file, when the survey carries concerns", () => {
    const a = parse({ gaps: GAPS, concerns: {} });
    expect(gapSummaries(a)).toEqual([{ id: "G1", text: "did not read HoursDaySheet internals" }, { id: "G2", text: "did not run the migration on a copy of real data" }]);
    expect(renderSurvey("cache", a)).toContain("## Gaps\n- G1: did not read HoursDaySheet internals\n- G2: did not run the migration on a copy of real data\n");
    expect(gapSummaries(parse({ concerns: {} }))).toEqual([]);
    expect(renderSurvey("cache", parse({ concerns: {} }))).toContain("## Gaps\nnone\n");
  });
  it("gives no ids and prints no Concerns section for a survey without the concerns field: a Lead started before rev 5.26 (pre-flight I2)", () => {
    const old = parse({ gaps: GAPS });
    expect(old.concerns).toBeUndefined();
    expect(gapSummaries(old)).toBeNull();
    const md = renderSurvey("cache", old);
    expect(md).toContain("## Gaps\n- did not read HoursDaySheet internals\n- did not run the migration on a copy of real data\n");
    expect(md).not.toContain("## Concerns");
    expect(md).not.toContain("G1");
    expect(surveyProblem(old)).toBeNull();
    expect(concernsNote(old)).toBe(" Concerns: the survey has no concerns field (the Lead may predate rev 5.26): ask for the four lines (security, scale, operations, data) by slp_send; no new version needed. Its gaps have no ids, so the plan is asked for no status.");
  });
  it("prints one concerns line per area with repo-relative paths and marks an area the Lead left out; the schema refuses neither", () => {
    const part = parse({ concerns: { security: "not affected: no new input reaches the server (/w/lead/src/api/hours.ts)", scale: "  " } });
    expect(missingConcerns(part)).toEqual(["scale", "operations", "data"]);
    const md = renderSurvey("cache", part, ["/w/lead"]);
    expect(md).toContain("## Concerns (not affected and why, or the concern and where the spec handles it)\n- Security: not affected: no new input reaches the server (src/api/hours.ts)\n- Scale and performance: (not stated)\n- Operations (deploy, rollback, monitoring): (not stated)\n- Data (migration, backup): (not stated)\n");
    expect(md.indexOf("## Concerns")).toBeGreaterThan(md.indexOf("## Gaps"));
    expect(md.indexOf("## Concerns")).toBeLessThan(md.indexOf("## Options"));
    expect(concernsNote(part)).toMatch(/^ Concerns: one line for each of security, scale, operations and data; this survey leaves out scale, operations, data, so send it back for those lines\. A line says "not affected" with the reason/);
    expect(concernsNote(parse({ concerns: { security: "s", scale: "s", operations: "o" } }))).toMatch(/this survey leaves out data, so send it back for that line\./);
    const all = parse({ concerns: { security: "s", scale: "one list query per staff row: contract C4 caps it at 200", operations: "o", data: "a new column\n## Options: H2" } });
    expect(missingConcerns(all)).toEqual([]);
    expect(renderSurvey("cache", all)).toContain("- Data (migration, backup): a new column ## Options: H2");
    expect(concernsNote(all)).toMatch(/^ Concerns: one line for each of security, scale, operations and data\. A line says[\s\S]*Do not ask the human about the gaps \(G#\): the plan gives each one a status\.$/);
    expect(missingConcerns(parse())).toEqual(["security", "scale", "operations", "data"]);
  });
  it("takes a gap status with a note, and a hypothesis only as H#", () => {
    expect(GapStatus.safeParse({ gap: "G1", status: "closed", note: "read src/hours/DaySheet.tsx: it keeps one draft per week" }).success).toBe(true);
    expect(GapStatus.safeParse({ gap: "G1", status: "carried", note: "T1 opens two tabs", hypothesis: "H3" }).success).toBe(true);
    expect(GapStatus.safeParse({ gap: "G1", status: "done", note: "n" }).success).toBe(false);
    expect(GapStatus.safeParse({ gap: "gap 1", status: "closed", note: "n" }).success).toBe(false);
    expect(GapStatus.safeParse({ gap: "G1", status: "accepted", note: "" }).success).toBe(false);
    expect(GapStatus.safeParse({ gap: "G1", status: "carried", note: "n", hypothesis: "T1" }).success).toBe(false);
  });
  it("keeps the earlier status of a gap unless a later one replaces it, in G# order", () => {
    const earlier: GapStatus[] = [{ gap: "G2", status: "accepted", note: "old" }, { gap: "G10", status: "closed", note: "ten" }, { gap: "G1", status: "carried", note: "c", hypothesis: "H1" }];
    expect(mergeGapStatuses(earlier, [{ gap: "G2", status: "closed", note: "ran it: 0 rows change" }])).toEqual([
      { gap: "G1", status: "carried", note: "c", hypothesis: "H1" }, { gap: "G2", status: "closed", note: "ran it: 0 rows change" }, { gap: "G10", status: "closed", note: "ten" },
    ]);
    expect(mergeGapStatuses([], [])).toEqual([]);
  });
  it("writes one line per gap with its status, the H# and the task that verifies it", () => {
    const gaps = gapSummaries(parse({ gaps: [...GAPS, "did not check the cron host"], concerns: {} }))!;
    const lines = gapStatusLines(gaps, [
      { gap: "G1", status: "carried", note: "two tabs,\nboth save", hypothesis: "H1" },
      { gap: "G2", status: "closed", note: "ran it on the copy: 0 rows change" },
    ], (h) => (h === "H1" ? "T1" : null));
    expect(lines).toEqual([
      "- G1 (carried by H1, which T1 verifies): did not read HoursDaySheet internals — two tabs, both save",
      "- G2 (closed): did not run the migration on a copy of real data — ran it on the copy: 0 rows change",
      "- G3 (no status): did not check the cron host",
    ]);
    expect(gapStatusLines(gaps.slice(0, 1), [{ gap: "G1", status: "carried", note: "n" }])).toEqual(["- G1 (carried by no H#): did not read HoursDaySheet internals — n"]);
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd plugin && npx vitest run test/survey.test.ts`
Expected: the 6 new tests FAIL (`(0 , gapSummaries) is not a function`, `(0 , missingConcerns) is not a function`, `Cannot read properties of undefined (reading 'safeParse')`, `(0 , mergeGapStatuses) is not a function`); the 13 old tests pass.

- [ ] **Step 3: Add the constants and the field**

In `plugin/server/survey.ts`, add after the line `export const EXCERPT_CHARS = 200;`:

```ts
/** Rev 5.26 (spec §7.2): the areas a survey answers with one line each. */
export const CONCERN_AREAS = ["security", "scale", "operations", "data"] as const;
export type ConcernArea = (typeof CONCERN_AREAS)[number];
const CONCERN_LABELS: Record<ConcernArea, string> = { security: "Security", scale: "Scale and performance", operations: "Operations (deploy, rollback, monitoring)", data: "Data (migration, backup)" };
const CONCERNS_HELP = 'concerns has one line for each of security, scale (load, data volume, performance), operations (deploy, rollback, monitoring) and data (migration, backup): "not affected: <why>", or the concern and where the spec will handle it (a contract, an H#, a risk, a non-goal)';
```

Add this field to the `SurveyInput` object, after the `unknowns` field:

```ts
  // Rev 5.26. Optional, with no default (pre-flight review I2): a Lead started before the reload has the old schema and sends no concerns.
  // Its survey is recorded as before, with no gap ids, so its plan is asked for no status. A missing area is the Supervisor's check, not a refusal.
  concerns: z.object({ security: z.string(), scale: z.string(), operations: z.string(), data: z.string() }).partial().optional().describe(CONCERNS_HELP),
```

- [ ] **Step 4: Add the functions**

In the same file, add directly after the `const oneLine = ...` line (they use `oneLine`):

```ts
/** Rev 5.26 (spec §7.2): a survey gap as the survey event records it. */
export interface SurveyGap { id: string; text: string }
/**
 * The gaps numbered G1, G2… by position, each on one line (rev 5.26). null when the survey carries no concerns field: it comes from a Lead
 * with the schema of before rev 5.26, which cannot send gap statuses either, so its gaps get no ids (pre-flight review I2).
 */
export function gapSummaries(a: SurveyInput): SurveyGap[] | null {
  return a.concerns ? a.gaps.map((g, i) => ({ id: `G${i + 1}`, text: oneLine(g) })) : null;
}
/** The concern areas the survey leaves out or leaves blank (rev 5.26). The Supervisor's survey check wants all four. */
export function missingConcerns(a: SurveyInput): ConcernArea[] {
  return CONCERN_AREAS.filter((k) => !a.concerns?.[k]?.trim());
}
/** Rev 5.26: what the survey's concerns mean for the Supervisor's check; one part of the survey message, with a leading space. */
export function concernsNote(a: SurveyInput): string {
  if (!a.concerns) return " Concerns: the survey has no concerns field (the Lead may predate rev 5.26): ask for the four lines (security, scale, operations, data) by slp_send; no new version needed. Its gaps have no ids, so the plan is asked for no status.";
  const lacking = missingConcerns(a);
  return ` Concerns: one line for each of security, scale, operations and data${lacking.length ? `; this survey leaves out ${lacking.join(", ")}, so send it back for ${lacking.length === 1 ? "that line" : "those lines"}` : ""}. A line says "not affected" with the reason, or names the concern and where the spec will handle it; a "not affected" with no reason goes back too. Do not ask the human about the gaps (G#): the plan gives each one a status.`;
}

/** Rev 5.26 (spec §6.3): what a plan says about one survey gap. note: closed, what was read or run and the result; accepted, why it cannot change the size or the design. */
export const GapStatus = z.object({ gap: z.string().regex(/^G\d+$/), status: z.enum(["closed", "carried", "accepted"]), note: z.string().min(1), hypothesis: z.string().regex(/^H\d+$/).optional() });
export type GapStatus = z.infer<typeof GapStatus>;

/** One status per gap, a later one replacing an earlier one, in G# order (rev 5.26): a new plan version keeps what the last one said. */
export function mergeGapStatuses(earlier: readonly GapStatus[], now: readonly GapStatus[]): GapStatus[] {
  const by = new Map<string, GapStatus>();
  for (const s of [...earlier, ...now]) by.set(s.gap, s);
  return [...by.values()].sort((x, y) => Number(x.gap.slice(1)) - Number(y.gap.slice(1)));
}

/** One line per survey gap with its status, for the plan file and the Supervisor (rev 5.26). `verifier`: the task of the plan that verifies an H#. */
export function gapStatusLines(gaps: readonly SurveyGap[], statuses: readonly GapStatus[], verifier: (hypothesis: string) => string | null = () => null): string[] {
  const by = new Map(statuses.map((s) => [s.gap, s]));
  return gaps.map((g) => {
    const s = by.get(g.id);
    if (!s) return `- ${g.id} (no status): ${g.text}`;
    const task = s.hypothesis ? verifier(s.hypothesis) : null;
    const how = s.status === "carried" ? `carried by ${s.hypothesis ?? "no H#"}${task ? `, which ${task} verifies` : ""}` : s.status;
    return `- ${g.id} (${how}): ${g.text} — ${oneLine(s.note)}`;
  });
}
```

- [ ] **Step 5: Print the ids and the concerns**

In `renderSurvey`, replace the line that prints the gaps

```ts
  out.push("## Gaps", ...list(a.gaps.map(oneLine), "none"), "");
```

with these lines. `line` is `renderSurvey`'s own helper: it makes paths repo-relative and keeps the text on one line.

```ts
  // Rev 5.26: with a concerns field the gaps carry their ids and the four concern lines follow; without it the file reads as before.
  const numbered = gapSummaries(a);
  out.push("## Gaps", ...list(numbered ? numbered.map((g) => `${g.id}: ${g.text}`) : a.gaps.map(oneLine), "none"), "");
  if (a.concerns) out.push("## Concerns (not affected and why, or the concern and where the spec handles it)", ...CONCERN_AREAS.map((k) => `- ${CONCERN_LABELS[k]}: ${a.concerns![k]?.trim() ? line(a.concerns![k]!) : "(not stated)"}`), "");
```

- [ ] **Step 6: Run the tests to see them pass**

Run: `cd plugin && npx vitest run test/survey.test.ts && npm run typecheck`
Expected: 19 tests pass (13 old, 6 new); typecheck prints nothing after the `tsc --noEmit` line.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/survey.ts plugin/test/survey.test.ts
git commit -m "feat(plugin): the survey answers four concern areas, and its gaps get ids (rev 5.26)"
```

---

### Task 2: `slp_survey` records the gaps with their ids and tells the Supervisor about the concerns

**Files:**
- Modify: `plugin/server/store/derive.ts` (`SurveyState`, the `survey` case of `deriveFeature`)
- Modify: `plugin/server/tools/decisions.ts` (the `slp_survey` tool)
- Test: `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Consumes from Task 1: `gapSummaries`, `concernsNote`, `SurveyGap`.
- Produces:
  - a `survey` event whose `data.gaps` is `SurveyGap[]` when the call carried `concerns` (`[]` when it listed no gap), and absent otherwise;
  - `SurveyState.gaps: SurveyGap[] | null` (`null` for an event without `gaps`);
  - the message to the Supervisor ends with `concernsNote(a)`;
  - in `plugin/test/tools.decisions.test.ts`, a `describe("survey gaps, concerns and the plan (rev 5.26)")` whose helpers (`GAPS`, `CONCERNS`, `brief`, `TASKS`, `STATUSES`, `oldSurvey`, `specAfter`, `planEvents`, `toSupervisor`) Tasks 4 and 5 use.

- [ ] **Step 1: Write the failing tests**

Add at the end of `plugin/test/tools.decisions.test.ts`. The helpers `TASKS`, `STATUSES`, `oldSurvey`, `specAfter` and `planEvents` are not used by these two tests; Tasks 4 and 5 add tests that use them.

```ts
describe("survey gaps, concerns and the plan (rev 5.26)", () => {
  const GAPS = ["did not read HoursDaySheet internals", "did not run the migration on a copy of real data"];
  const CONCERNS = { security: "not affected: no new input reaches the server", scale: "one list query per staff row; contract C4 caps the page at 200", operations: "not affected: no new job, no new config", data: "a new column; H1 covers the backfill" };
  const brief = { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "hypothesis", title: "the day sheet keeps one draft per week", verify_by: "open two tabs and save both" }] };
  const TASKS = [{ id: "T1", title: "probe the day sheet", dependsOn: [], verifies: ["H1"], touchSet: [], verify: "true" }, { id: "T2", title: "build the hours editor", dependsOn: ["H1"], verifies: [], touchSet: [], verify: "true" }];
  const STATUSES = [{ gap: "G1", status: "carried", note: "T1 opens two tabs and saves both", hypothesis: "H1" }, { gap: "G2", status: "accepted", note: "only O1 migrates, and O2 is chosen" }];
  /** A survey event as rev 5.18 to 5.25 recorded it: no gaps on the event, so its gaps have no ids. */
  const oldSurvey = (w: ReturnType<typeof world>) => w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: "lead-1", data: { ...w.ctx.stores.writeDoc("demo", "cache", "survey", "# Survey — cache\n\n## Gaps\n- did not read HoursDaySheet internals\n"), capability: "c", options: [{ id: "O1", name: "a", smallest: false, size: { tasks: 6, newArtifacts: 1 } }, { id: "O2", name: "b", smallest: true, size: { tasks: 4, newArtifacts: 0 } }], recommend: { option: "O2", reason: "r" } } });
  async function specAfter(w: ReturnType<typeof world>, survey: () => Promise<unknown> | unknown = () => w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })), chosen?: { survey: number; option: string }) {
    await w.call(w.sup, "slp_brief", brief);
    await survey();
    if (chosen) expect((await w.call(w.sup, "slp_brief", { ...brief, chosen })).isError).toBeFalsy();
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nH1\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
  }
  const planEvents = (w: ReturnType<typeof world>) => w.events().filter((e) => e.kind === "plan");
  const toSupervisor = (w: ReturnType<typeof world>, part: string) => w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes(part));

  it("records the survey's gaps as G1, G2… on the event, and tells the Supervisor which concern areas are missing", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", brief);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: { security: CONCERNS.security } }))).isError).toBeFalsy();
    const ev = w.events().filter((e) => e.kind === "survey").at(-1)!;
    expect(ev.data.gaps).toEqual([{ id: "G1", text: GAPS[0] }, { id: "G2", text: GAPS[1] }]);
    expect(deriveFeature("cache", w.events()).survey!.gaps).toEqual([{ id: "G1", text: GAPS[0] }, { id: "G2", text: GAPS[1] }]);
    expect(readFileSync(String(ev.data.path), "utf8")).toContain("- G1: did not read HoursDaySheet internals");
    expect(toSupervisor(w, "Survey v1")[0]!.text).toMatch(/Concerns: one line for each of security, scale, operations and data; this survey leaves out scale, operations, data, so send it back for those lines\./);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: [], concerns: CONCERNS }))).isError).toBeFalsy();
    expect(toSupervisor(w, "Survey v2")[0]!.text).toMatch(/Concerns: one line for each of security, scale, operations and data\. A line says "not affected" with the reason/);
    expect(toSupervisor(w, "Survey v2")[0]!.text).not.toMatch(/leaves out/);
    expect(deriveFeature("cache", w.events()).survey!.gaps).toEqual([]);
  });
  it("records no gap ids for a survey without the concerns field (a Lead started before the reload), and tells the Supervisor to ask for the lines by message (pre-flight I2)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", brief);
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS }))).isError).toBeFalsy();
    const ev = w.events().filter((e) => e.kind === "survey").at(-1)!;
    expect(ev.data).not.toHaveProperty("gaps");
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    const md = readFileSync(String(ev.data.path), "utf8");
    expect(md).toContain("## Gaps\n- did not read HoursDaySheet internals\n");
    expect(md).not.toContain("## Concerns");
    expect(toSupervisor(w, "Survey v1")[0]!.text).toMatch(/Concerns: the survey has no concerns field \(the Lead may predate rev 5\.26\): ask for the four lines \(security, scale, operations, data\) by slp_send; no new version needed\./);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts -t "rev 5.26"`
Expected: 2 FAIL: `expected undefined to deeply equal [ { id: 'G1', …(1) }, …(1) ]` (the event has no `gaps`) and `expected undefined to be null` (`SurveyState` has no `gaps`).

- [ ] **Step 3: Derive the gaps**

In `plugin/server/store/derive.ts`, add `SurveyGap` to the type import from `"../survey"` on the first line (Part 3's own import of `UI_KINDS` on the next line stays):

```ts
import type { SurveyGap, SurveyOptionSummary } from "../survey";
```

The `SurveyState` interface ends with Part 3's member `ui: UiKind | null`, on its own line under a doc comment. Add the field `gaps` as the last member, below it: put `;` after `ui: UiKind | null` and the two new lines before the closing `}`. The interface then reads:

```ts
export interface SurveyState { version: number; sha256: string; path: string; seq: number; options: SurveyOptionSummary[]; recommend: { option: string; reason: string } | null; onlyOption?: string;
  /** Rev 5.25: what a person sees of the change; null for a survey recorded before rev 5.25. */
  ui: UiKind | null;
  /** Rev 5.26: the gaps numbered G1, G2…; null when the survey event carries none (recorded before rev 5.26, or sent without concerns), so a plan is asked for no status. */
  gaps: SurveyGap[] | null }
```

In `deriveFeature`, in `case "survey":`, add the property `gaps` as the last one of the object literal assigned to `const s: SurveyState`, after the `onlyOption` spread (Part 3's `ui: ...` property sits before that spread and stays). The end of that line reads:

```ts
...(typeof e.data.onlyOption === "string" ? { onlyOption: e.data.onlyOption } : {}), gaps: Array.isArray(e.data.gaps) ? (e.data.gaps as SurveyGap[]) : null };
```

- [ ] **Step 4: Record the gaps and send the concerns note**

In `plugin/server/tools/decisions.ts`, add `concernsNote` and `gapSummaries` to the import from `"../survey"`, keeping the names that are there.

In the `slp_survey` tool, add this sentence to the end of the `description` string, after Part 3's sentences about `ui` and `uiBasis` (the string now ends with "Give both."):

```
 concerns (rev 5.26): one line for each of security, scale, operations and data; with it the plugin numbers your gaps G1, G2…, and the plan gives each one a status.
```

Add these lines after `const options = optionSummaries(a);`:

```ts
        // Rev 5.26: the gaps go on the event with their ids, so slp_plan can ask for a status of each. null without a concerns field (pre-flight review I2).
        const gaps = gapSummaries(a);
```

In the `appendAs` call of the same tool, add `...(gaps ? { gaps } : {})` as the last property of `data`, after the `onlyOption` spread. Do not retype the line: Part 3's `ui` and `uiBasis` spreads are in it. After the edit it reads:

```ts
        appendAs(ctx, who, feature, { kind: "survey", data: { ...doc, capability: a.capability, ...(a.ui ? { ui: a.ui } : {}), ...(a.uiBasis ? { uiBasis: a.uiBasis } : {}), options, recommend: a.recommend, ...(a.options.length === 1 && a.onlyOption ? { onlyOption: a.onlyOption } : {}), ...(gaps ? { gaps } : {}) } });
```

In the `routeFrom` call below it, insert `${concernsNote(a)}` directly before the `\n\n${markdown}` that ends the message, after Part 3's `${uiNote(a.ui)}`. The end of the message reads:

```ts
${uiNote(a.ui)}${concernsNote(a)}\n\n${markdown}`);
```

- [ ] **Step 5: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/tools.decisions.test.ts test/survey.test.ts`
Expected: all pass (2 new tests). The rev 5.18 and rev 5.25 tests of `slp_survey` pass unchanged: their surveys carry no `concerns`, so the event and the file are as before, and the message only gains the "no concerns field" sentence.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): slp_survey records its gaps as G# and tells the Supervisor about the concerns (rev 5.26)"
```

---

### Task 3: `checkPlan` refuses a survey gap without a status

**Files:**
- Modify: `plugin/server/planCheck.ts` (`checkPlan`)
- Test: `plugin/test/planCheck.test.ts`

**Interfaces:**
- Consumes from Task 1: the types `GapStatus`, `SurveyGap`.
- Produces: `checkPlan`'s context takes `gaps?: { survey: number; open: readonly SurveyGap[]; statuses: readonly GapStatus[] }`. With it, `checkPlan` returns one `error` issue with code `gap_without_status` (no `task`) when a gap of `open` has no entry in `statuses`, and a `warning` issue with code `gap_carried_unverified` for each `carried` gap that has no hypothesis a task of the plan verifies. Without it, nothing changes.

- [ ] **Step 1: Write the failing tests**

Add at the end of `plugin/test/planCheck.test.ts`:

```ts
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
    expect(warned([{ gap: "G1", status: "carried", note: "n", hypothesis: "H1" }])).toEqual([{ severity: "warning", code: "gap_carried_unverified", message: "G1 is carried but no task of this plan verifies H1: a carried gap names an H# that an early task verifies" }]);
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/planCheck.test.ts`
Expected: 2 FAIL (`expected [] to deeply equal [ { severity: 'error', …(2) } ]`, `expected [] to deeply equal [ { severity: 'warning', …(2) } ]`). The other two new tests pass already: they guard that a plan with every status, or with no numbered gaps, is not touched. The 19 old tests pass.

- [ ] **Step 3: Add the check**

In `plugin/server/planCheck.ts`, add to the imports:

```ts
import type { GapStatus, SurveyGap } from "./survey";
```

In the type of `checkPlan`'s second parameter, add this as the last property, after `sizeEstimate?: { tasks: number; option: string; accepted?: ReadonlySet<string> }` (separate it with `;`). Part 3's `accepted?: ReadonlySet<string>` sits in the middle of that type, after `heldBy`; leave it there:

```ts
gaps?: { survey: number; open: readonly SurveyGap[]; statuses: readonly GapStatus[] }
```

At the end of `checkPlan`, directly above `return issues;` (below Part 3's `visible_late` block), add:

```ts
  // Rev 5.26 (spec §6.3): every gap the survey left has a status before the plan runs. A gap without one is this revision's only refusal
  // (huskit scheduling-1b4 T3: "Did not read HoursDaySheet internals", then six failed reviews in that area).
  if (ctx.gaps) {
    const by = new Map(ctx.gaps.statuses.map((s) => [s.gap, s]));
    const missing = ctx.gaps.open.filter((g) => !by.has(g.id));
    if (missing.length) {
      issues.push({ severity: "error", code: "gap_without_status", message: `survey v${ctx.gaps.survey} left ${missing.length === 1 ? "a gap" : `${missing.length} gaps`} this plan gives no status: ${missing.map((g) => `${g.id} "${g.text}"`).join("; ")}. Pass each in slp_plan gaps as {gap, status, note}: "closed" (note: what you read or ran, and the result), "carried" (hypothesis: the H# a task of this plan verifies), or "accepted" (note: why it cannot change the size or the design)` });
    }
    // A warning, never a refusal: whether a status is good enough is the Supervisor's call.
    for (const g of ctx.gaps.open) {
      const s = by.get(g.id);
      if (s?.status !== "carried") continue;
      const h = s.hypothesis ? ctx.premises.get(s.hypothesis) : undefined;
      if (h?.kind === "hypothesis" && (h.status === "confirmed" || tasks.some((t) => t.verifies.includes(h.id)))) continue;
      const why = !s.hypothesis ? "names no hypothesis" : h?.kind !== "hypothesis" ? `${s.hypothesis} is not a hypothesis of this feature` : `no task of this plan verifies ${s.hypothesis}`;
      issues.push({ severity: "warning", code: "gap_carried_unverified", message: `${g.id} is carried but ${why}: a carried gap names an H# that an early task verifies` });
    }
  }
```

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/planCheck.test.ts`
Expected: 23 tests pass (19 old, 4 new); typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/planCheck.ts plugin/test/planCheck.test.ts
git commit -m "feat(plugin): checkPlan refuses a survey gap that has no status (rev 5.26)"
```

---

### Task 4: `slp_plan` takes a status for every survey gap

**Files:**
- Modify: `plugin/server/store/derive.ts` (`FeatureState.planGaps`, `planSurvey`, `uiOf`, the `plan` case)
- Modify: `plugin/server/tools/decisions.ts` (the `slp_plan` tool)
- Test: `plugin/test/tools.decisions.test.ts` (inside the `describe` Task 2 added)

**Interfaces:**
- Consumes from Task 1: `GapStatus`, `gapStatusLines`, `mergeGapStatuses`. From Task 2: `SurveyState.gaps`. From Task 3: `checkPlan`'s `gaps`.
- Produces:
  - `slp_plan` input gains `gaps: GapStatus[]` (default `[]`);
  - `planSurvey(st: FeatureState): SurveyState | null` in `derive.ts`; `uiOf` returns `planSurvey(st)?.ui ?? null`;
  - `FeatureState.planGaps: { survey: number; statuses: GapStatus[] } | null`;
  - a `plan` event whose `data.gaps` is `{ survey: number; statuses: GapStatus[] }` when the survey has numbered gaps, and absent otherwise;
  - the plan file has a `## Survey gaps (survey v<N>)` section above `## Tasks the plugin runs`; the Supervisor's plan message has the same lines.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/tools.decisions.test.ts`, inside `describe("survey gaps, concerns and the plan (rev 5.26)", ...)`, add after the tests Task 2 wrote and before the `describe`'s closing `});`:

```ts
  it("refuses a plan that leaves a survey gap without a status, names the gap, and writes nothing", async () => {
    const w = world();
    await specAfter(w);
    const none = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
    expect(none).toMatchObject({ isError: true, text: expect.stringMatching(/plan rejected:\n- gap_without_status: survey v1 left 2 gaps this plan gives no status: G1 "did not read HoursDaySheet internals"; G2 "did not run the migration on a copy of real data"/) });
    const one = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: [STATUSES[0], { gap: "G9", status: "closed", note: "not a gap of this survey" }] });
    expect(one).toMatchObject({ isError: true, text: expect.stringMatching(/survey v1 left a gap this plan gives no status: G2 /) });
    expect(planEvents(w)).toHaveLength(0);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "plan.v1.md"))).toBe(false);
  });
  it("saves a plan that gives every gap a status, prints the statuses in the plan file and sends them to the Supervisor", async () => {
    const w = world();
    await specAfter(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toMatch(/gap_/);
    const lines = "- G1 (carried by H1, which T1 verifies): did not read HoursDaySheet internals — T1 opens two tabs and saves both\n- G2 (accepted): did not run the migration on a copy of real data — only O1 migrates, and O2 is chosen";
    const plan = planEvents(w).at(-1)!;
    expect(plan.data.gaps).toEqual({ survey: 1, statuses: STATUSES });
    expect(readFileSync(String(plan.data.path), "utf8")).toContain(`# P\n\n## Survey gaps (survey v1)\n\n${lines}\n\n## Tasks the plugin runs`);
    expect(toSupervisor(w, "Plan v1")[0]!.text).toContain(`Survey gaps and what this plan says about each:\n${lines}\nApprove with slp_approve_plan`);
    const st = deriveFeature("cache", w.events());
    expect(st.planGaps).toEqual({ survey: 1, statuses: STATUSES });
    expect((await w.call(w.sup, "slp_approve_plan", { feature: "cache", sha256: st.plan!.sha256 })).isError).toBeFalsy();
  });
  it("keeps the statuses of the last plan version, so a fix-round plan need not repeat them, and lets a new status replace an old one", async () => {
    const w = world();
    await specAfter(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    const v2 = await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: [...TASKS, { id: "T3", title: "fix", dependsOn: ["T2"], verifies: [], touchSet: [], verify: "true" }] });
    expect(v2.isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data.gaps).toEqual({ survey: 1, statuses: STATUSES });
    const closed = { gap: "G2", status: "closed", note: "ran the migration on the copy: 0 rows change" };
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v3", tasks: TASKS, gaps: [closed] })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data.gaps).toEqual({ survey: 1, statuses: [STATUSES[0], closed] });
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).toContain("- G2 (closed): did not run the migration on a copy of real data — ran the migration on the copy: 0 rows change");
  });
  it("does not carry statuses over to another survey version: its G1 is another gap", async () => {
    const w = world();
    await specAfter(w);
    await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES });
    expect((await w.call(w.lead, "slp_survey", surveyArgs({ gaps: ["did not check the cron host"], concerns: CONCERNS }))).isError).toBeFalsy();
    expect(await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: TASKS })).toMatchObject({ isError: true, text: expect.stringMatching(/survey v2 left a gap this plan gives no status: G1 "did not check the cron host"/) });
  });
  it("warns, without refusing, when a carried gap has no task that verifies its H#", async () => {
    const w = world();
    await specAfter(w);
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [{ id: "T1", title: "build", dependsOn: [], verifies: [], touchSet: [], verify: "true" }], gaps: STATUSES });
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/Warnings:\n- gap_carried_unverified: G1 is carried but no task of this plan verifies H1/);
    expect(toSupervisor(w, "Plan v1")[0]!.text).toMatch(/- G1 \(carried by H1\): [\s\S]*Warnings:\n- gap_carried_unverified/);
  });
  it("still refuses a gap without a status when plans auto-approve, and sends the Supervisor the statuses of the plan that runs (Review Focus 4)", async () => {
    const w = world();
    w.ctx.config.flags.supervisorPlanApproval = false;
    await specAfter(w);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).text).toMatch(/gap_without_status/);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS, gaps: STATUSES })).text).toMatch(/Plan v1 saved and auto-approved/);
    expect(deriveFeature("cache", w.events()).plan!.approved).toBe(true);
    const told = toSupervisor(w, "auto-approved");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toMatch(/is running\.\nSurvey gaps and what this plan says about each:\n- G1 \(carried by H1, which T1 verifies\)[\s\S]*- G2 \(accepted\)[\s\S]*A status that does not hold goes back to the Lead with slp_send\.$/);
    expect(told[0]!.text).not.toMatch(/size_over_estimate/);
  });
  it("asks an old survey's feature for nothing: a survey recorded before rev 5.26 has no gap ids (Review Focus 1)", async () => {
    const w = world();
    await specAfter(w, () => oldSurvey(w), { survey: 1, option: "O2" });
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
    expect(r.isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).not.toContain("## Survey gaps");
    expect(deriveFeature("cache", w.events()).planGaps).toBeNull();
    // statuses sent anyway are dropped, not stored
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P v2", tasks: TASKS, gaps: STATUSES })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
  });
  it("asks a Lead started before the reload for nothing: its survey has no concerns field, so its gaps have no ids (pre-flight I2)", async () => {
    const w = world();
    await specAfter(w, () => w.call(w.lead, "slp_survey", surveyArgs({ gaps: GAPS })));
    expect(deriveFeature("cache", w.events()).survey!.gaps).toBeNull();
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).isError).toBeFalsy();
    expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
  });
  it("follows the survey version of the chosen option, not the latest one (Review Focus 2)", async () => {
    const old = world();
    await specAfter(old, async () => { oldSurvey(old); await old.call(old.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })); }, { survey: 1, option: "O2" });
    expect((await old.call(old.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).isError).toBeFalsy(); // chosen v1 is the old survey
    const latest = world();
    await specAfter(latest, async () => { oldSurvey(latest); await latest.call(latest.lead, "slp_survey", surveyArgs({ gaps: GAPS, concerns: CONCERNS })); });
    expect((await latest.call(latest.lead, "slp_plan", { markdown: "# P", tasks: TASKS })).text).toMatch(/survey v2 left 2 gaps/); // nothing chosen: the latest survey
  });
  it("asks for nothing without a survey, with a survey that has no gaps, or with flags.survey off", async () => {
    for (const [survey, off] of [[null, false], [surveyArgs({ gaps: [], concerns: CONCERNS }), false], [surveyArgs({ gaps: GAPS, concerns: CONCERNS }), true]] as const) {
      const w = world();
      if (off) w.ctx.config.flags.survey = false;
      await specAfter(w, () => (survey ? w.call(w.lead, "slp_survey", survey) : undefined));
      const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: TASKS });
      expect(r.isError).toBeFalsy();
      expect(planEvents(w).at(-1)!.data).not.toHaveProperty("gaps");
    }
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts -t "rev 5.26"`
Expected: 8 of the 10 new tests FAIL. The plan is saved where a refusal is expected (`expected { Object (text) } to match object { isError: true, …(1) }`), the event has no `gaps` (`expected undefined to deeply equal { survey: 1, statuses: [ …(2) ] }`), the warning is missing, and `planGaps` is `undefined`. Two pass already and guard the old path: "asks a Lead started before the reload for nothing" and "asks for nothing without a survey, with a survey that has no gaps, or with flags.survey off".

- [ ] **Step 3: Derive the plan's gap statuses and the survey a plan answers to**

In `plugin/server/store/derive.ts`, add `GapStatus` to the type import from `"../survey"` on the first line:

```ts
import type { GapStatus, SurveyGap, SurveyOptionSummary } from "../survey";
```

Add this field to `FeatureState`, after `chosen`:

```ts
  /** Rev 5.26 (spec §6.3): the gap statuses of the latest plan and the survey version they answer; null when that plan carries none. */
  planGaps: { survey: number; statuses: GapStatus[] } | null;
```

Add `planGaps: null` to the object literal that initialises `st` in `deriveFeature` (next to `chosen: null`; keep the other parts' properties).

Add `planSurvey` above Part 3's `uiOf`, and make `uiOf` use it, so the lookup exists once. `uiOf`'s comment and signature stay; only its body changes:

```ts
/** The survey a spec and a plan answer to: the version of the chosen option, else the latest (rev 5.26, spec §5.3); null when the feature has none. */
export function planSurvey(st: FeatureState): SurveyState | null {
  return (st.chosen ? st.surveys.get(st.chosen.survey) : st.survey) ?? null;
}

/** Rev 5.25: the ui of the survey the human chose from, else of the latest survey; null when no survey states it (recorded before rev 5.25, or skipped). */
export function uiOf(st: FeatureState): UiKind | null {
  return planSurvey(st)?.ui ?? null;
}
```

If `uiOf` is not in the file (Part 3 not landed), add only `planSurvey`, above `surveyPending`; whoever adds `uiOf` later writes its body as above.

In `deriveFeature`, replace the line

```ts
        if (e.kind === "plan") planTasks = (e.data.tasks as PlanTask[] | undefined) ?? [];
```

with:

```ts
        if (e.kind === "plan") {
          planTasks = (e.data.tasks as PlanTask[] | undefined) ?? [];
          const g = e.data.gaps as { survey?: unknown; statuses?: unknown } | undefined;
          st.planGaps = g && Array.isArray(g.statuses) ? { survey: Number(g.survey), statuses: g.statuses as GapStatus[] } : null;
        }
```

- [ ] **Step 4: Take the statuses in `slp_plan` and check them**

In `plugin/server/tools/decisions.ts`, add `gapStatusLines`, `GapStatus` and `mergeGapStatuses` to the import from `"../survey"`, and `planSurvey` to the import from `"../store/derive"`, keeping the names that are there. After Tasks 2 and 4 the two lines read:

```ts
import { concernsNote, gapStatusLines, gapSummaries, GapStatus, mergeGapStatuses, optionSummaries, renderSurvey, SurveyInput, surveyProblem, uiNote } from "../survey";
import { chosenDirection, chosenOption, deriveFeature, planSurvey, specBlocker, surveyPending, taskDef, uiOf, type ChallengeState, type FeatureState, type PlanTask, type PremiseState, type SurveyState } from "../store/derive";
```

In the `slp_plan` tool, add this sentence to the end of the `description` string, after Part 3's sentence about `visible` (the string now ends with "when one runs after tasks it does not need."):

```
 gaps (rev 5.26): one status for every gap G# of the survey: closed, carried (with hypothesis: the H# a task verifies) or accepted; a gap without a status is refused; a later plan version keeps the statuses of the last one.
```

Add the field `gaps` to the tool's `input`:

```ts
      input: z.object({ markdown: z.string().min(1), tasks: z.array(Task).min(1), gaps: z.array(GapStatus).default([]) }),
```

In `run`, add after the line `const pick = ctx.config.flags.survey ? chosenOption(st) : null;`:

```ts
        // Rev 5.26 (spec §6.3): the gaps of the survey this plan answers to. None for a feature without a survey, with flags.survey off,
        // or with a survey whose event carries no gap ids (recorded before rev 5.26, or sent without concerns): such a plan is asked for no status.
        const survey = ctx.config.flags.survey ? planSurvey(st) : null;
        const open = survey?.gaps ?? [];
        const statuses = open.length ? mergeGapStatuses(st.planGaps?.survey === survey!.version ? st.planGaps.statuses : [], a.gaps).filter((s) => open.some((g) => g.id === s.gap)) : [];
```

In the `checkPlan(...)` call below it (Part 3's comment and `const done` sit between, and its `accepted: done` is the second property of the object), add this as the last property of the object passed as second argument, after the `...(pick ? { sizeEstimate: ... } : {})` spread:

```ts
...(open.length ? { gaps: { survey: survey!.version, open, statuses } } : {})
```

- [ ] **Step 5: Write the statuses into the plan file, the event and the Supervisor's message**

In the same `run`, replace the two lines that write the plan file and append the `plan` event

```ts
        const doc = ctx.stores.writeDoc(who.project, feature, "plan", `${a.markdown.trimEnd()}\n\n## Tasks the plugin runs\n\n\`\`\`json\n${JSON.stringify(tasks, null, 2)}\n\`\`\`\n`);
        appendAs(ctx, who, feature, { kind: "plan", data: { ...doc, tasks, issues } });
```

with:

```ts
        // Rev 5.26: the statuses are part of what is approved, so they go into the file, and the Supervisor's plan check reads them.
        const gapLines = open.length ? gapStatusLines(open, statuses, (h) => tasks.find((t) => t.verifies.includes(h))?.id ?? null) : [];
        const gapSection = gapLines.length ? `\n\n## Survey gaps (survey v${survey!.version})\n\n${gapLines.join("\n")}` : "";
        const gapNote = gapLines.length ? `\nSurvey gaps and what this plan says about each:\n${gapLines.join("\n")}` : "";
        const doc = ctx.stores.writeDoc(who.project, feature, "plan", `${a.markdown.trimEnd()}${gapSection}\n\n## Tasks the plugin runs\n\n\`\`\`json\n${JSON.stringify(tasks, null, 2)}\n\`\`\`\n`);
        appendAs(ctx, who, feature, { kind: "plan", data: { ...doc, tasks, issues, ...(open.length ? { gaps: { survey: survey!.version, statuses } } : {}) } });
```

In the auto-approve branch, replace the line that starts `if (size) notify(` with:

```ts
          // Rev 5.26: the same message carries the gap statuses, so the Supervisor reads them in this mode too.
          if (size || gapNote) notify(ctx, supervisorAddress(who.project, feature), `Plan v${doc.version} for ${feature} was auto-approved (flags.supervisorPlanApproval is off) and is running.${size ? `\nWarning:\n- size_over_estimate: ${size.message}\nAsk the Lead which task moves the outcome, and compare the plan's stores, jobs and contracts with the chosen option.` : ""}${gapNote ? `${gapNote}\nA status that does not hold goes back to the Lead with slp_send.` : ""}`);
```

In the `routeFrom` call near the end of `run` (the message "Plan v… is at …"), insert `${gapNote}` directly after `is at ${doc.path}.`:

```ts
        routeFrom(ctx, who, supervisorAddress(who.project, feature), `Plan v${doc.version} for ${feature} (${doc.sha256}) is at ${doc.path}.${gapNote}${warnings ? `\nWarnings:\n${warnings}` : ""}\nApprove with slp_approve_plan or send it back.`);
```

Do not change `slp_approve_plan` (ruling 8).

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: typecheck clean; every test passes (10 more than after Task 3: 921 passed on the base named above). The rev 5.18 tests of `size_over_estimate` and the rev 5.25 tests of `uiOf` and `visible_late` pass unchanged.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): slp_plan takes a status for every survey gap and refuses a gap without one (rev 5.26)"
```

---

### Task 5: a plan task names its mechanism, and the Peer and the reviewer get it

**Files:**
- Modify: `plugin/server/store/derive.ts` (`PlanTask`)
- Modify: `plugin/server/tools/decisions.ts` (the `Task` schema)
- Modify: `plugin/server/prompts/peerImpl.ts` (`taskBrief`)
- Modify: `plugin/server/prompts/peerReview.ts` (`reviewBrief`)
- Test: `plugin/test/tools.decisions.test.ts`, `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes from Task 2: the helpers of `describe("survey gaps, concerns and the plan (rev 5.26)")` (`specAfter`, `TASKS`, `planEvents`).
- Produces: `PlanTask.mechanism?: string` (so `TaskState.mechanism` too); the `Task` schema of `slp_plan` accepts `mechanism`; `taskBrief` and `reviewBrief` print a `## Mechanism` section after `## Outcome` when the task has one. `taskDef` is not changed.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/tools.decisions.test.ts`, add `taskDef` to the import from `"../server/store/derive"`, keeping the names that are there. After Part 3 the line reads:

```ts
import { chosenDirection, chosenOption, deriveFeature, taskDef } from "../server/store/derive";
```

Inside `describe("survey gaps, concerns and the plan (rev 5.26)", ...)`, add before its closing `});`:

```ts
  it("keeps a task's mechanism in the plan and out of the task definition, so rewording it does not make accepted work stale", async () => {
    const w = world();
    await specAfter(w, () => undefined);
    const mechanism = "reuses the week-draft pattern of src/hours/weekDraft.ts: one draft per week, the save sends the draft's revision";
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [TASKS[0], { ...TASKS[1], mechanism }] })).isError).toBeFalsy();
    const t2 = deriveFeature("cache", w.events()).tasks.get("T2")!;
    expect(t2.mechanism).toBe(mechanism);
    expect(taskDef(t2)).not.toHaveProperty("mechanism");
    expect(readFileSync(String(planEvents(w).at(-1)!.data.path), "utf8")).toContain('"mechanism": "reuses the week-draft pattern');
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [TASKS[0], { ...TASKS[1], mechanism: "" }] })).text).toMatch(/Invalid arguments/);
  });
```

Add at the end of `plugin/test/prompts.test.ts` (`task`, `premises`, `taskBrief` and `reviewBrief` are already defined or imported at the top of that file):

```ts
describe("a task's mechanism (rev 5.26)", () => {
  it("puts a task's mechanism in the Peer's and the reviewer's brief, and nothing when the task has none", () => {
    const mechanism = "reuses the week-draft pattern of src/hours/weekDraft.ts: one draft per week";
    expect(taskBrief("cache", { ...task, mechanism }, premises, "x")).toContain(`## Mechanism\nThe Lead's design for the part of this task that is easy to get subtly wrong. Build it this way; if it does not fit, tell the Lead with slp_challenge before you build it another way.\n${mechanism}\n\n## Premises this task relies on`);
    expect(reviewBrief("cache", { ...task, mechanism }, "abc1234", "x")).toContain(`## Mechanism\nThe Lead's design for the part of this task that is easy to get subtly wrong. Check the code against it. It is not a line of the spec: rate a deviation by the harm it does; another shape that still meets the spec is non_blocking.\n${mechanism}\n\n## Touch set`);
    expect(taskBrief("cache", task, premises, "x")).not.toContain("## Mechanism");
    expect(reviewBrief("cache", task, "abc1234", "x")).not.toContain("## Mechanism");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts test/prompts.test.ts -t "mechanism"`
Expected: 2 FAIL. `expected undefined to be 'reuses the week-draft pattern of src/…'` (zod drops the unknown field), and `expected '[SLP] Task T4: Cache results\nFeature…' to contain '## Mechanism\nThe Lead's design for …'`. `npm run typecheck` also fails on `mechanism` until Step 3.

- [ ] **Step 3: Add the field**

In `plugin/server/store/derive.ts`, add `mechanism?: string;` to `PlanTask` directly after `outcome?: string;` (Part 3's `visible?: boolean;` follows it), and this comment above the interface, under the comment about `outcome` and `visible`:

```ts
/** `mechanism` (rev 5.26): how the part that is easy to get subtly wrong works: the repo's pattern it reuses, with the file, or the design in a few lines (descriptive; not part of taskDef). */
```

In `plugin/server/tools/decisions.ts`, add this property to the `Task` schema directly after `outcome`:

```ts
mechanism: z.string().min(1).optional(),
```

- [ ] **Step 4: Put it in the two briefs**

In `plugin/server/prompts/peerImpl.ts`, in `taskBrief`, add this directly after the `${task.outcome ? ... : ""}` expression, on the same line:

```ts
${task.mechanism ? `\n## Mechanism\nThe Lead's design for the part of this task that is easy to get subtly wrong. Build it this way; if it does not fit, tell the Lead with slp_challenge before you build it another way.\n${task.mechanism}\n` : ""}
```

In `plugin/server/prompts/peerReview.ts`, in `reviewBrief`, add this directly after the `${task.outcome ? ... : ""}` expression, on the same line. A mechanism is not a line of the spec, so the text tells the reviewer how to rate a deviation (rev 5.23):

```ts
${task.mechanism ? `\n## Mechanism\nThe Lead's design for the part of this task that is easy to get subtly wrong. Check the code against it. It is not a line of the spec: rate a deviation by the harm it does; another shape that still meets the spec is non_blocking.\n${task.mechanism}\n` : ""}
```

- [ ] **Step 5: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/tools.decisions.test.ts test/prompts.test.ts`
Expected: all pass (2 new tests); typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/server/prompts/peerImpl.ts plugin/server/prompts/peerReview.ts plugin/test/tools.decisions.test.ts plugin/test/prompts.test.ts
git commit -m "feat(plugin): a plan task names its mechanism, and the Peer and the reviewer get it (rev 5.26)"
```

---

### Task 6: prompts for the Lead and the Supervisor

**Files:**
- Modify: `plugin/server/prompts/lead.ts`
- Modify: `plugin/server/prompts/supervisor.ts`
- Test: `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes: the tool fields of Tasks 1 to 5 by name (`gaps`, `concerns`, `mechanism`, `gap_carried_unverified`).
- Produces: prompt text only. Rules that depend on the survey appear only with `flags.survey` on; the rule about facts from outside the repo and the rule about the mechanism appear in both modes.

- [ ] **Step 1: Write the failing tests**

Add at the end of `plugin/test/prompts.test.ts` (`ident`, `promptFor`, `leadPrompt` and `supervisorPrompt` are already defined or imported at the top of that file):

```ts
describe("rev 5.26 prompts: the Lead closes what it does not know before the plan", () => {
  it("Lead: numbered gaps and the four concern areas in the survey, only with the flag on", () => {
    const p = leadPrompt("f");
    expect(p).toMatch(/write one gap for each thing you did not read or did not run, concrete enough to close later/);
    expect(p).toMatch(/The plugin numbers them G1, G2… by position/);
    expect(p).toMatch(/concerns: one line for each of security; scale \(load, data volume, performance\); operations \(deploy, rollback, monitoring\); data \(migration, backup\)/);
    expect(p).toMatch(/"not affected: <why>", or names the concern and where the spec will handle it \(a contract, an H#, a risk, a non-goal\)/);
    expect(p).toMatch(/Always send concerns, with all four lines filled from the code/);
    expect(promptFor(ident("lead"), { survey: false })).not.toMatch(/G1, G2|concerns: one line/);
  });
  it("Lead: a fact from outside the repo is run once or written as an H#, and nothing else is run first, with or without the survey", () => {
    for (const p of [leadPrompt("f"), promptFor(ident("lead"), { survey: false })]) {
      expect(p).toMatch(/what the spec says about a tool \(its flags, its output, how it reads a file\), a service, or the environment the feature runs in is either something you ran once before you submit the spec, with the command and what it returned written next to the sentence, or an H# with a verify_by/);
      expect(p).toMatch(/behaviour that is not deterministic \(a model, timing, performance\)/);
      expect(p).toMatch(/This is the only "run it first" rule: code inside the repo you read, you do not run it first/);
    }
  });
  it("Lead: the survey's gaps and concerns reach the spec, and every gap gets a status in slp_plan, only with the flag on", () => {
    const p = leadPrompt("f");
    expect(p).toMatch(/before you submit the spec, go through the gaps \(G#\) and the concerns of the survey you follow/);
    expect(p).toMatch(/If closing it grows the chosen option's size or adds a one-way door, list that in "## Decisions added by the Lead"/);
    expect(p).toMatch(/One you cannot close yet becomes an H# of this spec/);
    expect(p).toMatch(/slp_plan takes gaps, one entry for every G# of the survey you follow: \{gap, status, note\}/);
    expect(p).toMatch(/"carried": hypothesis names an H# of the approved spec; a task verifies it \(verifies\), and the tasks that build on that area depend on it \(dependsOn\)/);
    expect(p).toMatch(/No H# for a gap you must carry: submit a spec version with that H# first; the Supervisor approves it itself \(rev 5\.24\) unless it touches the human's side/);
    expect(p).toMatch(/"accepted": note says why the gap cannot change the size or the design/);
    expect(p).toMatch(/The plugin refuses a plan that leaves a gap without a status/);
    expect(p).toMatch(/A later plan version keeps the statuses of the last one/);
    expect(p).toMatch(/A survey whose gaps have no G# \(recorded before rev 5\.26, or sent without concerns\): leave gaps out/);
    expect(promptFor(ident("lead"), { survey: false })).not.toMatch(/slp_plan takes gaps|go through the gaps/);
  });
  it("Lead: a task that is easy to get subtly wrong names its mechanism, with or without the survey", () => {
    for (const p of [leadPrompt("f"), promptFor(ident("lead"), { survey: false })]) {
      expect(p).toMatch(/easy to get subtly wrong \(conflict handling, concurrency, the order of a migration\), give that task a mechanism: the existing pattern in the repo it reuses, with the file, or, when the repo has none, the design in a few lines/);
      expect(p).toMatch(/Look for the repo's own pattern before you design one/);
    }
  });
  it("Supervisor: every concern area in the survey check, the concerns in the spec check, the gap statuses in the plan review, only with the flag on", () => {
    const p = supervisorPrompt("demo", "f");
    expect(p).toMatch(/the survey has one concerns line for each of security, scale, operations and data/);
    expect(p).toMatch(/A missing area \(the plugin's message names it\) or a "not affected" with no reason goes back to the Lead the same way/);
    expect(p).toMatch(/When the plugin's message says the survey has no concerns field \(a Lead started before rev 5\.26\), ask the Lead for the four lines with slp_send; no new version is needed/);
    expect(p).toMatch(/do not ask the human about them; the plan gives each one a status/);
    expect(p).toMatch(/each concern the survey names is handled in the spec where its line said/);
    expect(p).toMatch(/the plan message lists every gap of the survey with its status/);
    expect(p).toMatch(/an accepted gap in code the plan's tasks touch goes back to the Lead, and one that could lose data or open a security hole goes to the human/);
    expect(p).toMatch(/A closed gap that adds work beyond the spec or goes over the estimate goes to the human \(see "What goes to the human"\)/);
    expect(p).toMatch(/The plugin refuses only a gap with no status; whether a status is good enough is your call/);
    expect(p).toMatch(/gap_carried_unverified/);
    expect(promptFor(ident("supervisor"), { survey: false })).not.toMatch(/concerns line|gap_carried_unverified|every gap of the survey/);
  });
  it("Supervisor: facts from outside the repo in the spec check and the mechanism in the plan check, with or without the survey", () => {
    for (const p of [supervisorPrompt("demo", "f"), promptFor(ident("supervisor"), { survey: false })]) {
      expect(p).toMatch(/what the spec says about a tool, a service or the environment outside the repo, or about behaviour that is not deterministic \(a model, timing, performance\), either shows what the Lead ran and what it returned, or is an H#/);
      expect(p).toMatch(/A sentence that does neither goes back to the Lead before you approve the spec or ask the human to; do not ask the human about it/);
      expect(p).toMatch(/a task that builds conflict handling, concurrency or the order of a migration has a mechanism: the repo's existing pattern with its file, or the design in a few lines/);
    }
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts -t "rev 5.26 prompts"`
Expected: 6 FAIL, each with `expected '# Role: Lead (feature f)…' to match /…/` or `expected '# Role: Supervisor (project demo, fea…' to match /…/`.

- [ ] **Step 3: The Lead's survey rules**

In `plugin/server/prompts/lead.ts`, in `LEAD_SURVEY`, add these two bullets as new lines directly above the bullet that starts `- After slp_survey, end your turn.` (below Part 3's `- ui (rev 5.25):` bullet):

```
- Rev 5.26, gaps: write one gap for each thing you did not read or did not run, concrete enough to close later (the file, the function, the behaviour), not "more reading needed". The plugin numbers them G1, G2… by position. Every gap gets a status in the plan (closed, carried or accepted), so close now what one more read closes.
- Rev 5.26, concerns: one line for each of security; scale (load, data volume, performance); operations (deploy, rollback, monitoring); data (migration, backup). A line says "not affected: <why>", or names the concern and where the spec will handle it (a contract, an H#, a risk, a non-goal). Always send concerns, with all four lines filled from the code; when the options differ on one, say so in its line.
```

- [ ] **Step 4: The Lead's spec and plan rules**

In the same file, add these four constants above the comment `/** Rev 5.21 (spec §6.9): a feature that changes several repos. */`:

```ts
/** Rev 5.26 (spec §6.2): the survey's gaps and concerns reach the spec. One bullet of the Spec list, with the survey only. */
const LEAD_SPEC_GAPS = `- Rev 5.26: before you submit the spec, go through the gaps (G#) and the concerns of the survey you follow. A gap that could change the design or the size: close it now by reading or running. If closing it grows the chosen option's size or adds a one-way door, list that in "## Decisions added by the Lead". One you cannot close yet becomes an H# of this spec, with a verify_by a task can run. Handle each concern the survey names where its line said: a contract, an H#, a line under risks, or a non-goal.
`;
/** Rev 5.26 (spec §6.2): facts from outside the repo. One bullet of the Spec list, with or without the survey. */
const LEAD_SPEC_FACTS = `- Rev 5.26, facts from outside the repo: what the spec says about a tool (its flags, its output, how it reads a file), a service, or the environment the feature runs in is either something you ran once before you submit the spec, with the command and what it returned written next to the sentence, or an H# with a verify_by. The same holds for behaviour that is not deterministic (a model, timing, performance). Docs and memory are not a run. This is the only "run it first" rule: code inside the repo you read, you do not run it first.
`;
/** Rev 5.26 (spec §6.3): a status for every survey gap. One bullet of the Plan list, with the survey only. */
const LEAD_PLAN_GAPS = `- Rev 5.26, gaps: slp_plan takes gaps, one entry for every G# of the survey you follow: {gap, status, note}. "closed": note says what you read or ran, and the result. "carried": hypothesis names an H# of the approved spec; a task verifies it (verifies), and the tasks that build on that area depend on it (dependsOn), so none of them starts before it. No H# for a gap you must carry: submit a spec version with that H# first; the Supervisor approves it itself (rev 5.24) unless it touches the human's side. "accepted": note says why the gap cannot change the size or the design. The plugin refuses a plan that leaves a gap without a status. A later plan version keeps the statuses of the last one: send only the ones that change. A survey whose gaps have no G# (recorded before rev 5.26, or sent without concerns): leave gaps out.
`;
/** Rev 5.26 (spec §6.3): the mechanism of a task that is easy to get subtly wrong. One bullet of the Plan list. */
const LEAD_PLAN_MECHANISM = `- Rev 5.26, mechanism: when a task builds something that is easy to get subtly wrong (conflict handling, concurrency, the order of a migration), give that task a mechanism: the existing pattern in the repo it reuses, with the file, or, when the repo has none, the design in a few lines. Look for the repo's own pattern before you design one. The plugin puts the mechanism in the Peer's and the reviewer's brief.
`;
```

`LEAD_SPEC_GAPS` names the chosen option and a one-way door, so it must stay behind `survey`: the rev 5.18 test "flags.survey off" forbids both phrases in a prompt built with the flag off.

In `leadPrompt`, in the "## Spec (slp_spec)" list, one line starts with `${survey ? LEAD_SPEC_FROM_SURVEY : ""}` and, after Part 3, `${survey ? LEAD_SPEC_DESIGN : ""}`, followed by `- The spec has a "## Examples" table`. Insert `${survey ? LEAD_SPEC_GAPS : ""}${LEAD_SPEC_FACTS}` directly before `- The spec has a "## Examples" table`, on the same line, after the expressions that are there. The start of the line reads:

```ts
${survey ? LEAD_SPEC_FROM_SURVEY : ""}${survey ? LEAD_SPEC_DESIGN : ""}${survey ? LEAD_SPEC_GAPS : ""}${LEAD_SPEC_FACTS}- The spec has a "## Examples" table:
```

In the "## Plan (slp_plan)" list, the line directly above `${LEAD_REPOS}## Running tasks` is empty (Part 3's two bullets about `visible` sit above it). Replace that empty line with:

```ts
${survey ? LEAD_PLAN_GAPS : ""}${LEAD_PLAN_MECHANISM}
```

Each constant ends with a line break, so the rendered prompt still has one empty line between the last Plan bullet and the next section.

- [ ] **Step 5: The Supervisor's rules**

In `plugin/server/prompts/supervisor.ts`, add five bullets. Each is one new line, placed directly above the bullet named.

In `SUPERVISOR_SURVEY`, above the bullet that starts `- Build the direction table from the survey:`:

```
- Rev 5.26, same check: the survey has one concerns line for each of security, scale, operations and data: "not affected" with the reason, or the concern and where the spec will handle it (a contract, an H#, a risk, a non-goal). A missing area (the plugin's message names it) or a "not affected" with no reason goes back to the Lead the same way. When the plugin's message says the survey has no concerns field (a Lead started before rev 5.26), ask the Lead for the four lines with slp_send; no new version is needed. The gaps are numbered G1, G2…: do not ask the human about them; the plan gives each one a status.
```

In `SUPERVISOR_SURVEY`, above the bullet that starts `- Plan review: also compare the plan's stores`:

```
- Rev 5.26, same spec check: each concern the survey names is handled in the spec where its line said (a contract, an H#, a risk, a non-goal); one that is not goes back to the Lead first.
```

In `SUPERVISOR_SURVEY`, above the bullet that starts `- Recovery: the digest's "Survey:" line`:

```
- Rev 5.26, plan review: the plan message lists every gap of the survey with its status. "closed" names what was read or run, and the result. "carried" names an H# that a task verifies, and the tasks in that area depend on that H#. "accepted" says why the gap cannot change the size or the design; an accepted gap in code the plan's tasks touch goes back to the Lead, and one that could lose data or open a security hole goes to the human. A closed gap that adds work beyond the spec or goes over the estimate goes to the human (see "What goes to the human"). The plugin refuses only a gap with no status; whether a status is good enough is your call. A gap_carried_unverified warning means a carried gap has no task that verifies its H#.
```

In `supervisorPrompt`, in "## You own", above the bullet that starts `- Approving plans with slp_approve_plan after checking:`:

```
- Rev 5.26, same check: what the spec says about a tool, a service or the environment outside the repo, or about behaviour that is not deterministic (a model, timing, performance), either shows what the Lead ran and what it returned, or is an H#. A sentence that does neither goes back to the Lead before you approve the spec or ask the human to; do not ask the human about it.
```

In "## You own", above the bullet that starts `- Watching your feature. Every few minutes`:

```
- Rev 5.26, same plan check: a task that builds conflict handling, concurrency or the order of a migration has a mechanism: the repo's existing pattern with its file, or the design in a few lines. When one is missing, ask the Lead for it.
```

The first of these two sits directly under the bullet `- Checking each spec against its brief before showing it to the human: ...`, and the second directly under `- Approving plans with slp_approve_plan after checking: ...`; that is what "same check" and "same plan check" refer to. The bullet "What goes to the human, and nothing else (rev 5.24)" that the plan-review bullet points to is in "## You own" in both modes; do not restate its list.

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: everything passes: 929 passed, 1 skipped on the base named above (6 more than after Task 5). The rev 5.18 test "flags.survey off: neither prompt has the survey step" still passes: none of the bullets that stay with the flag off contains `slp_survey`, `survey_skipped`, `size_over_estimate`, `one-way door` or `chosen option`.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/prompts/lead.ts plugin/server/prompts/supervisor.ts plugin/test/prompts.test.ts
git commit -m "feat(plugin): Lead and Supervisor prompts for gaps, concerns, outside facts and mechanisms (rev 5.26)"
```

---

### Task 7: the main spec and the README say what rev 5.26 does

**Files:**
- Modify: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`
- Modify: `README.md` (the section "## Survey (rev 5.18)")

**Interfaces:** none.

- [ ] **Step 1: The status line and the revision entry**

At the top of the spec, change the status line to `- Trạng thái: rev 5.26, anh duyệt 2026-12-12` (on main at `e7c1878` it still reads `rev 5.24`: rev 5.25 did not change it). In the revision log, add this entry as a new line directly after the entry of Rev 5.25 (one line that starts `- **Rev 5.25 (2026-12-12): bước chốt design cho feature có UI.**`), in Vietnamese:

```
- **Rev 5.26 (2026-12-12): Lead đóng chỗ chưa biết trước khi lập plan.** Nguồn: `research_notes/rev523-decisions.md`, Phần 4 và điểm mở B (anh duyệt 2026-12-12). Bốn thay đổi. (1) `gaps` của khảo sát được đánh số `G1`…`Gn`; `slp_plan` nhận `gaps` và ghi trạng thái cho từng cái: `closed` (đã đọc hay chạy gì, kết quả), `carried` (một H# mà một task kiểm), `accepted` (vì sao không đổi được cỡ hay thiết kế). Gap không có trạng thái thì plan bị từ chối (`gap_without_status`). Đây là lần từ chối mới duy nhất của rev này; lý do từ lượt chạy thật: huskit `scheduling-1b4-staff-hours`, khảo sát ghi "Did not read HoursDaySheet internals", rồi T3 fail sáu review ở đúng vùng đó, mất 7 giờ 17 phút. (2) Điều spec nói về tool, dịch vụ hay môi trường ngoài repo thì Lead chạy thử một lần trước khi nộp spec, hoặc viết thành H#. Không có bước "chạy trước" nào khác cho code. (3) Khảo sát có thêm `concerns`, mỗi mảng một dòng: bảo mật; tải và hiệu năng; vận hành; dữ liệu. (4) Task có cơ chế dễ sai tinh vi ghi `mechanism`: pattern có sẵn trong repo kèm file, hoặc thiết kế trong vài dòng; plugin đưa nó vào brief của Peer và reviewer. Khảo sát ghi trước rev 5.26, và khảo sát gửi không kèm `concerns` (Lead chạy từ trước khi nạp lại plugin, còn schema cũ), không có mã gap: plan của feature đó không bị hỏi trạng thái.
```

- [ ] **Step 2: Edit the sections the change touches**

In each place, add the text given, in Vietnamese, next to the text it extends. Every anchor below was found once in the spec at `e7c1878`.

- §5.2 "Loại event và ai được ghi". In the row of `survey`, at the end of the last cell (after Part 3's sentence "Rev 5.25: có thể mang `ui` (`none` | `existing` | `new`) và `uiBasis`."), add:

```
Rev 5.26: event mang thêm `gaps`: `[{id: "G#", text}]`, đánh số theo vị trí, chỉ khi lần gọi `slp_survey` có trường `concerns`; event ghi trước rev 5.26, hay từ một Lead còn schema cũ, không có trường này.
```

  In the row of `spec`, `plan`, at the end of the last cell (after Part 3's sentence about `visible: true`), add:

```
Rev 5.26: `plan` mang `gaps: {survey, statuses}` khi khảo sát mà plan trả lời có gap được đánh số (§6.3); mỗi task có thể mang `mechanism`.
```

- §5.3 "Trạng thái suy ra", after the last sub-bullet of "Rev 5.18, khảo sát" (it starts "`size_over_estimate` (§6.3) lấy `size.tasks`"), add:

```
- Rev 5.26, gap của khảo sát (§6.3):
  - **Khảo sát mà plan trả lời** = version khảo sát của phương án đã chọn (`chosen.survey`); chưa có `chosen` thì là khảo sát mới nhất; `flags.survey` tắt thì không có. `ui` của feature (rev 5.25) đọc từ cùng khảo sát đó.
  - Gap của một khảo sát là `gaps` trên event `survey`. Event không có trường này (ghi trước rev 5.26, hoặc khảo sát gửi không kèm `concerns`) → gap không có mã, plan không bị hỏi trạng thái.
  - **Trạng thái gap của plan** = `gaps` của event `plan` mới nhất. Plan version sau giữ trạng thái của version trước khi cả hai cùng trả lời một version khảo sát; trạng thái gửi mới thay cái cũ theo mã gap. Sang version khảo sát khác thì không giữ: `G1` của version đó là gap khác.
```

- §6.1, in the list "Khảo sát của Lead (rev 5.18)", after step 4 ("Plugin đánh số phương án theo vị trí `O1`…`On`, ..."), add:

```
   Rev 5.26: khảo sát có `concerns`, một dòng cho mỗi mảng: `security`; `scale` (tải, cỡ dữ liệu, hiệu năng); `operations` (deploy, rollback, giám sát); `data` (migration, backup). Mỗi dòng ghi "not affected" kèm lý do, hoặc nêu mối lo và spec sẽ xử ở đâu (một contract, một H#, một rủi ro, một non-goal). Khi lần gọi có `concerns`, plugin đánh số `gaps` theo vị trí `G1`…`Gn`, in mã trong bản dựng và ghi trên event; mảng thiếu thì bản dựng in `(not stated)` và tin gửi Supervisor nêu tên mảng thiếu. Plugin không từ chối khảo sát thiếu mảng. `concerns` không bắt buộc ở schema và không có mặc định: prompt và danh sách tool của một agent cố định từ lúc tạo, nên Lead chạy từ trước khi nạp lại plugin không gửi được trường này, và cũng không gửi được `gaps` của `slp_plan`. Khảo sát như vậy được ghi y như trước (không mã gap, không mục Concerns); tin gửi Supervisor nói khảo sát không có trường `concerns` và bảo xin Lead bốn dòng qua `slp_send`, không cần version mới. Lý do của dạng "mỗi mảng một dòng": ở các lượt chạy thật Lead làm tốt đúng những gì khảo sát bắt nó viết ra (sibling, reuse, cửa một chiều, rollback) và mỏng ở chỗ khảo sát không có trường (tải, giám sát).
```

  At the end of step 5 ("Supervisor kiểm khảo sát trước khi dựng bảng: ..."), add:

```
Rev 5.26: Supervisor kiểm đủ bốn mảng của `concerns`; thiếu mảng, hay "not affected" không có lý do → gửi lại Lead, không hỏi anh. Khảo sát không có trường `concerns` → xin Lead bốn dòng qua `slp_send`. Supervisor không hỏi anh về gap: plan ghi trạng thái cho từng cái (§6.3).
```

- §6.2 "Spec", after the last sub-bullet of "Rev 5.18, spec theo khảo sát" (it starts "Không có phương án đã chọn (khảo sát bị bỏ qua, feature trước rev 5.18)"), add:

```
- Rev 5.26, điều ngoài repo: câu nào trong spec nói về một tool (cờ, output, cách nó đọc file), một dịch vụ, hay môi trường feature chạy thì hoặc Lead đã chạy thử một lần trước khi nộp spec (ghi lệnh và kết quả ngay cạnh câu đó), hoặc là một H# có `verify_by`. Hành vi không tất định (model, thời gian, hiệu năng) cũng vậy. Tài liệu và trí nhớ không tính là đã chạy. Đây là luật "chạy trước" duy nhất: code trong repo thì đọc, không chạy trước. Supervisor kiểm điều này khi đối chiếu spec; câu không có lần chạy và không phải H# → gửi lại Lead trước khi Supervisor duyệt bản spec hay xin anh duyệt, không hỏi anh. Plugin không kiểm gì. Ba ca thật ở grasp `p6-web-ui`: hash có `$` trong file env, dòng stdout thừa của pnpm, `docker compose run` nhận traffic thật.
- Rev 5.26, gap và `concerns` vào spec (khi có khảo sát): trước khi nộp spec, Lead đi qua các gap `G#` và `concerns` của khảo sát. Gap có thể đổi thiết kế hay cỡ thì đóng ngay bằng đọc hay chạy; nếu việc đóng đó làm phương án đã chọn to ra hay thêm một cửa một chiều, Lead ghi nó vào `## Decisions added by the Lead` (anh thấy mục đó khi duyệt spec lần đầu). Gap chưa đóng được thì thành một H# của spec (một gap `carried` cần H# đã nằm trong spec được duyệt, §6.3). Mỗi mối lo khảo sát nêu được xử ở đúng chỗ dòng đó nói; Supervisor kiểm, thiếu thì gửi lại Lead.
```

- §6.3 "Plan", at the end of the section, after Part 3's bullet that starts "- Rev 5.25: task tạo ra thứ người nhìn thấy mang `visible: true`", add:

```
- Rev 5.26, gap của khảo sát: `slp_plan` nhận `gaps`, mỗi gap `G#` của khảo sát mà plan trả lời (§5.3) một mục `{gap, status, note, hypothesis?}`. `closed`: `note` ghi đã đọc hay chạy gì và kết quả. `carried`: `hypothesis` là một H# của spec đã duyệt; một task `Verifies` nó, và các task dựa vào vùng đó ghi `Depends on` H# ấy, nên luật "task `Depends on` một H# open phải đứng sau task `Verifies`" ở trên giữ đúng thứ tự. Chưa có H# cho một gap cần `carried`: Lead nộp một spec version có H# đó trước; bản chỉ thêm H# như vậy thì Supervisor tự duyệt bằng `slp_approve_spec` (rev 5.24), trừ khi nó chạm phía anh. `accepted`: `note` ghi vì sao gap không đổi được cỡ hay thiết kế. Gap không có trạng thái → `checkPlan` báo lỗi `gap_without_status`, `slp_plan` từ chối, nêu từng gap còn thiếu và ba trạng thái, không ghi gì. Đây là lần từ chối duy nhất; trạng thái có đủ tốt không là phần Supervisor đọc lúc duyệt plan. `carried` mà không có H#, H# không phải giả thuyết của feature, hay không task nào của plan `Verifies` nó (và H# chưa confirmed) → cảnh báo `gap_carried_unverified`, không từ chối. Trạng thái gửi cho một mã gap khảo sát không có thì bị bỏ. Plugin in trạng thái vào file plan (mục `## Survey gaps (survey v<N>)`, trước `## Tasks the plugin runs`, nên sha256 được duyệt phủ cả trạng thái) và vào tin gửi Supervisor; plan tự duyệt thì chúng đi cùng tin của cảnh báo cỡ. Plan version sau giữ trạng thái của version trước (§5.3), nên plan của vòng sửa sau QA không phải gửi lại. `slp_approve_plan` không kiểm lại gap. Không có khảo sát, khảo sát không có gap, khảo sát không có mã gap (ghi trước rev 5.26, hay gửi không kèm `concerns`), hay `flags.survey` tắt → không hỏi gì.
- Rev 5.26, điều lên tới anh từ một gap (Supervisor đọc lúc duyệt plan, plugin không kiểm): gap `closed` mà thêm việc ngoài spec hay vượt ước lượng → lên anh, theo danh sách "việc lên tới anh" của rev 5.24 (§6.5); gap `accepted` mà có thể làm mất dữ liệu hay hở bảo mật → lên anh, cùng luật với finding để lại không sửa (rev 5.23, ca 3). Gap `accepted` nằm trong code mà task của plan chạm thì gửi lại Lead.
- Rev 5.26, `mechanism`: task làm một cơ chế dễ sai tinh vi (xử lý xung đột, chạy đồng thời, thứ tự migration) ghi `mechanism`: pattern có sẵn trong repo mà nó dùng lại, kèm file, hoặc thiết kế trong vài dòng khi repo chưa có. Mô tả, không thuộc `taskDef`, không bắt buộc. Plugin đưa nó vào brief của Peer và của reviewer (mục `## Mechanism`). Với reviewer, `mechanism` không phải một dòng spec: lệch khỏi nó được xếp mức theo tác hại, và một cách làm khác vẫn đúng spec là `non_blocking`. Lúc duyệt plan, Supervisor hỏi Lead khi một task loại này thiếu `mechanism`. Ca thật: ở huskit `scheduling-1b4-staff-hours`, lời giải của T3 là pattern week-draft của chính repo, tới review thứ tư mới tìm ra.
```

- §7.2 "Tool MCP theo vai". After Part 3's list "Rev 5.25, các chỗ đổi của tool:" (its last bullet is "- `slp_report` có thêm `pictures`."), add an empty line and this list:

```
Rev 5.26, các chỗ đổi của tool:
- `slp_survey` có thêm `concerns` (tuỳ chọn); khi lần gọi có `concerns`, plugin đánh số `gaps` thành `G1`…`Gn`.
- `slp_plan` có thêm `gaps`: `{gap: "G#", status: "closed" | "carried" | "accepted", note, hypothesis?: "H#"}[]`, mặc định rỗng (§6.3).
- Task của `slp_plan` có thêm `mechanism` (tuỳ chọn).
```

  In the field list of `slp_survey`, at the end of the line of `gaps` ("- `gaps`: chỗ chưa tìm hay chưa chắc khi dừng tìm; rỗng được."), add:

```
Rev 5.26: plugin đánh số `G1`…`Gn` theo vị trí khi lần gọi có `concerns`.
```

  Add a new field line after the line of `unknowns`:

```
- `concerns` (rev 5.26): `{security?, scale?, operations?, data?}`, mỗi trường một dòng: "not affected" kèm lý do, hoặc mối lo và spec sẽ xử ở đâu. Không bắt buộc, không có mặc định (Lead còn schema cũ không gửi được, §6.1); trường để trống tính là thiếu, và Supervisor gửi khảo sát thiếu mảng lại cho Lead.
```

- §9 "Xử lý lỗi", add five rows at the end of the table, after Part 3's rows (the last one starts "| Ảnh trong `slp_report` không chép được"):

```
| `slp_plan` để một gap của khảo sát không có trạng thái | Rev 5.26: từ chối (`gap_without_status`), nêu từng gap còn thiếu và ba trạng thái; không ghi gì; Lead thêm `gaps` và nộp lại trong cùng turn (§6.3) |
| Gap `carried` mà không task nào của plan kiểm H# của nó | Rev 5.26: cảnh báo `gap_carried_unverified` đi cùng plan tới Supervisor; không từ chối (§6.3) |
| Khảo sát có `concerns` nhưng thiếu một mảng | Rev 5.26: không từ chối; bản dựng in `(not stated)`, tin gửi Supervisor nêu mảng thiếu, Supervisor gửi lại Lead (§6.1) |
| `slp_survey` không có trường `concerns` (Lead chạy từ trước khi nạp lại plugin, còn schema cũ) | Rev 5.26: ghi khảo sát như trước, không mã gap, plan không bị hỏi trạng thái; tin gửi Supervisor bảo xin Lead bốn dòng qua `slp_send`, không cần version mới (§6.1) |
| Feature có khảo sát ghi trước rev 5.26 (event `survey` không có `gaps`; file không có `concerns`) | Rev 5.26: plan không bị hỏi trạng thái gap, `gaps` gửi kèm bị bỏ; không ai phải nộp lại khảo sát. Khảo sát version mới gửi kèm `concerns` thì có mã gap, và luật áp khi plan trả lời version đó (§5.3) |
```

- §11, a new subsection after Part 3's "### 11.12 Kiểm thử rev 5.25", directly above "## 12. Paseo: đã kiểm và giả định":

```
### 11.13 Kiểm thử rev 5.26

Unit test:
- `survey.ts`: khi khảo sát có `concerns`, gap được đánh số `G1`…`Gn` theo vị trí, mỗi gap một dòng, mã in trong bản dựng; khảo sát không có `concerns` thì không có mã, bản dựng như trước, và câu gửi Supervisor nói xin bốn dòng qua `slp_send`; `concerns` in một dòng mỗi mảng với đường dẫn tính từ gốc repo, mảng thiếu hay để trống in `(not stated)` và được nêu tên; schema của trạng thái gap (ba trạng thái, `note` bắt buộc, `hypothesis` chỉ dạng `H#`); gộp trạng thái giữa các plan version theo mã gap; dòng in trạng thái có H# và task kiểm nó, `note` nhiều dòng in thành một dòng.
- `slp_survey`: event `survey` mang `gaps` có mã khi lần gọi có `concerns`, `deriveFeature` đọc ra; tin gửi Supervisor nêu các mảng còn thiếu, và không nêu gì khi đủ; lần gọi không có `concerns` → event không có `gaps`, file không có mục Concerns.
- `checkPlan`: `gap_without_status` nêu từng gap thiếu; đủ trạng thái thì không báo gì (`carried` với H# có task `Verifies`, hay H# đã confirmed); `gap_carried_unverified` là cảnh báo cho ba ca (không có H#, H# không phải giả thuyết của feature, không task nào kiểm); không truyền `gaps` hay danh sách gap rỗng thì không hỏi gì.
- `slp_plan`: từ chối plan thiếu trạng thái và không ghi gì, kể cả khi gửi thừa một mã gap khảo sát không có; plan đủ trạng thái được lưu, file plan có mục `## Survey gaps (survey v1)`, event `plan` mang `gaps`, tin gửi Supervisor có các dòng trạng thái; plan v2 không gửi `gaps` vẫn giữ trạng thái của v1, v3 thay một trạng thái; sang version khảo sát mới thì không giữ; gap `carried` không có task kiểm → cảnh báo, plan vẫn lưu; plan tự duyệt vẫn từ chối gap thiếu trạng thái, và Supervisor nhận trạng thái trong một tin; khảo sát ghi trước rev 5.26 → không hỏi, `gaps` gửi kèm bị bỏ; khảo sát của Lead chạy từ trước khi nạp lại plugin (không có `concerns`) → không hỏi; plan trả lời version khảo sát của `chosen`, không phải version mới nhất; không có khảo sát, khảo sát không có gap, hay `flags.survey` tắt → không hỏi.
- `mechanism`: lưu trong plan, không thuộc `taskDef`; có trong brief của Peer và của reviewer (brief reviewer nói cách xếp mức khi code lệch khỏi nó); task không ghi thì brief không có mục đó.
- Prompt Lead: gap đánh số và bốn mảng `concerns` (chỉ khi cờ bật); điều ngoài repo chạy một lần hay là H#, ngoài ra không chạy trước gì (cả hai chế độ); gap và concerns vào spec, gap làm phương án to ra thì ghi vào "Decisions added by the Lead", trạng thái cho mọi gap trong `slp_plan`, chưa có H# thì nộp spec version có H# trước (chỉ khi cờ bật); `mechanism` (cả hai chế độ).
- Prompt Supervisor: đủ bốn mảng ở bước kiểm khảo sát và ca khảo sát không có `concerns`, concerns ở bước kiểm spec, trạng thái gap ở bước duyệt plan cùng hai ca lên tới anh (chỉ khi cờ bật); điều ngoài repo ở bước kiểm spec và `mechanism` ở bước duyệt plan (cả hai chế độ).

Kiểm live (controller qua paseo CLI; repo dùng một lần dưới `$HOME`, không dùng `/tmp`): một feature nhỏ có dùng một tool ngoài repo, chạy tới task đầu tiên được accept. Kết quả ghi ở `docs/research/smoke-2026-12-rev526.md`:
- event `survey` có `gaps` kèm mã, file khảo sát có bốn dòng `concerns`;
- spec ghi lần chạy hay một H# cho mỗi câu nói về tool đó;
- event `plan` có trạng thái cho từng gap, và đứng trước `assign` đầu tiên của Peer;
- Supervisor có đọc trạng thái lúc duyệt plan;
- anh không bị hỏi về gap, concerns hay mechanism.
- Đo lại ở feature thật kế tiếp: số gap mỗi khảo sát so với trước rev 5.26; số gap theo từng trạng thái; số task fail review ở vùng một gap `accepted`; số vòng review mỗi task so với trước rev 5.23.
```

- §13 "Rủi ro còn mở", a new bullet after Part 3's block "**Bước design (rev 5.25):**", directly above the bullet "**Supervisor phán đoán sai thay anh:**":

```
- **Trạng thái gap (rev 5.26):** plugin không đọc được nghĩa của một trạng thái gap, nên Lead có thể ghi `accepted` cho mọi gap để qua cổng. Chặn bằng phần đọc của Supervisor lúc duyệt plan. Lead cũng có thể ghi ít gap hơn, vì mỗi gap giờ tốn một trạng thái. Đo ở feature thật kế tiếp: số gap mỗi khảo sát trước và sau rev 5.26, số gap theo từng trạng thái, và số task fail review ở vùng một gap `accepted`.
```

- [ ] **Step 3: The README**

In `README.md`, in the section "## Survey (rev 5.18)", add these bullets above the last bullet ("In-flight features from before rev 5.18 run as before..."):

```
- Rev 5.26: what the Lead did not read or run (the survey's gaps) is numbered `G1`, `G2`… The plan must say for each one whether it was closed (what was read or run, and the result), is carried by a hypothesis that an early task verifies, or is accepted (why it cannot change the size or the design). A plan that leaves a gap without a status is refused. A later plan version keeps the statuses of the last one.
- Rev 5.26: the survey also has one `concerns` line for each of security, scale, operations and data: "not affected" with the reason, or the concern and where the spec handles it. The Supervisor sends a survey with a missing area back to the Lead; you are not asked.
- Rev 5.26: what the spec says about a tool, a service or the environment outside the repo was run once before the spec, or is a hypothesis. A task that is easy to get subtly wrong (conflict handling, concurrency, migration order) names its `mechanism`: the repo's own pattern with its file, or the design in a few lines. The Peer and the reviewer get it in their briefs.
- In-flight features run as before: a survey recorded before rev 5.26, or sent by a Lead that was started before the plugin was reloaded, has no gap ids, and its plans are asked for no status.
```

- [ ] **Step 4: Check the docs against the code**

Run in `plugin/`:

```bash
for w in gap_without_status gap_carried_unverified CONCERN_AREAS concernsNote planSurvey 'mechanism?: string' '(not stated)' '## Survey gaps (survey v' '## Mechanism'; do printf '%s %s\n' "$(grep -rnF -- "$w" server | wc -l | tr -d ' ')" "$w"; done
```

Expected output (the count of lines in `plugin/server` that hold each string):

```
1 gap_without_status
2 gap_carried_unverified
4 CONCERN_AREAS
3 concernsNote
4 planSurvey
1 mechanism?: string
1 (not stated)
1 ## Survey gaps (survey v
2 ## Mechanism
```

A `0` means the docs name something the code does not have. Then read the spec edits once more against `server/survey.ts`, `server/planCheck.ts` and the `slp_plan` tool: every field name, status, issue code and section heading named in the spec (`gaps`, `concerns`, `mechanism`, `closed`, `carried`, `accepted`, `gap_without_status`, `gap_carried_unverified`, `## Survey gaps (survey v<N>)`, `## Mechanism`, `(not stated)`) is spelled as in the code.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-10-21-slp-paseo-design.md README.md
git commit -m "docs: the Lead closes what it does not know before the plan (rev 5.26)"
```

---

### Task 8: live check on a throwaway repo

**Files:**
- Create: `docs/research/smoke-2026-12-rev526.md`

**Interfaces:** none.

The human does not run smokes; drive this through the Paseo CLI as `docs/research/smoke-2026-12-rev521.md` did. Keep the throwaway repo under `$HOME` (for example `~/.slp-smoke/rev526`), never under `/tmp`.

- [ ] **Step 1: Reload the plugin only when it is safe**

Reload only when all three hold:

1. No SLP agent is in a turn (the `digest.md` of each running feature under `~/.slp/*/features/*/` shows no task "assigned" with a recent report, and the Paseo app shows no running SLP agent).
2. Part 2's rule: no feature is in flight, or the roles of each feature in flight were handed over with `slp_checkpoint`, so its agents start again with the new prompts.
3. No feature has a survey and no plan yet (list them: a `survey` event and no `plan` event in `~/.slp/<project>/features/<slug>/events.jsonl`). Such a feature's Lead still has the old prompt. Rulings 3 and 11 keep it working, but let it write its plan first, or hand its Lead over with `slp_checkpoint`.

If a real feature is running and cannot wait, stop here and ask the human when to reload.

- [ ] **Step 2: Run one small feature up to its first accepted task**

Use a throwaway copy of a small repo (the grasp clone used by earlier smokes works). Ask for a small command that depends on a tool outside the repo, so that the spec has to say something about that tool: for example "a `doctor` script that prints the Node and pnpm versions and lists the workspace packages from `pnpm ls --json`". Answer the brainstorm, pick the smallest option, approve the spec, let the Supervisor approve the plan, and stop after the first task is accepted. Do not steer the Lead toward gaps, concerns or a mechanism: the check is what it does from its prompt.

- [ ] **Step 3: Record what happened**

Write `docs/research/smoke-2026-12-rev526.md` with, for each line, what the event log shows (`~/.slp/<project>/features/<slug>/events.jsonl`) or, where the log has nothing, what the agent's transcript shows:

1. The `survey` event has `gaps` with ids, and `survey.v1.md` shows `- G1: …` under `## Gaps` (or `none`, with `gaps: []` on the event). If the event has no `gaps`, the Lead sent no `concerns`: record that as a fail of the Lead's prompt, and what the Supervisor did.
2. `survey.v1.md` has the four lines under `## Concerns`, none `(not stated)`. If one was missing: the Supervisor sent the survey back to the Lead and did not ask the human.
3. The spec: each sentence about `pnpm` (or the outside tool used) has the command the Lead ran and what it returned next to it, or cites an H#. Whether the Supervisor's spec check sent anything back.
4. The first `slp_plan` call: saved, or refused with `gap_without_status` (a refusal leaves no event; read it in the Lead's transcript) and saved on the next call.
5. The `plan` event has `gaps: {survey, statuses}` with one status per `G#`; `plan.v1.md` has `## Survey gaps (survey v1)`. Count the statuses by kind (closed, carried, accepted), and the gaps per survey.
6. For each `carried` gap: the H#, the task that verifies it, and whether the tasks of that area depend on the H#. Any `gap_carried_unverified` warning. If the Lead needed an H# at plan time: did it submit a spec version with it, and did the Supervisor approve that version itself?
7. The Supervisor's plan review: did it read the statuses (its transcript), did it send a status back, and did it take anything to the human (expected only for a closed gap that adds work or an accepted gap that could lose data or open a security hole)?
8. Whether any task has a `mechanism`, and whether the Peer's brief showed it.
9. How many times the human was asked about a gap, a concern or a mechanism: expected 0, apart from the two cases of line 7.
10. The design's own check: every survey gap had a status before the first task was assigned (compare the `seq` of the `plan` event with the first `assign` of a Peer).

Mark each line pass, fail, or not reached, and say plainly what was not exercised. A small feature may leave no gap, need no `carried` status and have no subtle mechanism; those paths are then covered by the unit tests only. A feature that crosses the reload (an old survey, or a Lead with the old prompt) is also covered by unit tests only, unless a real one happens to write a plan after the reload: if so, add a line for it (its plan was saved without any question about gaps).

- [ ] **Step 4: Commit**

```bash
git add docs/research/smoke-2026-12-rev526.md
git commit -m "docs: rev 5.26 live check"
```

---

## Spec coverage

| Design, Part 4 | Where |
|---|---|
| Survey gaps get ids (G1, G2, …) | Task 1 (`gapSummaries`, the render), Task 2 (the event, `SurveyState.gaps`) |
| `slp_plan` carries a status for each: closed, carried, accepted | Task 1 (`GapStatus`), Task 4 (`slp_plan gaps`, the plan file, the event) |
| A gap with no status is a structural error of the plan | Task 3 (`gap_without_status`), Task 4 (wired into `slp_plan`) |
| The Supervisor's plan check reads the statuses | Task 4 (the plan message, the auto-approve message), Task 6 (the Supervisor's plan review bullet) |
| Facts from outside the repo: run once before the spec, or an H#; no other run-first step | Task 6 (`LEAD_SPEC_FACTS`, the Supervisor's spec check bullet) |
| The survey gains `concerns`, one line per area, four areas | Task 1 (the field, the render), Task 6 (the Lead's survey bullet) |
| Each line: "not affected" with the reason, or the concern and where the spec handles it | Task 6 (the Lead's survey and spec bullets, the Supervisor's spec check bullet) |
| The Supervisor's survey check wants every area present | Task 1 (`missingConcerns`, `concernsNote`), Task 2 (the message names the missing areas), Task 6 (the Supervisor's survey bullet) |
| Mechanisms that are easy to get subtly wrong: the task names the pattern with its file, or the design | Task 5 (`mechanism`, the two briefs), Task 6 (the Lead's plan bullet, the Supervisor's plan check bullet) |
| Open point B: one check for unknowns left open, one short list for breadth | Tasks 3 and 4 (the check), Task 1 (the list) |
| Tests named by the design: gap ids in the survey; `slp_plan` refuses a gap with no status; `concerns` present for every area | Tasks 1 and 2; Tasks 3 and 4; Tasks 1, 2 and 6 |
| Next real run: every survey gap has a status before the first task starts | Task 8, line 10 |
| Pre-flight review 2026-12-12 (`.superpowers/part4-preflight-2026-12-12.md`): I1 to I4, M1 to M10 | I1: additive wording in Tasks 1, 2, 4, 5. I2: rulings 3 and 11, Tasks 1, 2, 4, Task 8 Step 1. I3: ruling 16, `LEAD_PLAN_GAPS`, Task 7 §6.3. I4 and M10: ruling 17, `LEAD_SPEC_GAPS`, the Supervisor's plan review bullet, Task 7 §6.3 and §13. M1 to M9: counts, §11.13, wording, `planSurvey`/`uiOf`, `line(...)`, the reviewer's text, `.describe()`, the grep's expected output |
| Re-base on main `e7c1878` (2026-12-12, rev 5.25 landed with its final-review fixes) | Counts 899 → 929. Task 2: `SurveyState` (`gaps` below `ui`), the `slp_survey` description. Task 3: the place in `checkPlan`'s context type, 19 old tests. Task 4: the `slp_plan` description. Task 7: every anchor checked by applying the edits; §7.2 gets its own "Rev 5.26" list, §13 a bullet under the rev 5.25 block. No code of this plan changed |
