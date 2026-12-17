# SLP rev 5.35: Lead wakes only for judgment. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the Lead's cost. The plugin takes over the routine steps after a commit: it spawns the reviewer, accepts a clean pass, and sends early failed reviews straight to the Peer. Plan edits get cheaper: a ruling can widen a touch set, a plan version can be a patch, and a plan approval comes as one message.

**Architecture:**
- Part 1 is a new module `server/autopilot.ts`, behind `flags.leadAutopilot`, called from three places:
  - the commit notice in `hooks.ts` and the end of the pre-review in `prereview.ts`;
  - the review notice (`finalizeReview` in `tools/work.ts`);
  - the merge (`mergeQueue.ts` and the accept fast path).
- Part 1 reuses two pieces moved out of `slp_spawn` and `slp_accept` without changing what they do: `spawnTaskReview` and `acceptTask`.
- Part 2 changes `slp_rule`, `slp_plan` and the derivation in `store/derive.ts`.
- Part 3 adds `note` to `slp_approve_plan` and edits the role prompts.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest 3, Paseo plugin SDK. Tests run from `plugin/`.

**Spec:** `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` §6.13 and §11.16 (the human approved them 2026-12-17). The decisions and their sources are in `research_notes/rev535-decisions.md`.

## Global Constraints

- Run tests from `plugin/`: `npx vitest run test/<file>.test.ts`. Typecheck with `npx tsc --noEmit`. The whole suite (`npx vitest run`) passed 1056 tests at `7f64fac`.
- Prompts, code, comments and `docs/guide.md` are in English. The main spec is in Vietnamese.
- A code comment that explains a rev 5.35 rule starts with `Rev 5.35` and names the part.
- `flags.leadAutopilot` defaults to `true`. The test helper `makeCtx` turns it off, as it does `finalReview` and `preReview`. Tests about Part 1 turn it on. With the flag off, Part 1 behaves exactly as at rev 5.34.
- New refusals in this revision, and no others: `slp_rule touch` refuses a `contract:` path, a path in another feature's touch set, a path in the touch set of a task the schedule may run alongside this one, and an accepted or dropped task. `slp_plan` refuses a patch whose `base` is not the latest version, and a patch section heading that appears twice in the base plan.
- The plugin never auto-accepts a review with a blocking finding, a finding outside the spec, or a Peer status other than `done`. In each of those cases the Lead gets the rev 5.34 notice.
- Events written before rev 5.35 stay readable. A ruling has no `touch`, and no plan event is a patch.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit only the files the task lists.

## Review Focus

1. **Auto-accept fails** (merge conflict, an open challenge, uncommitted changes, settle pending). The Lead must get the review notice plus the reason, and the task must not be left half-accepted. Test in Task 6.
2. **The Peer of a failed task is gone** (retired or closed) when the plugin wants to forward findings. The Lead gets the notice as before. Test in Task 6.
3. **A behind task goes through the merge queue after auto-accept.** The success notice is replaced by the ready-tasks notice, and failure notices still reach the Lead. Test in Task 7.
4. **A touch addition, then a full-form plan that leaves it out.** The plugin warns in the `slp_plan` answer, and green evidence is not lost while the touch set only grows. Tests in Tasks 2 and 3.
5. **The same ready tasks are notified twice** (two merges in a row with nothing new ready). There must be one notice only. Test in Task 7.

---

### Task 1: Config flag and test default

**Files:**
- Modify: `plugin/server/config.ts` (flags object)
- Modify: `plugin/test/helpers.ts:158` (makeCtx flags)
- Test: `plugin/test/config.test.ts`

**Interfaces:**
- Produces: `ctx.config.flags.leadAutopilot: boolean` (default `true`).

- [ ] **Step 1: Write the failing test** in `test/config.test.ts`:

```ts
it("turns the Lead autopilot on by default (rev 5.35)", () => {
  expect(parseSlpConfig({}).flags.leadAutopilot).toBe(true);
  expect(parseSlpConfig({ flags: { leadAutopilot: false } }).flags.leadAutopilot).toBe(false);
});
```

- [ ] **Step 2: Run it.** `npx vitest run test/config.test.ts`. Expected: FAIL, `leadAutopilot` is undefined.

- [ ] **Step 3: Implement.** In `config.ts`, add a line after `preReview`:

```ts
    leadAutopilot: z.boolean().default(true), // rev 5.35 (spec §6.13 Part 1): the plugin spawns task reviews, accepts clean passes and sends early fails to the Peer
```

In `test/helpers.ts` makeCtx, extend the flags default:

```ts
flags: { finalReview: false, preReview: false, leadAutopilot: false, ...(over.flags as Record<string, unknown> | undefined) }
```

Update the comment above that line to say: "The final review gate (rev 5.19), the pre-review (rev 5.28) and the Lead autopilot (rev 5.35) are off unless a test turns them on."

- [ ] **Step 4: Run.** `npx vitest run test/config.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add plugin/server/config.ts plugin/test/helpers.ts plugin/test/config.test.ts && git commit -m "feat(plugin): rev 5.35 flags.leadAutopilot"`

---

### Task 2: Touch additions by ruling (Part 2)

**Files:**
- Modify: `plugin/server/tools/decisions.ts` (slp_rule schema and run, ~line 585)
- Modify: `plugin/server/store/derive.ts` (plan/ruling cases ~line 170 and 246; task build; evidence def check ~line 308)
- Test: `plugin/test/tools.decisions.test.ts`, `plugin/test/derive.test.ts`

**Interfaces:**
- Produces:
  - `slp_rule` input `touch?: Array<{ task: string; add: string[] }>`. The ruling event's data carries `touch` and `planVersion: number`.
  - `derive.ts` exports `defCovers(ran: ReturnType<typeof taskDef>, now: ReturnType<typeof taskDef>): boolean`. It is true when every field is equal, except that `ran.touchSet` only needs to be a subset of `now.touchSet`.
  - Derived `TaskState.touchSet` includes the paths added by rulings recorded since the latest plan event.

- [ ] **Step 1: Write the failing tests.**

In `test/derive.test.ts`:

```ts
it("adds a ruling's touch paths to the task until the next plan version (rev 5.35)", () => {
  const ev = [
    planEvent(1, [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "true" }]),
    { seq: 2, kind: "ruling", id: "R1", by_role: "lead", data: { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["tests/helpers/x.ts"] }], planVersion: 1 } },
  ];
  expect(deriveFeature("f", ev as never).tasks.get("T1")!.touchSet).toEqual(["src.ts", "tests/helpers/x.ts"]);
  const next = [...ev, planEvent(3, [{ id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "true" }], 2)];
  expect(deriveFeature("f", next as never).tasks.get("T1")!.touchSet).toEqual(["src.ts"]);
});
it("keeps green evidence when only the touch set grew (rev 5.35)", () => {
  const a = { verify: "true", touchSet: ["a.ts"], dependsOn: [], verifies: [] };
  expect(defCovers(a, { ...a, touchSet: ["a.ts", "b.ts"] })).toBe(true);
  expect(defCovers({ ...a, touchSet: ["a.ts", "b.ts"] }, a)).toBe(false);
  expect(defCovers(a, { ...a, verify: "false" })).toBe(false);
});
```

`planEvent` is a local helper in that file. If no such helper exists there, add it:

```ts
const planEvent = (seq: number, tasks: unknown[], version = 1) => ({ seq, kind: "plan", by_role: "lead", ts: new Date().toISOString(), data: { version, sha256: `p${version}`, path: `/p${version}`, tasks } });
```

In `test/tools.decisions.test.ts` (use `withLeadAndPlan`; TASKS: T1 touchSet `["src.ts"]`, T2 depends on T1):

```ts
describe("slp_rule touch (rev 5.35 Part 2)", () => {
  it("widens a task's touch set with no new plan version and tells its Peer", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
    const res = await r.call(r.lead, "slp_rule", { decision: "T1 may add tests/a.test.ts", reason: "split", cost_if_wrong: "low", touch: [{ task: "T1", add: ["tests/a.test.ts"] }] });
    expect(res.isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.plan!.version).toBe(1);
    expect(st.tasks.get("T1")!.touchSet).toContain("tests/a.test.ts");
    await r.ctx.router.flush();
    const peer = r.paseo.created[1]!.id;
    expect(r.paseo.sent.some((s) => s.agentId === peer && s.text.includes("T1 touch set + tests/a.test.ts"))).toBe(true);
  });
  it("refuses a contract, an accepted or dropped task, and a path of another feature", async () => {
    const r = await withLeadAndPlan();
    const rule = (touch: unknown) => r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch });
    expect((await rule([{ task: "T1", add: ["contract:api"] }])).text).toMatch(/contract/);
    expect((await rule([{ task: "T9", add: ["x.ts"] }])).text).toMatch(/not a task/);
    dropAll(r);
    expect((await rule([{ task: "T1", add: ["x.ts"] }])).text).toMatch(/dropped/);
  });
  it("refuses a path a task that may run alongside already holds", async () => {
    const tasks = [
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true" },
    ];
    const r = await withLeadAndPlan(tasks);
    const res = await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["b.ts"] }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/T2.*b\.ts.*plan patch/s);
  });
});
```

For "a path of another feature", reuse the pattern in `test/planCheck.test.ts` (`others`) if `withLeadAndPlan` cannot set up a second feature cheaply. The unit to cover is the helper `touchRefusal` from Step 3; test it directly with `others` input.

- [ ] **Step 2: Run them.** `npx vitest run test/derive.test.ts test/tools.decisions.test.ts`. Expected: FAIL (`touch` is unknown, `defCovers` is undefined).

- [ ] **Step 3: Implement in `store/derive.ts`.**

Export `defCovers` after `taskDef`:

```ts
/** Rev 5.35 (Part 2): evidence that ran under a smaller touch set still counts once a ruling widened it; any other change of the definition voids it. */
export function defCovers(ran: ReturnType<typeof taskDef>, now: ReturnType<typeof taskDef>): boolean {
  const { touchSet: a, ...restA } = ran; const { touchSet: b, ...restB } = now;
  return JSON.stringify(restA) === JSON.stringify(restB) && a.every((p) => b.includes(p));
}
```

In the events loop, keep `touchAdds = new Map<string, string[]>()`:
- In the `"plan"` branch, after `planTasks = …`, add `touchAdds.clear();`.
- In `case "ruling":`, add:

```ts
for (const t of (e.data.touch as Array<{ task: string; add: string[] }> | undefined) ?? []) touchAdds.set(t.task, [...new Set([...(touchAdds.get(t.task) ?? []), ...t.add])]);
```

After the events loop, and before tasks are built from `planTasks`, widen them:

```ts
// Rev 5.35 (Part 2): a ruling's touch paths belong to the plan version it was recorded on; the next plan event clears them.
planTasks = planTasks.map((pt) => touchAdds.has(pt.id) ? { ...pt, touchSet: [...new Set([...pt.touchSet, ...touchAdds.get(pt.id)!])] } : pt);
```

At the evidence check (~line 308), replace `JSON.stringify(e.data.def) === JSON.stringify(taskDef(pt))` with `defCovers(e.data.def as ReturnType<typeof taskDef>, taskDef(pt))`. Do the same anywhere else in `derive.ts` that `evidencePassed(…, def)` compares an evidence def. Leave the accepted-def comparison (`changedSinceAccept`) unchanged: a touch on an accepted task is refused.

- [ ] **Step 4: Implement in `tools/decisions.ts`, slp_rule.**

Add to the input schema: `touch: z.array(z.object({ task: z.string(), add: z.array(z.string().min(1)).min(1) })).default([])`.

Add a helper above the tool definitions:

```ts
/** Rev 5.35 (Part 2): why a ruling may not widen a task's touch set; null when it may. The answer names the plan patch as the way. */
export function touchRefusal(st: FeatureState, taskId: string, add: readonly string[], others: ReadonlyArray<{ slug: string; touchSet: string[] }>): string | null {
  const t = st.tasks.get(taskId);
  if (!t) return `touch: ${taskId} is not a task of plan v${st.plan?.version ?? "?"}`;
  if (t.status === "accepted" || t.status === "dropped") return `touch: ${taskId} is ${t.status}; change it in a plan patch`;
  const contracts = add.filter(isContract);
  if (contracts.length) return `touch: ${contracts.join(", ")} is a shared contract; add it in a plan patch, which the Supervisor approves`;
  for (const o of others) { const hit = sharedPaths(add, o.touchSet); if (hit.length) return `touch: ${hit.join(", ")} is in feature ${o.slug}'s touch set; use a plan patch`; }
  const anc = taskAncestors([...st.tasks.values()]);
  for (const u of st.tasks.values()) {
    if (u.id === taskId || u.status === "accepted" || u.status === "dropped" || anc.get(taskId)?.has(u.id) || anc.get(u.id)?.has(taskId)) continue;
    const hit = sharedPaths(add, u.touchSet);
    if (hit.length) return `touch: ${u.id} may run alongside ${taskId} and holds ${hit.join(", ")}; give the path to one task in a plan patch`;
  }
  return null;
}
```

Import `sharedPaths` and `taskAncestors` from `../parallel`. Export `taskAncestors` there if it is not exported yet. In `run`, before the append:

```ts
if (a.touch.length) {
  const st = deriveFeature(who.feature!, ctx.stores.feature(who.project, who.feature!).all());
  for (const t of a.touch) { const why = touchRefusal(st, t.task, t.add, otherFeatures(ctx, who.project, who.feature!)); if (why) throw new ToolError(why); }
}
```

Append the ruling with `data: { ...a, ...(a.touch.length ? { planVersion: st.plan!.version } : {}) }`; hoist `st` as needed. After the append, for each touch entry, send the Peer a line, then refresh the digest:

```ts
for (const t of a.touch) notify(ctx, { role: "peer-impl", project: who.project, feature: who.feature!, task: t.task }, `${t.task} touch set + ${t.add.join(", ")} (${id}).`);
if (a.touch.length) refreshDigest(ctx, who.project, who.feature!);
```

Add to the tool description: `touch (rev 5.35): widen tasks' touch sets with no new plan version; refused for contracts, another feature's paths, paths of a task that may run alongside, accepted or dropped tasks.`

- [ ] **Step 5: Run.** `npx vitest run test/derive.test.ts test/tools.decisions.test.ts test/evidence.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 6: Commit.** `git add plugin/server/store/derive.ts plugin/server/tools/decisions.ts plugin/server/parallel.ts plugin/test/derive.test.ts plugin/test/tools.decisions.test.ts && git commit -m "feat(plugin): rev 5.35 slp_rule touch widens a task's touch set without a plan version"`

---

### Task 3: Plan patches (Part 2)

**Files:**
- Create: `plugin/server/planPatch.ts`
- Modify: `plugin/server/tools/decisions.ts` (slp_plan, ~line 507)
- Test: `plugin/test/planPatch.test.ts` (new), `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Produces:
  - `applySections(markdown: string, sections: Array<{ heading: string; markdown: string | null }>): string`. It throws `Error("heading … appears twice")`.
  - `planMarkdownOf(stored: string): string`. It strips the plugin's own `## Survey gaps (survey vN)` and `## Tasks the plugin runs` sections from a stored plan file.
  - `mergeTasks(base: PlanTask[], changed: PlanTask[], drop: string[]): PlanTask[]`.

- [ ] **Step 1: Write the failing tests** in `test/planPatch.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { applySections, mergeTasks, planMarkdownOf } from "../server/planPatch";

const md = "# Plan\nintro\n## T1\nold one\n### detail\nd\n## T2\ntwo\n";
describe("plan patch (rev 5.35 Part 2)", () => {
  it("replaces a section up to the next heading of the same or higher level", () => {
    expect(applySections(md, [{ heading: "## T1", markdown: "## T1\nnew one\n" }])).toBe("# Plan\nintro\n## T1\nnew one\n## T2\ntwo\n");
  });
  it("deletes with null and appends an unknown heading", () => {
    expect(applySections(md, [{ heading: "## T2", markdown: null }, { heading: "## T3", markdown: "## T3\nthree\n" }])).toBe("# Plan\nintro\n## T1\nold one\n### detail\nd\n## T3\nthree\n");
  });
  it("refuses a heading that appears twice", () => {
    expect(() => applySections(`${md}## T1\nagain\n`, [{ heading: "## T1", markdown: "x" }])).toThrow(/appears twice/);
  });
  it("strips the plugin's own sections from a stored plan", () => {
    expect(planMarkdownOf("# Plan\nbody\n\n## Survey gaps (survey v2)\n\n- G1\n\n## Tasks the plugin runs\n\n```json\n[]\n```\n")).toBe("# Plan\nbody");
  });
  it("merges changed tasks in place, appends new ones and drops by id", () => {
    const t = (id: string, title = id) => ({ id, title, dependsOn: [], verifies: [], touchSet: [], verify: "true" });
    expect(mergeTasks([t("T1"), t("T2"), t("T3")], [t("T2", "new"), t("T4")], ["T3"]).map((x) => `${x.id}:${x.title}`)).toEqual(["T1:T1", "T2:new", "T4:T4"]);
  });
});
```

In `test/tools.decisions.test.ts`:

```ts
describe("slp_plan patch (rev 5.35 Part 2)", () => {
  it("builds the next version from the latest one and sends the Supervisor the changes", async () => {
    const r = await withLeadAndPlan();
    const res = await r.call(r.lead, "slp_plan", { base: 1, changes: "T2 verify tightened", tasks: [{ ...TASKS[1], verify: "test -f src.ts" }], sections: [{ heading: "## Notes", markdown: "## Notes\nT2 checks src.ts\n" }] });
    expect(res.isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.plan!.version).toBe(2);
    expect(st.tasks.get("T2")!.verify).toBe("test -f src.ts");
    expect(readFileSync(st.plan!.path, "utf8")).toContain("T2 checks src.ts");
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("Changes: T2 verify tightened"))).toBe(true);
  });
  it("refuses a stale base and a patch without changes", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.lead, "slp_plan", { base: 0, changes: "x", tasks: [] })).text).toMatch(/base 0 is not the latest plan \(v1\)/);
    expect((await r.call(r.lead, "slp_plan", { base: 1, tasks: [] })).isError).toBe(true);
  });
  it("carries a ruling's touch paths into the patch and warns when a full plan drops them", async () => {
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["t.ts"] }] });
    await r.call(r.lead, "slp_plan", { base: 1, changes: "notes", sections: [{ heading: "## N", markdown: "## N\nx\n" }] });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.touchSet).toContain("t.ts");
    await r.call(r.lead, "slp_rule", { decision: "d", reason: "r", cost_if_wrong: "c", touch: [{ task: "T1", add: ["u.ts"] }] });
    const full = await r.call(r.lead, "slp_plan", { markdown: "# Plan", tasks: TASKS });
    expect(full.text).toMatch(/touch_dropped.*T1.*u\.ts/s);
  });
});
```

- [ ] **Step 2: Run them.** `npx vitest run test/planPatch.test.ts test/tools.decisions.test.ts`. Expected: FAIL (module missing, `base` unknown).

- [ ] **Step 3: Implement `server/planPatch.ts`.**

```ts
import type { PlanTask } from "./store/derive";

/** Rev 5.35 (Part 2): the Lead's plan text without the sections the plugin appends to the stored file. */
export function planMarkdownOf(stored: string): string {
  const cut = [stored.indexOf("\n\n## Survey gaps (survey v"), stored.indexOf("\n\n## Tasks the plugin runs")].filter((i) => i >= 0);
  return (cut.length ? stored.slice(0, Math.min(...cut)) : stored).trimEnd();
}

const level = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]!.length ?? 0;

/** Rev 5.35 (Part 2): replace, delete (null) or append sections by their exact heading line. */
export function applySections(markdown: string, sections: ReadonlyArray<{ heading: string; markdown: string | null }>): string {
  let lines = markdown.replace(/\n$/, "").split("\n");
  for (const s of sections) {
    const at = lines.flatMap((l, i) => (l.trim() === s.heading.trim() ? [i] : []));
    if (at.length > 1) throw new Error(`heading "${s.heading}" appears twice in the plan; patch a heading that is unique`);
    const body = s.markdown === null ? [] : s.markdown.replace(/\n$/, "").split("\n");
    if (!at.length) { if (body.length) lines = [...lines, ...body]; continue; }
    const start = at[0]!; const lv = level(lines[start]!) || 7;
    let end = start + 1;
    while (end < lines.length && !(level(lines[end]!) && level(lines[end]!) <= lv)) end++;
    lines = [...lines.slice(0, start), ...body, ...lines.slice(end)];
  }
  return `${lines.join("\n")}\n`;
}

/** Rev 5.35 (Part 2): changed tasks replace theirs in place, new ones go last, dropped ones leave. */
export function mergeTasks(base: readonly PlanTask[], changed: readonly PlanTask[], drop: readonly string[]): PlanTask[] {
  const byId = new Map(changed.map((t) => [t.id, t]));
  const kept = base.filter((t) => !drop.includes(t.id)).map((t) => byId.get(t.id) ?? t);
  return [...kept, ...changed.filter((t) => !base.some((b) => b.id === t.id))];
}
```

- [ ] **Step 4: Implement in `slp_plan`.**

Change the input schema to accept both forms:

```ts
input: z.object({
  markdown: z.string().min(1).optional(), tasks: z.array(Task).default([]), gaps: z.array(GapStatus).default([]),
  base: z.number().int().nonnegative().optional(), changes: z.string().min(1).optional(), drop: z.array(z.string()).default([]),
  sections: z.array(z.object({ heading: z.string().min(1), markdown: z.string().nullable() })).default([]),
}),
```

At the start of `run`, after `st` is derived, resolve the two forms into `markdown` and `tasks`, and use these locals everywhere `a.markdown` and `a.tasks` were used:

```ts
// Rev 5.35 (Part 2): a patch names the version it edits; the plugin builds the full plan from it, so every check below runs on the whole plan.
let markdown: string; let tasks: PlanTask[]; let changes: string | null = null;
const effective = [...st.tasks.values()].map(({ id, title, outcome, mechanism, visible, dependsOn, verifies, touchSet, verify, model, waitsOn, repo }) => ({ id, title, outcome, mechanism, visible, dependsOn, verifies, touchSet, verify, model, waitsOn, repo })) as PlanTask[];
if (a.base !== undefined) {
  if (!st.plan || a.base !== st.plan.version) throw new ToolError(`base ${a.base} is not the latest plan (v${st.plan?.version ?? "none"}); patch v${st.plan?.version ?? "?"} or send the full plan`);
  if (!a.changes) throw new ToolError("a plan patch needs changes: one short line per change, for the Supervisor");
  try { markdown = applySections(planMarkdownOf(ctx.stores.readDoc(st.plan.path)), a.sections); } catch (e) { throw new ToolError((e as Error).message); }
  tasks = mergeTasks(effective, a.tasks as PlanTask[], a.drop);
  changes = a.changes;
} else {
  if (!a.markdown || !a.tasks.length) throw new ToolError("send the full plan (markdown and tasks) or a patch (base and changes)");
  markdown = a.markdown; tasks = a.tasks as PlanTask[]; changes = a.changes ?? null;
}
```

Before the `stores.writeDoc` call, compute paths a ruling added that this plan drops, and add one warning per task:

```ts
const lost = effective.flatMap((e) => { const now = tasks.find((t) => t.id === e.id); const gone = now ? e.touchSet.filter((p) => !now.touchSet.includes(p)) : []; return gone.length ? [`- touch_dropped: ${e.id} no longer has ${gone.join(", ")} (added by a ruling)`] : []; });
```

Append `lost` to `warnings` (both the auto-approved and Supervisor answers already print `warnings`). Add `changes` to the plan event data: `data: { ...doc, tasks, issues, ...(changes ? { changes } : {}), … }`. In the message to the Supervisor (~line 562), put `${changes ? `\nChanges: ${changes}` : ""}` right after the path. `ctx.stores.readDoc` already exists (`decisions.ts` uses it for the brief). If its name differs, use the store's existing reader for `st.plan.path`.

Add to the tool description: `Rev 5.35: or a patch: base (the latest version), changes (required), tasks (new or changed, in full), drop, sections ([{heading, markdown|null}]); the plugin builds the full plan.`

- [ ] **Step 5: Run.** `npx vitest run test/planPatch.test.ts test/tools.decisions.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 6: Commit.** `git add plugin/server/planPatch.ts plugin/server/tools/decisions.ts plugin/test/planPatch.test.ts plugin/test/tools.decisions.test.ts && git commit -m "feat(plugin): rev 5.35 slp_plan patches build the next version from the latest"`

---

### Task 4: One approval message (Part 3)

**Files:**
- Modify: `plugin/server/tools/decisions.ts` (slp_approve_plan, ~line 567)
- Test: `plugin/test/tools.decisions.test.ts`

**Interfaces:**
- Produces: `slp_approve_plan` input `note?: string`. The Lead gets `Plan vN approved. <note>` in one message.

- [ ] **Step 1: Write the failing test.**

```ts
it("sends the Supervisor's approval note in the approval message (rev 5.35 Part 3)", async () => {
  const r = await withLeadAndPlan();
  await r.call(r.lead, "slp_plan", { base: 1, changes: "notes", sections: [{ heading: "## N", markdown: "## N\nx\n" }] });
  const sha = deriveFeature("cache", r.events()).plan!.sha256;
  expect((await r.call(r.sup, "slp_approve_plan", { feature: "cache", sha256: sha, note: "Start T1 and watch D3." })).isError).toBeFalsy();
  await r.ctx.router.flush();
  const msgs = r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && s.text.includes("Plan v2 approved"));
  expect(msgs).toHaveLength(1);
  expect(msgs[0]!.text).toContain("Plan v2 approved. Start T1 and watch D3.");
});
```

- [ ] **Step 2: Run it.** Expected: FAIL, because the message says "Start with the first task."

- [ ] **Step 3: Implement.**
- Schema: `note: z.string().min(1).optional()`.
- Message: `` `Plan v${st.plan.version} approved. ${a.note ?? "Start with the first task."}` ``
- Description: append `note (rev 5.35): what you tell the Lead with the approval; it goes in the same message.`

- [ ] **Step 4: Run.** `npx vitest run test/tools.decisions.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add plugin/server/tools/decisions.ts plugin/test/tools.decisions.test.ts && git commit -m "feat(plugin): rev 5.35 slp_approve_plan note rides in the approval message"`

---

### Task 5: Move task-review spawn and accept into functions (no behavior change)

**Files:**
- Modify: `plugin/server/tools/work.ts` (slp_spawn review branch ~line 730–736; slp_accept ~line 813–875)
- Test: the existing `plugin/test/tools.work.test.ts` must pass unchanged.

**Interfaces:**
- Produces, exported from `tools/work.ts`:
  - `spawnTaskReview(ctx: Ctx, lead: Identity, feature: string, taskId: string, note: string): Promise<string>`. It returns the same text the tool returned and throws `ToolError` with the same messages.
  - `acceptTask(ctx: Ctx, lead: Identity, taskId: string): Promise<string>`. Same contract as the tool body: returns text, or throws `ToolError`.

- [ ] **Step 1: Move the code.**
- Move the whole task-review branch of `slp_spawn` (from `if (!task.lastCommit || !task.branch)` to `return \`Reviewer …\``), with the lookups it needs (`st`, `task`, `repoName`, `rj`, `light`), into `spawnTaskReview`. Inside it, `who` becomes `lead` and `a.prompt` becomes `note`. The tool branch becomes `return spawnTaskReview(ctx, who, feature, task.id, a.prompt);`.
- Move the body of `slp_accept.run` into `acceptTask(ctx, lead, taskId)`, with `who` becoming `lead` and `a.task` becoming `taskId`. The tool becomes `async run(who, a) { return acceptTask(ctx, who, a.task); }`.

- [ ] **Step 2: Run.** `npx vitest run test/tools.work.test.ts test/hooks.test.ts test/prereview.test.ts && npx tsc --noEmit`. Expected: PASS with no test edits.

- [ ] **Step 3: Commit.** `git add plugin/server/tools/work.ts && git commit -m "refactor(plugin): spawnTaskReview and acceptTask out of their tools for rev 5.35"`

---

### Task 6: Autopilot after commit and review (Part 1)

**Files:**
- Create: `plugin/server/autopilot.ts`
- Modify: `plugin/server/hooks.ts` (~line 120–124, the commit notice)
- Modify: `plugin/server/prereview.ts` (~line 66, the no-findings notice)
- Modify: `plugin/server/tools/work.ts` (`finalizeReview`, before its `notify`)
- Modify: `plugin/server/store/events.ts` (no new kind: `open_item` and `auto_*` are `ops` types)
- Test: `plugin/test/autopilot.test.ts` (new)

**Interfaces:**
- Consumes: `spawnTaskReview`, `acceptTask` (Task 5); `failedReviewCount`, `RETHINK_AFTER_FAILS` (`tools/work.ts`, already there).
- Produces, from `server/autopilot.ts`:
  - `autopilotOn(ctx: Ctx): boolean`.
  - `autoReview(ctx: Ctx, project: string, feature: string, taskId: string, notice: string): Promise<boolean>`. Returns true when the plugin spawned the reviewer, in which case the caller must not notify the Lead. On failure it notifies the Lead with `notice` plus the reason, and returns true.
  - `routeReview(ctx: Ctx, rev: Identity, review: SlpEvent, notice: string): Promise<boolean>`. Returns true when it handled the review (auto-accept or forward to the Peer), so `finalizeReview` must not notify the Lead.
  - Ops events: `{type: "auto_review", task, commit}`, `{type: "auto_accept", task, commit}`, `{type: "open_item", task, commit, finding}`, `{type: "fail_forwarded", task, commit, fails}`.
  - `afterAccepted(ctx, project, feature)` is called here and defined in Task 7. Until Task 7 lands, define it in `autopilot.ts` as an exported no-op stub, replaced in Task 7.

- [ ] **Step 1: Write the failing tests** in `test/autopilot.test.ts`:

```ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onTurnEnded, onTurnStarted } from "../server/hooks";
import { deriveFeature } from "../server/store/derive";
import { REAL, withLeadAndPlan } from "./helpers";

const done = { kind: "completed" as const };
const AUTO = { flags: { leadAutopilot: true } };

async function reported(status = "done", over: Record<string, unknown> = AUTO) {
  const r = await withLeadAndPlan(undefined, undefined, over);
  await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" });
  const peer = r.ctx.identities.byAgent(r.paseo.created[1]!.id)!;
  writeFileSync(join(peer.worktree!, "src.ts"), "export const x = 1;\n");
  onTurnStarted(r.ctx, peer.agentId!);
  await r.call(peer, "slp_report", { status, message: "add src", report: "Added src.ts. Concern: none." });
  await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: done });
  await r.ctx.router.flush();
  const toLead = () => r.paseo.sent.filter((s) => s.agentId === r.lead.agentId).map((s) => s.text);
  const toPeer = () => r.paseo.sent.filter((s) => s.agentId === peer.agentId).map((s) => s.text);
  const reviewer = () => r.ctx.identities.active("demo").find((i) => i.role === "peer-review" && !i.pre) ?? null;
  const review = async (data: Record<string, unknown>) => {
    const rev = reviewer()!;
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "review", by_role: "peer-review", by_agent: rev.agentId, data: { task: "T1", commit: rev.reviewCommit, ...data } }, new Date());
    r.ctx.toolCalls.set(rev.agentId!, Date.now() + 1);
    await onTurnEnded(r.ctx, { agent: { id: rev.agentId! }, outcome: done });
    await r.ctx.router.flush();
  };
  return { ...r, peer, toLead, toPeer, reviewer, review };
}
const ops = (r: { events: () => Array<{ kind: string; data: Record<string, unknown> }> }, type: string) => r.events().filter((e) => e.kind === "ops" && e.data.type === type);

describe("Lead autopilot (rev 5.35 Part 1)", () => {
  it("spawns the task reviewer after a green commit and does not wake the Lead", async () => {
    const r = await reported();
    expect(r.reviewer()).not.toBeNull();
    expect(r.toLead().some((t) => /T1 committed/.test(t))).toBe(false);
    expect(ops(r, "auto_review")).toHaveLength(1);
  });
  it("passes a done_with_concerns report's concern to the reviewer", async () => {
    const r = await reported("done_with_concerns");
    const created = r.paseo.created.find((c) => /\[Review T1\]/.test(String(c.title)))!;
    expect(String(created.prompt)).toContain("done_with_concerns");
  });
  it("accepts a clean pass, records non-blocking findings as open items, and does not wake the Lead with the review", async () => {
    const r = await reported();
    await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "non_blocking", file: "src.ts", line: 1, issue: "name could be clearer" }] });
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("accepted");
    expect(ops(r, "open_item")).toHaveLength(1);
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(false);
  });
  it("sends a first failed review to the Peer with the filter line, not to the Lead", async () => {
    const r = await reported();
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", line: 1, issue: "wrong value", ...REAL }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(false);
    const msg = r.toPeer().find((t) => t.includes("Review of T1"))!;
    expect(msg).toContain("wrong value");
    expect(msg).toMatch(/fix the rule of each finding/i);
    expect(msg).toMatch(/slp_challenge/);
  });
  it("wakes the Lead for a pass with a finding outside the spec", async () => {
    const r = await reported();
    await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "outside_spec", file: "src.ts", issue: "slow on big input" }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(true);
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).not.toBe("accepted");
  });
  it("wakes the Lead with the reason when the auto-accept is refused", async () => {
    const r = await reported();
    writeFileSync(join(r.peer.worktree!, "stray.ts"), "x"); // uncommitted changes refuse slp_accept
    await r.review({ verdict: "pass", blocking: 0, findings: [] });
    expect(r.toLead().some((t) => t.includes("Review of T1") && t.includes("uncommitted changes"))).toBe(true);
  });
  it("wakes the Lead when the failed task's Peer is gone", async () => {
    const r = await reported();
    r.ctx.identities.retire(r.peer.tokenHash);
    await r.review({ verdict: "fail", blocking: 1, findings: [{ severity: "blocking", spec: "C1", file: "src.ts", issue: "x", ...REAL }] });
    expect(r.toLead().some((t) => t.includes("Review of T1"))).toBe(true);
  });
  it("behaves as rev 5.34 with the flag off", async () => {
    const r = await reported("done", {});
    expect(r.toLead().some((t) => /T1 committed [0-9a-f]{7}, verify exit 0/.test(t))).toBe(true);
    expect(r.reviewer()).toBeNull();
  });
});
```

Use the identity registry's existing method for retiring if it is not named `retire` (`grep -n "retire\|remove" server/identity.ts`). If `paseo.created` entries carry no `title` or `prompt`, match on the field `FakePaseo` records (`grep -n "created.push" test/helpers.ts`).

Add one more test for the third fail. Seed two earlier failed reviews of T1 on the same task, then call `review` with a fail, and assert that the Lead gets "Review of T1" with "has failed 3 reviews". Seed them with the pattern `test/hooks.test.ts:421` uses for counted failed reviews.

- [ ] **Step 2: Run them.** `npx vitest run test/autopilot.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement `server/autopilot.ts`.**

```ts
import { appendPlugin, leadAddress, notify, refreshDigest, type Ctx } from "./context";
import type { Identity } from "./identity";
import type { SlpEvent } from "./store/events";
import { deriveFeature } from "./store/derive";
import { acceptTask, failedReviewCount, RETHINK_AFTER_FAILS, spawnTaskReview } from "./tools/work";

export const autopilotOn = (ctx: Ctx): boolean => ctx.config.flags.leadAutopilot;

const leadOf = (ctx: Ctx, project: string, feature: string): Identity | null => ctx.identities.current("lead", project, feature) ?? null;

/** The latest report of the task's current Peer: its status decides what the plugin may do alone. */
function peerReport(ctx: Ctx, project: string, feature: string, taskId: string): SlpEvent | undefined {
  const events = ctx.stores.feature(project, feature).all();
  const agent = deriveFeature(feature, events).tasks.get(taskId)?.agentId;
  return [...events].reverse().find((e) => e.kind === "report" && e.data.task === taskId && e.by_agent === agent);
}

/**
 * Rev 5.35 (Part 1): after a green commit (or a pre-review that found nothing), the plugin starts the task's reviewer, as the Lead did
 * with slp_spawn. A done_with_concerns report's concern goes to the reviewer. On any error the Lead gets the notice it would have got.
 */
export async function autoReview(ctx: Ctx, project: string, feature: string, taskId: string, notice: string): Promise<boolean> {
  const lead = leadOf(ctx, project, feature);
  const report = peerReport(ctx, project, feature, taskId);
  if (!lead || (report && report.data.status === "blocked")) return false;
  const note = report?.data.status === "done_with_concerns"
    ? `The Peer reported done_with_concerns: ${String(report.data.message ?? "")}. Check that concern as part of the review.`
    : `Review ${taskId}.`;
  try {
    await spawnTaskReview(ctx, lead, feature, taskId, note);
    const commit = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(taskId)?.lastCommit ?? null;
    appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "auto_review", task: taskId, commit, summary: `${taskId}: reviewer started by the plugin` } });
  } catch (error) {
    notify(ctx, leadAddress(project, feature), `${notice}\nThe plugin could not start the reviewer: ${error instanceof Error ? error.message : String(error)}. Spawn it with slp_spawn.`);
  }
  return true;
}

const FILTER = "Fix the rule of each finding, not only the cases named. Check each finding against the spec, the D# and the rulings first: if one contradicts them, slp_challenge it instead of fixing it. Then slp_report.";

/**
 * Rev 5.35 (Part 1): a clean pass with a done report is accepted by the plugin (non-blocking findings become open items);
 * a first or second fail with nothing outside the spec goes straight to the Peer. Everything else, and any refusal, reaches the Lead.
 */
export async function routeReview(ctx: Ctx, rev: Identity, review: SlpEvent, notice: string): Promise<boolean> {
  const project = rev.project; const feature = rev.feature!; const taskId = rev.task!;
  const findings = (review.data.findings as Array<{ severity: string }> | undefined) ?? [];
  const blocking = Number(review.data.blocking ?? 0);
  const outside = findings.filter((f) => f.severity === "outside_spec").length;
  const commit = String(review.data.commit);
  if (outside) return false;
  if (review.data.verdict === "pass" && blocking === 0) {
    if (peerReport(ctx, project, feature, taskId)?.data.status !== "done") return false;
    const lead = leadOf(ctx, project, feature);
    if (!lead) return false;
    try {
      await acceptTask(ctx, lead, taskId);
    } catch (error) {
      notify(ctx, leadAddress(project, feature), `${notice}\nThe plugin could not accept ${taskId}: ${error instanceof Error ? error.message : String(error)}`);
      return true;
    }
    appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "auto_accept", task: taskId, commit, summary: `${taskId}: accepted by the plugin after a clean review` } });
    for (const f of findings) appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "open_item", task: taskId, commit, finding: f, summary: `${taskId}: open item from its review` } });
    await afterAccepted(ctx, project, feature);
    refreshDigest(ctx, project, feature);
    return true;
  }
  const fails = failedReviewCount(ctx.stores.feature(project, feature).all(), taskId);
  if (fails >= RETHINK_AFTER_FAILS) return false;
  const task = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(taskId);
  if (!task?.agentId || !ctx.identities.byAgent(task.agentId)) return false;
  notify(ctx, { role: "peer-impl", project, feature, task: taskId }, `${notice}\n${FILTER}`);
  appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "fail_forwarded", task: taskId, commit, fails, summary: `${taskId}: failed review ${fails} sent to its Peer` } });
  return true;
}

/** Defined in Task 7 (ready tasks and the final review); a no-op until then. */
export async function afterAccepted(_ctx: Ctx, _project: string, _feature: string): Promise<void> {}
```

Export `failedReviewCount` and `RETHINK_AFTER_FAILS` from `tools/work.ts` if they are module-private.

- [ ] **Step 4: Hook it in.**
- `hooks.ts`, in the `if (!held)` block (~line 121), before `notify(… leadAddress …)`:

```ts
// Rev 5.35 (Part 1): a green commit goes to a reviewer the plugin starts; the Lead hears of the review's outcome only when it needs judgment.
if (out.evidenceOk === true && autopilotOn(ctx) && await autoReview(ctx, ident.project, feature, ident.task!, notice)) { /* handled */ } else
```

followed by the existing `{ … notify(…) }` block. Keep `told()` and everything after it unchanged.
- `prereview.ts` (~line 64), in the `else if (… !findings.length …)` branch: compute the notice as now; then `if (!(autopilotOn(ctx) && await autoReview(ctx, pre.project, feature, pre.task!, fullNotice))) notify(ctx, leadAddress(…), fullNotice);`, where `fullNotice` is the current text with the "Pre-review:" line. `endPrereview` is already `async`, so the `await` is allowed.
- `tools/work.ts` `finalizeReview`: make it `async` and return `Promise<boolean>`. Build the notice text into `const text = …` (the current template). For a task review (`!final`), when `autopilotOn(ctx)`: `if (await routeReview(ctx, rev, review, text)) { refreshDigest(…); return true; }`. Then `notify(…, text)` as before. Update its callers (`grep -n "finalizeReview(" server`) to `await` it; they are in async hook functions.

- [ ] **Step 5: Run.** `npx vitest run test/autopilot.test.ts test/hooks.test.ts test/prereview.test.ts test/tools.work.test.ts && npx tsc --noEmit`. Expected: PASS. Existing tests run with the flag off.

- [ ] **Step 6: Commit.** `git add plugin/server/autopilot.ts plugin/server/hooks.ts plugin/server/prereview.ts plugin/server/tools/work.ts plugin/test/autopilot.test.ts && git commit -m "feat(plugin): rev 5.35 autopilot spawns task reviews, accepts clean passes, sends early fails to the Peer"`

---

### Task 7: Ready tasks, final review and the merge queue (Part 1)

**Files:**
- Modify: `plugin/server/autopilot.ts` (replace the `afterAccepted` stub)
- Modify: `plugin/server/mergeQueue.ts:201` (success notice)
- Test: `plugin/test/autopilot.test.ts`

**Interfaces:**
- Produces:
  - `readyTasks(st: FeatureState, project: string): string[]`. These are tasks whose status is `pending` or `stale`, whose dependencies are accepted (or whose hypotheses are confirmed), that are not queued, and that share no path with a running task. It ignores the `peersPerFeature` cap; the notice says the cap.
  - The ops event `{type: "ready_notified", tasks: string[]}`.
  - `afterAccepted(ctx, project, feature): Promise<void>` sends at most one Lead message:
    - when every task is accepted or dropped: `All tasks are accepted or dropped. Open items from reviews: …. Decide them (a fix task in a plan patch, or slp_rule), then spawn the final review (slp_spawn {role: "peer-review", final: true}).` Without `flags.finalReview`, the last sentence is "then tell the Supervisor the feature is ready for QA.";
    - otherwise, when the ready set has an id not in the last `ready_notified`: `Ready to start: T5, T6 (up to N Peer-impls at once). Write each brief and slp_spawn them.` It also appends `ready_notified`.

- [ ] **Step 1: Write the failing tests** in `test/autopilot.test.ts`:

```ts
it("after an auto-accept, tells the Lead once which tasks are ready", async () => {
  const r = await reported();
  await r.review({ verdict: "pass", blocking: 0, findings: [] });
  const ready = r.toLead().filter((t) => t.startsWith("[SLP plugin] Ready to start: T2"));
  expect(ready).toHaveLength(1);
  await afterAccepted(r.ctx, "demo", "cache");
  await r.ctx.router.flush();
  expect(r.toLead().filter((t) => t.includes("Ready to start"))).toHaveLength(1);
});
it("after the last task, asks the Lead for the final review with the open items", async () => {
  const r = await reported("done", { flags: { leadAutopilot: true, finalReview: true } });
  r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "drop T2", reason: "r", cost_if_wrong: "c", drop: ["T2"] } }, new Date());
  await r.review({ verdict: "pass", blocking: 0, findings: [{ severity: "non_blocking", file: "src.ts", issue: "rename x" }] });
  const msg = r.toLead().find((t) => t.includes("All tasks are accepted or dropped"))!;
  expect(msg).toContain("rename x");
  expect(msg).toContain('final: true');
});
```

For the merge queue, follow `test/tools.work.test.ts`'s existing merge-queue test setup (`grep -n "merge queue" test/tools.work.test.ts`). Add a case where a behind task is auto-accepted. Assert that after the queue runs, the Lead does not get "merged into" but does get "Ready to start" when a task became ready. Also assert that a queue failure ("went back to its Peer") still reaches the Lead.

- [ ] **Step 2: Run them.** Expected: FAIL (stub sends nothing).

- [ ] **Step 3: Implement** in `autopilot.ts`:

```ts
import { isRunning, sharedPaths, touchedFiles } from "./parallel";
import type { FeatureState } from "./store/derive";

export function readyTasks(st: FeatureState, project: string): string[] {
  const running = [...st.tasks.values()].filter(isRunning);
  return [...st.tasks.values()].filter((t) => (t.status === "pending" || t.status === "stale") && !t.queued
    && t.dependsOn.every((d) => st.tasks.has(d) ? st.tasks.get(d)!.status === "accepted" || st.tasks.get(d)!.status === "dropped" : st.premises.get(d)?.kind !== "hypothesis" || st.premises.get(d)!.status === "confirmed")
    && !running.some((u) => sharedPaths(touchedFiles(t), touchedFiles(u)).length)).map((t) => t.id);
}

/** Rev 5.35 (Part 1): what the Lead must do next after the plugin accepted a task: start newly ready tasks, or the final review. One message, never the same twice. */
export async function afterAccepted(ctx: Ctx, project: string, feature: string): Promise<void> {
  const events = ctx.stores.feature(project, feature).all();
  const st = deriveFeature(feature, events);
  const tasks = [...st.tasks.values()];
  if (tasks.length && tasks.every((t) => t.status === "accepted" || t.status === "dropped")) {
    if (events.some((e) => e.kind === "ops" && e.data.type === "ready_notified" && e.data.final === true && e.seq > (st.plan?.seq ?? 0))) return;
    const items = events.filter((e) => e.kind === "ops" && e.data.type === "open_item").map((e) => { const f = e.data.finding as { file?: string; line?: number; issue?: string }; return `- ${String(e.data.task)}: ${f.file ?? ""}${f.line ? `:${f.line}` : ""} ${f.issue ?? ""}`; });
    const next = ctx.config.flags.finalReview ? 'then spawn the final review (slp_spawn {role: "peer-review", final: true}).' : "then tell the Supervisor the feature is ready for QA.";
    notify(ctx, leadAddress(project, feature), `All tasks are accepted or dropped.${items.length ? `\nOpen items from reviews:\n${items.join("\n")}\nDecide them (a fix task in a plan patch, or slp_rule),` : ""} ${next}`);
    appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "ready_notified", tasks: [], final: true, summary: "all tasks done; final step asked of the Lead" } });
    return;
  }
  const ready = readyTasks(st, project);
  const last = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "ready_notified" && e.seq > (st.plan?.seq ?? 0));
  const seen = new Set((last?.data.tasks as string[] | undefined) ?? []);
  if (!ready.some((id) => !seen.has(id))) return;
  const cap = ctx.config.limits.peersPerFeature;
  notify(ctx, leadAddress(project, feature), `Ready to start: ${ready.join(", ")} (up to ${cap} Peer-impl${cap === 1 ? "" : "s"} at once). Write each brief and slp_spawn them.`);
  appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "ready_notified", tasks: ready, summary: `ready: ${ready.join(", ")}` } });
}
```

`notify` prefixes `[SLP plugin] ` (check `context.ts` `notify`). If it does not, change the test's `startsWith` to `includes`.

In `mergeQueue.ts` line 201, replace the success notify:

```ts
// Rev 5.35 (Part 1): a task the plugin accepted lands without waking the Lead; it hears what to start next instead.
const auto = ctx.stores.feature(project, feature).all().some((e) => e.kind === "ops" && e.data.type === "auto_accept" && e.data.task === t.id && e.data.commit === t.lastCommit);
if (auto && ctx.config.flags.leadAutopilot) await afterAccepted(ctx, project, feature);
else notify(ctx, lead, `${t.id} merged into …`); // unchanged text
```

Import `afterAccepted` from `./autopilot`. If `mergeQueue.ts` and `autopilot.ts` end up importing each other at module load, move `afterAccepted` and `readyTasks` into a new `server/nextStep.ts` imported by both.

Note: `routeReview` calls `afterAccepted` right after `acceptTask`. When `acceptTask` only queued the task (behind branch), `afterAccepted` finds nothing new and the merge queue calls it again after the merge. Check that the first call sends nothing for a queued task: a queued task is not `accepted`, so "all done" is false, and the ready set does not change.

- [ ] **Step 4: Run.** `npx vitest run test/autopilot.test.ts test/tools.work.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add plugin/server/autopilot.ts plugin/server/mergeQueue.ts plugin/test/autopilot.test.ts && git commit -m "feat(plugin): rev 5.35 the Lead hears once which tasks are ready, and when the final review is due"`

---

### Task 8: Digest line and role prompts (Parts 1–3)

**Files:**
- Modify: `plugin/server/store/digest.ts` (one line for open items)
- Modify: `plugin/server/prompts/lead.ts` (lines ~86–108)
- Modify: `plugin/server/prompts/supervisor.ts` (plan approval rule, ~line 59)
- Test: `plugin/test/digest.test.ts`, `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes: ops `open_item`, `auto_accept` (Task 6).
- Produces: digest line `Open items: N (from passed reviews; decide before the final review)`, present only when N > 0 and the final review has not run.

- [ ] **Step 1: Write the failing tests.**

`test/digest.test.ts`: add two `ops/open_item` events to a feature's log and assert that the digest contains `Open items: 2`.

`test/prompts.test.ts`:

```ts
describe("rev 5.35 prompts", () => {
  it("Lead: autopilot, touch by ruling, plan patches, current-state plans, no routine reports", () => {
    const p = leadPrompt("f");
    expect(p).toMatch(/the plugin starts each task's reviewer/);
    expect(p).toMatch(/accepts a clean pass/);
    expect(p).toMatch(/slp_rule with touch/);
    expect(p).toMatch(/patch: base, changes/);
    expect(p).toMatch(/current state only/);
    expect(p).toMatch(/Do not report routine progress to the Supervisor/);
  });
  it("Supervisor: the approval note carries what it tells the Lead", () => {
    expect(supervisorPrompt("demo", "f")).toMatch(/slp_approve_plan with note/);
  });
});
```

If `leadPrompt` takes flags (the survey prompt does), pass the default config's flags as the existing Lead tests do (`grep -n "leadPrompt(" test/prompts.test.ts`). The Lead text in Step 3 applies when `flags.leadAutopilot` is on. With it off, keep line 94's rule ("When the plugin reports a commit with green evidence, call slp_spawn …") as it is. Assert both ways: `promptFor(ident("lead"), { leadAutopilot: false })` still contains `call slp_spawn with role "peer-review"`.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.**

`digest.ts`: count `ops/open_item` events with seq greater than the last `review` event that has `final: true` (zero when none). When the count is positive, add `Open items: N (from passed reviews; decide before the final review)` next to the existing task lines.

`lead.ts`: add a constant and include it when `flags.leadAutopilot` (follow how `LEAD_SPEC_DESIGN` and the survey text are switched by flags):

```ts
const LEAD_AUTOPILOT = `- Rev 5.35, the plugin runs the routine steps. After a green commit the plugin starts each task's reviewer; you do not spawn it. It accepts a clean pass (no blocking finding, nothing outside the spec, the Peer reported done) and records non-blocking findings as open items. It sends a task's first and second failed review to its Peer, which fixes the rules or challenges a finding that contradicts the spec. You hear of a review when it needs you: a third fail, a finding outside the spec, a done_with_concerns report, or a refusal. You also hear once when tasks become ready (write each brief and slp_spawn them) and once when every task is accepted or dropped (decide the open items, then the final review).
- To let a task touch more files, call slp_rule with touch: [{task, add: [paths]}]; it needs no plan version. Use a plan version for anything else: new or dropped tasks, a changed outcome, verify or dependency, a contract.
- Send a plan version as a patch: base, changes (one short line per change), tasks (only new or changed ones, in full), drop, sections ([{heading, markdown or null}]). The plugin builds the full plan. Keep the plan the current state only: no "Changes from vN" section, no ruling text copied in (name the R#).
- Do not report routine progress to the Supervisor (reviews, accepts, a Peer fixing findings); it reads the watch pack. Message it for a decision of its or the human's, a challenge, a change of scope or cost, a third failed review, and when the feature is done.`;
```

When the flag is on, drop line 94's sentence "When the plugin reports a commit with green evidence, call slp_spawn with role "peer-review" for that task." Keep "Accept with slp_accept only when that review has no blocking findings." (the Lead still accepts what it is woken for).

`supervisor.ts`, in the plan-approval bullet (~line 59), append: `Approve with slp_approve_plan with note: what you tell the Lead about the plan goes in the note, in the same message; do not send it separately (rev 5.35).`

- [ ] **Step 4: Run.** `npx vitest run test/digest.test.ts test/prompts.test.ts test/specSections.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add plugin/server/store/digest.ts plugin/server/prompts/lead.ts plugin/server/prompts/supervisor.ts plugin/test/digest.test.ts plugin/test/prompts.test.ts && git commit -m "feat(plugin): rev 5.35 Lead and Supervisor prompts, open items in the digest"`

---

### Task 9: Guide, spec status, whole suite

**Files:**
- Modify: `docs/guide.md` (the config flags list and the Lead's flow, wherever `preReview` is described)
- Modify: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` line 4 (status: built; spec approved 2026-12-17)

- [ ] **Step 1: Update the guide.** Add `flags.leadAutopilot` (default true) under the flags, one sentence each: what the plugin does alone (review spawn, clean-pass accept, early fails to the Peer); `slp_rule touch`; `slp_plan` patch; `slp_approve_plan note`; and "set `flags.leadAutopilot: false` in `~/.slp/config.json` to go back to the Lead doing each step".

- [ ] **Step 2: Update the spec status.** Line 4 becomes `rev 5.35, anh duyệt spec 2026-12-17 ("Duyệt, lập plan"); đã code, chưa reload`.

- [ ] **Step 3: Run everything.** `npx tsc --noEmit && npx vitest run` (takes about 3 minutes; run it in the background if the shell times out). Expected: every file passes, about 1056 + new tests.

- [ ] **Step 4: Commit.** `git add docs/guide.md docs/superpowers/specs/2026-10-21-slp-paseo-design.md && git commit -m "docs: rev 5.35 guide and spec status"`

---

## After the plan (not a task)

- Commit the spec paragraphs (§6.13, §11.16, the rev list line) together with Task 9 if they are still uncommitted.
- Reload the plugin when no SLP agent is mid-turn. Then send "tiếp tục" to the five paused agents listed in memory `slp-paused-2026-12-17`.
- Live check (spec §11.16): continue p7, then run `python3 -I ~/slp-spike/token-measure/lead_drill.py grasp p7-trace-viewer`. Compare the Lead's wakes by type and $ per task with 2026-12-17 (65$, 42 "committed" wakes, 16 plan versions).
