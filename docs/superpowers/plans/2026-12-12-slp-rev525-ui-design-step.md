# SLP rev 5.25: a design step for features with UI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For a feature that shows a person something new, the human sees pictures of 2 to 3 design directions and picks one before the spec exists; for a feature that stays inside existing screens, the human sees a screenshot of the first real screen without being asked anything.

**Architecture:**
- The survey gains two optional fields: `ui` (`none`, `existing`, `new`) and `uiBasis` (its evidence). `store/derive.ts` exposes it as `uiOf(st)`; a survey without `ui` (recorded before this revision, or from a Lead that left it out) reads as `null` ("not stated"). A survey without `ui` is recorded; the Supervisor's message then says to send it back if the request shows a person anything.
- A new module `server/design.ts` holds everything about pictures and the design state that is not a tool: the input schema of `slp_design`, the picture check, the copy into `~/.slp/<project>/features/<slug>/design/`, the lines the Supervisor shows the human, the spec check, QA's design section, and the first-screen helpers.
- A new tool `slp_design` (Lead: a round of directions; Supervisor or Lead with `handed: true`: a design the human handed in) records a new event kind `design`. It refuses only a picture it cannot copy (no such file, not a regular file); a file that does not look like a picture is stored and flagged to the Supervisor. The pick is a field of `slp_brief` (`design: {round, direction}`), exactly like the survey's `chosen`; a human who skips the design step is recorded with `slp_brief design_skipped`, like `survey_skipped`.
- The spec check is text, not a gate: while no spec version is approved, `slp_spec` saves the spec and adds "Design check" lines to the message the Supervisor reads before it asks the human. A later version that changes `## Design` is printed by `changedGates` (`design section changed`), like a changed verify command.
- Plan tasks gain an optional flag `visible`. `checkPlan` warns (`visible_late`) when a visible task runs after tasks it does not need. `slp_report` gains `pictures`; the plugin copies them and sends the first ones of a feature to the Supervisor.
- QA's brief gains the spec's `## Design` section and the chosen direction's pictures.
- Old events are untouched: no `ui`, no `design`, no `visible` means every new check returns "nothing to say".

**Files:**

| File | What changes |
|---|---|
| `plugin/server/survey.ts` | `UI_KINDS`, `UiKind`, `uiNote`; `ui` and `uiBasis` on `SurveyInput`; one line in `renderSurvey` |
| `plugin/server/design.ts` (new) | `DesignInput`, `DesignDirection`, `DesignRound`, `fileProblem`, `pictureFlag`, `designProblem`, `designFlags`, `storeDesign`, `pictureLines`, `renderDesign`, `designCheck`, `designForQa`, `firstScreenTask`, `storeTaskPictures`, `firstScreenNote` |
| `plugin/server/store/events.ts`, `plugin/server/authority.ts` | event kind `design` |
| `plugin/server/store/derive.ts` | `SurveyState.ui`, `uiOf`, `FeatureState.designs/design/designChosen/designSkipped`, `chosenDirection`, `PlanTask.visible` |
| `plugin/server/store/digest.ts` | one `UI:` line |
| `plugin/server/tools/decisions.ts` | `slp_survey` (ui), `slp_design` (new), `slp_brief` (`design`, `design_skipped`), `slp_spec` (Design check, walkthrough), `slp_plan` (`visible`, `accepted`) |
| `plugin/server/decidedAlone.ts` | `changedGates`: `design section changed` |
| `plugin/server/planCheck.ts` | warning `visible_late` |
| `plugin/server/tools/work.ts` | `slp_spawn` (screenshot section), `slp_report` (`pictures`) |
| `plugin/server/tools/qa.ts`, `plugin/server/prompts/qa.ts` | QA's design section and rule |
| `plugin/server/prompts/lead.ts`, `supervisor.ts`, `peerImpl.ts` | the design step in the prompts; `taskBrief` screenshot section |
| `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`, `README.md` | rev 5.25 text |

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types).

**Spec:** `research_notes/rev523-decisions.md`, section "Part 3: a design step for features with UI" (approved by the human on 2026-12-12). The main spec `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` gets its rev 5.25 text in Task 10 of this plan. Parts 1, 2 and 4 of the decisions file have their own plans.

## Global Constraints

- Work in `plugin/`. Run `npm run typecheck` and `npm test` there. The suite is green before you start (838 passed, 1 skipped on `main` at `0636d18`, 2026-12-12: Part 1 and Part 2 (rev 5.24) merged; the count grows if Part 4 lands first). The code and tests of Tasks 1 to 9 were applied to a scratch copy of that commit outside the repo: each task's tests seen failing first, typecheck clean after every task, 892 passed, 1 skipped (54 new tests).
- Exact strings: `ui` is `"none"`, `"existing"` or `"new"`. The tool is `slp_design`. The event kind is `design`. The plan warning code is `visible_late`. The spec section is `## Design`. The `slp_brief` field for a skipped design step is `design_skipped`. The `changedGates` line is `design section changed`.
- Folder layout under `~/.slp/<project>/features/<slug>/design/`: `<round>/<direction>-<n>.<ext>` and `<round>/round.md` for a round; `tasks/<task>-<n>/<i>.<ext>` for a task's screenshots; `work/` is the Lead's scratch folder (the plugin never writes there).
- **No new refusal.** Nothing in this plan makes `slp_survey`, `slp_spec`, `slp_plan`, `slp_spawn`, `slp_accept`, `slp_report`, `slp_qa` or `slp_ship` refuse. The only refusals are input checks of the new inputs, in the call that carries them: `slp_design` with a picture file it cannot copy (no such file, not a regular file), and `slp_brief` with a `design` that names no recorded round or direction (the rule of the survey's `chosen`). Beyond that, the new fields are typed like every other field (`ui` is one of three words, `visible` a boolean); leaving one out is never refused. Do not add others. A report is never refused for its pictures.
- The design round is one question to the human: which direction. No other question is added anywhere.
- **Every edit to a shared file is an addition.** Part 4 edits `survey.ts`, `derive.ts`, `decisions.ts`, `lead.ts` and `supervisor.ts` too, and may land before or after this plan. Find each anchor by its text, not by a line number. When the text around an anchor has changed, keep that text and add this plan's piece at the same place. Never replace a schema, an object literal or a prompt constant as a whole.
- Files, prompts, tool messages and commit messages are in English. The main spec is in Vietnamese; edit it in Vietnamese.
- The plugin loads from the main checkout and real features are running. Do not reload it in Paseo; Task 11 says when.

## Before you start

- This plan is written against `main` at `0636d18`: Part 1 (rev 5.23) and Part 2 (rev 5.24) with their final-review fixes. Start there or later. Part 4 may or may not have landed: no task here depends on its code (its touch points are listed in the shared notes; both parts add after `EXCERPT_CHARS`, to `SurveyInput`/`SurveyState`, before `\n\n${markdown}` in the `slp_survey` message, after `LEAD_SPEC_FROM_SURVEY`, under "## Plan", and above `return issues;`; keep both pieces).
- What Part 2 changed around this plan's anchors: `slp_spec` returns `last === null ? … : …` (two strings; Task 5 adds to both), `changedGates` in `server/decidedAlone.ts` exists (Task 5 adds a line to it), and about nine bullets of the Supervisor's prompt were rewritten and two added (none is an anchor here).
- `git status` must be clean apart from files you know. Every `git add` below names its files; do not use `git add -A`.

## Rulings (where the decisions file leaves it to the plan)

Each ruling gives its reason and what it costs if it is wrong.

1. **How the Supervisor shows pictures: a markdown image with the absolute path, and the plain path on the next line.** Reason: the bundled app of Paseo 0.20.1 renders an image in an assistant message from a local path (`resolveAssistantImageSource` → the daemon's file reader, which serves `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` as images by extension; an absolute path outside the workspace is read with root `/`). This was read in the app bundle, not run. `docs/research/paseo-capabilities-verified.md` (Paseo 0.10.3) says nothing about pictures. The plugin builds the lines, so the Supervisor only copies them. Cost if wrong: the human sees a broken image and opens the path under it by hand. Task 11 checks it on the real app.
2. **A picture is refused only when it cannot be copied; anything else is stored, and what does not look like a picture is flagged.** The path (absolute, `~/…`, or relative to the caller's worktree) must name an existing regular file; nothing is written if one does not. A file whose extension is not PNG, JPEG, GIF or WebP, or whose first bytes do not match its extension (a failed screenshot often leaves an error page or an empty file under a `.png` name), is stored and gets a line in the Supervisor's message ("open it before you show the round") and in the Lead's result. An `http(s)` link is recorded as it is. Reason: no real run gives a reason to refuse a picture by its content (pre-flight review I2); the Supervisor checks the round before the human sees it anyway. The plugin copies the files, so later changes to the source do not matter. There is no size limit and no limit on the number of pictures, for the same reason. Cost if wrong: a broken picture reaches the Supervisor with a flag on it, and the Supervisor sends the round back.
3. **What the Lead may write for a throwaway prototype: nothing in its worktree.** Static HTML, scripts, Playwright and raw screenshots go in `design/work/` of the feature's folder in `~/.slp` (the digest names the design folder), outside every repo. A direction that needs the app's own components runs a copy of the app there: `git archive HEAD | tar -x -C <design folder>/work/app` from the worktree (the move the Lead's prompt already teaches for the baseline), install and run in that copy. Reason: a file left untracked in the Lead's worktree breaks a later `slp_accept` (pre-flight review I3: `mergeNoHooks` runs `git merge` in the Lead's worktree, git refuses when an untracked file sits where the merged commit adds one, and the Lead is then told "merge conflict in: ." with no file), and ship's verify runs in that worktree too. The plugin deletes nothing and refuses nothing; as a safety net, the result of `slp_design` lists what `git status` still shows in the Lead's worktrees and says to remove it before any task is accepted. Cost if wrong: a direction that needs the real app costs one install in the copy.
4. **A survey without `ui` reads as "not stated" (`null`).** No design round is owed, no "Design check" line is printed, the digest prints no `UI:` line. Reason: a running feature must not be sent back for a field its survey could not have. Cost if wrong: a running feature with new screens gets no design round, which is what happens today.
5. **`ui` and `uiBasis` are optional fields of `slp_survey`.** A survey without `ui` is recorded, and the message the Supervisor gets says: the survey states no ui; if the request shows a person anything, send it back for a version with ui. Reason: a required field would be a new refusal with no real-run reason (p6 failed because no design step existed, not because a Lead left out a field), and it would hit a Lead started before the reload, whose tool schema is the old one (pre-flight review I1). Part 4 handles its new survey field the same way. Cost if wrong: a Supervisor that misses the note lets a survey without `ui` through, and the feature runs as today.
6. **Directions are numbered by position (1, 2, 3), rounds by order. The pick is `slp_brief {design: {round, direction}}`,** kept until a brief names another, like `chosen`. A new round does not move the pick.
7. **A design the human hands in is a round with `handed: true` and one direction.** The Supervisor records it with `slp_design` (a Supervisor's call is always recorded as handed in), then picks it the same way. Its files may be of any type, and an `http(s)` link is recorded as it is. Reason: one data shape for "the chosen design", so the spec check, the digest and QA have one path. If the human pasted a picture into the chat and the Supervisor has no file path for it, the Supervisor asks for the file once: the Lead and QA must be able to open it. Cost if wrong: one extra message from the human for a pasted picture.
8. **"The pick becomes a D# with the picture paths."** A premise holds only a title, so the D# names the direction and the round's folder; the paths themselves are in the `design` event and in `round.md`. The plugin does not check that the D# exists (the survey's `chosen` has the same rule).
9. **The spec check is text, and only before the first approval.** `slp_spec` always saves. While no spec version has been approved, when the survey says `new` and no direction is chosen, or `## Design` is missing, the message the Supervisor gets carries a "Design check" line that tells it to send the spec back first; the Lead's result carries the same line. After the human's first approval the design question is settled, and later versions carry no such line (they would otherwise fight rev 5.24's "approve it yourself"). If the human says to skip the design step, the Supervisor records it with `slp_brief design_skipped: "<the human's words>"` and a D# with source "human"; the check, the design sentence of `slp_brief`'s result and the digest's "no design round yet" then stay silent (pre-flight review I4; the same shape as `survey_skipped`). Cost if wrong: a Supervisor ignores the line and the human approves a spec without a design, which is today's behaviour.
9a. **A later spec version that changes `## Design` is printed, never refused.** `changedGates` (rev 5.24 final review F3) gains the line `design section changed` when the section's text, whitespace collapsed, differs from the approved version's; the Supervisor's approval records it and the ship package prints it. The Supervisor's prompt says such a change touches what the human decided and goes to the human, unless they just picked that direction themself (pre-flight review I5).
10. **`## Design` in the spec.** For a chosen direction: the direction and its D#, each screen with the picture it follows, what is fixed (layout, components, type) and what is free, and which E# rows QA checks against which picture. For `existing`: the screen and pattern reused, with its path. QA's brief gets the section and, from the plugin, the chosen direction's picture paths, so QA can open them even when the spec names none.
11. **"Something a person sees" is a plan field:** `visible: true` on a task. It is not part of the task's definition (`taskDef`), so setting it never makes accepted work stale. The order rule is a warning, `visible_late`, never an error.
12. **The first screen.** Only for `ui: "existing"`. The plugin adds a `## Screenshot` section to the brief of the first visible task; the Peer passes the files in `slp_report pictures`; the plugin copies them (only from that task's reports: nobody needs another task's pictures, and the result says they were not copied) and sends the first pictures of the feature to the Supervisor at report time, once. Reason for "at report time": the human should see the screen before review rounds are spent on it. Cost if wrong: the human sees a screen that a later fix changes; the message says the commit is not reviewed yet.
13. **`slp_design` takes one or more directions.** The prompt asks for 2 to 3 in the first round; a later round after "direction 2, but with a darker header" may hold one. The Supervisor sends a weak round back, as it does a weak survey.
14. **No new flag.** The design step in the prompts follows `flags.survey`: without a survey there is no `ui`. The plan-order rule and the `visible` field are always on.
15. **The "which direction" question is not tracked as a wait on the human** (no reminder from the plugin), the same as the survey's "which option" question.

## Review Focus

1. **A feature that was running before the reload.** Its survey has no `ui`, its plan no `visible`, and its Lead's prompt and tool schema do not know `ui` or `slp_design`. Nothing may be refused, sent back or asked. Tests in Task 1 (a survey without `ui` is recorded and reads `null`; the Supervisor gets the note), Task 4 (no `UI:` line) and Task 5 (no Design check).
2. **A screenshot that failed.** An error page saved as `.png`, an empty file, a path that does not exist. A round with a missing file is refused with the name of each file and nothing is written; a round with an error page is stored and the file is flagged to the Supervisor; a Peer's report is recorded and the file is named as not copied. Tests in Task 2, Task 3 and Task 8.
3. **A path with a space or a parenthesis** (a project folder named "My App"). The markdown image line must still be one valid link. Test in Task 2.
4. **The human changes their mind.** A second round after a pick must not move the pick until a brief names the new round, a pick that names a round or direction nobody recorded must leave nothing behind, and a human who says "skip the design step" must not be asked again on every spec version. Tests in Task 4 and Task 5.
5. **The prototype stays in the Lead's worktree.** A leftover file can block a later merge; the Lead must be told what is left, in every repo of the feature. Test in Task 3.

---

### Task 1: the survey states `ui`

**Files:**
- Modify: `plugin/server/survey.ts`
- Modify: `plugin/server/store/derive.ts` (`SurveyState`, the `case "survey"` branch, a new `uiOf`)
- Modify: `plugin/server/tools/decisions.ts` (the `slp_survey` tool)
- Modify: `plugin/test/helpers.ts` (`surveyArgs`)
- Test: `plugin/test/survey.test.ts`, `plugin/test/derive.test.ts`, `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `UI_KINDS: readonly ["none", "existing", "new"]`, `type UiKind`, `uiNote(ui: UiKind | undefined): string` in `server/survey.ts`
  - `SurveyInput` optional fields `ui?: UiKind` and `uiBasis?: string`
  - `SurveyState.ui: UiKind | null`
  - `uiOf(st: FeatureState): UiKind | null` in `server/store/derive.ts`
  - the `survey` event's `data` gains `ui` and `uiBasis` when given

- [ ] **Step 1: Give the shared test survey a `ui`**

In `plugin/test/helpers.ts`, add two keys to the object `surveyArgs` returns, before `...over`:

```ts
  ui: "none",
  uiBasis: "a tool for agents: no person sees a change",
```

Run: `cd plugin && npm test`
Expected: all pass (zod drops keys the schema does not know yet).

- [ ] **Step 2: Write the failing tests**

In `plugin/test/survey.test.ts`, change the import line from `../server/survey` to:

```ts
import { clipExcerpt, optionSummaries, relativize, renderSurvey, SurveyInput, surveyProblem, UI_KINDS, uiNote } from "../server/survey";
```

and add at the end of the file:

```ts
describe("survey ui (rev 5.25)", () => {
  it("takes a survey without ui or uiBasis (a Lead started before the reload), and one of the three values when ui is given", () => {
    const old = surveyArgs();
    delete old.ui; delete old.uiBasis;
    expect(SurveyInput.safeParse(old).success).toBe(true);
    expect(SurveyInput.safeParse(surveyArgs({ ui: "maybe" })).success).toBe(false);
    for (const ui of UI_KINDS) expect(SurveyInput.safeParse(surveyArgs({ ui })).success).toBe(true);
    expect(renderSurvey("cache", parse({ ui: undefined, uiBasis: undefined }), ["/w/lead"])).not.toMatch(/^UI:/m);
  });
  it("prints ui and its basis on one line under the capability, with paths relative to the repo", () => {
    const md = renderSurvey("cache", parse({ ui: "existing", uiBasis: "stays inside the settings list\n## Options\n(/w/lead/src/settings/List.tsx)" }), ["/w/lead"]);
    expect(md).toContain("Capability: read a file from a connector\nUI: existing — stays inside the settings list ## Options (src/settings/List.tsx)\n\n## Searched");
    expect(md.match(/^## Options$/gm)).toHaveLength(1);
    expect(renderSurvey("cache", parse({ ui: "new", uiBasis: undefined }), ["/w/lead"])).toContain("\nUI: new — no basis given\n");
  });
  it("tells the Supervisor what each ui means for its next step, and what to do when the survey states none", () => {
    expect(uiNote("new")).toMatch(/^ UI: the survey says "new"[\s\S]*ask the Lead for a design round[\s\S]*slp_design \{handed: true\}/);
    expect(uiNote("existing")).toMatch(/^ UI: the survey says "existing"[\s\S]*no design round[\s\S]*screenshot/);
    expect(uiNote("none")).toMatch(/^ UI: the survey says "none"/);
    expect(uiNote(undefined)).toMatch(/^ UI: the survey states no ui\. If the request shows a person anything, send it back for a version with ui/);
  });
});
```

In `plugin/test/derive.test.ts`, add `uiOf` to the import from `../server/store/derive`, and add inside `describe("deriveFeature", …)`:

```ts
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
```

In `plugin/test/tools.decisions.test.ts`, add after the `describe("slp_survey (rev 5.18)", …)` block:

```ts
describe("slp_survey ui (rev 5.25)", () => {
  it("records ui on the survey event and tells the Supervisor what it means for the next steps", async () => {
    for (const [ui, re] of [["new", /UI: the survey says "new"[\s\S]*ask the Lead for a design round/], ["existing", /UI: the survey says "existing"[\s\S]*no design round/], ["none", /UI: the survey says "none"/]] as const) {
      const w = world();
      await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
      expect((await w.call(w.lead, "slp_survey", surveyArgs({ ui, uiBasis: "the basis" }))).isError).toBeFalsy();
      expect(w.events().filter((e) => e.kind === "survey").at(-1)!.data).toMatchObject({ ui, uiBasis: "the basis" });
      expect(deriveFeature("cache", w.events()).survey!.ui).toBe(ui);
      expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && re.test(p.text) && p.text.includes(`UI: ${ui} — the basis`))).toBe(true);
    }
  });
  it("records a survey without ui (a Lead started before the reload) and tells the Supervisor to send it back if the request shows a person anything (Review Focus 1)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "# B", premises: [] });
    const args = surveyArgs();
    delete args.ui; delete args.uiBasis;
    const r = await w.call(w.lead, "slp_survey", args);
    expect(r.isError, r.text).toBeFalsy();
    expect(w.events().filter((e) => e.kind === "survey").at(-1)!.data).not.toHaveProperty("ui");
    expect(deriveFeature("cache", w.events()).survey!.ui).toBeNull();
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && /UI: the survey states no ui\. If the request shows a person anything, send it back/.test(p.text))).toBe(true);
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `cd plugin && npx vitest run test/survey.test.ts test/derive.test.ts test/tools.decisions.test.ts -t "rev 5.25"`
Expected: 6 FAIL. `UI_KINDS` is undefined ("is not iterable"), `uiNote` and `uiOf` are not functions, and no `UI:` line is rendered or sent. "records a survey without ui…" fails on its last line only (no note yet).

- [ ] **Step 4: The schema, the render and the note**

In `plugin/server/survey.ts`, add after the `EXCERPT_CHARS` line:

```ts
/** Rev 5.25: what a person sees of the change. "existing": inside screens and patterns the repo has; "new": new screens or a new look. */
export const UI_KINDS = ["none", "existing", "new"] as const;
export type UiKind = (typeof UI_KINDS)[number];
// Optional (pre-flight review I1): a Lead started before the reload has the old schema, and a survey without ui is recorded with a note.
const UI_HELP = 'ui says what a person sees of this change: "none" (nothing a person sees changes), "existing" (the change stays inside screens and patterns the repo has) or "new" (new screens or a new look)';
const UI_BASIS_HELP = 'uiBasis is one line of evidence for ui: for "existing" the screens or patterns the change stays inside, with their paths; for "new" the screens or the look that are new; for "none" why no person sees a change';
```

Add these two fields to the `z.object({ … })` of `SurveyInput` (anywhere in it; after `capability` reads best):

```ts
  ui: z.enum(UI_KINDS, { error: UI_HELP }).optional().describe(UI_HELP),
  uiBasis: z.string().min(1, { error: UI_BASIS_HELP }).optional().describe(UI_BASIS_HELP),
```

In `renderSurvey`, in the array literal that starts `out`, add one element directly after the `` `Capability: ${oneLine(a.capability)}` `` element:

```ts
    ...(a.ui ? [`UI: ${a.ui} — ${a.uiBasis ? line(a.uiBasis) : "no basis given"}`] : []),
```

Add at the end of the file:

```ts
/** Rev 5.25: what the survey's ui means for the Supervisor's next steps; one sentence of the survey message, with a leading space. */
export function uiNote(ui: UiKind | undefined): string {
  if (ui === "new") return ' UI: the survey says "new" (new screens or a new look). Check its basis. Once the human has picked the option, and before the spec, ask the Lead for a design round (slp_send; it answers with slp_design), unless the human hands in a design: record that one with slp_design {handed: true}.';
  if (ui === "existing") return ' UI: the survey says "existing". Check that its basis names the screens or patterns with their paths; there is no design round. The first task that shows something a person sees sends you a screenshot to pass on to the human.';
  if (ui === "none") return ' UI: the survey says "none". If the request names a screen or anything else a person sees, send the survey back.';
  return ' UI: the survey states no ui. If the request shows a person anything, send it back for a version with ui ("none", "existing" or "new") and uiBasis; otherwise go on: no design step is owed.';
}
```

- [ ] **Step 5: The derived state**

In `plugin/server/store/derive.ts`, add an import line under the existing import from `"../survey"`:

```ts
import { UI_KINDS, type UiKind } from "../survey";
```

Add one field to `interface SurveyState`:

```ts
  /** Rev 5.25: what a person sees of the change; null for a survey recorded before rev 5.25. */
  ui: UiKind | null;
```

In `deriveFeature`, in `case "survey":`, add one property to the object literal that builds `s`:

```ts
ui: (UI_KINDS as readonly unknown[]).includes(e.data.ui) ? (e.data.ui as UiKind) : null,
```

Add after the function `surveyPending`:

```ts
/** Rev 5.25: the ui of the survey the human chose from, else of the latest survey; null when no survey states it (recorded before rev 5.25, or skipped). */
export function uiOf(st: FeatureState): UiKind | null {
  return (st.chosen ? st.surveys.get(st.chosen.survey) : st.survey)?.ui ?? null;
}
```

- [ ] **Step 6: The tool**

In `plugin/server/tools/decisions.ts`:

- add `uiNote` to the import from `"../survey"`;
- in the `slp_survey` tool, add `...(a.ui ? { ui: a.ui } : {}), ...(a.uiBasis ? { uiBasis: a.uiBasis } : {}),` to the `data` object of the `survey` event (next to `capability: a.capability`);
- in the message `slp_survey` routes to the Supervisor, put `${uiNote(a.ui)}` directly before the `\n\n${markdown}` that ends the template;
- append to the tool's `description`: ` Rev 5.25: ui ("none", "existing" or "new") says what a person sees of the change, and uiBasis is its evidence in one line. Give both.`

- [ ] **Step 7: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: typecheck prints nothing after the `tsc --noEmit` line; all tests pass, 6 more than before.

- [ ] **Step 8: Commit**

```bash
git add plugin/server/survey.ts plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/test/helpers.ts plugin/test/survey.test.ts plugin/test/derive.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): the survey states what a person sees of the change (rev 5.25)"
```

---

### Task 2: `design.ts`, pictures copied, flagged and rendered

**Files:**
- Create: `plugin/server/design.ts`
- Modify: `plugin/test/helpers.ts` (`PNG_BYTES`, `pictureAt`)
- Test: `plugin/test/design.test.ts`

**Interfaces:**
- Consumes: `expandHome` from `server/config.ts`.
- Produces, all from `server/design.ts`:
  - `DesignInput` (zod): `{ directions: Array<{ name: string; summary: string; pictures: string[] }>; handed: boolean }`
  - `interface DesignDirection { n: number; name: string; summary: string; pictures: string[] }`
  - `interface DesignRound { round: number; dir: string; handed: boolean; directions: DesignDirection[]; seq: number }`
  - `isUrl(s: string): boolean`
  - `fileProblem(path: string): string | null`: why a file cannot be copied (the only refusal)
  - `pictureFlag(path: string): string | null`: why a copyable file may not show as a picture (a flag, never a refusal)
  - `designProblem(a: DesignInput, cwd: string | null): string | null`
  - `designFlags(a: DesignInput, cwd: string | null): string[]`
  - `storeDesign(featureDir: string, a: DesignInput, cwd: string | null): { round: number; dir: string; directions: DesignDirection[] }`
  - `pictureLines(label: string, path: string, i: number, of: number): string[]`
  - `renderDesign(feature: string, r: { round: number; handed: boolean; directions: readonly DesignDirection[] }): string`
- Produces from `test/helpers.ts`: `PNG_BYTES: Buffer`, `pictureAt(dir: string, name: string): string`.

- [ ] **Step 1: The test helper**

Add at the end of `plugin/test/helpers.ts`:

```ts
/** A file that passes the picture check (rev 5.25): the PNG signature and a few bytes. */
export const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
export function pictureAt(dir: string, name: string): string {
  const path = join(dir, name);
  writeFileSync(path, PNG_BYTES);
  return path;
}
```

- [ ] **Step 2: Write the failing tests**

Create `plugin/test/design.test.ts`:

```ts
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DesignInput, designFlags, designProblem, fileProblem, pictureFlag, renderDesign, storeDesign } from "../server/design";
import { pictureAt, PNG_BYTES, tmpDir } from "./helpers";

const input = (over: Record<string, unknown> = {}) => DesignInput.parse({ directions: [{ name: "Calm cards", summary: "Cards on a grey page.", pictures: ["a.png"] }, { name: "Dense table", summary: "One table.", pictures: ["b.png", "c.png"] }], ...over });

describe("design pictures (rev 5.25)", () => {
  it("refuses only a file it cannot copy, and flags one that does not look like a PNG, JPEG, GIF or WebP by its extension and first bytes", () => {
    const dir = tmpDir("slp-design-");
    const png = pictureAt(dir, "a.png");
    writeFileSync(join(dir, "b.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    writeFileSync(join(dir, "c.GIF"), "GIF89a....");
    writeFileSync(join(dir, "d.webp"), Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]));
    symlinkSync(png, join(dir, "link.png"));
    for (const f of ["a.png", "b.jpg", "c.GIF", "d.webp", "link.png"]) {
      expect(fileProblem(join(dir, f)), f).toBeNull();
      expect(pictureFlag(join(dir, f)), f).toBeNull();
    }
    expect(fileProblem(join(dir, "missing.png"))).toBe("no such file");
    expect(fileProblem(dir)).toBe("not a file");
    writeFileSync(join(dir, "page.html"), "<html>");
    expect(fileProblem(join(dir, "page.html"))).toBeNull();
    expect(pictureFlag(join(dir, "page.html"))).toBe("not a picture the chat can show (PNG, JPEG, GIF or WebP)");
    writeFileSync(join(dir, "error.png"), "<html>502 Bad Gateway</html>");
    expect(pictureFlag(join(dir, "error.png"))).toBe("does not look like a PNG (a failed screenshot?)");
    writeFileSync(join(dir, "empty.jpeg"), "");
    expect(pictureFlag(join(dir, "empty.jpeg"))).toBe("does not look like a JPEG (a failed screenshot?)");
  });
  it("names every picture of a round it cannot copy, records a link as it is, and flags without refusing what does not look like a picture", () => {
    const cwd = tmpDir("slp-design-");
    pictureAt(cwd, "a.png"); pictureAt(cwd, "b.png");
    expect(designProblem(input(), cwd)).toBe("1 picture cannot be stored:\n- direction 2: c.png: no such file\nNothing was saved; fix it and call slp_design again in this turn.");
    expect(designProblem(input({ directions: [{ name: "x", summary: "s", pictures: ["https://example.com/mock.png", "nope.png", "gone.png"] }] }), cwd)).toMatch(/^2 pictures cannot be stored:\n- direction 1: nope\.png: no such file\n- direction 1: gone\.png: no such file\n/);
    writeFileSync(join(cwd, "c.png"), "<html>502</html>");
    expect(designProblem(input(), cwd)).toBeNull();
    expect(designFlags(input(), cwd)).toEqual(["- direction 2: c.png: does not look like a PNG (a failed screenshot?)"]);
    expect(designFlags(input({ directions: [{ name: "x", summary: "s", pictures: ["https://example.com/mock", "a.png"] }] }), cwd)).toEqual(["- direction 1: https://example.com/mock: a link, not a picture: the human sees the link only"]);
    expect(designFlags(input({ handed: true, directions: [{ name: "x", summary: "s", pictures: ["c.png"] }] }), cwd)).toEqual([]); // the human's own files are not judged
  });
  it("copies the pictures to design/<round>/ as <direction>-<n>.<ext>, numbers the rounds, and reads a relative path from the caller's worktree", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    for (const f of ["a.png", "b.png", "c.png"]) pictureAt(cwd, f);
    const dir = join(featureDir, "design", "1");
    expect(storeDesign(featureDir, input(), cwd)).toEqual({ round: 1, dir, directions: [
      { n: 1, name: "Calm cards", summary: "Cards on a grey page.", pictures: [join(dir, "1-1.png")] },
      { n: 2, name: "Dense table", summary: "One table.", pictures: [join(dir, "2-1.png"), join(dir, "2-2.png")] },
    ] });
    expect(readFileSync(join(dir, "2-2.png"))).toEqual(PNG_BYTES);
    mkdirSync(join(featureDir, "design", "work")); // the Lead's scratch folder is not a round
    const two = storeDesign(featureDir, input({ directions: [{ name: "one\nline", summary: "a\n\n## b", pictures: [join(cwd, "a.png")] }] }), null);
    expect(two).toMatchObject({ round: 2, directions: [{ name: "one line", summary: "a ## b" }] });
  });
  it("keeps the link of a handed-in design as it is and copies any file", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    writeFileSync(join(cwd, "mock.pdf"), "%PDF-1.7");
    const handed = input({ handed: true, directions: [{ name: "The human's mock", summary: "Sent on 2026-12-12.", pictures: ["https://www.figma.com/file/abc", "mock.pdf"] }] });
    expect(designProblem(handed, cwd)).toBeNull();
    expect(storeDesign(featureDir, handed, cwd).directions[0]!.pictures).toEqual(["https://www.figma.com/file/abc", join(featureDir, "design", "1", "1-2.pdf")]);
  });
  it("renders each picture as a markdown image with its plain path under it, and keeps the link valid for a path with a space (Review Focus 3)", () => {
    const md = renderDesign("cache", { round: 1, handed: false, directions: [
      { n: 1, name: "Calm cards", summary: "Cards on a grey page.", pictures: ["/h/design/1/1-1.png"] },
      { n: 2, name: "Dense [table]", summary: "One table.", pictures: ["/h/my app/design/1/2-1.png"] },
    ] });
    expect(md).toBe([
      "# Design round 1 — cache", "",
      "## 1 — Calm cards", "Cards on a grey page.", "", "![1 — Calm cards (1/1)](/h/design/1/1-1.png)", "/h/design/1/1-1.png", "",
      "## 2 — Dense [table]", "One table.", "", "![2 — Dense table (1/1)](</h/my app/design/1/2-1.png>)", "/h/my app/design/1/2-1.png", "",
    ].join("\n"));
    const handed = renderDesign("cache", { round: 2, handed: true, directions: [{ n: 1, name: "Mock", summary: "s", pictures: ["https://www.figma.com/file/abc", "/h/design/2/1-2.pdf"] }] });
    expect(handed).toBe("# Design round 2 — cache (handed in by the human)\n\n## 1 — Mock\ns\n\nhttps://www.figma.com/file/abc\n\n/h/design/2/1-2.pdf\n");
  });
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `cd plugin && npx vitest run test/design.test.ts`
Expected: FAIL, "Failed to resolve import ../server/design".

- [ ] **Step 4: Write the module**

Create `plugin/server/design.ts`:

```ts
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { z } from "zod";
import { expandHome } from "./config";

/** Rev 5.25: slp_design's input. A round of directions the Lead made before the spec, or (handed) a design the human handed in. */
export const DesignInput = z.object({
  directions: z.array(z.object({
    name: z.string().min(1).describe("Two or three words"),
    summary: z.string().min(1).describe("What the direction is and its trade-off, in a few sentences"),
    pictures: z.array(z.string().min(1)).min(1).describe("Files: absolute paths, or relative to your worktree. PNG, JPEG, GIF or WebP show in the chat; another file or an http(s) link is recorded and, in a round, flagged to the Supervisor"),
  })).min(1),
  handed: z.boolean().default(false).describe("true: the human handed this design in; no round is made"),
});
export type DesignInput = z.infer<typeof DesignInput>;

/** A direction as the design event records it: n by position; pictures are the copies under ~/.slp (or the link of a handed-in design). */
export interface DesignDirection { n: number; name: string; summary: string; pictures: string[] }
/** A design round as its event records it; a design the human handed in is a round with handed: true. */
export interface DesignRound { round: number; dir: string; handed: boolean; directions: DesignDirection[]; seq: number }

/** What the Paseo chat shows as a picture (its file reader goes by these extensions), and the first bytes each format has. */
const IMAGE_TYPES: Record<string, (b: Buffer) => boolean> = {
  ".png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ".jpg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".gif": (b) => b.subarray(0, 4).toString("latin1") === "GIF8",
  ".webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};
export const isUrl = (s: string): boolean => /^https?:\/\//i.test(s);

/** Free text on one line (the rule of survey.ts): a field cannot start a heading of its own in round.md or in a message. */
const oneLine = (s: string): string => s.replace(/\s+/g, (m) => (/[\r\n]/.test(m) ? " " : m)).trim();

function firstBytes(path: string, n = 12): Buffer {
  const fd = openSync(path, "r");
  try { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, 0)); } finally { closeSync(fd); }
}

/** Why `path` cannot be copied, or null. The only reason slp_design refuses a picture (pre-flight review I2). */
export function fileProblem(path: string): string | null {
  if (!existsSync(path)) return "no such file";
  if (!statSync(path).isFile()) return "not a file";
  return null;
}

const FORMAT: Record<string, string> = { ".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".gif": "GIF", ".webp": "WebP" };
/** Why a file that can be copied may not show as a picture, or null: its extension, or first bytes that do not match it. A flag, never a refusal. */
export function pictureFlag(path: string): string | null {
  const ext = extname(path).toLowerCase();
  const check = IMAGE_TYPES[ext];
  if (!check) return "not a picture the chat can show (PNG, JPEG, GIF or WebP)";
  return check(firstBytes(path)) ? null : `does not look like a ${FORMAT[ext]} (a failed screenshot?)`;
}

interface Source { direction: number; given: string; file: string | null } // file null: a link, recorded as it is
/** Every picture of the input with the file it names: `~` expanded, a relative path read from `cwd` (the caller's worktree). */
const sourcesOf = (a: DesignInput, cwd: string | null): Source[] =>
  a.directions.flatMap((d, i) => d.pictures.map((given) => ({ direction: i + 1, given, file: isUrl(given) ? null : resolve(cwd ?? "/", expandHome(given)) })));

const AGAIN = "Nothing was saved; fix it and call slp_design again in this turn.";
/** slp_design's input check, or null: a file it cannot copy. Not a gate: a wrong path must not record a round nobody can look at. */
export function designProblem(a: DesignInput, cwd: string | null): string | null {
  const bad = sourcesOf(a, cwd).flatMap((s) => {
    const why = s.file === null ? null : fileProblem(s.file);
    return why ? [`- direction ${s.direction}: ${s.given}: ${why}`] : [];
  });
  return bad.length ? `${bad.length} picture${bad.length === 1 ? "" : "s"} cannot be stored:\n${bad.join("\n")}\n${AGAIN}` : null;
}

/**
 * Lines about the pictures of a round the Supervisor should open before it shows the round: a link, a file that is not a picture the
 * chat shows, a file whose first bytes do not match its extension. Never a refusal. Empty for a design the human handed in: their own
 * files are not judged. Call after designProblem.
 */
export function designFlags(a: DesignInput, cwd: string | null): string[] {
  if (a.handed) return [];
  return sourcesOf(a, cwd).flatMap((s) => {
    const why = s.file === null ? "a link, not a picture: the human sees the link only" : pictureFlag(s.file);
    return why ? [`- direction ${s.direction}: ${s.given}: ${why}`] : [];
  });
}

/** Copies the pictures to <featureDir>/design/<round>/ as <direction>-<n><ext>. Call designProblem first: this function checks nothing. */
export function storeDesign(featureDir: string, a: DesignInput, cwd: string | null): { round: number; dir: string; directions: DesignDirection[] } {
  const root = join(featureDir, "design");
  let round = 1;
  while (existsSync(join(root, String(round)))) round += 1;
  const dir = join(root, String(round));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sources = sourcesOf(a, cwd);
  const directions = a.directions.map((d, i) => ({
    n: i + 1, name: oneLine(d.name), summary: oneLine(d.summary),
    pictures: sources.filter((s) => s.direction === i + 1).map((s, k) => {
      if (s.file === null) return s.given;
      const dest = join(dir, `${i + 1}-${k + 1}${extname(s.file).toLowerCase()}`);
      copyFileSync(s.file, dest);
      return dest;
    }),
  }));
  return { round, dir, directions };
}

/**
 * A picture as the Supervisor passes it on: a markdown image when the chat can show it (the Paseo chat reads a local path through
 * the daemon), then the plain path or link, for when the image does not show. A path with a space or a parenthesis goes in <…>.
 */
export function pictureLines(label: string, path: string, i: number, of: number): string[] {
  const shown = !isUrl(path) && extname(path).toLowerCase() in IMAGE_TYPES;
  return [...(shown ? [`![${label.replace(/[[\]]/g, "")} (${i}/${of})](${/[\s()<>]/.test(path) ? `<${path}>` : path})`] : []), path];
}

/** round.md, and the lines the Supervisor shows the human: every direction with its summary and pictures. */
export function renderDesign(feature: string, r: { round: number; handed: boolean; directions: readonly DesignDirection[] }): string {
  const out: string[] = [`# Design round ${r.round} — ${feature}${r.handed ? " (handed in by the human)" : ""}`];
  for (const d of r.directions) {
    out.push("", `## ${d.n} — ${d.name}`, d.summary);
    d.pictures.forEach((p, i) => out.push("", ...pictureLines(`${d.n} — ${d.name}`, p, i + 1, d.pictures.length)));
  }
  return `${out.join("\n")}\n`;
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `cd plugin && npx vitest run test/design.test.ts && npm run typecheck`
Expected: 5 tests pass; typecheck prints nothing after the `tsc --noEmit` line.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/design.ts plugin/test/design.test.ts plugin/test/helpers.ts
git commit -m "feat(plugin): design pictures are checked, copied to the feature's folder and rendered (rev 5.25)"
```

---

### Task 3: `slp_design` records a round, or a design the human handed in

**Files:**
- Modify: `plugin/server/store/events.ts` (`EVENT_KINDS`)
- Modify: `plugin/server/authority.ts` (`WRITERS`)
- Modify: `plugin/server/store/derive.ts` (`FeatureState.designs`, `FeatureState.design`, a `case "design"`)
- Modify: `plugin/server/tools/decisions.ts` (two helpers and the new tool)
- Test: `plugin/test/authority.test.ts`, `plugin/test/derive.test.ts`, `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Consumes from Task 2: `DesignInput`, `designProblem`, `designFlags`, `storeDesign`, `renderDesign`, `type DesignDirection`, `type DesignRound`; from the test helpers `pictureAt`.
- Produces:
  - event kind `design`, written by `lead` and `supervisor`, with `data: { round: number; dir: string; handed: boolean; directions: DesignDirection[] }`
  - `FeatureState.designs: Map<number, DesignRound>` and `FeatureState.design: DesignRound | null` (the latest round)
  - tool `slp_design {directions: [{name, summary, pictures}], handed?, feature?}` for the Lead and the Supervisor
  - the file `<round folder>/round.md`

- [ ] **Step 1: Write the failing tests**

In `plugin/test/authority.test.ts`, add `["lead", "design"], ["supervisor", "design"]` to the first list ("may write") and `["peer-impl", "design"]` to the second ("may NOT write").

In `plugin/test/derive.test.ts`, add inside `describe("deriveFeature", …)`:

```ts
  it("keeps every design round and the latest one; a design the human handed in is a round (rev 5.25)", () => {
    const round = (n: number, handed = false) => ev("design", { round: n, dir: `/h/f/design/${n}`, handed, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: [`/h/f/design/${n}/1-1.png`] }] });
    expect(deriveFeature("f", []).design).toBeNull();
    const st = deriveFeature("f", [round(1), round(2, true)]);
    expect([...st.designs.keys()]).toEqual([1, 2]);
    expect(st.design).toMatchObject({ round: 2, handed: true, dir: "/h/f/design/2", directions: [{ n: 1, name: "Calm cards" }] });
    expect(st.designs.get(1)!.handed).toBe(false);
  });
```

In `plugin/test/tools.decisions.test.ts`, add `initRepo` and `pictureAt` to the import from `./helpers`, add the line `import { trustRepo } from "../server/git";`, and add after the `describe("slp_survey ui (rev 5.25)", …)` block:

```ts
describe("slp_design (rev 5.25)", () => {
  const two = (w: ReturnType<typeof world>) => ({ directions: [{ name: "Calm cards", summary: "Cards on a grey page.", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "One table.", pictures: [pictureAt(w.home, "b.png")] }] });
  const designDir = (w: ReturnType<typeof world>, n: number) => join(w.ctx.stores.featureDir("demo", "cache"), "design", String(n));
  it("copies the pictures, records the round, writes round.md, and sends the Supervisor the lines to show with one question", async () => {
    const w = world();
    const r = await w.call(w.lead, "slp_design", two(w));
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Saved design round 1 \(2 directions, 2 pictures\)/);
    const dir = designDir(w, 1);
    expect(existsSync(join(dir, "1-1.png")) && existsSync(join(dir, "2-1.png"))).toBe(true);
    const ev = w.events().find((e) => e.kind === "design")!;
    expect(ev.by_role).toBe("lead");
    expect(ev.data).toMatchObject({ round: 1, dir, handed: false, directions: [{ n: 1, name: "Calm cards", pictures: [join(dir, "1-1.png")] }, { n: 2, name: "Dense table", pictures: [join(dir, "2-1.png")] }] });
    expect(readFileSync(join(dir, "round.md"), "utf8")).toContain(`![1 — Calm cards (1/1)](${join(dir, "1-1.png")})\n${join(dir, "1-1.png")}`);
    const sent = w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("Design round 1 for cache"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/A weak round goes back to the Lead[\s\S]*ask one question: which direction[\s\S]*slp_brief \{design: \{round: 1, direction: <number>\}\}[\s\S]*## 2 — Dense table/);
    expect(deriveFeature("cache", w.events()).design).toMatchObject({ round: 1, handed: false });
    expect((await w.call(w.lead, "slp_design", two(w))).text).toMatch(/^Saved design round 2/);
    expect([...deriveFeature("cache", w.events()).designs.keys()]).toEqual([1, 2]);
  });
  it("writes nothing for a picture file that is missing, and stores but flags one that does not look like a picture (Review Focus 2)", async () => {
    const w = world();
    const before = w.events().length;
    const bad = two(w);
    bad.directions[1]!.pictures = [join(w.home, "nope.png")];
    const r = await w.call(w.lead, "slp_design", bad);
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/1 picture cannot be stored:\n- direction 2: [^\n]*nope\.png: no such file\nNothing was saved/) });
    expect(w.events().length).toBe(before);
    expect(existsSync(join(w.ctx.stores.featureDir("demo", "cache"), "design"))).toBe(false);
    expect(w.ctx.router.pending().some((p) => p.text.includes("Design round"))).toBe(false);
    writeFileSync(join(w.home, "error.png"), "<html>502</html>");
    bad.directions[1]!.pictures = [join(w.home, "error.png")];
    const flagged = await w.call(w.lead, "slp_design", bad);
    expect(flagged.isError, flagged.text).toBeFalsy();
    expect(flagged.text).toMatch(/\nFlagged for the Supervisor:\n- direction 2: [^\n]*error\.png: does not look like a PNG/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && /Open these files before you show the round[^\n]*\n- direction 2: [^\n]*error\.png: does not look like a PNG \(a failed screenshot\?\)/.test(p.text))).toBe(true);
  });
  it("records a design the human handed in, any file or a link, from the Supervisor or the Lead, and asks nobody to choose", async () => {
    const w = world();
    writeFileSync(join(w.home, "mock.pdf"), "%PDF-1.7");
    const r = await w.call(w.sup, "slp_design", { directions: [{ name: "The human's mock", summary: "Sent in the chat on 2026-12-12.", pictures: [join(w.home, "mock.pdf"), "https://www.figma.com/file/abc"] }] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Recorded the design the human handed in as round 1[\s\S]*slp_brief \{design: \{round: 1, direction: 1\}\}[\s\S]*No design round is needed\.$/);
    expect(w.events().find((e) => e.kind === "design")!.data).toMatchObject({ handed: true, directions: [{ n: 1, pictures: [join(designDir(w, 1), "1-1.pdf"), "https://www.figma.com/file/abc"] }] });
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("which direction"))).toBe(false);
    expect(w.ctx.router.pending().some((p) => p.to.role === "lead" && /The human handed in a design: round 1[\s\S]*Make no design round/.test(p.text))).toBe(true);
    const fromLead = await w.call(w.lead, "slp_design", { handed: true, directions: [{ name: "Mock v2", summary: "s", pictures: [pictureAt(w.home, "m.png")] }] });
    expect(fromLead.text).toMatch(/^Recorded the design the human handed in as round 2[\s\S]*The Supervisor records it as the chosen design/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && /The Lead recorded a design the human handed in as round 2[\s\S]*slp_brief \{design: \{round: 2, direction: 1\}\}/.test(p.text))).toBe(true);
  });
  it("tells the Lead what its prototype left in its worktrees, reads a relative picture from its worktree, and refuses a halted feature (Review Focus 5)", async () => {
    const w = world();
    const wt = initRepo(); const wt2 = initRepo();
    trustRepo(wt); trustRepo(wt2); // the plugin's git helper reads only repos SLP registered; a real Lead's worktrees belong to them
    writeFileSync(join(wt, "proto.html"), "<html>"); pictureAt(wt, "shot.png"); writeFileSync(join(wt2, "proto.css"), "a{}");
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "repo_join", by_role: "plugin", by_agent: null, data: { repo: "desktop", path: "/repos/desktop", worktree: wt2, branch: "feat/cache", baseBranch: "main" } });
    const lead2 = bound(w.ctx, { role: "lead", project: "demo", feature: "cache", task: null, worktree: wt, reviewCommit: null, parentAgentId: "sup-1" }, "lead-2");
    const r = await w.call(lead2, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: ["shot.png"] }] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/Your worktree still holds what git does not know or sees changed: proto\.html, shot\.png, desktop:proto\.css\. Remove these before any task is accepted: a leftover file can block a merge/);
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "q" } });
    expect(await w.call(w.lead, "slp_design", two(w))).toMatchObject({ isError: true, text: "feature cache is halted: the human changed the goal; start a new feature" });
  });
  it("is a tool of the Lead and the Supervisor only, and design is an event kind", async () => {
    const w = world();
    expect((await w.call(w.peer, "slp_design", two(w))).text).toBe("not available to peer-impl");
    expect(EVENT_KINDS).toContain("design");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/authority.test.ts test/derive.test.ts test/tools.decisions.test.ts -t "design"`
Expected: FAIL. The authority rows throw (`WRITERS[kind]` is undefined for `design`), `deriveFeature(...).design` is undefined, and every `slp_design` call throws because the tool does not exist (`tools.find(...)` is undefined).

- [ ] **Step 3: The event kind**

In `plugin/server/store/events.ts`, add `"design"` to `EVENT_KINDS` (after `"survey"`).

In `plugin/server/authority.ts`, add to `WRITERS`:

```ts
  design: ["lead", "supervisor"], // rev 5.25: the Lead's design round; the Supervisor only for a design the human handed in
```

- [ ] **Step 4: The derived state**

In `plugin/server/store/derive.ts`:

Add an import:

```ts
import type { DesignDirection, DesignRound } from "../design";
```

Add to `interface FeatureState`:

```ts
  /** Rev 5.25: every design round by its number; a design the human handed in is a round with handed: true. */
  designs: Map<number, DesignRound>;
  /** Rev 5.25: the latest design round, or null. */
  design: DesignRound | null;
```

In `deriveFeature`, add `designs: new Map(), design: null,` to the object literal that initialises `st`, and add a case to the `switch`:

```ts
      case "design": {
        const r: DesignRound = { round: Number(e.data.round), dir: String(e.data.dir), handed: e.data.handed === true, directions: (e.data.directions as DesignDirection[] | undefined) ?? [], seq: e.seq };
        st.designs.set(r.round, r);
        if (!st.design || r.round > st.design.round) st.design = r;
        break;
      }
```

- [ ] **Step 5: The tool**

In `plugin/server/tools/decisions.ts`, add these imports:

```ts
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DesignInput, designFlags, designProblem, renderDesign, storeDesign, type DesignDirection } from "../design";
```

and add `changedFiles` to the existing import from `"../git"`.

Add next to `settleRequest` (module level):

```ts
/** What the Supervisor reads when a design round arrives (rev 5.25): flagged files, the check, the one question, how to record the pick, then the lines to show. */
function designRequest(feature: string, r: { round: number; dir: string; directions: readonly DesignDirection[] }, markdown: string, flags: readonly string[]): string {
  return [
    `Design round ${r.round} for ${feature}: ${r.directions.length} direction${r.directions.length === 1 ? "" : "s"}, stored in ${r.dir} (round.md there holds the lines below).`,
    ...(flags.length ? ["Open these files before you show the round; one that is not a picture of the direction goes back to the Lead:", ...flags] : []),
    "Check it before the human sees it: the directions really differ, and the pictures show the main screens of the chosen option. A weak round goes back to the Lead with slp_send; do not ask the human about it.",
    "Then show the human every picture and ask one question: which direction. Copy the picture lines below as they are (the Paseo chat shows a local picture written as a markdown image; the plain path under it is for when it does not), put each summary in the human's language, and ask nothing else in that message.",
    `When the human picks, record it with slp_brief {design: {round: ${r.round}, direction: <number>}} and, in the same call, a decision D# with source "human" that names the direction and the folder ${r.dir}, quoting the human. If they want a direction changed, ask the Lead for a new round; the pick then names that round.`,
    "",
    markdown,
  ].join("\n");
}

/**
 * What `git status` still shows in the Lead's worktrees after a round (rev 5.25). A safety net: the prompt says to write nothing there,
 * because an untracked file where a merged commit adds one makes the merge in the Lead's worktree fail (pre-flight review I3).
 * A worktree that cannot be read is skipped.
 */
function prototypeLeft(ctx: Ctx, who: Identity, st: FeatureState): string[] {
  const places = [{ label: "", path: who.worktree }, ...[...st.repos.values()].map((j) => ({ label: `${j.repo}:`, path: j.worktree as string | null }))];
  return places.flatMap((p) => {
    if (!p.path || !existsSync(p.path)) return [];
    try { return changedFiles(p.path).map((f) => `${p.label}${f}`); } catch (error) { ctx.log(`could not read ${p.path} after slp_design`, error); return []; }
  });
}
```

Add the tool to the array `decisionTools` returns, directly after the `slp_survey` tool:

```ts
    defineTool({
      name: "slp_design", description: 'Rev 5.25, before the spec of a feature whose survey says ui "new": submit a design round of 2–3 directions, each with a name, a summary and pictures (PNG, JPEG, GIF or WebP files: screenshots of a throwaway prototype or of static HTML, made in the design folder\'s work/ subfolder, never in your worktree; absolute paths). The plugin copies the pictures to the feature\'s design/<round>/ folder and sends them to the Supervisor, who shows the human and asks one question: which direction. handed: true records a design the human handed in instead (one direction; its files may be of any type, or an http(s) link), and no round is made. A Supervisor\'s call is always recorded as handed in.',
      roles: ["lead", "supervisor"],
      input: DesignInput.extend({ feature: SLUG.optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const st = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (st.halted) throw new ToolError(haltedMessage(feature)); // before anything is written
        // A Supervisor makes no directions: what it records is a design the human handed in.
        const input = { directions: a.directions, handed: a.handed || who.role === "supervisor" };
        const problem = designProblem(input, who.worktree);
        if (problem) throw new ToolError(problem); // nothing is written
        const saved = storeDesign(ctx.stores.featureDir(who.project, feature), input, who.worktree);
        const markdown = renderDesign(feature, { ...saved, handed: input.handed });
        writeFileSync(join(saved.dir, "round.md"), markdown, { mode: 0o600 });
        appendAs(ctx, who, feature, { kind: "design", data: { round: saved.round, dir: saved.dir, handed: input.handed, directions: saved.directions } });
        if (input.handed) {
          const record = `slp_brief {design: {round: ${saved.round}, direction: ${saved.directions.length === 1 ? "1" : "<number>"}}} and, in the same call, a decision D# with source "human" that names it and quotes the human`;
          if (who.role === "lead") routeFrom(ctx, who, supervisorAddress(who.project, feature), `The Lead recorded a design the human handed in as round ${saved.round} (${saved.dir}; round.md lists its files). No design round is needed. Record it as the chosen design: ${record}.`);
          else if (ctx.identities.current("lead", who.project, feature)) routeFrom(ctx, who, leadAddress(who.project, feature), `The human handed in a design: round ${saved.round} in ${saved.dir} (round.md lists its files). Make no design round; the spec's "## Design" follows this design.`);
          return `Recorded the design the human handed in as round ${saved.round} (${saved.dir}). ${who.role === "lead" ? "The Supervisor records it as the chosen design." : `Now record it as the chosen design: ${record}.`} No design round is needed.`;
        }
        const flags = designFlags(input, who.worktree); // stored anyway; the Supervisor opens them first (pre-flight review I2)
        routeFrom(ctx, who, supervisorAddress(who.project, feature), designRequest(feature, saved, markdown, flags));
        const pictures = saved.directions.reduce((n, d) => n + d.pictures.length, 0);
        const left = prototypeLeft(ctx, who, st);
        const leftNote = left.length ? ` Your worktree still holds what git does not know or sees changed: ${left.slice(0, 10).join(", ")}${left.length > 10 ? ` and ${left.length - 10} more` : ""}. Remove these before any task is accepted: a leftover file can block a merge into your worktree, and a changed tracked file stops it. Make the next prototype in the design folder's work/ subfolder.` : "";
        const flagNote = flags.length ? `\nFlagged for the Supervisor:\n${flags.join("\n")}` : "";
        return `Saved design round ${saved.round} (${saved.directions.length} direction${saved.directions.length === 1 ? "" : "s"}, ${pictures} picture${pictures === 1 ? "" : "s"}) in ${saved.dir}. The Supervisor shows them to the human and asks which direction; end your turn.${leftNote}${flagNote}`;
      },
    }),
```

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 9 more than before (3 authority rows, 1 derive test, 5 tool tests).

- [ ] **Step 7: Commit**

```bash
git add plugin/server/store/events.ts plugin/server/authority.ts plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/test/authority.test.ts plugin/test/derive.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): slp_design records a design round or a design the human handed in (rev 5.25)"
```

---

### Task 4: the human's pick or skip: `slp_brief {design, design_skipped}`, the derived choice and the digest line

**Files:**
- Modify: `plugin/server/store/derive.ts` (`FeatureState.designChosen`, `FeatureState.designSkipped`, the brief branch, a new `chosenDirection`)
- Modify: `plugin/server/store/digest.ts` (one line)
- Modify: `plugin/server/tools/decisions.ts` (`slp_brief`, two helpers)
- Test: `plugin/test/derive.test.ts`, `plugin/test/digest.test.ts`, `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Consumes from Task 1: `uiOf`. From Task 2: `type DesignDirection`, `type DesignRound`. From Task 3: `FeatureState.designs`, `FeatureState.design`, the tool `slp_design`.
- Produces:
  - `slp_brief` input fields `design?: { round: number; direction: number }` and `design_skipped?: string`; the `brief` event's `data` gains `design` and `design_skipped` (one line)
  - `FeatureState.designChosen: { round: number; direction: number } | null`
  - `FeatureState.designSkipped: string | null` (the reason of the latest brief with `design_skipped`)
  - `chosenDirection(st: FeatureState): (DesignDirection & { round: number; handed: boolean; dir: string }) | null` in `server/store/derive.ts`
  - the digest line `UI: <ui>[; <design state>][; design folder <path>]`

- [ ] **Step 1: Write the failing tests**

In `plugin/test/derive.test.ts`, add `chosenDirection` to the import from `../server/store/derive`, and add inside `describe("deriveFeature", …)`:

```ts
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
```

In `plugin/test/digest.test.ts`, add inside `describe("renderDigest", …)`:

```ts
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
```

In `plugin/test/tools.decisions.test.ts`, add `chosenDirection` to the import from `../server/store/derive`, and add after the `describe("slp_design (rev 5.25)", …)` block:

```ts
describe("slp_brief design (rev 5.25)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  const round = (w: ReturnType<typeof world>) => w.call(w.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "s", pictures: [pictureAt(w.home, "b.png")] }] });
  it("records the pick, keeps it until a brief names another, and refuses a round or a direction nobody recorded before anything is written (Review Focus 4)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } })).text).toMatch(/design: there is no design round 1; design rounds: none yet/);
    await round(w);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 3 } })).text).toMatch(/design: round 1 has no direction 3; design rounds: round 1 \(directions 1, 2\)/);
    expect(w.events().filter((e) => e.kind === "brief")).toHaveLength(1);
    const picked = await w.call(w.sup, "slp_brief", { ...base, premises: [{ kind: "decision", title: "Design: round 1, direction 2 (Dense table)", source: "human" }], design: { round: 1, direction: 2 } });
    expect(picked.isError, picked.text).toBeFalsy();
    expect(picked.text).toMatch(/ Design: round 1, direction 2 \(Dense table\); its pictures are in [^\n]*design\/1\.$/);
    expect(w.events().filter((e) => e.kind === "brief").at(-1)!.data).toMatchObject({ design: { round: 1, direction: 2 } });
    await w.call(w.sup, "slp_brief", { ...base, premises: [{ id: "D1", kind: "decision", title: "Design: round 1, direction 2 (Dense table)", source: "human" }] });
    await round(w);
    const st = deriveFeature("cache", w.events());
    expect(st.designChosen).toEqual({ round: 1, direction: 2 });
    expect(chosenDirection(st)).toMatchObject({ round: 1, n: 2, name: "Dense table", handed: false, pictures: [expect.stringMatching(/design\/1\/2-1\.png$/)] });
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 2, direction: 1 } });
    expect(chosenDirection(deriveFeature("cache", w.events()))).toMatchObject({ round: 2, n: 1 });
  });
  it("tells the Supervisor to ask for the design round once an option of a ui-new survey is chosen, and stops once a direction is", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    expect((await w.call(w.sup, "slp_brief", base)).text).not.toMatch(/Design:/); // no option chosen yet
    const chosen = await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } });
    expect(chosen.text).toMatch(/ Design: the chosen survey says ui "new" and no direction is chosen yet\. Ask the Lead for the design round now[\s\S]*slp_design \{handed: true\}\.$/);
    await round(w);
    expect((await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } })).text).not.toMatch(/Ask the Lead for the design round/);
    const other = world();
    await other.call(other.sup, "slp_brief", base);
    await other.call(other.lead, "slp_survey", surveyArgs({ ui: "existing", uiBasis: "the settings list, src/settings/List.tsx" }));
    expect((await other.call(other.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" } })).text).not.toMatch(/Design:/);
  });
  it("records a design step the human skipped, on one line, and stops asking for the round (Review Focus 4)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    const r = await w.call(w.sup, "slp_brief", { ...base, chosen: { survey: 1, option: "O2" }, design_skipped: "the human: no design\n## round, build it" });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).not.toMatch(/Ask the Lead for the design round/);
    expect(r.text).toMatch(/ Design: skipped \(the human: no design ## round, build it\)\.$/);
    expect(w.events().filter((e) => e.kind === "brief").at(-1)!.data.design_skipped).toBe("the human: no design ## round, build it");
    expect(deriveFeature("cache", w.events()).designSkipped).toBe("the human: no design ## round, build it");
    expect((await w.call(w.sup, "slp_brief", base)).text).not.toMatch(/Ask the Lead for the design round/);
  });
  it("shows the UI line in the digest a rotated agent reads", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui: "new", uiBasis: "a new quiz screen" }));
    await round(w);
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 2 } });
    expect((await w.call(w.lead, "slp_state", {})).text).toMatch(/\nUI: new; chosen round 1 \/ direction 2 \(Dense table\); design folder [^\n]*\/features\/cache\/design\n/);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/derive.test.ts test/digest.test.ts test/tools.decisions.test.ts -t "rev 5.25"`
Expected: the 6 new tests FAIL (`chosenDirection` is not a function; no `UI:` line; `slp_brief` ignores `design` and `design_skipped`, so the refusals and the result sentences are missing). The tests of Tasks 1 and 3 still pass.

- [ ] **Step 3: The derived choice**

In `plugin/server/store/derive.ts`:

Add to `interface FeatureState`:

```ts
  /** Rev 5.25: the direction the human chose: design of the latest brief that has it. */
  designChosen: { round: number; direction: number } | null;
  /** Rev 5.25: why the human skipped the design step (latest brief with design_skipped), like surveySkipped; null when not skipped. */
  designSkipped: string | null;
```

Add `designChosen: null, designSkipped: null,` to the object literal that initialises `st`.

In the `if (e.kind === "brief") { … }` block that reads `request`, `goal`, `survey_skipped` and `chosen`, add:

```ts
          const pick = e.data.design as { round?: unknown; direction?: unknown } | undefined;
          if (pick && Number.isInteger(pick.round) && Number.isInteger(pick.direction)) st.designChosen = { round: Number(pick.round), direction: Number(pick.direction) };
          if (typeof e.data.design_skipped === "string") st.designSkipped = e.data.design_skipped;
```

Add after `uiOf`:

```ts
/** Rev 5.25: the direction the human chose, with its round's folder; null when none is chosen or its round is not in the log. */
export function chosenDirection(st: FeatureState): (DesignDirection & { round: number; handed: boolean; dir: string }) | null {
  if (!st.designChosen) return null;
  const r = st.designs.get(st.designChosen.round);
  const d = r?.directions.find((x) => x.n === st.designChosen!.direction);
  return r && d ? { ...d, round: r.round, handed: r.handed, dir: r.dir } : null;
}
```

- [ ] **Step 4: The digest line**

In `plugin/server/store/digest.ts`, change the first import and add one:

```ts
import { dirname, join } from "node:path";
import { chosenDirection, uiOf, type FeatureState } from "./derive";
```

(the file imports `FeatureState` as a type today; keep any other name that import already has). In `renderDigest`, directly after the two lines that print `Survey:`, add:

```ts
  // Rev 5.25: what a person sees of the change, where the design step stands, and the design folder (its work/ subfolder is the Lead's scratch space).
  const ui = uiOf(st);
  if (ui || st.design) {
    const pick = chosenDirection(st);
    const state = pick ? `chosen round ${pick.round} / direction ${pick.n} (${one(pick.name)})${pick.handed ? ", handed in by the human" : ""}`
      : st.designSkipped !== null ? `design step skipped (${one(st.designSkipped)})`
      : st.design ? `round ${st.design.round} is in, no direction chosen yet`
      : ui === "new" ? "no design round yet" : null;
    const folder = st.design ? dirname(st.design.dir) : ui === "new" && st.survey ? join(dirname(st.survey.path), "design") : null;
    lines.push([`UI: ${ui ?? "not stated"}`, ...(state ? [state] : []), ...(folder ? [`design folder ${folder}`] : [])].join("; "));
  }
```

- [ ] **Step 5: `slp_brief`**

In `plugin/server/tools/decisions.ts`:

- add `chosenDirection` and `uiOf` to the import from `"../store/derive"`, and `type DesignRound` to the import from `"../design"`;
- add next to `chosenProblem`:

```ts
/** Rev 5.25: an input check of slp_brief's design, like chosenProblem; not a gate. */
function designPickProblem(designs: ReadonlyMap<number, DesignRound>, pick: { round: number; direction: number }): string | null {
  const valid = [...designs.values()].map((r) => `round ${r.round} (directions ${r.directions.map((d) => d.n).join(", ")})`).join("; ") || "none yet";
  const r = designs.get(pick.round);
  if (!r) return `design: there is no design round ${pick.round}; design rounds: ${valid}`;
  if (!r.directions.some((d) => d.n === pick.direction)) return `design: round ${pick.round} has no direction ${pick.direction}; design rounds: ${valid}`;
  return null;
}

/** Rev 5.25: the last sentence of slp_brief's result about the design step, with a leading space; "" when nothing is to be said. */
function designNext(st: FeatureState): string {
  const pick = chosenDirection(st);
  if (pick) return ` Design: round ${pick.round}, direction ${pick.n} (${pick.name}); its pictures are in ${pick.dir}.`;
  if (st.designSkipped !== null) return ` Design: skipped (${st.designSkipped}).`;
  if (uiOf(st) === "new" && st.chosen) return ' Design: the chosen survey says ui "new" and no direction is chosen yet. Ask the Lead for the design round now (slp_send: 2–3 directions for the chosen option; it answers with slp_design), unless the human handed in a design: record that one with slp_design {handed: true}.';
  return "";
}
```

- in the `slp_brief` tool:
  - add to its `input` object: `design: z.object({ round: z.number().int().positive(), direction: z.number().int().positive() }).optional(), design_skipped: z.string().min(1).optional(),`
  - directly after the line that checks `a.chosen` with `chosenProblem`, add: `if (a.design) { const problem = designPickProblem(before.designs, a.design); if (problem) throw new ToolError(problem); } // before anything is written`
  - directly after the line that computes `skipped` from `a.survey_skipped`, add: `const designSkip = a.design_skipped?.replace(/\s+/g, (m) => (/[\r\n]/.test(m) ? " " : m)); // one line, like survey_skipped (rev 5.25)`
  - in the `data` of the `brief` event, add: `...(a.design ? { design: a.design } : {}), ...(designSkip ? { design_skipped: designSkip } : {}),`
  - put `${designNext(after)}` at the very end of the template string the tool returns (after `${briefNext(ctx, who.project, after)}`);
  - append to its `description`: ` Rev 5.25: design: {round, direction} records the design direction the human picked, or the design they handed in; design_skipped: "<the human's words>" records that the human skipped the design step.`

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 6 more than before.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/store/derive.ts plugin/server/store/digest.ts plugin/server/tools/decisions.ts plugin/test/derive.test.ts plugin/test/digest.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): slp_brief records the design direction the human picked or their skip, and the digest shows it (rev 5.25)"
```

---

### Task 5: the spec check names a `new` feature without a chosen direction; a changed `## Design` is printed

**Files:**
- Modify: `plugin/server/design.ts` (`designCheck`)
- Modify: `plugin/server/tools/decisions.ts` (`slp_spec`)
- Modify: `plugin/server/decidedAlone.ts` (`changedGates`)
- Test: `plugin/test/design.test.ts`, `plugin/test/tools.decisions.test.ts`, `plugin/test/decidedAlone.test.ts`

**Interfaces:**
- Consumes from Task 1: `uiOf`. From Task 4: `chosenDirection`, `FeatureState.designSkipped`. From `server/specSections.ts`: `sectionOf`. From rev 5.24: `changedGates(st, read)` in `server/decidedAlone.ts`, `FeatureState.approvedSpec`.
- Produces:
  - `designCheck(st: FeatureState, markdown: string): string[]` in `server/design.ts`: the lines the Supervisor's spec check must act on; empty when nothing is wrong or the human skipped the design step. `slp_spec` asks it only while no version is approved, and never refuses because of it.
  - the `changedGates` line `design section changed`.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/design.test.ts`, add to the imports:

```ts
import { designCheck } from "../server/design";
import { deriveFeature } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";
```

and add at the end of the file:

```ts
let seq = 0;
const ev = (kind: SlpEvent["kind"], data: Record<string, unknown> = {}, by_role: SlpEvent["by_role"] = "lead"): SlpEvent =>
  ({ seq: ++seq, ts: "2026-12-12T00:00:00.000Z", feature: "f", kind, id: null, by_role, by_agent: null, refs: [], supersedes: null, data });
const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "/h/f/brief.v1.md", ...data }, "supervisor");
const survey = (ui?: string) => ev("survey", { version: 1, sha256: "s", path: "/h/f/survey.v1.md", options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" }, ...(ui ? { ui } : {}) });
const round = (handed = false) => ev("design", { round: 1, dir: "/h/f/design/1", handed, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: ["/h/f/design/1/1-1.png"] }, { n: 2, name: "Dense table", summary: "s", pictures: ["/h/f/design/1/2-1.png"] }] });
const picked = brief({ design: { round: 1, direction: 2 } });
const SPEC = "# Spec\n## Examples\n| E1 | a | b |\n";
const WITH_DESIGN = `${SPEC}## Design\nDirection 2, Dense table [D4].\n`;

describe("the spec's design check (rev 5.25)", () => {
  const check = (events: SlpEvent[], md: string) => designCheck(deriveFeature("f", events), md);
  it("names a ui-new feature with no chosen direction, and a missing Design section", () => {
    expect(check([brief(), survey("new")], SPEC)).toEqual([
      'the survey says ui "new" and no design direction is chosen: the design round comes first (the Lead\'s slp_design, then the human\'s pick recorded with slp_brief design), or the human hands a design in',
      'the spec has no "## Design" section: the chosen direction and its D#, each screen with the picture it follows, what is fixed (layout, components, type), and the E# rows QA checks against a picture',
    ]);
    expect(check([brief(), survey("new"), round()], WITH_DESIGN)).toHaveLength(1); // a round nobody picked from is not a chosen direction
    expect(check([brief(), survey("new"), round(), picked], SPEC)).toEqual([expect.stringMatching(/^the spec has no "## Design" section/)]);
    expect(check([brief(), survey("new"), round(), picked], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), survey("new"), brief({ design_skipped: "the human: no design round" })], SPEC)).toEqual([]); // the human skipped it (Review Focus 4)
  });
  it("accepts a design the human handed in as the chosen direction, whatever the survey says", () => {
    expect(check([brief(), survey("new"), round(true), picked], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), round(true), picked], SPEC)).toEqual([expect.stringMatching(/^the spec has no "## Design" section/)]);
  });
  it("asks a ui-existing spec only for the section, and says nothing for ui none or a survey from before rev 5.25 (Review Focus 1)", () => {
    expect(check([brief(), survey("existing")], SPEC)).toEqual(['the survey says ui "existing" and the spec has no "## Design" section naming the screen and pattern it reuses, with its path']);
    expect(check([brief(), survey("existing")], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), survey("none")], SPEC)).toEqual([]);
    expect(check([brief(), survey()], SPEC)).toEqual([]);
    expect(check([brief()], SPEC)).toEqual([]);
  });
});
```

In `plugin/test/tools.decisions.test.ts`, add after the `describe("slp_brief design (rev 5.25)", …)` block:

```ts
describe("slp_spec design check (rev 5.25)", () => {
  const base = { feature: "cache", title: "C", markdown: "# B", premises: [] };
  const spec = (design = "") => specArgs(`# Spec\n## Decisions added by the Lead\nNone.${design ? `\n## Design\n${design}` : ""}`);
  const toSup = (w: ReturnType<typeof world>) => w.ctx.router.pending().filter((p) => p.to.role === "supervisor" && p.text.includes("Spec v")).at(-1)!.text;
  async function surveyed(ui: string) {
    const w = world();
    await w.call(w.sup, "slp_brief", base);
    await w.call(w.lead, "slp_survey", surveyArgs({ ui, uiBasis: "the basis" }));
    return w;
  }
  it("saves the spec of a ui-new feature with no chosen direction, and tells the Supervisor to send it back before the human is asked", async () => {
    const w = await surveyed("new");
    const r = await w.call(w.lead, "slp_spec", spec());
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/^Saved spec v1[\s\S]*Design check: the survey says ui "new" and no design direction is chosen[\s\S]*the spec has no "## Design" section[\s\S]*The Supervisor sends this version back instead of having it approved/);
    expect(toSup(w)).toMatch(/Design check \(rev 5\.25\): the survey says ui "new" and no design direction is chosen[\s\S]*Send this spec back to the Lead first \(slp_send\); do not approve it and do not ask the human to approve it/);
    expect(toSup(w)).not.toMatch(/its "## Design" section, after the Examples/);
    expect(deriveFeature("cache", w.events()).spec!.version).toBe(1);
  });
  it("is silent once a direction is chosen and the spec has its Design section, which the walkthrough shows after the Examples", async () => {
    const w = await surveyed("new");
    await w.call(w.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "s", pictures: [pictureAt(w.home, "a.png")] }, { name: "Dense table", summary: "s", pictures: [pictureAt(w.home, "b.png")] }] });
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } });
    expect((await w.call(w.lead, "slp_spec", spec("Direction 1, Calm cards [D1]."))).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
    expect(toSup(w)).toMatch(/QA runs exactly these rows, its "## Design" section, after the Examples, the Lead's added decisions/);
  });
  it("is silent after the human skipped the design step, and on a version after an approved one (Review Focus 4)", async () => {
    const w = await surveyed("new");
    await w.call(w.sup, "slp_brief", { ...base, design_skipped: "the human: no design round, build it" });
    expect((await w.call(w.lead, "slp_spec", spec())).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
    const later = await surveyed("new");
    expect((await later.call(later.lead, "slp_spec", spec())).text).toMatch(/Design check/);
    await later.human(later.sup, "spec ok");
    expect((await later.call(later.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    const v2 = await later.call(later.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect(v2.isError, v2.text).toBeFalsy();
    expect(v2.text).toMatch(/^Saved spec v2/);
    expect(v2.text).not.toMatch(/Design check/);
    expect(toSup(later)).toMatch(/approve it yourself now with slp_approve_spec/);
    expect(toSup(later)).not.toMatch(/Design check/);
  });
  it("skips the round for a design the human handed in", async () => {
    const w = await surveyed("new");
    expect((await w.call(w.sup, "slp_design", { directions: [{ name: "The human's mock", summary: "s", pictures: [pictureAt(w.home, "mock.png")] }] })).isError).toBeFalsy();
    await w.call(w.sup, "slp_brief", { ...base, design: { round: 1, direction: 1 } });
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("which direction"))).toBe(false);
    expect((await w.call(w.lead, "slp_spec", spec("Follows the human's mock [D1]."))).text).not.toMatch(/Design check/);
    expect(toSup(w)).not.toMatch(/Design check/);
  });
  it("asks a ui-existing spec for its Design section, and nothing of a feature whose survey states no ui (Review Focus 1)", async () => {
    const w = await surveyed("existing");
    expect((await w.call(w.lead, "slp_spec", spec())).text).toMatch(/Design check: the survey says ui "existing" and the spec has no "## Design" section/);
    expect((await w.call(w.lead, "slp_spec", spec("Reuses the settings list (src/settings/List.tsx)."))).text).not.toMatch(/Design check/);
    const old = world();
    await old.call(old.sup, "slp_brief", base);
    old.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: "lead-1", data: { version: 1, sha256: "s", path: "/x/survey.v1.md", options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" } } });
    expect((await old.call(old.lead, "slp_spec", spec())).text).not.toMatch(/Design check/);
    expect(toSup(old)).not.toMatch(/Design check/);
  });
});
```

In `plugin/test/decidedAlone.test.ts`, add at the end of the file:

```ts
describe("changedGates: the Design section (rev 5.25)", () => {
  it("prints a Design section that changed, and not a change of whitespace or a spec without the section on both sides", () => {
    const docs = new Map([
      ["v1.md", "# Spec\n## Design\nDirection 2, Dense table [D4].\nFixed: one table.\n## Examples\n"],
      ["v2.md", "# Spec\n## Design\nDirection 2,  Dense table [D4].\n\nFixed: one table.\n## Examples\n"],
      ["v3.md", "# Spec\n## Design\nDirection 1, Calm cards [D5].\n## Examples\n"],
      ["none.md", "# Spec\n## Examples\n"],
    ]);
    const read = (path: string) => docs.get(path) ?? null;
    const v = (version: number, path: string) => ev("spec", { version, sha256: `s${version}`, path, premises: [] }, { by_role: "lead" });
    const gates = (from: string, to: string, r = read) => changedGates(deriveFeature("cache", [v(1, from), humanOk("s1"), v(2, to)]), r);
    expect(gates("v1.md", "v2.md")).toEqual([]);
    expect(gates("v1.md", "v3.md")).toEqual(["design section changed"]);
    expect(gates("none.md", "v1.md")).toEqual(["design section changed"]);
    expect(gates("none.md", "none.md")).toEqual([]);
    expect(gates("v1.md", "v3.md", () => null)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/design.test.ts test/tools.decisions.test.ts test/decidedAlone.test.ts -t "design check|Design section"`
Expected: 8 FAIL: `designCheck` is not a function, `slp_spec` prints no "Design check" (the skip test fails on the version that must carry it) and no walkthrough line for `## Design`, and `changedGates` has no design line. "skips the round for a design the human handed in" passes already.

- [ ] **Step 3: `designCheck`**

In `plugin/server/design.ts`, add these imports:

```ts
import { sectionOf } from "./specSections";
import { chosenDirection, uiOf, type FeatureState } from "./store/derive";
```

and add at the end of the file:

```ts
/**
 * Rev 5.25: what the Supervisor's spec check sends back to the Lead before the human is asked to approve. Lines for slp_spec's message;
 * never a refusal (like the survey's chosen option: an input check of the spec, not a gate). Empty for ui "none", for a survey that
 * states no ui, once the human skipped the design step (slp_brief design_skipped), and when all is in place.
 */
export function designCheck(st: FeatureState, markdown: string): string[] {
  const ui = uiOf(st);
  const pick = chosenDirection(st);
  if (!pick && st.designSkipped !== null) return []; // the human said so: nothing to send back (pre-flight review I4)
  const out: string[] = [];
  if (ui === "new" && !pick) out.push('the survey says ui "new" and no design direction is chosen: the design round comes first (the Lead\'s slp_design, then the human\'s pick recorded with slp_brief design), or the human hands a design in');
  if (sectionOf(markdown, "Design") === null) {
    if (ui === "new" || pick) out.push('the spec has no "## Design" section: the chosen direction and its D#, each screen with the picture it follows, what is fixed (layout, components, type), and the E# rows QA checks against a picture');
    else if (ui === "existing") out.push('the survey says ui "existing" and the spec has no "## Design" section naming the screen and pattern it reuses, with its path');
  }
  return out;
}
```

- [ ] **Step 4: `slp_spec`**

In `plugin/server/tools/decisions.ts`, add `designCheck` to the import from `"../design"`. In the `slp_spec` tool:

- directly after the two lines that compute `examples` and refuse a spec without them, add:

```ts
        // Rev 5.25: lines for the Supervisor's spec check, only while no version is approved: after the human's first approval the
        // design question is settled, and a later version is rev 5.24's to approve (pre-flight review I4). The spec is saved either way.
        const designLines = last === null ? designCheck(before, a.markdown) : [];
        const designNote = designLines.length ? `\nDesign check (rev 5.25): ${designLines.join("; ")}. Send this spec back to the Lead first (slp_send); do not approve it and do not ask the human to approve it. If the human said to skip the design step, record it with slp_brief design_skipped: "<their words>" and a decision D# with source "human"; this check is silent after that.` : "";
        const designResult = designLines.length ? ` Design check: ${designLines.join("; ")}. The Supervisor sends this version back instead of having it approved: fix what is yours in a new version; for a missing direction, wait for the design round.` : "";
        const walkDesign = sectionOf(a.markdown, "Design") !== null ? 'its "## Design" section, after the Examples, ' : "";
```

- put `${designNote}` at the very end of the template string the tool routes to the Supervisor (after the `Base warning` part, directly before the closing backtick);
- in the same message, in the first-version branch (the string after `${last === null`), put `${walkDesign}` directly after `QA runs exactly these rows, ` (so the walkthrough reads "…QA runs exactly these rows, its "## Design" section, after the Examples, the Lead's added decisions, …");
- the tool returns `last === null ? `…` : `…``: put `${designResult}` directly before the closing backtick of the first string (`…Wait for the human's approval before planning.`). The second string needs nothing: `designResult` is always empty there.

- [ ] **Step 5: `changedGates`**

In `plugin/server/decidedAlone.ts`, add `sectionOf` to the import from `"./specSections"`, and add directly before the `return out;` that ends `changedGates`:

```ts
  // Rev 5.25: "## Design" holds the direction the human picked; a later version that changes it is printed like the gates above, never
  // refused (pre-flight review I5). Whitespace does not count. Nothing is said when a spec file cannot be read.
  const oldDoc = read(was.path), newDoc = read(spec.path);
  const design = (doc: string) => (sectionOf(doc, "Design") ?? "").replace(/\s+/g, " ").trim();
  if (oldDoc !== null && newDoc !== null && design(oldDoc) !== design(newDoc)) out.push("design section changed");
```

Extend the comment above `changedGates` with: `Rev 5.25: and the "## Design" section.`

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 9 more than before.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/design.ts plugin/server/tools/decisions.ts plugin/server/decidedAlone.ts plugin/test/design.test.ts plugin/test/tools.decisions.test.ts plugin/test/decidedAlone.test.ts
git commit -m "feat(plugin): the spec message names a feature with new UI and no chosen direction; a changed Design section is printed (rev 5.25)"
```

---

### Task 6: QA checks the Examples against the chosen pictures

**Files:**
- Modify: `plugin/server/design.ts` (`designForQa`)
- Modify: `plugin/server/prompts/qa.ts` (`qaPrompt`, `qaBrief`)
- Modify: `plugin/server/tools/qa.ts` (the `slp_qa` tool)
- Test: `plugin/test/design.test.ts`, `plugin/test/prompts.test.ts`, `plugin/test/tools.qa.test.ts`

**Interfaces:**
- Consumes from Task 4: `chosenDirection`. From Task 5's imports in `design.ts`: `sectionOf`, `FeatureState`.
- Produces:
  - `designForQa(st: FeatureState, markdown: string): string | null` in `server/design.ts`
  - `qaBrief` option `design?: string | null`, printed as `## Design (from the approved spec)`

- [ ] **Step 1: Write the failing tests**

In `plugin/test/design.test.ts`, add `designForQa` to the import from `../server/design`, and add at the end of the file:

```ts
describe("QA's design section (rev 5.25)", () => {
  const forQa = (events: SlpEvent[], md: string) => designForQa(deriveFeature("f", events), md);
  it("gives QA the spec's Design section and the chosen direction's pictures, and nothing for a feature with neither", () => {
    expect(forQa([brief()], SPEC)).toBeNull();
    expect(forQa([brief(), survey("existing")], `${SPEC}## Design\nReuses the settings list (src/settings/List.tsx).\n`)).toBe("Reuses the settings list (src/settings/List.tsx).");
    expect(forQa([brief(), survey("new"), round(), picked], WITH_DESIGN)).toBe("Direction 2, Dense table [D4].\n\nPictures of the chosen direction (round 1, direction 2 — Dense table):\n- /h/f/design/1/2-1.png");
    expect(forQa([brief(), survey("new"), round(), picked], SPEC)).toMatch(/^The spec has no "## Design" section\.\n\nPictures of the chosen direction/);
  });
});
```

In `plugin/test/prompts.test.ts`, add inside `describe("role prompts", …)`:

```ts
  it("gives QA the Design section in its brief and the rule for checking a screen against its picture (rev 5.25)", () => {
    const base = { feature: "login", round: 1, commit: "abc1234", specPath: "/s.md", examples: "| E1 | a | b |", run: null, evidenceDir: "/e", recheck: [] };
    const b = qaBrief({ ...base, design: "Direction 2, Dense table.\n- /h/design/1/2-1.png" });
    expect(b).toMatch(/## Examples \(from the approved spec\)\n\| E1 \| a \| b \|\n\n## Design \(from the approved spec\)\nDirection 2, Dense table\.\n- \/h\/design\/1\/2-1\.png\n\n## Run/);
    expect(qaBrief(base)).not.toMatch(/## Design/);
    expect(qaBrief({ ...base, design: null })).not.toMatch(/## Design/);
    const p = qaPrompt("login", "abc1234");
    expect(p).toMatch(/Design \(rev 5\.25\): when the brief has a "## Design" section, open every picture it lists/);
    expect(p).toMatch(/differs from its picture on something the "## Design" section says is fixed → fail/);
    expect(p).toMatch(/on something it does not fix[^\n]*→ note/);
  });
```

In `plugin/test/tools.qa.test.ts`, change the import from `./helpers` to also bring `EXAMPLES` and `pictureAt`, and add inside `describe("slp_qa (rev 5.17)", …)`:

```ts
  it("gives QA the spec's Design section and the chosen direction's pictures (rev 5.25)", async () => {
    const r = await withLeadAndPlan();
    const shot = pictureAt(r.home, "a.png");
    expect((await r.call(r.lead, "slp_design", { directions: [{ name: "Calm cards", summary: "cards", pictures: [shot] }, { name: "Dense table", summary: "one table", pictures: [shot] }] })).isError).toBeFalsy();
    expect((await r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises: [], design: { round: 1, direction: 2 } })).isError).toBeFalsy();
    const md = `# Spec v2\n## Decisions added by the Lead\nNone.\n## Design\nDirection 2, Dense table. Fixed: one table, 14px type. E1 is checked against its picture.\n${EXAMPLES}## Verify\n\`true\`\n`;
    expect((await r.call(r.lead, "slp_spec", { markdown: md, verify: ["true"] })).isError).toBeFalsy();
    await r.human("duyệt v2");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    dropAll(r);
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain("## Design (from the approved spec)\nDirection 2, Dense table. Fixed: one table, 14px type. E1 is checked against its picture.");
    expect(prompt).toContain(`Pictures of the chosen direction (round 1, direction 2 — Dense table):\n- ${join(r.ctx.stores.featureDir("demo", "cache"), "design", "1", "2-1.png")}`);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/design.test.ts test/prompts.test.ts test/tools.qa.test.ts -t "rev 5.25"`
Expected: the 3 new tests FAIL (`designForQa` is not a function; the brief and the prompt have no Design text).

- [ ] **Step 3: `designForQa`**

Add at the end of `plugin/server/design.ts`:

```ts
/**
 * Rev 5.25: the spec's "## Design" section for QA's brief, followed by the chosen direction's pictures, so QA can open them even when
 * the spec names none. null when the feature has neither.
 */
export function designForQa(st: FeatureState, markdown: string): string | null {
  const section = sectionOf(markdown, "Design");
  const pick = chosenDirection(st);
  if (section === null && !pick) return null;
  return [section ?? 'The spec has no "## Design" section.', ...(pick ? ["", `Pictures of the chosen direction (round ${pick.round}, direction ${pick.n} — ${pick.name}):`, ...pick.pictures.map((p) => `- ${p}`)] : [])].join("\n");
}
```

- [ ] **Step 4: The brief and the prompt**

In `plugin/server/prompts/qa.ts`:

- add `design?: string | null` to the type of `qaBrief`'s parameter;
- in the template `qaBrief` returns, put this directly before `${o.worktrees?.length ?`:

```ts
${o.design ? `## Design (from the approved spec)\n${o.design}\n\n` : ""}
```

- in `qaPrompt`, add this bullet at the end of the list under `## Use it like its user`:

```
- Design (rev 5.25): when the brief has a "## Design" section, open every picture it lists before you run the Examples (the Read tool shows an image). For each Example the section ties to a picture, take a screenshot of the same screen at the same size and compare the two on what the section says is fixed (layout, components, type).
```

- and these two bullets at the end of the list under `## Scoring`:

```
- A screen that differs from its picture on something the "## Design" section says is fixed → fail, naming the picture and your screenshot as evidence.
- A screen that differs from its picture on something it does not fix (real data instead of sample text, a few pixels of spacing) → note.
```

- [ ] **Step 5: `slp_qa`**

In `plugin/server/tools/qa.ts`, add `import { designForQa } from "../design";` and add `design: designForQa(st, md),` to the object passed to `qaBrief(...)` in the `slp_qa` tool.

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 3 more than before.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/design.ts plugin/server/prompts/qa.ts plugin/server/tools/qa.ts plugin/test/design.test.ts plugin/test/prompts.test.ts plugin/test/tools.qa.test.ts
git commit -m "feat(plugin): QA checks the Examples against the pictures of the chosen direction (rev 5.25)"
```

---

### Task 7: plan order: tasks a person can see come early

**Files:**
- Modify: `plugin/server/store/derive.ts` (`PlanTask`)
- Modify: `plugin/server/planCheck.ts` (`checkPlan`)
- Modify: `plugin/server/tools/decisions.ts` (the `Task` schema, `slp_plan`)
- Test: `plugin/test/planCheck.test.ts`, `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `PlanTask.visible?: boolean` (and so `TaskState.visible`); not part of `taskDef`
  - `checkPlan`'s context gains `accepted?: ReadonlySet<string>`
  - a `PlanIssue` with `severity: "warning"`, `code: "visible_late"`

- [ ] **Step 1: Write the failing tests**

In `plugin/test/planCheck.test.ts`, add at the end of the file:

```ts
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
});
```

In `plugin/test/tools.decisions.test.ts`, add after the `describe("slp_spec design check (rev 5.25)", …)` block:

```ts
describe("visible tasks in slp_plan (rev 5.25)", () => {
  it("saves a plan whose visible task runs late, with a visible_late warning for the Lead and the Supervisor", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "spec ok");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
    const task = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, dependsOn: [], verifies: [], touchSet: [], verify: "true", ...over });
    const r = await w.call(w.lead, "slp_plan", { markdown: "# P", tasks: [task("T1"), task("T2", { visible: true })] });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toMatch(/- visible_late: T2 could run before T1: a task that shows something a person sees comes as early as its dependencies allow/);
    expect(w.ctx.router.pending().some((p) => p.to.role === "supervisor" && p.text.includes("Plan v1") && p.text.includes("visible_late"))).toBe(true);
    expect(deriveFeature("cache", w.events()).tasks.get("T2")!.visible).toBe(true);
    expect((await w.call(w.lead, "slp_plan", { markdown: "# P2", tasks: [task("T2", { visible: true }), task("T1")] })).text).not.toMatch(/visible_late/);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/planCheck.test.ts test/tools.decisions.test.ts -t "visible tasks"`
Expected: 2 FAIL (the first planCheck test and the tool test: no `visible_late` issue; zod drops `visible`, so the derived task has none). The two "silent" tests pass already.

- [ ] **Step 3: The field**

In `plugin/server/store/derive.ts`, add `visible?: boolean` to `interface PlanTask` (after `outcome?: string`), and extend the comment above it with: `` `visible`: the task produces something a person sees (rev 5.25; descriptive, not part of taskDef). ``

In `plugin/server/tools/decisions.ts`, add `visible: z.boolean().optional(),` to the `z.object({ … })` of `const Task`.

- [ ] **Step 4: The warning**

In `plugin/server/planCheck.ts`, add `accepted?: ReadonlySet<string>` to the type of `checkPlan`'s second parameter, and add directly before `return issues;`:

```ts
  // Rev 5.25: a warning, never a refusal. A task that shows something a person sees runs as early as its dependencies allow,
  // so the human sees a real screen long before the last task. Tasks already accepted do not count.
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const needs = (t: PlanTask, seen = new Set<string>()): Set<string> => {
    for (const d of t.dependsOn) {
      // A task it depends on, or the tasks that verify a hypothesis it depends on.
      const ids = byId.has(d) ? [d] : tasks.filter((x) => x.verifies.includes(d)).map((x) => x.id);
      for (const id of ids) if (!seen.has(id)) { seen.add(id); needs(byId.get(id)!, seen); }
    }
    return seen;
  };
  const late = tasks.flatMap((t, i) => {
    if (!t.visible || ctx.accepted?.has(t.id)) return [];
    const need = needs(t);
    const before = tasks.slice(0, i).filter((x) => !x.visible && !need.has(x.id) && !ctx.accepted?.has(x.id)).map((x) => x.id);
    return before.length ? [`${t.id} could run before ${before.join(", ")}`] : [];
  });
  if (late.length) issues.push({ severity: "warning", code: "visible_late", message: `${late.join("; ")}: a task that shows something a person sees comes as early as its dependencies allow. Move it up, or say in the plan why it stays.` });
```

- [ ] **Step 5: `slp_plan`**

In the `slp_plan` tool in `plugin/server/tools/decisions.ts`:

- directly before the line that builds `issues` with `checkPlan(...)`, add:

```ts
        // Tasks accepted under an unchanged definition: they do not count against the size estimate (rev 5.18) nor as running "before" a visible task (rev 5.25).
        const done = new Set(tasks.filter((t) => { const old = st.tasks.get(t.id); return old?.status === "accepted" && JSON.stringify(taskDef(old)) === JSON.stringify(taskDef(t)); }).map((t) => t.id));
```

- in that `checkPlan(...)` call, the `sizeEstimate` object computes the same set inline (`accepted: new Set(tasks.filter((t) => { … }).map((t) => t.id))`): replace that expression with `done`, so it reads `accepted: done`;
- add `accepted: done,` to the object passed as `checkPlan`'s second argument (next to `premises: st.premises`);
- append to the tool's `description`: ` Rev 5.25: visible: true marks a task that produces something a person sees; the plugin warns (visible_late) when one runs after tasks it does not need.`

Leave `slp_approve_plan` as it is: it reads only errors.

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 4 more than before.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/store/derive.ts plugin/server/planCheck.ts plugin/server/tools/decisions.ts plugin/test/planCheck.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): a plan is warned when a task a person can see runs later than it must (rev 5.25)"
```

---

### Task 8: the first screen of a feature that stays inside existing screens

**Files:**
- Modify: `plugin/server/design.ts` (`firstScreenTask`, `storeTaskPictures`, `firstScreenNote`)
- Modify: `plugin/server/prompts/peerImpl.ts` (`taskBrief`)
- Modify: `plugin/server/tools/work.ts` (`slp_spawn`, `slp_report`)
- Test: `plugin/test/design.test.ts`, `plugin/test/prompts.test.ts`, `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes from Task 1: `uiOf`. From Task 2: `fileProblem`, `pictureFlag`, `pictureLines`. From Task 7: `TaskState.visible`.
- Produces:
  - `firstScreenTask(st: FeatureState): string | null` in `server/design.ts`
  - `storeTaskPictures(featureDir: string, task: string, pictures: readonly string[], cwd: string | null): { dir: string | null; stored: string[]; skipped: string[] }`
  - `firstScreenNote(feature: string, task: string, pictures: readonly string[]): string`
  - `taskBrief(feature, task, premises, leadBrief, repos?, screenshot = false)`: a sixth parameter
  - `slp_report` input field `pictures: string[]` (default `[]`), taken only from the reports of `firstScreenTask`; the `report` event's `data` gains `pictures` (the copies) when any was stored

- [ ] **Step 1: Write the failing tests**

In `plugin/test/design.test.ts`, add `firstScreenNote`, `firstScreenTask` and `storeTaskPictures` to the import from `../server/design`, and add at the end of the file:

```ts
describe("the first screen (rev 5.25)", () => {
  const plan = (tasks: Array<Record<string, unknown>>) => ev("plan", { version: 1, sha256: "p", path: "/h/f/plan.v1.md", tasks: tasks.map((x) => ({ title: "t", dependsOn: [], verifies: [], touchSet: [], verify: "true", ...x })) });
  it("names the first visible task of a ui-existing feature, and no task otherwise", () => {
    const tasks = plan([{ id: "T1" }, { id: "T2", visible: true }, { id: "T3", visible: true }]);
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), tasks]))).toBe("T2");
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), tasks, ev("ruling", { decision: "d", reason: "r", cost_if_wrong: "c", drop: ["T2"] })]))).toBe("T3");
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("new"), tasks]))).toBeNull();
    expect(firstScreenTask(deriveFeature("f", [brief(), survey(), tasks]))).toBeNull();
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), plan([{ id: "T1" }])]))).toBeNull();
  });
  it("copies a task's screenshots to design/tasks/<task>-<n>/, skips what is not a picture and says why, and never throws (Review Focus 2)", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    pictureAt(cwd, "a.png"); writeFileSync(join(cwd, "error.png"), "<html>");
    const one = storeTaskPictures(featureDir, "T3", ["a.png", "error.png", "/nope/b.png"], cwd);
    const dir = join(featureDir, "design", "tasks", "T3-1");
    expect(one).toEqual({ dir, stored: [join(dir, "1.png")], skipped: ["error.png (does not look like a PNG (a failed screenshot?))", "/nope/b.png (no such file)"] });
    expect(storeTaskPictures(featureDir, "T3", [join(cwd, "a.png")], null).dir).toBe(join(featureDir, "design", "tasks", "T3-2"));
    expect(storeTaskPictures(featureDir, "T3", ["/nope/b.png"], cwd)).toEqual({ dir: null, stored: [], skipped: ["/nope/b.png (no such file)"] });
    expect(storeTaskPictures(featureDir, "T3", [], cwd)).toEqual({ dir: null, stored: [], skipped: [] });
  });
  it("writes the note the Supervisor passes on: the pictures, no question", () => {
    const note = firstScreenNote("cache", "T3", ["/h/f/design/tasks/T3-1/1.png", "/h/f/design/tasks/T3-1/2.png"]);
    expect(note).toMatch(/^T3 of cache shows the feature's first screen\. Pass these pictures on to the human as information[\s\S]*Ask nothing; nothing waits on them\. The commit is not reviewed yet\.\n\n!\[T3 \(1\/2\)\]\(\/h\/f\/design\/tasks\/T3-1\/1\.png\)\n\/h\/f\/design\/tasks\/T3-1\/1\.png\n\n!\[T3 \(2\/2\)\]/);
  });
});
```

In `plugin/test/prompts.test.ts`, add inside `describe("role prompts", …)`:

```ts
  it("task brief: asks for a screenshot only when told to (rev 5.25)", () => {
    expect(taskBrief("cache", task, premises, "x", undefined, true)).toMatch(/## Screenshot\n[^\n]*first task that shows something a person sees[^\n]*outside your worktree[^\n]*slp_report pictures/);
    expect(taskBrief("cache", task, premises, "x", undefined, true)).toMatch(/record the PID of each process you start and stop only those; never pkill or killall/);
    expect(taskBrief("cache", task, premises, "x")).not.toContain("## Screenshot");
  });
```

In `plugin/test/tools.work.test.ts`, add `pictureAt` to the import from `./helpers`, and add at the end of the file:

```ts
describe("the first screen (rev 5.25)", () => {
  const VISIBLE = [{ ...TASKS[0], visible: true }, TASKS[1]] as Array<Record<string, unknown>>;
  const surveyed = (ui: string) => (r: Awaited<ReturnType<typeof ready>>) => {
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "survey", by_role: "lead", by_agent: null, data: { version: 1, sha256: "s", path: join(r.home, "survey.v1.md"), options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 2, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" }, ui } });
  };
  it("asks the Peer of the first visible task for a screenshot when the survey says ui existing, and not when it says new", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(String(r.paseo.created.at(-1)!.prompt)).toMatch(/## Screenshot\n[\s\S]*slp_report pictures/);
    const other = await withLeadAndPlan(VISIBLE, surveyed("new"));
    expect((await other.call(other.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(String(other.paseo.created.at(-1)!.prompt)).not.toMatch(/## Screenshot/);
  });
  it("copies a report's pictures, sends the first ones of the feature to the Supervisor once, and never refuses a report for a bad path", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("existing"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
    const shot = pictureAt(r.home, "screen.png");
    const rep = await r.call(peer, "slp_report", { status: "done", message: "add src", report: "Added.", pictures: [shot, join(r.home, "missing.png")] });
    expect(rep.isError, rep.text).toBeFalsy();
    const dir = join(r.ctx.stores.featureDir("demo", "cache"), "design", "tasks", "T1-1");
    expect(rep.text).toMatch(/^Report recorded\. 1 picture copied to [^\n]*T1-1\. Not copied: [^\n]*missing\.png \(no such file\)\. End your turn now/);
    expect(existsSync(join(dir, "1.png"))).toBe(true);
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data.pictures).toEqual([join(dir, "1.png")]);
    const toSup = async () => { await r.ctx.router.flush(); return [...r.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text), ...r.ctx.router.pending().filter((p) => p.to.role === "supervisor").map((p) => p.text)].filter((t) => t.includes("shows the feature's first screen")); };
    const first = await toSup();
    expect(first).toHaveLength(1);
    expect(first[0]).toContain(`![T1 (1/1)](${join(dir, "1.png")})\n${join(dir, "1.png")}`);
    expect(first[0]).toMatch(/Ask nothing; nothing waits on them/);
    expect((await r.call(peer, "slp_report", { status: "done", message: "again", report: "Again.", pictures: [shot] })).isError).toBeFalsy();
    expect(await toSup()).toHaveLength(1); // a fix round's pictures are stored, not sent again
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "design", "tasks", "T1-2", "1.png"))).toBe(true);
  });
  it("takes pictures only from the first visible task of a ui-existing feature, and says so to any other Peer", async () => {
    const r = await withLeadAndPlan(VISIBLE, surveyed("new"));
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r", pictures: [pictureAt(r.home, "screen.png")] });
    expect(rep.isError, rep.text).toBeFalsy();
    expect(rep.text).toBe("Report recorded. Pictures not copied: only the screenshots of the feature's first visible task are kept. End your turn now; the plugin will commit and verify.");
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data).not.toHaveProperty("pictures");
    expect(existsSync(join(r.ctx.stores.featureDir("demo", "cache"), "design"))).toBe(false);
  });
  it("leaves a report without pictures exactly as before", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const rep = await r.call(peer, "slp_report", { status: "done", message: "m", report: "r" });
    expect(rep.text).toBe("Report recorded. End your turn now; the plugin will commit and verify.");
    expect(r.events().filter((e) => e.kind === "report").at(-1)!.data).not.toHaveProperty("pictures");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/design.test.ts test/prompts.test.ts test/tools.work.test.ts -t "first screen|screenshot only"`
Expected: 7 FAIL (the helpers do not exist; `taskBrief` ignores its sixth argument; `slp_report` drops `pictures`). "leaves a report without pictures exactly as before" passes already.

- [ ] **Step 3: The helpers**

Add at the end of `plugin/server/design.ts`:

```ts
/**
 * Rev 5.25: the task whose Peer is asked for a screenshot: the first in plan order that shows something a person sees and was not
 * dropped, for a feature whose survey says ui "existing". null for every other feature.
 */
export function firstScreenTask(st: FeatureState): string | null {
  if (uiOf(st) !== "existing") return null;
  return [...st.tasks.values()].find((t) => t.visible === true && t.status !== "dropped")?.id ?? null;
}

/**
 * Copies a task's screenshots to <featureDir>/design/tasks/<task>-<n>/ as <i><ext>, out of the worktree the plugin commits.
 * A path that cannot be copied or does not look like a picture is skipped and named with the reason: these go to the human
 * unchecked, and nothing here refuses a report.
 */
export function storeTaskPictures(featureDir: string, task: string, pictures: readonly string[], cwd: string | null): { dir: string | null; stored: string[]; skipped: string[] } {
  const checked = pictures.map((given) => { const file = resolve(cwd ?? "/", expandHome(given)); return { given, file, why: fileProblem(file) ?? pictureFlag(file) }; });
  const good = checked.filter((c) => c.why === null);
  const skipped = checked.filter((c) => c.why !== null).map((c) => `${c.given} (${c.why})`);
  if (!good.length) return { dir: null, stored: [], skipped };
  const root = join(featureDir, "design", "tasks");
  let n = 1;
  while (existsSync(join(root, `${task}-${n}`))) n += 1;
  const dir = join(root, `${task}-${n}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stored = good.map((c, i) => { const dest = join(dir, `${i + 1}${extname(c.file).toLowerCase()}`); copyFileSync(c.file, dest); return dest; });
  return { dir, stored, skipped };
}

/** What the plugin sends the Supervisor with the first pictures of a feature: pass them on, ask nothing. */
export function firstScreenNote(feature: string, task: string, pictures: readonly string[]): string {
  return [
    `${task} of ${feature} shows the feature's first screen. Pass these pictures on to the human as information, in one short message in their language that says which task they come from and that the work goes on. Ask nothing; nothing waits on them. The commit is not reviewed yet.`,
    ...pictures.flatMap((p, i) => ["", ...pictureLines(task, p, i + 1, pictures.length)]),
  ].join("\n");
}
```

- [ ] **Step 4: The task brief**

In `plugin/server/prompts/peerImpl.ts`, add above `taskBrief`:

```ts
/** Rev 5.25: the last section of the brief of a feature's first visible task (ui "existing"); the plugin decides when, not the Lead. */
const SCREENSHOT = `

## Screenshot
This is the feature's first task that shows something a person sees. When it works, take a screenshot of each screen it adds or changes, the way its user sees it: start the app on a free port, open the screen in a headless browser (for example \`npx playwright screenshot <url> <file>\`), record the PID of each process you start and stop only those; never pkill or killall. Save the files outside your worktree, for example under "$TMPDIR", because the plugin commits everything in the worktree. Pass their absolute paths in slp_report pictures: the plugin copies them and the Supervisor passes them on to the human. If you cannot take one, say why in your report.`;
```

Give `taskBrief` a sixth parameter, `screenshot = false`, after `repos?`, and put `${screenshot ? SCREENSHOT : ""}` at the very end of the template string it returns.

- [ ] **Step 5: `slp_spawn` and `slp_report`**

In `plugin/server/tools/work.ts`, add:

```ts
import { firstScreenNote, firstScreenTask, storeTaskPictures } from "../design";
```

In `slp_spawn`, at both calls of `taskBrief(feature, task, st.premises, a.prompt, briefRepos)` (the takeover prompt and the normal one), add a sixth argument:

```ts
taskBrief(feature, task, st.premises, a.prompt, briefRepos, firstScreenTask(st) === task.id)
```

In the `slp_report` tool:

- add to its `input` object: `pictures: z.array(z.string().min(1)).default([]),`
- replace the body of `run` from the line that writes the report (`const reportPath = …`) to its `return` with:

```ts
        const reportPath = ctx.stores.writeReport(who.project, who.feature!, who.task!, a.report);
        // Rev 5.25: screenshots of the feature's first visible task (ui "existing"), copied out of the worktree; nobody needs another
        // task's pictures (pre-flight review M7). A bad path is named, never a reason to refuse the report.
        const wanted = a.pictures.length > 0 && firstScreenTask(stateOf(ctx, who.project, who.feature!)) === who.task;
        const shots = wanted ? storeTaskPictures(ctx.stores.featureDir(who.project, who.feature!), who.task!, a.pictures, who.worktree) : { dir: null, stored: [], skipped: [] };
        const first = shots.stored.length > 0 && !ctx.stores.feature(who.project, who.feature!).all().some((e) => e.kind === "report" && Array.isArray(e.data.pictures) && e.data.pictures.length > 0);
        appendAs(ctx, who, who.feature!, { kind: "report", data: { task: who.task, status: a.status, message: a.message, reportPath, ...(shots.stored.length ? { pictures: shots.stored } : {}) } });
        // Only the first pictures of a feature go to the Supervisor by themselves: the human sees the first real screen once.
        if (first) notify(ctx, supervisorAddress(who.project, who.feature!), firstScreenNote(who.feature!, who.task!, shots.stored));
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        const copied = shots.stored.length ? ` ${shots.stored.length} picture${shots.stored.length === 1 ? "" : "s"} copied to ${shots.dir}.` : "";
        const skipped = shots.skipped.length ? ` Not copied: ${shots.skipped.join("; ")}.` : "";
        const ignored = a.pictures.length > 0 && !wanted ? " Pictures not copied: only the screenshots of the feature's first visible task are kept." : "";
        return `Report recorded.${copied}${skipped}${ignored} End your turn now; the plugin will commit and verify.`;
```

- append to the tool's `description`: ` pictures (rev 5.25): when your brief has a "## Screenshot" section, absolute paths of screenshots of what the task shows a person, saved outside your worktree; the plugin copies them.`

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 8 more than before.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/design.ts plugin/server/prompts/peerImpl.ts plugin/server/tools/work.ts plugin/test/design.test.ts plugin/test/prompts.test.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): the first screen of a feature reaches the human as a screenshot (rev 5.25)"
```

---

### Task 9: the Lead's and the Supervisor's prompts

**Files:**
- Modify: `plugin/server/prompts/lead.ts`
- Modify: `plugin/server/prompts/supervisor.ts`
- Test: `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes: the names of Tasks 1 to 8 (`ui`, `uiBasis`, `slp_design`, `slp_brief design`, `## Design`, `visible`, `visible_late`, the digest's `UI:` line, `round.md`).
- Produces: prompt text only. The design step follows `flags.survey` (the `survey` option both prompt functions already take); the plan-order bullets are always on.

- [ ] **Step 1: Write the failing tests**

Add at the end of `plugin/test/prompts.test.ts`:

```ts
describe("rev 5.25 prompts: the design step", () => {
  it("Lead: states ui in the survey, makes the round outside the repo, writes ## Design, and marks visible tasks", () => {
    const p = promptFor(ident("lead"), {});
    expect(p).toContain("- ui (rev 5.25): say what a person sees of this change.");
    expect(p).toContain("When you are unsure between existing and new, say new");
    expect(p).toContain("## Design round (slp_design, rev 5.25)");
    expect(p).toMatch(/Make 2–3 directions[^\n]*that really differ/);
    expect(p).toMatch(/work\/ subfolder, outside every repo/);
    expect(p).toContain("Write nothing in your worktree: a file left there can block a later merge into it");
    expect(p).toContain('git archive HEAD | tar -x -C "$d"');
    expect(p).toContain("never pkill or killall");
    expect(p.indexOf("- ui (rev 5.25)")).toBeLessThan(p.indexOf("- After slp_survey, end your turn."));
    expect(p).toContain('a feature that shows a person something has a "## Design" section');
    expect(p).toMatch(/visible: true[^\n]*as early as their dependencies allow/);
    expect(p.indexOf("## Consulting in the brainstorm")).toBeLessThan(p.indexOf("## Design round"));
    expect(p.indexOf("## Design round")).toBeLessThan(p.indexOf("## Spec (slp_spec)"));
  });
  it("Lead: flags.survey off leaves out the ui field and the design round, and keeps the plan order rule", () => {
    const p = promptFor(ident("lead"), { survey: false });
    expect(p).not.toMatch(/slp_design|uiBasis|## Design round|"## Design" section/);
    expect(p).toMatch(/visible: true/);
  });
  it("Supervisor: checks ui, asks for the round, shows the pictures with one question, records the pick, takes a handed-in design, and has the spec, plan and first-screen rules", () => {
    const p = promptFor(ident("supervisor"), {});
    expect(p).toContain("## Design step for a feature with UI (rev 5.25)");
    expect(p).toMatch(/"existing" names the screens or patterns with paths/);
    expect(p).toMatch(/A survey without ui \(one from before rev 5\.25, or a skipped survey\) owes no design step; if the change shows a new screen, ask the Lead for a design round anyway/);
    expect(p).toMatch(/ask the Lead for a design round \(slp_send\)/);
    expect(p).toMatch(/ask one question: which direction\. Nothing else goes in that message/);
    expect(p).toMatch(/slp_brief with design: \{round, direction\}[^\n]*a decision D# with source "human"/);
    expect(p).toMatch(/The pick is the human's[^\n]*Never pick a direction yourself/);
    expect(p).toMatch(/slp_design \{handed: true, directions: \[\{name, summary, pictures: \[<file paths or links>\]\}\]\}/);
    expect(p).toMatch(/ask for the file once/);
    expect(p).toMatch(/If the human says to skip the design step, write slp_brief with design_skipped: "<their words>" and a decision D# with source "human"/);
    expect(p).toMatch(/"Design check" line[^\n]*send the spec back to the Lead first/);
    expect(p).toMatch(/changes something the human decided: take it to the human, unless they just picked that direction themself/);
    expect(p).toMatch(/visible_late warning[^\n]*never blocks the plan/);
    expect(p).toMatch(/Pass them on to the human as information[^\n]*ask nothing/);
  });
  it("Supervisor: flags.survey off has no design step", () => {
    expect(promptFor(ident("supervisor"), { survey: false })).not.toMatch(/slp_design|Design step|visible_late/);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts -t "rev 5.25 prompts"`
Expected: 3 FAIL: the Lead's and the Supervisor's design text is missing, and the Lead's prompt with the flag off has no `visible: true` yet. "Supervisor: flags.survey off has no design step" passes already.

- [ ] **Step 3: The Lead**

In `plugin/server/prompts/lead.ts`:

1. Add this bullet to `LEAD_SURVEY`, directly above the bullet `- After slp_survey, end your turn.` (Part 4 adds a bullet there too; keep both, in either order):

```
- ui (rev 5.25): say what a person sees of this change. "none": nothing a person sees changes. "existing": the change stays inside screens and patterns the repo already has. "new": new screens or a new look. uiBasis is its evidence in one line: for "existing" the screens or patterns with their paths, for "new" what is new, for "none" why nobody sees a change. When you are unsure between existing and new, say new: a design round costs the human one answer, and a wrong look found after the build costs tasks.
```

2. Add two constants after `LEAD_SPEC_FROM_SURVEY`:

```ts
/** Rev 5.25 (spec §6.1): the design round before the spec. It follows flags.survey, because ui comes from the survey. Ends with a blank line. */
const LEAD_DESIGN = `## Design round (slp_design, rev 5.25)
- When your survey said ui "new", the Supervisor asks you for a design round once the human has picked the option, before the spec (it may also ask for one when no survey stated ui). Make 2–3 directions for the screens of the chosen option that really differ (layout, density, components, type), not three colours of one layout. Start from what the repo has: its design tokens, its component library, its existing screens.
- Render each direction so a person can judge it: screenshots of a throwaway prototype, or of static HTML, at the size the user will see it, with realistic sample content: the main screens of the feature, and one empty or error state where it matters.
- Where you work: the digest's "UI:" line names the feature's design folder. Write nothing in your worktree: a file left there can block a later merge into it. Use the design folder's work/ subfolder, outside every repo, for static HTML, scripts, tools (Playwright and its browsers: npx playwright) and raw screenshots. A direction that needs the app's own components runs a copy of the app there: from your worktree, \`d="<design folder>/work/app"; mkdir -p "$d" && git archive HEAD | tar -x -C "$d"\`, then install and start it in that copy on a free port. Record the PID of every process you start and stop only those; never pkill or killall.
- Submit with slp_design {directions: [{name, summary, pictures}]}: name is two or three words; summary says what the direction is and its trade-off in a few sentences; pictures are the absolute paths of the screenshot files (PNG, JPEG, GIF or WebP). The plugin copies them, and the Supervisor shows them to the human, who answers one question: which direction. If the tool's result lists files left in your worktree or flags a picture, fix that first (remove the files; submit a new round for a broken picture). End your turn.
- The Supervisor may send a weak round back, or the human may want a direction changed: submit a new round.
- If the human handed in a design (the digest's "UI:" line says "handed in by the human"; round.md in that round's folder lists its files), make no round: the spec follows that design.

`;
/** Rev 5.25 (spec §6.2): the spec's "## Design" section. One bullet of the Spec list. */
const LEAD_SPEC_DESIGN = `- Rev 5.25: a feature that shows a person something has a "## Design" section. With a chosen direction (the digest's "UI:" line names it; round.md in its folder lists the pictures): name the direction and its D#, list each screen with the picture it follows, say what is fixed (layout, components, type) and what is free, and name the E# rows that QA checks against which picture. With ui "existing": name the screen and the pattern the change reuses, with its path. With ui "new" and no chosen direction, do not write the spec yet: tell the Supervisor the design round is missing.
`;
```

3. In the template `leadPrompt` returns:
   - put `${survey ? LEAD_DESIGN : ""}` directly before `## Spec (slp_spec)`;
   - put `${survey ? LEAD_SPEC_DESIGN : ""}` directly after `${survey ? LEAD_SPEC_FROM_SURVEY : ""}`;
   - add these two bullets at the end of the list under `## Plan (slp_plan)` (after the bullet `- A task that depends on an open H# comes after a task that verifies it.`):

```
- Mark a task that produces something a person sees with visible: true, and put such tasks as early as their dependencies allow: the human should see a real screen long before the last task. The plugin warns (visible_late) when one runs after tasks it does not need: reorder, or say in the plan why it stays.
- For a feature that stays inside existing screens, the plugin asks the Peer of the first visible task for a screenshot and sends it to the Supervisor for the human. You do nothing for it.
```

- [ ] **Step 4: The Supervisor**

In `plugin/server/prompts/supervisor.ts`, add a constant after `SUPERVISOR_SURVEY`:

```ts
/** Rev 5.25 (spec §6.1–§6.3): the design step. It follows flags.survey, because ui comes from the survey. Ends with a blank line. */
const SUPERVISOR_DESIGN = `## Design step for a feature with UI (rev 5.25)
- The survey states ui with its basis: "none", "existing" (the change stays inside screens and patterns the repo has) or "new" (new screens or a new look). Check it with the rest of the survey's evidence: "existing" names the screens or patterns with paths, and "none" for a request that names a screen is wrong. A wrong or unsupported ui goes back to the Lead; do not ask the human about it. A survey without ui (one from before rev 5.25, or a skipped survey) owes no design step; if the change shows a new screen, ask the Lead for a design round anyway.
- ui "new": after the human picks the option, and before the spec, ask the Lead for a design round (slp_send): 2–3 directions for the chosen option. The Lead answers with slp_design, and the plugin sends you the round with the picture lines and any file it flagged. Check the round first: open the flagged files, the directions really differ, and the main screens are shown. A weak round goes back to the Lead. Then show the human every picture, with the lines the plugin gave you, and ask one question: which direction. Nothing else goes in that message.
- When the human picks, write slp_brief with design: {round, direction} and, in the same call, a decision D# with source "human" naming the direction and the round's folder, quoting the human. When the human wants a direction changed, ask the Lead for a new round; the pick then names that round.
- The pick is the human's: it decides what they will see, even though it is not in the list of what goes to them. Never pick a direction yourself, and never read a pick into an answer that names none.
- The human may hand in a design instead (a mock, a picture, a link). Then there is no round: record it with slp_design {handed: true, directions: [{name, summary, pictures: [<file paths or links>]}]}, then pick it with slp_brief design and a D# with source "human". If the human pasted a picture into the chat and you have no file path for it, ask for the file once: the Lead and QA must be able to open it.
- If the human says to skip the design step, write slp_brief with design_skipped: "<their words>" and a decision D# with source "human", quoting them, and go on: the plugin stops asking for the round, and the spec check stays silent.
- Spec check, before you ask for approval: when the plugin's spec message carries a "Design check" line (it does only before the first approval), send the spec back to the Lead first; do not ask the human. Read "## Design" yourself too: it names the chosen direction and its D#, the screens, what is fixed, and the E# rows checked against a picture; for ui "existing" it names the screen and pattern reused, with its path. In the walkthrough, show the human "## Design" right after the Examples table.
- A spec version after an approved one that changes the chosen direction or what "## Design" fixes changes something the human decided: take it to the human, unless they just picked that direction themself. Your approval of such a version records "design section changed", and the ship package prints it.
- Plan check: tasks marked visible (they produce something a person sees) come as early as their dependencies allow. A visible_late warning comes with the plan: ask the Lead to reorder or to say why; it never blocks the plan.
- First screen: for a feature that stays inside existing screens, the plugin sends you the screenshots of the first visible task ("shows the feature's first screen"). Pass them on to the human as information, in one short message; ask nothing, and say that nothing waits on them.
- Recovery: the digest's "UI:" line names the ui, where the design step stands and the design folder; each round's folder holds round.md.

`;
```

In the template `supervisorPrompt` returns, put `${opts.survey === false ? "" : SUPERVISOR_DESIGN}` directly after `${opts.survey === false ? "" : SUPERVISOR_SURVEY}`.

- [ ] **Step 5: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass, 4 more than before. If an older test pins the text around one of the insertion points, change that test to assert the sentence it was written for; do not move this plan's text to make it pass.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/prompts/lead.ts plugin/server/prompts/supervisor.ts plugin/test/prompts.test.ts
git commit -m "feat(plugin): Lead and Supervisor prompts for the design step (rev 5.25)"
```

---

### Task 10: the main spec and the README say what rev 5.25 does

**Files:**
- Modify: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`
- Modify: `README.md`

**Interfaces:** none.

- [ ] **Step 1: Add the revision entry**

Open the spec and find the revision log near the top (the last entry is `Rev 5.24`, or `Rev 5.26` if Part 4 landed first). Add the entry in the same form, in Vietnamese, after the `Rev 5.24` entry:

```
- **Rev 5.25 (2026-12-12): bước chốt design cho feature có UI.** Nguồn: `research_notes/rev523-decisions.md`, Phần 3 (anh duyệt 2026-12-12; lời anh: "tao đồng ý là task có UI thì nên có thêm bước chốt design chẳng hạn"). Lý do từ lần chạy thật: grasp `p6-web-ui`, spec không có chữ nào về giao diện, anh thấy màn hình sau 17 task và một lần deploy, rồi phải thêm 5 task cho một vòng design. Survey ghi `ui` (`none`, `existing`, `new`) kèm `uiBasis`; thiếu thì survey vẫn được ghi, Supervisor được nhắc trả về nếu yêu cầu có thứ người nhìn thấy. Với `new`, trước spec có một vòng design: Lead dựng 2–3 hướng ngoài repo, chụp ảnh, nộp bằng `slp_design`; plugin chép ảnh vào `~/.slp/<project>/features/<slug>/design/<vòng>/`; Supervisor cho anh xem ảnh và hỏi đúng một câu: chọn hướng nào; lựa chọn ghi bằng `slp_brief {design: {round, direction}}` cùng một D# nguồn `human`. Spec có mục `## Design`. Anh đưa sẵn design thì không có vòng (`slp_design {handed: true}`); anh bỏ bước design thì ghi `slp_brief {design_skipped}`. Với `existing` không có vòng: Peer của task đầu tiên có thứ người nhìn thấy chụp màn hình, plugin gửi Supervisor để chuyển anh xem, không cần trả lời. Task trong plan có cờ `visible`; task `visible` xếp sớm nhất mà phụ thuộc cho phép, sai thì plan chỉ nhận cảnh báo `visible_late`. QA so Examples với ảnh của hướng đã chọn. Bản spec sau lần duyệt đầu mà đổi `## Design` thì gói ship in dòng `design section changed`. Không thêm lần từ chối nào chặn survey, spec, plan, spawn, accept, report, QA hay ship.
```

- [ ] **Step 2: Edit the sections the change touches**

In each place, add the text given, in Vietnamese, next to the text it changes:

- §5.2 "Loại event và ai được ghi":
  - a new row: `design` — Lead, Supervisor — "một vòng design (rev 5.25): `round`, `dir` (thư mục của vòng), `handed`, `directions[]` (`n`, `name`, `summary`, `pictures` là đường dẫn bản chép trong `~/.slp`, hoặc link của design anh đưa). Supervisor chỉ ghi design anh đưa sẵn (`handed: true`)."
  - in the row of `survey`: "Rev 5.25: có thể mang `ui` (`none` | `existing` | `new`) và `uiBasis`."
  - in the row of `brief`: "Rev 5.25: có thể mang `design: {round, direction}`, hướng anh chọn, và `design_skipped`, lý do anh bỏ bước design (một dòng)."
  - in the row of `report`: "Rev 5.25: có thể mang `pictures`, đường dẫn bản chép ảnh chụp màn hình của task."
  - in the row of `plan`: "Rev 5.25: mỗi task có thể mang `visible: true` (task tạo ra thứ người nhìn thấy); không thuộc định nghĩa task, đổi cờ này không làm task đã accept thành stale."
- §5.3 "Trạng thái suy ra": "Rev 5.25: `ui` của feature là `ui` của bản survey anh đã chọn option, chưa chọn thì của bản survey mới nhất; survey không ghi `ui` (ghi trước rev 5.25, hoặc Lead bỏ sót) đọc là 'chưa ghi' (không đòi vòng design, không có dòng Design check). Hướng đã chọn là `design` của bản brief mới nhất có trường này, tra trong vòng nó chỉ tới; một vòng mới không tự đổi hướng đã chọn. `designSkipped` là `design_skipped` của bản brief mới nhất có trường này."
- §5.4 "Digest": "Rev 5.25: một dòng `UI: <ui>; <trạng thái design>; design folder <đường dẫn>`. Trạng thái là 'no design round yet', 'round N is in, no direction chosen yet', 'design step skipped (lý do)', hoặc 'chosen round N / direction M (tên)' (thêm 'handed in by the human' khi anh đưa sẵn). Không in dòng này khi survey không ghi `ui` và chưa có vòng nào."
- §6.1 "Brainstorm": a paragraph "Bước chốt design (rev 5.25)": "Khi survey ghi `ui: new`, sau khi anh chọn option và trước khi viết spec, Supervisor nhờ Lead làm một vòng design. Survey không ghi `ui` mà thay đổi có màn hình mới thì Supervisor vẫn nhờ được. Lead dựng 2–3 hướng khác nhau thật (bố cục, mật độ, component, chữ), chụp ảnh prototype dùng một lần hoặc HTML tĩnh, rồi gọi `slp_design {directions: [{name, summary, pictures}]}`. Lead không ghi file nào vào worktree của mình: file sót lại ở đó có thể làm lần merge sau vào worktree đó thất bại. Chỗ làm việc là thư mục `design/work/` của feature trong `~/.slp`, nằm ngoài mọi repo; hướng nào cần component của app thì chạy một bản chép của app ở đó (`git archive HEAD | tar -x -C <design folder>/work/app`, cài và chạy trong bản chép). Kết quả của `slp_design` vẫn liệt kê file còn sót trong worktree của Lead để Lead xoá trước khi accept task nào. Plugin chỉ từ chối ảnh không chép được (không có file, không phải file thường) và không ghi gì; ảnh có đuôi không phải PNG, JPEG, GIF, WebP hoặc byte đầu không khớp đuôi (ví dụ trang lỗi lưu thành `.png`) vẫn được chép, kèm một dòng cảnh báo cho Supervisor mở xem trước. Plugin chép ảnh vào `design/<vòng>/<hướng>-<n>.<đuôi>`, ghi `round.md`, rồi gửi Supervisor các dòng để đưa anh xem. Supervisor kiểm vòng trước (các hướng có khác nhau thật không, có đủ màn hình chính không; vòng yếu thì trả Lead), cho anh xem mọi ảnh và hỏi một câu: chọn hướng nào. Lựa chọn là của anh: Supervisor không bao giờ tự chọn. Anh chọn xong, Supervisor ghi `slp_brief {design: {round, direction}}` cùng một D# nguồn `human` nêu hướng và thư mục của vòng. Anh muốn sửa một hướng thì Lead làm vòng mới. Anh đưa sẵn design (mock, ảnh, link) thì không có vòng: Supervisor ghi `slp_design {handed: true}` rồi chọn nó như trên. Anh bảo bỏ bước design thì Supervisor ghi `slp_brief {design_skipped: "<lời anh>"}` cùng một D# nguồn `human` và đi tiếp; plugin thôi nhắc vòng design, spec check im lặng. Với `ui: existing` không có vòng nào."
- §6.2 "Spec": "Rev 5.25: feature có thứ người nhìn thấy thì spec có mục `## Design`. Có hướng đã chọn: tên hướng và D# của nó, từng màn hình ứng với ảnh nào, cái gì cố định (bố cục, component, chữ) và cái gì tự do, dòng E# nào QA so với ảnh nào. `ui: existing`: tên màn hình và pattern dùng lại, kèm đường dẫn. `slp_spec` luôn lưu spec. Khi chưa có bản spec nào được duyệt, mà survey ghi `new` và chưa có hướng được chọn (anh cũng không bỏ bước design), hoặc thiếu `## Design`, tin plugin gửi Supervisor có dòng 'Design check (rev 5.25): …' bảo trả spec về Lead trước, chưa hỏi anh duyệt; kết quả trả cho Lead cũng có dòng đó. Sau lần anh duyệt đầu, câu hỏi design đã chốt: các bản sau không có dòng này. Đây là kiểm đầu vào của spec như `chosen` của rev 5.18, không phải cổng. Bản spec có `## Design` thì lời dẫn anh đọc spec có mục này ngay sau bảng Examples. Bản spec sau bản đã duyệt mà đổi nội dung `## Design` (không tính khoảng trắng) thì `changedGates` (rev 5.24) ghi dòng `design section changed`, gói ship in ra; đổi hướng đã chọn hoặc điều `## Design` cố định là đổi điều anh đã chốt, nên Supervisor đưa anh duyệt, trừ khi chính anh vừa chọn hướng đó."
- §6.3 "Plan": "Rev 5.25: task tạo ra thứ người nhìn thấy mang `visible: true` và đứng sớm nhất mà phụ thuộc của nó cho phép. Plan có task `visible` chạy sau những task nó không cần thì nhận cảnh báo `visible_late` (không tính task đã accept); cảnh báo đi kèm plan tới Supervisor, không bao giờ chặn. Với `ui: existing`, plugin thêm mục `## Screenshot` vào brief của task `visible` đầu tiên; Peer chụp màn hình, lưu ngoài worktree, đưa đường dẫn vào `slp_report pictures`; plugin chỉ nhận ảnh từ report của task đó, chép vào `design/tasks/<task>-<n>/` và gửi Supervisor bộ ảnh đầu tiên của feature, một lần, để chuyển anh xem; không có câu hỏi nào. Đường dẫn ảnh sai, hoặc file không giống ảnh, thì report vẫn được ghi, plugin chỉ nêu tên file không chép được. Ảnh từ report của task khác không được chép, kết quả nói rõ."
- §6.8 "QA nghiệm thu": "Rev 5.25: brief của QA có thêm mục `## Design (from the approved spec)`: mục `## Design` của spec và, do plugin thêm, đường dẫn ảnh của hướng đã chọn. QA mở ảnh trước khi chạy Examples; màn hình khác ảnh ở điểm mà `## Design` ghi là cố định thì fail, khác ở điểm không cố định thì note."
- §7.2 "Tool MCP theo vai": Lead gains `slp_design {directions, handed?}`; Supervisor gains `slp_design` (only a design the human handed in; its call is always recorded as handed in). `slp_survey` gains optional `ui`, `uiBasis`. `slp_brief` gains `design: {round, direction}` and `design_skipped`. `slp_plan` tasks gain `visible`. `slp_report` gains `pictures`.
- §9 "Xử lý lỗi": the two input checks, with their messages copied from the code: `slp_design` with a picture file it cannot copy (`designProblem`: no such file, not a file); `slp_brief` with a `design` that names no round or direction (`designPickProblem`). Then the things that are not refused: a survey without `ui` (recorded, with the note of `uiNote`), a round picture that does not look like a picture (stored, flagged by `designFlags`), a report picture that cannot be copied or does not look like a picture (named in the result). Add: "Không lần nào trong hai lần từ chối này chặn survey, spec, plan, spawn, accept, report, QA hay ship."
- §11: a new subsection "11.12 Kiểm thử rev 5.25" (Part 4 takes 11.13), that lists the tests of Tasks 1 to 9 by their `it(...)` names.
- §12 "Paseo: đã kiểm và giả định": "Paseo 0.20.1: khung chat hiển thị ảnh local viết dạng markdown image với đường dẫn tuyệt đối (app đọc file qua daemon, nhận `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` theo đuôi). Mới đọc từ bundle của app, chưa chạy thật; lượt kiểm rev 5.25 ghi kết quả. Dưới mỗi ảnh luôn có đường dẫn dạng chữ để mở tay khi ảnh không hiện."
- §13 "Rủi ro còn mở": "Rev 5.25: (1) Lead khai `existing` cho một feature thật ra có màn hình mới thì không có vòng design; chỗ chặn duy nhất là Supervisor kiểm `uiBasis`. (2) Plugin không xoá file Lead để lại trong worktree, chỉ liệt kê trong kết quả của `slp_design`; file sót lại có thể làm lần merge sau thất bại với thông báo conflict không nêu file. (3) Câu 'chọn hướng nào' không được plugin theo dõi như một việc chờ anh, nên không có lời nhắc tự động."

- [ ] **Step 3: The README**

In `README.md`, add a section directly after the section `## Survey (rev 5.18)` (before `## Final review (rev 5.19)`):

```
## Design step (rev 5.25)

A feature that shows you something new gets a design step before the spec, so you see screens before 17 tasks are built on them.

- The Lead's survey says what a person sees of the change: `none`, `existing` (the change stays inside screens and patterns the repo already has) or `new` (new screens or a new look).
- `new`: after you pick the option, the Lead makes 2–3 design directions and takes pictures of each (a throwaway prototype or static HTML; nothing of it stays in the repo). The Supervisor shows you the pictures in its tab and asks one question: which direction. The pictures are in `~/.slp/<project>/features/<slug>/design/<round>/`, and each is also given as a plain path in case the chat does not show it.
- You may hand in your own design instead (a mock, a picture, a link): tell the Supervisor where the file is, and no round is made.
- The spec then has a `## Design` section: the chosen direction, the screens, what is fixed and what is free. QA compares the real screens with the pictures before ship.
- `existing`: no round. You get a screenshot of the first task that shows something, as information; nothing waits on you.
- You can say "skip the design step" at any time; the Supervisor records it and goes on, and nobody asks again.
- Features that were already running when this revision was loaded run as before: no design step is asked of them.
```

In the section `## 3. Where things are`, add one line to its list: `` `~/.slp/<project>/features/<slug>/design/`: design rounds (`<round>/`, with `round.md`), task screenshots (`tasks/`), and the Lead's scratch folder (`work/`). ``

- [ ] **Step 4: Check the docs against the code**

Run: `cd plugin && grep -rn '"visible_late"\|slp_design\|Design check (rev 5.25)' server | wc -l`
Expected: a number above 5. Then read the spec edits once more against `server/design.ts` and `server/tools/decisions.ts`: every tool field, folder name and message named in the spec must exist in the code with the same spelling.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-10-21-slp-paseo-design.md README.md
git commit -m "docs: a design step for features with UI (rev 5.25)"
```

---

### Task 11: live check on a throwaway repo with a web UI

**Files:**
- Create: `docs/research/smoke-2026-12-rev525.md`

**Interfaces:** none.

The human does not run smokes; drive this through the Paseo CLI as `docs/research/smoke-2026-12-rev521.md` did, playing the human's part in the Supervisor's tab. Use a throwaway copy of a real repo with a web UI (the grasp clone of earlier smokes; its web app is what `p6-web-ui` built on). Keep it under `$HOME` (for example `~/.slp-smoke/rev525`), never under `/tmp`.

- [ ] **Step 1: Reload the plugin only when it is safe**

Check that no SLP agent is in a turn (the `digest.md` of every running feature under `~/.slp/*/features/*/` shows no task "assigned" with a recent report, and the Paseo app shows no running SLP agent). Then reload the plugin in Paseo. If a real feature is running and cannot wait, stop here and ask the human when to reload.

- [ ] **Step 2: Run A, a feature with a new screen**

Ask for one small new page (for example "a page that lists my saved articles, with a search box"). Answer the Supervisor's questions as the human would. Let the run go to the ship package.

- [ ] **Step 3: Run B, a change inside an existing screen**

Ask for one small change to a page that exists (for example "add a 'copy link' button to each row of the article list"). Let it run until the first task is accepted.

- [ ] **Step 4: Run C, a design the human hands in (short)**

Start a third feature for a new page. In the first message give the Supervisor the path of a PNG mock (any screenshot saved under `$HOME` works) and say "this is the design". Stop after the spec arrives.

- [ ] **Step 5: Record what happened**

Write `docs/research/smoke-2026-12-rev525.md` with, for each line, what the event log shows (`~/.slp/<project>/features/<slug>/events.jsonl`), the folder contents and the Supervisor's messages (`paseo logs`):

Run A:
1. The `survey` event has `ui: "new"` and a `uiBasis`; the Supervisor did not ask the human about `ui`.
2. After the option pick, the result of `slp_brief` told the Supervisor to ask for the design round, and it did (one `slp_send` to the Lead).
3. The `design` event: 2 or 3 directions; the pictures are in `design/1/`; `round.md` is there. `git status` in the Lead's worktree is clean afterwards. How long the round took, from the `slp_send` to the `design` event.
4. The Supervisor's message to the human holds the picture lines and exactly one question. **Do the pictures show inline in the Paseo chat?** Look at the Supervisor's tab in the app (a screenshot of the window is the evidence). If nobody can look, mark this line "not verified" and say so to the human, with the tab to open.
5. The pick: the `brief` event has `design: {round, direction}`, and a premise with source "human" names the direction and the folder.
6. Spec v1 has `## Design` and the message for it carries no "Design check" line.
7. The plan: which tasks are `visible`, where they stand, and whether `visible_late` was printed.
8. QA's brief has `## Design (from the approved spec)` with the picture paths; QA's result cites a picture for at least one Example.
9. Questions the human was asked for the design step: expected 1.

Run B:
10. The `survey` event has `ui: "existing"`; no `design` event; the spec has `## Design` naming a screen with a path.
11. The brief of the first visible task has `## Screenshot`; its `report` event has `pictures`; the files are in `design/tasks/<task>-1/`.
12. The Supervisor got "shows the feature's first screen" once and passed the pictures to the human with no question.

Run C:
13. A `design` event with `handed: true`, written by the Supervisor; no "which direction" question; the `brief` event has `design: {round: 1, direction: 1}`; the spec message has no "Design check" line.

Mark each line pass, fail, or not reached, and say plainly what was not exercised (a second round after "change direction 2", a refused picture, a late visible task, and the "skip the design step" answer are covered by unit tests only unless the run happened to reach them). If line 4 fails, write what the chat showed instead; the plain path under each picture is then the way the human opens it, and a follow-up decides whether to add an HTML contact sheet.

- [ ] **Step 6: Commit**

```bash
git add docs/research/smoke-2026-12-rev525.md
git commit -m "docs: rev 5.25 live check"
```
