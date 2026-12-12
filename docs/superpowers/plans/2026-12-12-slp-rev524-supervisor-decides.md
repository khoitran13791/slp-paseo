# SLP rev 5.24: the Supervisor decides small things — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After the first spec approval the human is asked only about what is on their side of line A. The Supervisor resolves the other spec-level challenges itself, approves a spec version that only carries its amendments, asks once, and the ship package lists everything it decided alone.

**Architecture:**
- A new pure module `server/decidedAlone.ts` holds the wording of line A (`LINE_A`, one string for the prompt and for every tool message that states the line) and reads the event log for two things: which challenges the Supervisor accepted as amendments, and what the ship package prints under "Decided without you".
- `slp_resolve` lets the Supervisor close a spec-level challenge that the Lead or a Peer raised (reject, or accept as an amendment, with an optional replacement premise). The event carries `decided_by: "supervisor"`. A challenge the Supervisor itself raised is its question to the human and is never closed this way.
- A new event kind `spec_approved`, written only by the Supervisor through a new tool `slp_approve_spec`, approves the latest spec version exactly as the human's `approve_spec` does. `slp_plan`, `slp_spawn` and `slp_accept` read the same `approved` flag, so they are no longer held.
- `messageUsed` (`server/quote.ts`) lets `supersede`, `keep` and `settle` decisions share one human message. `slp_settle` keeps the check Part 1 gave it (a message that approved the spec or the ship backs no settlement); the two agree.
- "Ask once" and the brainstorm rule are prompt text and one line of the watch pack. The plugin stops pinging the human at once for a spec version the Supervisor may approve.
- Old events are untouched: a log from before this revision has no `spec_approved` and no `decided_by`, so no challenge and no spec version lists as decided alone, and every approval in it is the human's. Its brief decisions with source "self" do list, as brainstorm assumptions: they are exactly that.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types).

**Spec:** `research_notes/rev523-decisions.md`, section "Part 2: the Supervisor decides small things" and "Open points", line A (approved by the human on 2026-12-12). The main spec `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` gets its rev 5.24 text in Task 9 of this plan. Part 1 has its own plan (`2026-12-12-slp-rev523-findings-and-spec.md`); Parts 3 and 4 will have theirs.

## Global Constraints

- Work in `plugin/`. Run `npm run typecheck` and `npm test` there.
- Line A, word for word in the Supervisor's prompt. To the human: the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship. Everything else is the Supervisor's.
- The two gates do not change: the human approves the first spec version and the ship, each with a message of its own, checked by `findHumanQuote` as today. `slp_human_decision` is not changed.
- The plugin cannot read a spec for meaning. It trusts the Supervisor's statement (rev 5.17 trust model) and prints it in the ship package.
- Exactly three new refusals, each named in "New refusals" below. Do not add others. Where an input is wrong but harmless (an amendment id that is not a challenge the Supervisor accepted, a `replacement` where none applies), the tool records what is true and says so in its result; it does not refuse.
- Every tool message that states line A states it in full, from `LINE_A`. No message shortens it.
- The event log of a feature that was running before the plugin reload needs no migration and reads correctly. Its agents are another matter (ruling 13): an agent started before the reload keeps the prompt and the pre-approved tool list it was created with (`agentConfig.ts` sets both at creation).
- Files, prompts, tool messages and commit messages are in English. The main spec is in Vietnamese; edit it in Vietnamese.
- The plugin loads from the main checkout and real features are running. Do not reload it in Paseo; Task 10 says when.

## Before you start

- Part 1 (rev 5.23) must be finished on its branch: its Tasks 1 to 7 committed, so that `slp_ship_package` already has `${outsideSection}` and `slp_settle` exists. Do not start while Part 1's agents are still committing in the worktree. Cut a new branch from Part 1's head, for example `feat/rev-5.24-supervisor-decides`.
- Run `cd plugin && npm run typecheck && npm test` and note the count. Expected at Part 1's head `0e44fc9`: 798 passed, 1 skipped. This plan adds 33 tests.
- The code in this plan was run on 2026-12-12 in a scratch copy of `plugin/`, first at commit `ea8d554` (Part 1 through its Task 5), then merged onto Part 1's head `0e44fc9` (its final-review fixes included): typecheck clean, 831 passed, 1 skipped (798 before); the pre-flight review's changes of 2026-12-12 are included in that run. Every quoted "old" text of this plan occurs exactly once at `0e44fc9`. Find each place by the quoted text, not by line number.

## Rulings (where the decisions file leaves it to the plan)

1. **Who resolves.** The Supervisor may resolve an open spec-level challenge that a Peer or the Lead raised. One `slp_resolve` closes every open spec-level challenge of theirs on the same target. It never closes a challenge the Supervisor raised: that one is the Supervisor's question to the human (it feeds "Waiting on human" and the reminder), and only `slp_human_decision` closes it. When one stays open, the result and the message to the Lead say so, and tasks parked on the target stay parked. For a correction of its own the Supervisor raises no challenge (raising one pings the human at once): it sends the correction to the Lead and approves the version with `slp_approve_spec`. The Lead still cannot resolve a spec-level challenge. Plan-level challenges keep the parent-role rule.
2. **What "accepted as an amendment" records.** A `challenge_resolved` event with `outcome: "accepted"` and `decided_by: "supervisor"`. With the optional `replacement` premise the challenged premise is replaced at once (a `supersede` event; the new premise has source "supervisor"), as the human's `supersede` does; when the target is not a premise the replacement is a new premise that takes effect once an approved spec version names it. Without `replacement` only the challenge closes and the spec text changes in the Lead's next version. A `replacement` sent where none applies (with "rejected", or on a plan-level challenge) is not recorded, and the tool's result says "Replacement ignored" and why.
3. **A decision the human made.** Replacing a premise whose source is "human" is refused: this is the one part of line A the plugin can read. Rejecting a challenge on such a premise, or accepting an amendment that leaves the premise standing, is the Supervisor's (trusted).
4. **The shape of `slp_approve_spec`.** `{version, changes, amendments}`. `version` is the version the Supervisor checked (see refusal 3). `changes` is its one-line statement, printed in the ship package. `amendments` are ids of challenges it accepted; the list may be empty, because a version can change without a challenge behind it (a fix settled under rev 5.23, a QA point, a corrected baseline). Any string is taken; one that is not such a challenge is left out of the record and named in the tool's result. The event also records `activated`: the premises this approval puts in force (a Lead premise of the new version, a brief premise added after the first approval). The human saw no walkthrough of them, so the ship package prints each with its title on the version's line. **In practice, for the human:** after your first approval the Supervisor can approve any later spec version on its own statement that nothing in it is on your side of line A; the plugin does not check that statement, and the ship package prints it together with the premises that approval put in force.
5. **"The first version"** means no version of this feature's spec has been approved yet. If v1 went back to the Lead and the human first approves v2, v2 is the first approval.
6. **A new event kind**, `spec_approved`, like `plan_approved`. A `human_decision` always holds the human's quoted words, so the Supervisor's approval does not go there.
7. **Which decisions share a message.** `supersede`, `keep` and `settle`. `approve_spec` and `approve_ship` keep a message of their own (the design). `change_goal` and `ship_without_pr` also stay as today, one message each: the design did not ask to loosen them. `slp_settle` is not changed: its own check, as Part 1's final fix left it, refuses only a message that approved the spec or the ship, which is what its text says.
8. **Waiting on the human for a later spec version.** The plugin cannot know whether the Supervisor will approve a version or pass it up. For a version that follows an approved one it sends no notification at once. After `limits.humanReminderMinutes` the one reminder goes out as today: the Supervisor is told to approve it or remind the human, and the human gets the one notification. Cost: when such a version is the human's, they no longer get the plugin's immediate notification, only the Supervisor's message in its tab and the reminder. The human accepted this cost on 2026-12-12.
9. **Brainstorm assumptions** need no new record. An "I assume" line is a brief decision with source "self" (stored as "supervisor"). The ship package lists those that are still in force.
10. **"Ask once" is prompt text.** The plugin cannot see or stop a message the Supervisor writes to the human. The set that remembers which waits were reminded stays in memory, so a plugin reload can send the reminder once more; that is not changed here.
11. **The ship package section** stands after "Found outside the spec" and before "Rulings", and is absent when the Supervisor decided nothing alone.
12. **The challenge nudges of `hooks.ts`** keep their timing (the Lead after `limits.challengeAnswerMinutes`, the Supervisor after twice that) and get true words for a spec-level challenge: the Lead is told it cannot resolve it and should escalate or remind the Supervisor; the Supervisor is told to decide it or take it to the human. Plan-level nudges are unchanged. Not changed: `slp_challenge`'s result for the Supervisor ("Now ask the human"), which it now reaches only for an item it takes to the human.
13. **Agents started before the reload.** Paseo fixes an agent's system prompt and its pre-approved tools when the agent is created. A Supervisor that was running before the reload therefore (a) still follows the old prompt: it asks the human about every spec version and every spec-level challenge, ends every message with "Việc của m", and reports every watch tick; (b) can call `slp_approve_spec` only through a permission popup the human must answer, because the tool is not on its pre-approved list; (c) is told by the new `slp_spec` and `slp_challenge` messages to do what its prompt forbids; while (d) the plugin already stops the immediate notification for a later spec version (ruling 8). So the reload happens when no feature is in flight, or each running feature's Supervisor (and Lead, for its prompt) is handed to a fresh agent right after it with `slp_checkpoint`, which creates the replacement with the new prompt and tool list. Task 10 says how.

## New refusals

| # | Where | When | Why |
|---|---|---|---|
| 1 | `slp_approve_spec` | no version of the spec was ever approved | The design: "the human still approves the first version"; "No change to the two gates". |
| 2 | `slp_resolve` by the Supervisor, with `replacement` | the challenged premise has source "human" | The message tells the Supervisor to raise its own `slp_challenge` on that premise, so the wait on the human shows and is reminded. Line A: "a change to behaviour the human decided (a D# with source "human")" goes to the human. In the five runs the human answered 16 spec changes; the ones that changed their own decisions must still reach them. The human confirmed this refusal on 2026-12-12 ("giữ từ chối số 2"). |
| 3 | `slp_approve_spec` | `version` is not the latest spec version | The Lead can write a new version between the Supervisor's check and its call; the approval would then cover a version nobody read. The same hazard at the human's gate was real (rev 5.14, H-1: "duyệt v1" typed after v2 approved v2). `slp_approve_plan` takes the sha for the same reason. |

Changed text, not new:
- The Lead's `slp_resolve` on a spec-level challenge is still refused, and now says who decides.
- `slp_resolve` on a spec-level challenge the Supervisor itself raised is still refused (before this revision every spec-level challenge was), and now says that only the human's answer closes it.
- `slp_plan`, `slp_spawn` and `slp_accept` still refuse while the latest spec version is not approved, and now say who it waits for.
- `slp_approve_spec` on a halted feature is refused with the same words `slp_approve_plan`, `slp_plan` and `slp_spec` use ("feature … is halted"); with no spec at all it says "no spec to approve", the words `slp_human_decision` uses.

`slp_settle` gets no new refusal: it is not touched.

## Review Focus

1. **A feature that was running before the reload.** Its log has no `spec_approved` and its resolved challenges have no `decided_by`. No challenge and no spec version may be listed as decided alone (its brief decisions with source "self" do list, as assumptions), its approved spec must stay approved, and a later version must be approvable by the Supervisor. Tests in Task 1 (old log) and Task 4 (old log, derive).
2. **A newer spec version arrives while the Supervisor approves the one it read.** The approval must not land on the unread version. Tests in Task 4 (a `spec_approved` for an older version approves nothing) and Task 5 (the tool refuses a version that is not the latest).
3. **A question to the human is open on the same target.** The Supervisor raised C1 on D1 to ask the human; the Lead then escalates C2 on D1; the Supervisor rejects C2. C1 must stay open and keep waiting on the human, and the Supervisor must not be able to close its own question. Test in Task 3.
4. **A Peer raised the challenge the Supervisor closes.** The Supervisor has no edge to a Peer; the news must go to the Lead, and nothing may be written before a refusal. Test in Task 3 (a Peer's C1 and the Lead's C2 close together; the Lead is told; the refused replacement leaves the log as it was).
5. **A spec version the Supervisor never approves.** The human must not be pinged at once, and the wait must still surface once. Test in Task 6.

---

### Task 1: `decidedAlone.ts`, line A in one place, and the `spec_approved` event kind

**Files:**
- Create: `plugin/server/decidedAlone.ts`
- Modify: `plugin/server/store/events.ts` (`EVENT_KINDS`)
- Modify: `plugin/server/authority.ts` (who may write `spec_approved`)
- Test: `plugin/test/decidedAlone.test.ts` (new), `plugin/test/authority.test.ts`

**Interfaces:**
- Consumes: `SlpEvent` from `server/store/events.ts`; `FeatureState` from `server/store/derive.ts` (fields used: `challenges`, `premises`).
- Produces:
  - `LINE_A: string`, the full wording of what goes to the human.
  - event kind `"spec_approved"`, writer: the Supervisor only. Its `data` (written in Task 5): `{ sha256: string; version: number; changes: string; amendments: string[]; activated: string[] }` (`activated`: ids of the premises the approval put in force).
  - the shape of a Supervisor-decided `challenge_resolved` (written in Task 3): `data: { outcome: "accepted" | "rejected"; reason: string; decided_by: "supervisor"; replacement?: string }`, `refs: [challengeId]`.
  - `supervisorAccepted(events: readonly SlpEvent[]): string[]`
  - `decidedAloneLines(events: readonly SlpEvent[], st: FeatureState): string[]`

- [ ] **Step 1: Write the failing tests**

Create `plugin/test/decidedAlone.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { decidedAloneLines, LINE_A, supervisorAccepted } from "../server/decidedAlone";
import { deriveFeature } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";

let seq = 0;
const ev = (kind: string, data: Record<string, unknown>, extra: Partial<SlpEvent> = {}): SlpEvent =>
  ({ seq: ++seq, ts: new Date(Date.UTC(2026, 11, 12, 0, 0, seq)).toISOString(), feature: "cache", kind, id: null, by_role: "supervisor", by_agent: "sup-1", refs: [], supersedes: null, data, ...extra }) as unknown as SlpEvent;
const premise = (id: string, title: string, source: string, origin?: string) => ev("premise", { kind: "decision", title, source, ...(origin ? { origin } : {}) }, { id });
const spec = (version: number, sha: string, premises: string[] = []) => ev("spec", { version, sha256: sha, path: "p", premises }, { by_role: "lead" });
const humanOk = (sha: string) => ev("human_decision", { decides: "approve_spec", target: sha, quote: "ok" });
const challenge = (id: string, target: string) => ev("challenge", { target, level: "spec" }, { id, by_role: "lead" });
const resolved = (id: string, outcome: string, reason: string, more: Record<string, unknown> = { decided_by: "supervisor" }) => ev("challenge_resolved", { outcome, reason, ...more }, { refs: [id] });
const lines = (events: SlpEvent[]) => decidedAloneLines(events, deriveFeature("cache", events));

describe("what the Supervisor decided without the human (rev 5.24)", () => {
  it("reads a log from before rev 5.24: a challenge the human decided is not listed, a brainstorm choice of the Supervisor's is", () => {
    const events = [premise("D1", "memory cache", "human", "brief"), premise("D2", "TTL 60 s", "supervisor", "brief"), spec(1, "s1", ["D1", "D2"]), humanOk("s1"), challenge("C1", "D1"), resolved("C1", "rejected", "ok", {})];
    expect(lines(events)).toEqual(["- Assumed in the brainstorm: D2 TTL 60 s"]);
    expect(supervisorAccepted(events)).toEqual([]);
    expect(lines([])).toEqual([]);
  });
  it("states line A in full, in one place", () => {
    expect(LINE_A).toBe('the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship');
  });
  it("lists each challenge the Supervisor resolved, and puts the challenges one decision closed on one line", () => {
    const events = [
      challenge("C1", "D1"), challenge("C2", "D1"), resolved("C1", "rejected", "the brief already\nsays so"), resolved("C2", "rejected", "the brief already\nsays so"),
      challenge("C3", "contract:auth-api"), resolved("C3", "accepted", "the field name matches what T2 shipped"),
    ];
    expect(lines(events)).toEqual([
      "- C1, C2 on D1: rejected. Why: the brief already says so",
      "- C3 on contract:auth-api: accepted as an amendment. Why: the field name matches what T2 shipped",
    ]);
    expect(supervisorAccepted(events)).toEqual(["C3"]);
  });
  it("says which premise an accepted amendment replaced, or which one it added", () => {
    const events = [
      premise("D1", "debounce 300 ms", "lead"), spec(1, "s1", ["D1"]), humanOk("s1"),
      challenge("C1", "D1"), premise("D2", "debounce 200 ms", "supervisor", "amendment"),
      ev("supersede", { by: "supervisor" }, { supersedes: "D1", refs: ["D2"] }), resolved("C1", "accepted", "200 ms is what the bench ran", { decided_by: "supervisor", replacement: "D2" }),
      challenge("C2", "the usage line"), premise("D3", "usage says pnpm run ping", "supervisor", "amendment"), resolved("C2", "accepted", "pnpm ping runs npm's ping", { decided_by: "supervisor", replacement: "D3" }),
    ];
    expect(lines(events)).toEqual([
      "- C1 on D1: accepted as an amendment, D1 replaced by D2 (debounce 200 ms). Why: 200 ms is what the bench ran",
      "- C2 on the usage line: accepted as an amendment, new premise D3 (usage says pnpm run ping). Why: pnpm ping runs npm's ping",
    ]);
  });
  it("lists each spec version the Supervisor approved, with its statement, the challenges it names and the premises it put in force", () => {
    const events = [
      spec(1, "s1"), humanOk("s1"), spec(2, "s2"), ev("spec_approved", { sha256: "s2", version: 2, changes: "C3 wording", amendments: ["C3", "C4"], activated: [] }),
      premise("D1", "retries use a token bucket", "lead"), ev("premise", { kind: "hypothesis", title: "p95 under 50 ms", source: "lead" }, { id: "H1" }),
      spec(3, "s3", ["D1", "H1"]), ev("spec_approved", { sha256: "s3", version: 3, changes: "the verify command gained --run", amendments: [], activated: ["D1", "H1"] }),
      spec(4, "s4"), ev("spec_approved", { sha256: "s4", version: 4, changes: "typo" }),
    ];
    expect(lines(events)).toEqual([
      "- Spec changed without your approval: v2, C3 wording (challenges C3, C4)",
      "- Spec changed without your approval: v3, the verify command gained --run; put in force: D1 retries use a token bucket; H1 p95 under 50 ms",
      "- Spec changed without your approval: v4, typo",
    ]);
  });
  it("lists a brainstorm choice of the Supervisor's only while it is in force: not the human's, not a dropped or replaced one, not the Lead's", () => {
    const events = [
      premise("D1", "Redis", "human", "brief"), premise("D2", "TTL 60 s", "supervisor", "brief"), premise("D3", "keys are lowercase", "supervisor", "brief"),
      premise("D4", "never in a spec", "supervisor", "brief"), premise("D5", "uses zod", "lead"),
      spec(1, "s1", ["D1", "D2", "D3", "D5"]), humanOk("s1"),
      premise("D6", "keys keep their case", "human"), ev("supersede", { quote: "giữ nguyên hoa thường" }, { supersedes: "D3", refs: ["D6"] }),
    ];
    expect(lines(events)).toEqual(["- Assumed in the brainstorm: D2 TTL 60 s"]);
  });
});
```

In `plugin/test/authority.test.ts`, add `["supervisor", "spec_approved"]` to the end of the first list (after `["supervisor", "settle"]`), and `["lead", "spec_approved"], ["plugin", "spec_approved"]` to the end of the second list (after `["lead", "settle"]`).

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd plugin && npx vitest run test/decidedAlone.test.ts test/authority.test.ts`
Expected: FAIL. `decidedAlone.test.ts`: "Failed to resolve import ../server/decidedAlone". `authority.test.ts`: the three new cases fail (`Cannot read properties of undefined (reading 'includes')`).

- [ ] **Step 3: Add the event kind**

In `plugin/server/store/events.ts`, add `"spec_approved"` to `EVENT_KINDS` after `"spec"`:

```ts
  "brief", "premise", "human_decision", "supersede", "spec", "spec_approved", "plan", "plan_approved",
```

In `plugin/server/authority.ts`, after the `spec: ["lead"],` line:

```ts
  spec_approved: ["supervisor"], // rev 5.24: the Supervisor approves a spec version that only carries its amendments
```

- [ ] **Step 4: Write the module**

Create `plugin/server/decidedAlone.ts`:

```ts
import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";

/**
 * Line A (rev 5.24): what goes to the human. Everything else is the Supervisor's to decide, and the ship package lists it under
 * "Decided without you". One wording for the Supervisor's prompt and for every tool message that states the line.
 */
export const LINE_A = 'the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship';

const one = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim();

/** Ids of the spec-level challenges the Supervisor accepted as an amendment (slp_resolve), oldest first. */
export function supervisorAccepted(events: readonly SlpEvent[]): string[] {
  return events.filter((e) => e.kind === "challenge_resolved" && e.data.decided_by === "supervisor" && e.data.outcome === "accepted").flatMap((e) => e.refs);
}

/**
 * The lines of "Decided without you": each spec-level challenge the Supervisor resolved, each spec version it approved as amended,
 * and each choice it made in the brainstorm (a brief decision with source "self") that is still in force.
 * A log from before rev 5.24 has none of the first two (its human-decided challenges carry no decided_by); its brainstorm choices list
 * like any other feature's.
 */
export function decidedAloneLines(events: readonly SlpEvent[], st: FeatureState): string[] {
  const groups = new Map<string, { ids: string[]; text: string }>();
  for (const e of events) {
    if (e.kind !== "challenge_resolved" || e.data.decided_by !== "supervisor") continue;
    const id = e.refs[0] ?? "?";
    const target = st.challenges.get(id)?.target ?? "?";
    const repl = typeof e.data.replacement === "string" ? e.data.replacement : null;
    const title = repl ? one(st.premises.get(repl)?.title) : "";
    const how = e.data.outcome !== "accepted" ? "rejected"
      : !repl ? "accepted as an amendment"
      : `accepted as an amendment, ${st.premises.get(target)?.supersededBy === repl ? `${target} replaced by ${repl}` : `new premise ${repl}`}${title ? ` (${title})` : ""}`;
    const text = `on ${one(target)}: ${how}. Why: ${one(e.data.reason)}`;
    const g = groups.get(text);
    if (g) g.ids.push(id); else groups.set(text, { ids: [id], text });
  }
  const challenges = [...groups.values()].map((g) => `- ${g.ids.join(", ")} ${g.text}`);
  const versions = events.filter((e) => e.kind === "spec_approved").map((e) => {
    const ids = (e.data.amendments as string[] | undefined) ?? [];
    // The premises that approval put in force: the human never saw them in a walkthrough.
    const inForce = ((e.data.activated as string[] | undefined) ?? []).map((id) => `${id} ${one(st.premises.get(id)?.title)}`.trim());
    return `- Spec changed without your approval: v${Number(e.data.version)}, ${one(e.data.changes)}${ids.length ? ` (challenges ${ids.join(", ")})` : ""}${inForce.length ? `; put in force: ${inForce.join("; ")}` : ""}`;
  });
  const assumed = events
    .filter((e) => e.kind === "premise" && e.data.origin === "brief" && e.data.source === "supervisor" && e.data.kind === "decision" && st.premises.get(e.id ?? "")?.status === "active")
    .map((e) => `- Assumed in the brainstorm: ${e.id} ${one(e.data.title)}`);
  return [...challenges, ...versions, ...assumed];
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `cd plugin && npx vitest run test/decidedAlone.test.ts test/authority.test.ts && npm run typecheck`
Expected: 6 tests pass in `decidedAlone.test.ts`, every case passes in `authority.test.ts`; typecheck prints nothing after the `tsc --noEmit` line.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/decidedAlone.ts plugin/server/store/events.ts plugin/server/authority.ts plugin/test/decidedAlone.test.ts plugin/test/authority.test.ts
git commit -m "feat(plugin): what the Supervisor decided without the human, as a list (rev 5.24)"
```

---

### Task 2: one human message may back several decisions

**Files:**
- Modify: `plugin/server/quote.ts` (`messageUsed`)
- Test: `plugin/test/quote.test.ts`, `plugin/test/tools.decisions.test.ts`

`slp_settle` is not touched (ruling 7).

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `messageUsed(featureEvents, messageId, decides, target): boolean` keeps its signature. It now returns `false` when both the new decision and the one already recorded on that message are among `supersede`, `keep`, `settle`.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/quote.test.ts`, add this `describe` before `describe("verifyShipApproval", ...)`:

```ts
describe("one message, several decisions (rev 5.24)", () => {
  const d = (messageId: string, decides: string, target: string): SlpEvent =>
    ({ seq: 1, ts: "2026-12-12T04:00:00.000Z", feature: "f", kind: "human_decision", id: null, by_role: "supervisor", by_agent: "sup", refs: [], supersedes: null, data: { decides, target, quote: "ok", messageId } });
  it("lets supersede, keep and settle decisions share a message", () => {
    const events = [d("m1", "keep", "D1")];
    expect(messageUsed(events, "m1", "keep", "D2")).toBe(false);
    expect(messageUsed(events, "m1", "supersede", "D3")).toBe(false);
    expect(messageUsed(events, "m1", "settle", "R1")).toBe(false);
    expect(messageUsed([d("m2", "settle", "R1"), d("m2", "supersede", "D1")], "m2", "keep", "D2")).toBe(false);
  });
  it("leaves the spec approval, the ship approval and every other decision a message of their own", () => {
    const kept = [d("m1", "keep", "D1")];
    expect(messageUsed(kept, "m1", "approve_spec", "s1")).toBe(true);
    expect(messageUsed(kept, "m1", "approve_ship", "c1")).toBe(true);
    expect(messageUsed(kept, "m1", "change_goal", "")).toBe(true);
    expect(messageUsed(kept, "m1", "ship_without_pr", "c1")).toBe(true);
    expect(messageUsed([d("m2", "approve_spec", "s1")], "m2", "keep", "D1")).toBe(true);
    expect(messageUsed([d("m3", "approve_ship", "c1")], "m3", "settle", "R1")).toBe(true);
    expect(messageUsed([d("m4", "approve_spec", "s1")], "m4", "approve_ship", "c1")).toBe(true);
    expect(messageUsed([d("m5", "approve_ship", "c1")], "m5", "approve_ship", "c1")).toBe(false); // a retried ship
  });
});
```

In `plugin/test/tools.decisions.test.ts`, inside `describe("spec and plan", ...)`, add this test right after `it("lets one human message back only one decision", ...)` (that test stays: it shows a spec approval and a `keep` cannot share a message):

```ts
  it("lets one human message back two keep decisions and a supersede, each quoted from its own clause (rev 5.24)", async () => {
    const w = world();
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "memory cache" }, { kind: "decision", title: "TTL 60s" }, { kind: "decision", title: "keys are lowercase" }] });
    for (const target of ["D1", "D2", "D3"]) await w.call(w.sup, "slp_challenge", { feature: "cache", target, level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    await w.human(w.sup, "giữ D1, giữ D2, còn D3 thì cho phép chữ hoa");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D1", quote: "giữ D1", reason: "r" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D2", quote: "giữ D2", reason: "r" })).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D3", quote: "còn D3 thì cho phép chữ hoa", replacement: { kind: "decision", title: "keys keep their case", source: "human" } })).isError).toBeFalsy();
    const decisions = w.events().filter((e) => e.kind === "human_decision");
    expect(decisions.map((e) => e.data.decides)).toEqual(["keep", "keep", "supersede"]);
    expect(new Set(decisions.map((e) => e.data.messageId)).size).toBe(1);
    expect([...deriveFeature("cache", w.events()).challenges.values()].every((c) => !c.open)).toBe(true);
    // A question raised after that reply cannot use it: the answer must come after the item.
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D9", level: "spec", claim: "c", evidence: "evidence text here", impact: "i", smallest_correction: "s" });
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D9", quote: "giữ D1", reason: "r" })).text).toMatch(/no message from the human after the item under approval/);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/quote.test.ts test/tools.decisions.test.ts -t "rev 5.24"`
Expected: 2 FAIL (the first `quote.test.ts` test: `expected true to be false`; the `tools.decisions.test.ts` test: the second `keep` is refused with "already backs another decision"). The test "leaves the spec approval, the ship approval and every other decision a message of their own" passes already; it guards what must not loosen.

- [ ] **Step 3: Change `messageUsed`**

In `plugin/server/quote.ts`, replace the comment and the function `messageUsed` with:

```ts
/** Decisions that may share one human message (rev 5.24): the human answers several premise questions and settlements in one reply. */
const SHARED = new Set(["supersede", "keep", "settle"]);

/**
 * Whether `messageId` already backs a decision that this one may not share it with. Rev 5.24: several supersede, keep and settle decisions
 * may rest on one message; a spec approval, a ship approval and every other decision keep a message of their own. The same decision on
 * the same target may be recorded again (a retried ship).
 */
export function messageUsed(featureEvents: readonly SlpEvent[], messageId: string, decides: string, target: string): boolean {
  return featureEvents.some((e) => e.kind === "human_decision" && e.data.messageId === messageId && !(e.data.decides === decides && e.data.target === target)
    && !(SHARED.has(decides) && SHARED.has(String(e.data.decides))));
}
```

- [ ] **Step 4: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/quote.test.ts test/tools.decisions.test.ts test/tools.work.test.ts`
Expected: all pass, Part 1's `slp_settle` quote tests included, unchanged. A settlement and a `keep` can now rest on one message in either order: `slp_settle` never looked at `keep`, and `messageUsed` now lets a `keep` follow a `settle`.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/quote.ts plugin/test/quote.test.ts plugin/test/tools.decisions.test.ts
git commit -m "feat(plugin): one human message may back several keep, supersede and settle decisions (rev 5.24)"
```

---

### Task 3: the Supervisor resolves a spec-level challenge on its side

**Files:**
- Modify: `plugin/server/tools/decisions.ts` (`addPremises`, new helper `resolveSpecLevel`, `slp_challenge`, `slp_resolve`)
- Modify: `plugin/server/hooks.ts` (`tickOnce`, the wording of the two challenge nudges)
- Modify: `plugin/server/store/derive.ts` (one comment)
- Test: `plugin/test/tools.decisions.test.ts`, `plugin/test/hooks.test.ts`

**Interfaces:**
- Consumes from Task 1: `LINE_A`; the `challenge_resolved` shape with `decided_by` and `replacement`.
- Produces:
  - `slp_resolve` input gains `replacement?: { kind: "decision" | "hypothesis"; title: string; verify_by?: string }` (the existing `SpecPremise` schema: no `source`).
  - For a spec-level challenge resolved by the Supervisor: one `challenge_resolved` per open spec-level challenge on the target that the Supervisor did not raise, `data: { outcome, reason, decided_by: "supervisor", replacement?: "<new premise id>" }`; with a replacement, a `premise` event with `origin: "amendment"` and source "supervisor", and, when the target is a live premise, a `supersede` event with `data: { by: "supervisor", reason }`.
  - Result text starts with `"<ids> accepted."` or `"<ids> rejected."`.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/tools.decisions.test.ts`, add this import under the import of `decisionTools`:

```ts
import { LINE_A } from "../server/decidedAlone";
```

and add this `describe` at the end of the file:

```ts
describe("the Supervisor decides spec-level challenges (rev 5.24)", () => {
  const CH = { claim: "c", evidence: "evidence text here", impact: "T4", smallest_correction: "s" };
  /** Spec v1 names D1 (the human's) and D2 (the Supervisor's own choice), and the human approved it. */
  async function approved(w: ReturnType<typeof world>) {
    await w.call(w.sup, "slp_brief", { feature: "cache", title: "C", markdown: "x", premises: [{ kind: "decision", title: "Redis", source: "human" }, { kind: "decision", title: "debounce 300 ms" }] });
    await w.call(w.lead, "slp_spec", specArgs("# Spec\nD1 D2\n## Decisions added by the Lead\nNone."));
    await w.human(w.sup, "duyệt");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" });
  }
  const toLead = (w: ReturnType<typeof world>) => w.ctx.router.pending().filter((p) => p.to.role === "lead").map((p) => p.text);
  it("rejects a spec-level challenge itself, closes every open one on that target, and asks nobody", async () => {
    const w = world();
    await approved(w);
    await w.call(w.peer, "slp_challenge", { target: "D1", ...CH });
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });
    expect(w.ctx.router.pending().at(-1)).toMatchObject({ to: { role: "supervisor" }, text: expect.stringMatching(/Challenge C2 on D1 \(spec\)[\s\S]*Decide it yourself with slp_resolve \{challenge: "C2"\}[\s\S]*goes to the human only when its outcome touches their side: /) });
    expect(w.ctx.router.pending().at(-1)!.text).toContain(LINE_A);
    expect(await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "rejected", reason: "nah" })).toMatchObject({ isError: true, text: expect.stringMatching(/C1 is spec-level: the Supervisor decides it, or the human when it touches their side/) });
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "rejected", reason: "the bench in the brief already covers retries", replacement: { kind: "decision", title: "never recorded" } });
    expect(out).toMatchObject({ text: expect.stringMatching(/^C1, C2 rejected\. Replacement ignored: a rejected challenge changes no premise\.[\s\S]*Decided without you/) });
    expect(w.events().filter((e) => e.kind === "premise")).toHaveLength(2);
    expect(out.isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect([st.challenges.get("C1"), st.challenges.get("C2")]).toMatchObject([{ open: false, outcome: "rejected" }, { open: false, outcome: "rejected" }]);
    expect(w.events().filter((e) => e.kind === "challenge_resolved").map((e) => e.data)).toEqual([
      { outcome: "rejected", reason: "the bench in the brief already covers retries", decided_by: "supervisor" },
      { outcome: "rejected", reason: "the bench in the brief already covers retries", decided_by: "supervisor" },
    ]);
    expect(st.premises.get("D1")!.status).toBe("active");
    expect(toLead(w).at(-1)).toMatch(/C1, C2 rejected by the Supervisor: the bench in the brief already covers retries\. D1 stands; tasks parked on it are free again/);
    expect(w.events().filter((e) => e.kind === "human_decision").map((e) => e.data.decides)).toEqual(["approve_spec"]);
  });
  it("accepts one as an amendment: with a replacement the old premise is replaced at once, without one only the challenge closes", async () => {
    const w = world();
    await approved(w);
    await w.call(w.lead, "slp_challenge", { target: "D2", level: "spec", ...CH });
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "200 ms is what the bench ran", replacement: { kind: "decision", title: "debounce 200 ms" } });
    expect(out).toMatchObject({ text: expect.stringMatching(/^C1 accepted\. D2 is replaced by D3 \(debounce 200 ms\)[\s\S]*slp_approve_spec \{version, changes, amendments: \["C1"\]\}/) });
    let st = deriveFeature("cache", w.events());
    expect(st.premises.get("D2")).toMatchObject({ status: "superseded", supersededBy: "D3" });
    expect(st.premises.get("D3")).toMatchObject({ status: "active", source: "supervisor", fromBrief: false });
    expect(w.events().find((e) => e.kind === "challenge_resolved")!.data).toEqual({ outcome: "accepted", reason: "200 ms is what the bench ran", decided_by: "supervisor", replacement: "D3" });
    expect(toLead(w).at(-1)).toMatch(/C1 accepted by the Supervisor as an amendment: 200 ms is what the bench ran\. D2 is replaced by D3[\s\S]*Write the next spec version[\s\S]*do not wait for the human/);
    await w.call(w.lead, "slp_challenge", { target: "the usage line of the spec", ...CH });
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "accepted", reason: "pnpm ping runs npm's ping" })).text).toMatch(/^C2 accepted\. When the Lead's next spec version/);
    st = deriveFeature("cache", w.events());
    expect(st.challenges.get("C2")).toMatchObject({ open: false, outcome: "accepted" });
    expect([...st.premises.keys()]).toEqual(["D1", "D2", "D3"]);
    expect(w.events().some((e) => e.kind === "human_decision" && e.data.decides !== "approve_spec")).toBe(false);
  });
  it("leaves replacing a decision the human made to the human, and the human's path still closes the challenge", async () => {
    const w = world();
    await approved(w);
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });
    const before = w.events().length;
    expect(await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "Postgres is enough", replacement: { kind: "decision", title: "Postgres" } }))
      .toMatchObject({ isError: true, text: expect.stringMatching(/D1 is a decision the human made: replacing it is theirs\. Raise your own slp_challenge on D1, so that the wait on the human shows and is reminded[\s\S]*slp_human_decision/) });
    expect(w.events()).toHaveLength(before);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", ...CH });
    await w.human(w.sup, "ừ, dùng Postgres");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "supersede", target: "D1", quote: "dùng Postgres", replacement: { kind: "decision", title: "Postgres", source: "human" } })).isError).toBeFalsy();
    const st = deriveFeature("cache", w.events());
    expect([...st.challenges.values()].every((c) => !c.open && c.outcome === "accepted")).toBe(true);
    expect(st.premises.get("D1")).toMatchObject({ status: "superseded", supersededBy: "D3" });
    expect(w.events().filter((e) => e.kind === "challenge_resolved").some((e) => "decided_by" in e.data)).toBe(false);
  });
  it("never closes a question the Supervisor put to the human: that challenge stays open, still waits on the human, and cannot be resolved by its raiser", async () => {
    const w = world();
    await approved(w);
    await w.call(w.sup, "slp_challenge", { feature: "cache", target: "D1", level: "spec", ...CH }); // C1: the Supervisor asks the human
    await w.call(w.lead, "slp_challenge", { target: "D1", level: "spec", ...CH });                 // C2: the Lead escalates another point on D1
    const out = await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C2", outcome: "rejected", reason: "the brief covers it" });
    expect(out.text).toMatch(/^C2 rejected\. C1 stays open: it is your question to the human, and only their answer closes it\./);
    const st = deriveFeature("cache", w.events());
    expect(st.challenges.get("C2")).toMatchObject({ open: false, outcome: "rejected" });
    expect(st.challenges.get("C1")).toMatchObject({ open: true, outcome: null });
    expect(st.waitingOnHuman).toEqual(["decide C1 on D1"]);
    expect(w.events().filter((e) => e.kind === "challenge_resolved").map((e) => e.refs)).toEqual([["C2"]]);
    expect(toLead(w).at(-1)).toMatch(/C2 rejected by the Supervisor: the brief covers it\. C1 on D1 still waits for the human's answer, so tasks parked on D1 stay parked\./);
    expect(await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "rejected", reason: "changed my mind" })).toMatchObject({ isError: true, text: expect.stringMatching(/C1 is a question you put to the human: only their answer closes it \(slp_human_decision\)/) });
    await w.human(w.sup, "giữ D1");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "keep", target: "D1", quote: "giữ D1", reason: "r" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).challenges.get("C1")).toMatchObject({ open: false, outcome: "rejected" });
  });
  it("still lets only the parent role resolve a plan-level challenge, and says that a replacement sent with one is ignored", async () => {
    const w = world();
    await w.call(w.peer, "slp_challenge", { target: "T1", ...CH });
    expect((await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "rejected", reason: "skipping the Lead" })).text).toMatch(/raised by peer-impl; only its parent role/);
    expect((await w.call(w.lead, "slp_resolve", { challenge: "C1", outcome: "accepted", reason: "reproduced", replacement: { kind: "decision", title: "ignored" } })).text).toBe("C1 accepted. Replacement ignored: it applies only when the Supervisor accepts a spec-level challenge.");
    expect(w.events().some((e) => e.kind === "premise")).toBe(false);
    expect(w.events().find((e) => e.kind === "challenge_resolved")!.data).toEqual({ outcome: "accepted", reason: "reproduced" });
  });
});
```

In `plugin/test/hooks.test.ts`, inside `describe("permissions, archive, tick", ...)`, add before `it("does not remind the human about a feature that was halted or shipped", ...)`:

```ts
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
```

In the existing test "makes a Peer challenge on a premise or contract spec-level, whatever level it asked for, and parks tasks touching the contract", change the expectation `toMatch(/Only the human decides this/)` to:

```ts
    expect(w.ctx.router.pending().at(-1)!.text).toMatch(/The Supervisor decides this, or the human when it touches their side/);
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts test/hooks.test.ts -t "spec-level"`
Expected: 7 FAIL: the five new tests of `tools.decisions.test.ts` (the Supervisor's `slp_resolve` is refused with "is spec-level: only the human decides it"; the plan-level one fails on the missing "Replacement ignored" text), the changed expectation, and the nudge test of `hooks.test.ts`.

- [ ] **Step 3: Let `addPremises` mark an amendment**

In `plugin/server/tools/decisions.ts`, change the last parameter of `addPremises` from `origin?: "brief"` to:

```ts
origin?: "brief" | "amendment"
```

(`deriveFeature` treats a premise as coming from a brief only when `origin` is `"brief"` or absent, so a replacement is not dropped by a later brief that leaves it out.)

Add `type ChallengeState` to the import from `"../store/derive"`, and import `LINE_A`:

```ts
import { chosenOption, deriveFeature, surveyPending, taskDef, type ChallengeState, type FeatureState, type PlanTask, type PremiseState, type SurveyState } from "../store/derive";
import { LINE_A } from "../decidedAlone";
```

- [ ] **Step 4: Add `resolveSpecLevel`**

Add above `export function decisionTools` (next to `settleRequest`):

```ts
/**
 * Rev 5.24: the Supervisor closes a spec-level challenge of the Lead or a Peer, together with every other open one of theirs on the same
 * target (as slp_human_decision does). A challenge the Supervisor raised is its question to the human, so it stays open: only the human's
 * answer closes it. decided_by marks the event for the ship package's "Decided without you".
 */
function resolveSpecLevel(ctx: Ctx, who: Identity, feature: string, st: FeatureState, c: ChallengeState, a: { outcome: "accepted" | "rejected"; reason: string; replacement?: z.infer<typeof SpecPremise> }): string {
  const old = st.premises.get(c.target);
  const replacement = a.outcome === "accepted" ? a.replacement : undefined;
  // Line A: a change to what the human decided is the human's. Checked before anything is written.
  if (replacement && old?.source === "human") throw new ToolError(`${c.target} is a decision the human made: replacing it is theirs. Raise your own slp_challenge on ${c.target}, so that the wait on the human shows and is reminded, ask them, and record slp_human_decision {decides: "supersede"}; or accept the amendment without replacement when ${c.target} itself stands`);
  let newId: string | undefined;
  let note = "";
  if (replacement) {
    [newId] = addPremises(ctx, who, feature, [replacement], undefined, "amendment");
    if (old && old.status !== "superseded") {
      appendAs(ctx, who, feature, { kind: "supersede", supersedes: c.target, refs: [newId!], data: { by: "supervisor", reason: a.reason } });
      note = ` ${c.target} is replaced by ${newId} (${replacement.title}); accepted tasks that depend on ${c.target} are stale.`;
    } else note = ` New premise ${newId} (${replacement.title}), in force once an approved spec version names it.`;
  } else if (a.replacement) note = " Replacement ignored: a rejected challenge changes no premise.";
  const open = [...st.challenges.values()].filter((x) => x.open && x.level === "spec" && x.target === c.target);
  const same = open.filter((x) => x.byRole !== "supervisor");
  const asked = open.filter((x) => x.byRole === "supervisor").map((x) => x.id).join(", ");
  for (const x of same) appendAs(ctx, who, feature, { kind: "challenge_resolved", refs: [x.id], data: { outcome: a.outcome, reason: a.reason, decided_by: "supervisor", ...(newId ? { replacement: newId } : {}) } });
  const ids = same.map((x) => x.id).join(", ");
  const waits = asked ? `${asked} on ${c.target} still waits for the human's answer, so tasks parked on ${c.target} stay parked.` : null;
  routeFrom(ctx, who, leadAddress(who.project, feature), a.outcome === "accepted"
    ? `${ids} accepted by the Supervisor as an amendment: ${a.reason}.${note} Write the next spec version with it (slp_spec); the Supervisor approves a version that only carries its amendments, so do not wait for the human. ${waits ?? `Tasks parked on ${c.target} are free again; tell the Peer that raised it.`}`
    : `${ids} rejected by the Supervisor: ${a.reason}. ${waits ?? `${c.target} stands; tasks parked on it are free again. Tell the Peer that raised it.`}`);
  return `${ids} ${a.outcome}.${note}${a.outcome === "accepted" ? ` When the Lead's next spec version only carries your amendments, approve it with slp_approve_spec {version, changes, amendments: [${same.map((x) => `"${x.id}"`).join(", ")}]}.` : ""}${asked ? ` ${asked} stays open: it is your question to the human, and only their answer closes it.` : ""} The ship package lists this under "Decided without you".`;
}
```

- [ ] **Step 5: Change `slp_challenge`'s message and `slp_resolve`**

In `slp_challenge`, replace the line that starts `const escalate = level === "spec" && to?.role === "lead" ?` with:

```ts
        // Rev 5.24: the Supervisor decides a spec-level challenge whose outcome stays on its side; the rest goes to the human.
        const escalate = level !== "spec" ? ""
          : to?.role === "lead" ? `\nThe Supervisor decides this, or the human when it touches their side. Escalate it to the Supervisor with slp_challenge {target: "${target}", level: "spec"}, adding your own assessment and evidence.`
          : to?.role === "supervisor" ? `\nDecide it yourself with slp_resolve {challenge: "${ev.id}"} when the outcome stays on your side: reject it, or accept it as an amendment (wording, a technical detail, a correction to match what was run or what was accepted). It goes to the human only when its outcome touches their side: ${LINE_A}.`
          : "";
```

In `slp_resolve`, replace everything from `name: "slp_resolve"` down to and including the line `if (c.level === "spec") throw new ToolError(...only the human decides it (slp_human_decision)...);` with:

```ts
      name: "slp_resolve", description: 'Resolve a plan-level challenge raised by one of your subordinates. Supervisor (rev 5.24): also a spec-level challenge whose outcome stays on your side: "rejected", or "accepted" as an amendment (wording, a technical detail, a correction to match what was run or what was accepted). It closes every open spec-level challenge of the Lead and the Peers on the same target; a challenge you raised yourself is your question to the human and stays open. replacement (with "accepted"): the premise that replaces the challenged one, or a new premise when the target is not a premise.',
      roles: ["lead", "supervisor"],
      input: z.object({ feature: SLUG.optional(), challenge: z.string().regex(/^C\d+$/), outcome: z.enum(["accepted", "rejected"]), reason: z.string().min(1), replacement: SpecPremise.optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        const c = st.challenges.get(a.challenge);
        if (!c?.open) throw new ToolError(`${a.challenge} is not open`);
        if (c.level === "spec") {
          if (who.role !== "supervisor") throw new ToolError(`${a.challenge} is spec-level: the Supervisor decides it, or the human when it touches their side. If the Supervisor has not seen it, escalate it with slp_challenge {target: "${c.target}", level: "spec"}`);
          if (c.byRole === "supervisor") throw new ToolError(`${a.challenge} is a question you put to the human: only their answer closes it (slp_human_decision). For a correction of your own, raise no challenge: send it to the Lead and approve the spec version the Lead writes`);
          return resolveSpecLevel(ctx, who, feature, st, c, a);
        }
```

The lines after it (`// Only the raiser's parent role resolves it…`) stay as they are and now run for plan-level challenges only, except the tool's last line. Replace ``return `${a.challenge} ${a.outcome}.`;`` with:

```ts
        return `${a.challenge} ${a.outcome}.${a.replacement ? " Replacement ignored: it applies only when the Supervisor accepts a spec-level challenge." : ""}`;
```

In `plugin/server/hooks.ts`, in `tickOnce`, in the loop `for (const c of st.challenges.values()) {`, replace the two lines that start `if (age > 2 * limit && …` and `else if (age > limit && …` (the two nudges) with the block below. The timing and the keys are the same; only a spec-level challenge gets other words.

```ts
          // Rev 5.24: a spec-level challenge is the Supervisor's to decide (or the human's); the Lead can only pass it on. Same timing, true words.
          const spec = c.level === "spec";
          const min = Math.round(age);
          if (age > 2 * limit && !ctx.flags.challengeNudged.has(`${key}:sup`)) {
            ctx.flags.challengeNudged.add(`${key}:sup`);
            notify(ctx, supervisorAddress(project, feature), spec
              ? `${feature}: spec-level challenge ${c.id} on ${c.target} has waited ${min} min. Decide it with slp_resolve when its outcome stays on your side, or take it to the human.`
              : `${feature}: challenge ${c.id} on ${c.target} has waited ${min} min without an answer from the Lead.`);
          } else if (age > limit && !ctx.flags.challengeNudged.has(`${key}:lead`)) {
            ctx.flags.challengeNudged.add(`${key}:lead`);
            notify(ctx, leadAddress(project, feature), spec
              ? `${c.id} on ${c.target} is spec-level and has waited ${min} min. You cannot resolve it: if the Supervisor has not seen it, escalate it with slp_challenge {target: "${c.target}", level: "spec"}; otherwise remind the Supervisor (slp_send to "supervisor"). Keep running the tasks that do not depend on it.`
              : `${c.id} has waited ${min} min. Resolve it (slp_resolve / slp_rule) or escalate it.`);
          }
```

In `plugin/server/store/derive.ts`, in `case "supersede":`, replace the comment `// The human chose the replacement, with a quote (supersede comes only from slp_human_decision): it is in force at once.` with:

```ts
        // The replacement is in force at once: the human chose it with a quote (slp_human_decision), or the Supervisor accepted it as an amendment (slp_resolve, rev 5.24).
```

- [ ] **Step 6: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/tools.decisions.test.ts test/derive.test.ts test/hooks.test.ts`
Expected: all pass. The existing tests "routes a peer challenge to its lead and lets the lead resolve plan-level ones only" and "lets only the parent role resolve a challenge…" pass unchanged: the Lead's refusal still contains "spec-level", and the parent-role rule still holds for plan-level challenges.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/tools/decisions.ts plugin/server/hooks.ts plugin/server/store/derive.ts plugin/test/tools.decisions.test.ts plugin/test/hooks.test.ts
git commit -m "feat(plugin): the Supervisor resolves a spec-level challenge on its side (rev 5.24)"
```

---

### Task 4: a `spec_approved` event approves the spec version

**Files:**
- Modify: `plugin/server/store/derive.ts`
- Test: `plugin/test/derive.test.ts`

**Interfaces:**
- Consumes from Task 1: event kind `spec_approved` with `data.sha256`.
- Produces:
  - `FeatureState.approvedSpec: { version: number; by: "human" | "supervisor"; path: string } | null`: the latest approved version and its file; `null` before any approval.
  - `specWait(st: FeatureState): { what: string; supervisorMay: boolean } | null`
  - `specBlocker(st: FeatureState): string | null`
  - `st.waitingOnHuman` holds `specWait(st).what` for a waiting version.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/derive.test.ts`, change the import from `"../server/store/derive"` to:

```ts
import { acceptanceBlockers, deriveFeature, specBlocker, specWait, surveyPending, type PlanTask } from "../server/store/derive";
```

and add this `describe` before `describe("acceptanceBlockers", ...)`:

```ts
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/derive.test.ts -t "rev 5.24"`
Expected: 3 FAIL (`specWait is not a function`, and `approvedSpec` is undefined).

- [ ] **Step 3: Add the field and the two helpers**

In `plugin/server/store/derive.ts`, add to `interface FeatureState`, after `approvedRepos`:

```ts
  /** Rev 5.24: the latest approved spec version, its file, and who approved it: the human, or the Supervisor for a version that only carries its amendments. Null before any approval. */
  approvedSpec: { version: number; by: "human" | "supervisor"; path: string } | null;
```

In `deriveFeature`, add `approvedSpec: null` to the object that initialises `st` (after `approvedRepos: null`).

Add above the comment `/** A survey is still expected…` of `surveyPending`:

```ts
/**
 * The latest spec version waits for an approval, or null. supervisorMay (rev 5.24): an earlier version was approved, so the Supervisor
 * approves this one itself when it only carries its amendments, and the human is not asked at once.
 */
export function specWait(st: FeatureState): { what: string; supervisorMay: boolean } | null {
  if (!st.spec || st.spec.approved) return null;
  const supervisorMay = st.approvedSpec !== null;
  return { what: `approve spec v${st.spec.version}${supervisorMay ? " (the Supervisor approves it instead when it only carries its amendments)" : ""}`, supervisorMay };
}

/** Why slp_plan, slp_spawn and slp_accept wait on the spec, or null when its latest version is approved (rev 5.24 names who approves it). */
export function specBlocker(st: FeatureState): string | null {
  if (!st.spec) return "the spec is not approved yet: there is no spec";
  if (st.spec.approved) return null;
  return `the spec is not approved yet: v${st.spec.version} waits for ${st.approvedSpec ? "the Supervisor (slp_approve_spec, when it only carries its amendments) or for the human" : "the human"}`;
}
```

- [ ] **Step 4: Approve through one function**

In `deriveFeature`, add after `const dropped = new Set<string>();`:

```ts
  /** The latest spec version is approved: by the human's quoted word, or by the Supervisor's spec_approved (rev 5.24). */
  const approveSpec = (sha: string, by: "human" | "supervisor") => {
    if (!st.spec || st.spec.sha256 !== sha) return;
    st.spec.approved = true;
    st.approvedSpec = { version: st.spec.version, by, path: st.spec.path };
    st.approvedVerify = st.spec.verify ?? null;
    st.approvedSetup = st.spec.setup ?? null;
    st.approvedExamples = st.spec.examples ?? null;
    st.approvedRepos = (st.spec.repos ?? []).map((r) => r.repo);
    for (const r of st.spec.repos ?? []) st.repoVerify.set(r.repo, { verify: r.verify, setup: r.setup ?? null });
    // Only the premises this spec version lists; a premise proposed with an abandoned version stays proposed (review Codex 2026-10-22).
    const listed = specPremises.get(sha) ?? [];
    for (const p of st.premises.values()) if (p.status === "proposed" && listed.includes(p.id)) p.status = p.kind === "hypothesis" ? "open" : "active";
  };
```

In `case "human_decision":`, replace the whole `if (e.data.decides === "approve_spec" && st.spec && st.spec.sha256 === e.data.target) { ... }` block with one call, and add the new case after that case's `break;`. The two cases then read:

```ts
      case "human_decision":
        if (e.data.decides === "approve_spec") approveSpec(String(e.data.target), "human");
        if (e.data.decides === "change_goal") st.halted = true;
        break;
      case "spec_approved":
        approveSpec(String(e.data.sha256), "supervisor");
        break;
```

Near the end of `deriveFeature`, replace `if (st.spec && !st.spec.approved) st.waitingOnHuman.push(\`approve spec v${st.spec.version}\`);` with:

```ts
  // Rev 5.24: a version after an approved one may be the Supervisor's to approve; the line says so, because the human reads the digest too.
  if (st.spec && !st.spec.approved) st.waitingOnHuman.push(specWait(st)!.what);
```

- [ ] **Step 5: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/derive.test.ts test/digest.test.ts test/tools.decisions.test.ts`
Expected: all pass. The existing test "flags reopened work and lists what waits on the human" still sees `"approve spec v1"`: a first version reads as before.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/store/derive.ts plugin/test/derive.test.ts
git commit -m "feat(plugin): a spec version can be approved by the Supervisor's spec_approved (rev 5.24)"
```

---

### Task 5: `slp_approve_spec`, and the plan, spawns and accepts are no longer held

**Files:**
- Modify: `plugin/server/tools/decisions.ts` (`slp_spec`, new tool `slp_approve_spec`, `slp_plan`)
- Modify: `plugin/server/tools/work.ts` (`slp_spawn`, `slp_accept`)
- Test: `plugin/test/tools.decisions.test.ts`, `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes from Task 1: `supervisorAccepted`, `LINE_A`. From Task 3: `slp_resolve` at spec level. From Task 4: `FeatureState.approvedSpec` (with `path`), `specBlocker`.
- Produces:
  - tool `slp_approve_spec`, Supervisor only, input `{ feature?: string; version: number; changes: string; amendments?: string[] }` (any strings; the tool filters them);
  - a `spec_approved` event with `data: { sha256, version, changes, amendments, activated }`, where `amendments` holds only ids that `supervisorAccepted` returns and `activated` the ids of the premises of this version that were still "proposed";
  - `slp_plan`, `slp_spawn`, `slp_accept` refuse with `specBlocker(st)`.

- [ ] **Step 1: Write the failing tests**

Add this `describe` at the end of `plugin/test/tools.decisions.test.ts`:

```ts
describe("the Supervisor approves an amended spec version (rev 5.24)", () => {
  const CH = { claim: "c", evidence: "evidence text here", impact: "T4", smallest_correction: "s" };
  const SPEC = (n: number) => specArgs(`# Spec v${n}\n## Decisions added by the Lead\nNone.`);
  const PLAN = { markdown: "# Plan", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" }] };
  async function v1Approved(w: ReturnType<typeof world>) {
    await w.call(w.lead, "slp_spec", SPEC(1));
    await w.human(w.sup, "duyệt");
    await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt" });
  }
  const last = (w: ReturnType<typeof world>, role: string) => w.ctx.router.pending().filter((p) => p.to.role === role).at(-1)!.text;
  it("refuses a spec the human has never approved, however many versions it has", async () => {
    const w = world();
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 1, changes: "wording" })).toMatchObject({ isError: true, text: "no spec to approve" });
    await w.call(w.lead, "slp_spec", SPEC(1));
    await w.call(w.lead, "slp_spec", SPEC(2));
    expect(last(w, "supervisor")).toMatch(/Spec v2 for cache is ready[\s\S]*walk the human through it in their language[\s\S]*then ask them to approve the spec\./);
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/spec v2 is the first version to be approved, and that approval is the human's[\s\S]*slp_human_decision/) });
    expect((await w.call(w.lead, "slp_approve_spec", { version: 2, changes: "wording" })).isError).toBe(true);
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
    expect((await w.call(w.lead, "slp_plan", PLAN)).text).toMatch(/the spec is not approved yet: v2 waits for the human$/);
    expect(decisionTools(w.ctx).find((t) => t.name === "slp_approve_spec")!.description).toContain(`Their side: ${LINE_A}.`);
  });
  it("refuses a halted feature, as slp_approve_plan does", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_spec", SPEC(2));
    w.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", target: "", quote: "đổi hướng" } });
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/feature cache is halted/) });
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
  });
  it("approves a later version that only carries its amendments, so the plan is not held, and records its statement", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_challenge", { target: "contract:auth-api", ...CH });
    await w.call(w.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "the field is called token in what T2 shipped" });
    const v1 = deriveFeature("cache", w.events()).spec!.path;
    expect((await w.call(w.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\n- D1 the field is token", { premises: [{ kind: "decision", title: "the field is token" }] }))).text).toMatch(/^Saved spec v2 \(examples E1\)\. The Supervisor approves it itself when it only carries its amendments, otherwise the human does/);
    expect(last(w, "supervisor")).toMatch(/Spec v2 for cache is ready[\s\S]*against spec v1, the last approved version[\s\S]*approve it yourself now with slp_approve_spec \{version, changes, amendments\}[\s\S]*Otherwise walk the human through what changed/);
    expect(last(w, "supervisor")).toContain(`the last approved version (${v1})`);
    expect(last(w, "supervisor")).toContain(`nothing in it touches the human's side (${LINE_A})`);
    expect((await w.call(w.lead, "slp_plan", PLAN)).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor \(slp_approve_spec, when it only carries its amendments\) or for the human/);
    expect(await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 1, changes: "wording" })).toMatchObject({ isError: true, text: expect.stringMatching(/you named spec v1, but the latest is v2/) });
    const out = await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "contract auth-api: the field is token, as T2 shipped", amendments: ["C1", "C9", "contract 3"] });
    expect(out.isError).toBeFalsy();
    expect(out.text).toMatch(/^Approved spec v2 \([0-9a-f]{12}\) as amended \(challenges C1\)\. It puts D1 in force\.[\s\S]*Left out of amendments: C9, contract 3 \(not a spec-level challenge you accepted/);
    const st = deriveFeature("cache", w.events());
    expect(w.events().find((e) => e.kind === "spec_approved")!.data).toEqual({ sha256: st.spec!.sha256, version: 2, changes: "contract auth-api: the field is token, as T2 shipped", amendments: ["C1"], activated: ["D1"] });
    expect(st.approvedSpec).toEqual({ version: 2, by: "supervisor", path: st.spec!.path });
    expect(st.premises.get("D1")).toMatchObject({ status: "active", source: "lead" });
    expect(last(w, "lead")).toMatch(/The Supervisor approved spec v2 as amended: contract auth-api: the field is token, as T2 shipped\. Carry on/);
    expect((await w.call(w.lead, "slp_plan", PLAN)).isError).toBeFalsy();
    expect((await w.call(w.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "again" })).text).toBe("Spec v2 is already approved; nothing to do.");
    expect(w.events().filter((e) => e.kind === "spec_approved")).toHaveLength(1);
    expect(w.events().filter((e) => e.kind === "human_decision")).toHaveLength(1);
  });
  it("leaves a later version with a change from the human's side to the human, whose approval works as before", async () => {
    const w = world();
    await v1Approved(w);
    await w.call(w.lead, "slp_spec", SPEC(2));
    await w.human(w.sup, "duyệt v2");
    expect((await w.call(w.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
    expect(deriveFeature("cache", w.events()).approvedSpec).toMatchObject({ version: 2, by: "human" });
    expect(w.events().some((e) => e.kind === "spec_approved")).toBe(false);
    expect((await w.call(w.lead, "slp_plan", PLAN)).isError).toBeFalsy();
  });
});
```

In `plugin/test/tools.work.test.ts`, replace the test "refuses Peers once a newer spec waits for the human's approval" with:

```ts
  it("refuses Peers once a newer spec waits for an approval, and spawns again once the Supervisor approved it as amended (rev 5.24)", async () => {
    const r = await withLeadAndPlan();
    expect((await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."))).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T1", prompt: "x" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect(r.paseo.created).toHaveLength(1); // the Lead only
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording of the summary" })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
    expect(r.paseo.created).toHaveLength(2);
  });
```

and the test "does not accept while a newer spec waits for the human's approval" with (it uses `withReviewer()`, which Part 1 added to the same `describe`):

```ts
  it("does not accept while a newer spec waits for an approval, and accepts once the Supervisor approved it as amended (rev 5.24)", async () => {
    const r = await withReviewer();
    await r.call(r.rev, "slp_review", { commit: r.commit, verdict: "pass", findings: [] });
    finalizeReview(r.ctx, r.rev);
    await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/the spec is not approved yet: v2 waits for the Supervisor/);
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "wording of the summary" })).isError).toBeFalsy();
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 accepted and merged/);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/tools.decisions.test.ts test/tools.work.test.ts -t "rev 5.24"`
Expected: the six tests of this task FAIL. The four in `tools.decisions.test.ts`: `Cannot read properties of undefined (reading 'roles')` (the tool does not exist), or the old message text. The two in `tools.work.test.ts`: the refusal still reads "the spec is not approved by the human yet". Tests of Tasks 2 and 3 still pass.

- [ ] **Step 3: Name who approves in the three refusals**

In `plugin/server/tools/decisions.ts`, add `specBlocker` to the import from `"../store/derive"` and extend Task 3's import from `"../decidedAlone"`:

```ts
import { LINE_A, supervisorAccepted } from "../decidedAlone";
```

In `slp_plan`, replace `if (!st.spec?.approved) throw new ToolError("the spec is not approved by the human yet");` with:

```ts
        const held = specBlocker(st);
        if (held) throw new ToolError(held);
```

In `plugin/server/tools/work.ts`, add `specBlocker` to the import from `"../store/derive"`, and make the same replacement in `slp_spawn` (the line before `if (a.final) {`) and in `slp_accept` (the line before `if (t.status !== "reported")`).

- [ ] **Step 4: Tell the Supervisor what a later version asks of it**

In `slp_spec` (`plugin/server/tools/decisions.ts`), add after `if (before.halted) throw new ToolError(haltedMessage(feature));`:

```ts
        const last = before.approvedSpec; // rev 5.24: a version after an approved one may be the Supervisor's to approve
```

Replace the tool's last two statements (the `routeFrom(ctx, who, supervisorAddress(who.project, feature), \`Spec v${doc.version} for ${feature} is ready …\`)` call and the `return \`Saved spec v…\`` line) with the block below. The first-version text is the old text, unchanged except that a new premise is now "active once this version is approved". The later-version text names the file of the last approved version and states line A in full.

```ts
        routeFrom(ctx, who, supervisorAddress(who.project, feature), `Spec v${doc.version} for ${feature} is ready at ${doc.path}${ids.length ? ` (new premises ${ids.join(", ")}, active once this version is approved)` : ""}. The verify command(s) it recorded, which ship runs: ${a.verify.map((c) => `\`${c}\``).join("; ")}.${a.setup ? ` The setup command, which the plugin runs in every new Peer, reviewer and QA worktree and before the ship verify: \`${a.setup}\`.` : ""}${repoNote} ${last === null
          ? `Check it against the brainstorm record, walk the human through it in their language (what it does, its \"## Examples\" table (${examples.join(", ")}), translated as it is, not a table of your own: QA runs exactly these rows, the Lead's added decisions, the verify command and its baseline, what makes it fail when no test runs, the setup command (if any), the path), then ask them to approve the spec.`
          : `Check it against the brainstorm record and against spec v${last.version}, the last approved version (${last.path}). If every change is an amendment on your side (wording, a technical detail, a correction to match what was run or what was accepted) and nothing in it touches the human's side (${LINE_A}), approve it yourself now with slp_approve_spec {version, changes, amendments}: plan, spawns and accepts wait for it. Otherwise walk the human through what changed, in their language (the changed \"## Examples\" rows as they are (${examples.join(", ")}), the Lead's added decisions, the verify and setup commands if they changed, the path), and ask them to approve it.`}${before.baseWarning ? `\nBase warning: ${before.baseWarning} Tell the human.` : ""}`);
        return last === null
          ? `Saved spec v${doc.version} (examples ${examples.join(", ")}). Wait for the human's approval before planning.`
          : `Saved spec v${doc.version} (examples ${examples.join(", ")}). The Supervisor approves it itself when it only carries its amendments, otherwise the human does; the plan, spawns and accepts wait for that approval.`;
```

- [ ] **Step 5: Add `slp_approve_spec`**

Add this tool right after `slp_spec`. Its halted check is the one `slp_approve_plan` has; `amendments` takes any strings and the tool filters them (ruling 4).

```ts
    defineTool({
      name: "slp_approve_spec", description: `Approve the latest spec version yourself (rev 5.24), when every change in it is an amendment on your side: wording, a technical detail, a correction to match what was run or what was accepted. version: the version you checked. changes: one line saying what changed against the last approved version. amendments: the ids of the challenges you accepted (slp_resolve) that this version carries. The human approves the first version, and any version with a change from their side, through slp_human_decision. Their side: ${LINE_A}. The ship package prints your statement and the premises your approval puts in force.`,
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), version: z.number().int().positive(), changes: z.string().trim().min(1), amendments: z.array(z.string().trim().min(1)).default([]) }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        if (st.halted) throw new ToolError(haltedMessage(feature));
        if (!st.spec) throw new ToolError("no spec to approve");
        // The version you checked, as slp_approve_plan takes the sha: a newer version may have arrived since (rev 5.14, H-1, was this hazard at the human's gate).
        if (a.version !== st.spec.version) throw new ToolError(`you named spec v${a.version}, but the latest is v${st.spec.version}: check that version, then approve it or take it to the human`);
        if (st.spec.approved) return `Spec v${st.spec.version} is already approved; nothing to do.`;
        // The gate this tool keeps (line A): the first approval of the spec is the human's.
        if (!st.approvedSpec) throw new ToolError(`spec v${st.spec.version} is the first version to be approved, and that approval is the human's: walk them through it and record their answer with slp_human_decision {decides: "approve_spec"}. You approve only a later version whose changes are all your amendments`);
        // Not a refusal: an id that is not a challenge you accepted is left out of the record, and the result says so.
        const accepted = new Set(supervisorAccepted(events));
        const named = [...new Set(a.amendments)];
        const known = named.filter((id) => accepted.has(id));
        const unknown = named.filter((id) => !accepted.has(id));
        const v = st.spec.version;
        // The premises this approval puts in force: the human sees no walkthrough of this version, so the ship package names them.
        const sha = st.spec.sha256;
        const listed = ([...events].reverse().find((e) => e.kind === "spec" && e.data.sha256 === sha)?.data.premises as string[] | undefined) ?? [];
        const activated = listed.filter((id) => st.premises.get(id)?.status === "proposed");
        appendAs(ctx, who, feature, { kind: "spec_approved", data: { sha256: sha, version: v, changes: a.changes, amendments: known, activated } });
        routeFrom(ctx, who, leadAddress(who.project, feature), `The Supervisor approved spec v${v} as amended: ${a.changes}. Carry on; write a new plan version only if the amendment changes a task.`);
        return `Approved spec v${v} (${st.spec.sha256.slice(0, 12)}) as amended${known.length ? ` (challenges ${known.join(", ")})` : ""}.${activated.length ? ` It puts ${activated.join(", ")} in force.` : ""} The ship package lists it under "Decided without you".${unknown.length ? ` Left out of amendments: ${unknown.join(", ")} (not a spec-level challenge you accepted with slp_resolve; a contract of the spec is also written C#: name it in changes instead).` : ""}`;
      },
    }),
```

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: typecheck clean; every test passes. If another test still matches `the spec is not approved by the human yet`, change it to `the spec is not approved yet` (search the tests for the old words).

- [ ] **Step 7: Commit**

```bash
git add plugin/server plugin/test
git commit -m "feat(plugin): slp_approve_spec approves a spec version that only carries amendments (rev 5.24)"
```

---

### Task 6: no notification at once for a spec version the Supervisor may approve

**Files:**
- Modify: `plugin/server/watch.ts` (`humanWaits`)
- Modify: `plugin/server/hooks.ts` (`tickOnce`, the two loops over `humanWaits`)
- Test: `plugin/test/hooks.test.ts`

**Interfaces:**
- Consumes from Task 4: `specWait`.
- Produces: `export interface HumanWait { key: string; what: string; minutes: number; agentId?: string; supervisorMay?: boolean }`; `humanWaits(...)` returns `HumanWait[]`.

- [ ] **Step 1: Write the failing test**

In `plugin/test/hooks.test.ts`, inside `describe("permissions, archive, tick", ...)`, add before `it("does not remind the human about a feature that was halted or shipped", ...)`:

```ts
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
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd plugin && npx vitest run test/hooks.test.ts -t "rev 5.24"`
Expected: FAIL at `expect(got).toEqual([])`: today the human is notified "approve spec v2" on the first tick.

- [ ] **Step 3: Mark the wait in `humanWaits`**

In `plugin/server/watch.ts`, change the import to `import { deriveFeature, specWait } from "./store/derive";`. Replace the doc comment of `humanWaits`, its signature, and its body down to and including the line `if (st.spec && !st.spec.approved) add(...)` with the block below. The four lines between the signature and `const out` (reading `events` and `st`, and the halted-or-shipped `return []`) are part of the block as they stand today; the rest of the function (ship package, challenges, permissions) stays.

```ts
export interface HumanWait { key: string; what: string; minutes: number; agentId?: string; supervisorMay?: boolean }

/**
 * What has waited on the human at least minMinutes (default limits.humanReminderMinutes), keyed so each wait is reminded once.
 * agentId: the agent whose tab the human answers in, when it is not the Supervisor's (a permission).
 * supervisorMay (rev 5.24): a spec version after an approved one, which the Supervisor approves itself when it only carries its amendments.
 */
export function humanWaits(ctx: Ctx, project: string, feature: string, now: Date, minMinutes = ctx.config.limits.humanReminderMinutes): HumanWait[] {
  const events = ctx.stores.feature(project, feature).all();
  const st = deriveFeature(feature, events);
  // Same exclusion as the watch: a halted or shipped feature waits on nobody (review Codex 2026-10-23).
  if (st.halted || events.some((e) => e.kind === "shipped")) return [];
  const out: HumanWait[] = [];
  const add = (key: string, what: string, sinceMs: number, agentId?: string, supervisorMay = false) => {
    const m = minutes(sinceMs, now);
    if (m >= minMinutes) out.push({ key: `${project}/${feature}/${key}`, what, minutes: m, ...(agentId ? { agentId } : {}), ...(supervisorMay ? { supervisorMay } : {}) });
  };
  const spec = specWait(st);
  if (spec) add(`spec:${st.spec!.sha256}`, spec.what, Date.parse(st.spec!.ts), undefined, spec.supervisorMay);
```

- [ ] **Step 4: Skip the at-once notification, and word the reminder for both cases**

In `plugin/server/hooks.ts`, in the first loop `for (const w of humanWaits(ctx, project, feature, ctx.now(), 0)) {`, add as its first statement:

```ts
            // Rev 5.24: a spec version after an approved one is first the Supervisor's to approve; the human is not pinged for it at once.
            if (w.supervisorMay) continue;
```

In the second loop (the reminder), replace the `notify(ctx, supervisorAddress(project, feature), \`${feature}: "${w.what}" has waited on the human …\`);` statement with:

```ts
            notify(ctx, supervisorAddress(project, feature), w.supervisorMay
              ? `${feature}: the latest spec version has waited ${w.minutes} min for an approval, and the plan, spawns and accepts wait with it. Check slp_state first. If it only carries your amendments, approve it now with slp_approve_spec; if it carries a change from the human's side, remind them in one line in your tab.`
              : `${feature}: "${w.what}" has waited on the human for ${w.minutes} min. Check slp_state first; if it still waits, remind them in one line in your tab, otherwise ignore this.`);
```

The `ctx.notifyHuman({ … "Still waiting after …" … })` line under it stays: after `limits.humanReminderMinutes` the human hears of it once either way (ruling 8).

- [ ] **Step 5: Run the tests**

Run: `cd plugin && npm run typecheck && npx vitest run test/hooks.test.ts test/watch.test.ts test/tools.work.test.ts`
Expected: all pass. The three existing reminder tests (a first spec version) behave as before.

- [ ] **Step 6: Commit**

```bash
git add plugin/server/watch.ts plugin/server/hooks.ts plugin/test/hooks.test.ts
git commit -m "feat(plugin): no notification at once for a spec version the Supervisor may approve (rev 5.24)"
```

---

### Task 7: prompts and the watch pack: line A, ask once, the brainstorm

**Files:**
- Modify: `plugin/server/prompts/supervisor.ts`
- Modify: `plugin/server/prompts/lead.ts`
- Modify: `plugin/server/watch.ts` (`buildPack`, its last line)
- Test: `plugin/test/prompts.test.ts`, `plugin/test/watch.test.ts`

**Interfaces:**
- Consumes: the tool names and fields of Tasks 3 and 5 (`slp_resolve {challenge, outcome, reason}` with `replacement`; `slp_approve_spec {version, changes, amendments}`).
- Produces: prompt text only.

- [ ] **Step 1: Write the failing tests**

In `plugin/test/prompts.test.ts`, add this import under the import of `supervisorPrompt`:

```ts
import { LINE_A } from "../server/decidedAlone";
```

and add this `describe` at the end of the file:

```ts
describe("rev 5.24 prompts: the Supervisor decides small things", () => {
  const sup = supervisorPrompt("demo", "f"), lead = leadPrompt("f");
  it("Supervisor: line A says what goes to the human, word for word, and the rest is its own", () => {
    expect(sup).toContain('What goes to the human, and nothing else (rev 5.24): the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship. Everything else is yours');
    expect(sup).toContain(`What goes to the human, and nothing else (rev 5.24): ${LINE_A}. Everything else is yours`);
    expect(sup).not.toMatch(/Escalating to the human only/);
    expect(sup).not.toMatch(/Decide a premise change yourself/);
    expect(sup).toMatch(/You never[\s\S]*Replace a decision the human made \(a D# with source "human"\) yourself/);
  });
  it("Supervisor: resolves a spec-level challenge on its side, approves an amended spec version, and one reply answers several questions", () => {
    expect(sup).toMatch(/Spec-level challenges \(rev 5\.24\)[\s\S]*slp_resolve \{challenge, outcome, reason\}[\s\S]*accept it as an amendment \(wording, a technical detail, a correction to match what was run or what was accepted\)/);
    expect(sup).toMatch(/slp_approve_spec \{version, changes, amendments\}[\s\S]*so the plan, spawns and accepts are not held/);
    expect(sup).toMatch(/A spec approval and a ship approval each need a message of their own/);
    expect(sup).toMatch(/One message may answer several premise questions \(supersede, keep\) and settlements/);
    expect(sup).not.toMatch(/one message backs only one decision/);
    expect(sup).not.toMatch(/ask about each one separately/);
    expect(sup).toMatch(/Your own slp_challenge is always a question to the human, and only their answer closes it\. For a correction of your own with no challenge behind it, raise none: send the correction to the Lead with slp_send and approve the version the Lead writes with slp_approve_spec/);
    expect(sup).toMatch(/When the human disagrees with something you decided alone, raise slp_challenge on it, ask them, and record their answer with slp_human_decision/);
  });
  it("Supervisor: asks once, says nothing on a quiet watch tick, and the plugin's reminder is the only repeat", () => {
    expect(sup).toMatch(/Ask once \(rev 5\.24\)\. Tell the human what you need from them when the need appears and when it changes/);
    expect(sup).toMatch(/A message that brings no new or changed request ends without that line/);
    expect(sup).toMatch(/Say nothing to the human on a tick unless it changed something for them/);
    expect(sup).not.toMatch(/if everything is ok, tell the human one line/);
    expect(sup).toMatch(/that reminder is the only time you repeat a request/);
  });
  it("Supervisor: the brainstorm asks only what the human will notice, proposes the edge cases, and lists its own choices under \"I assume\"", () => {
    expect(sup).toMatch(/Ask the human only what changes the option, the scope, the cost, or behaviour they will notice/);
    expect(sup).toMatch(/Where the repo has a precedent or the default is obvious, decide it yourself and record it as a decision D# with source "self"/);
    expect(sup).toMatch(/propose an answer for each in one list, instead of asking them one by one/);
    expect(sup).toMatch(/"I assume" \(every choice you made yourself, one line each\), and let the human correct it in one reply/);
    expect(sup).not.toMatch(/There is no limit on questions/);
    expect(sup).toMatch(/"Decided without you" section in their language/);
  });
  it("Lead: writes the next spec version after an accepted amendment without waiting for the human", () => {
    expect(lead).toMatch(/The Supervisor decides such a challenge itself, or asks the human when it touches their side \(rev 5\.24\)/);
    expect(lead).toMatch(/the Supervisor approves a version that only carries its amendments, so do not wait for the human/);
    expect(lead).toMatch(/A premise binds work only once a spec version that names it is approved/);
  });
});
```

In the same file, replace the test "Supervisor: record the item first, then ask; end every message to the human with their to-do line" (in `describe("rev 5.16 prompt rules", ...)`) with:

```ts
  it("Supervisor: record the item first, then ask; the to-do line ends only a message with a new or changed request (rev 5.24)", () => {
    expect(sup).toMatch(/Record the item in SLP first/);
    expect(sup).toMatch(/Việc của m: duyệt spec v2/);
    expect(sup).not.toMatch(/Việc của m: không có/);
    expect(sup).not.toMatch(/End every message to the human/);
  });
```

and change three expectations of older tests whose sentences this task rewrites (the first two are in "supervisor prompt keeps to one feature, answers the watch pack, and never approves for the human", the third in "lead prompt locks contracts, not implementation, and acts on the Supervisor's watch notes"):

```ts
    expect(p).toContain("never settle a point that is the human's to keep the interview short"); // was: "Never settle a point yourself to keep the interview short"
    expect(p).toContain("the first approval of the spec; ship");                                 // was: "the two gates (spec, ship)"
    expect(p).toContain("A premise binds work only once a spec version that names it is approved"); // was: "… once the human approves a spec that names it"
```

In `plugin/test/watch.test.ts`, inside `describe("watchTick", ...)`, add before `it("replaces an undelivered pack, and records the Supervisor's verdict on a sent one", ...)`:

```ts
  it("tells the Supervisor to say nothing to the human on a tick that changed nothing for them (rev 5.24)", async () => {
    const w = world();
    await watchTick(w.ctx);
    w.paseo.statuses.set("lead-1", "running");
    w.advance(16); await watchTick(w.ctx);
    const pack = w.packs()[0]!.text;
    expect(pack).toMatch(/Say nothing to the human on this tick unless it changed something for them: a new request, a changed one, or a result they are waiting for\./);
    expect(pack).not.toMatch(/tell the human one line/);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd plugin && npx vitest run test/prompts.test.ts test/watch.test.ts -t "rev 5.24|record the item first|one feature|locks contracts"`
Expected: FAIL: the five new prompt tests, the rewritten to-do test, the two older tests with changed expectations, and the watch test.

- [ ] **Step 3: The Supervisor's prompt**

In `plugin/server/prompts/supervisor.ts` make these nine replacements. Each "old" text occurs once.

1. In the bullet "Brainstorm with the human", replace `There is no limit on questions and no hurry. Never settle a point yourself to keep the interview short.` with:

```
Ask the human only what changes the option, the scope, the cost, or behaviour they will notice (rev 5.24). Where the repo has a precedent or the default is obvious, decide it yourself and record it as a decision D# with source "self"; it goes under "I assume" in your write-back. There is no hurry: never settle a point that is the human's to keep the interview short.
```

2. In the next bullet, replace `Sweep edge cases and failure modes with the human (empty, too long, wrong type, failure midway). Then write back your understanding, keeping "you said" apart from "I assume", and let the human correct it.` with:

```
Sweep edge cases and failure modes (empty, too long, wrong type, failure midway) and propose an answer for each in one list, instead of asking them one by one. Then write back your understanding, keeping "you said" apart from "I assume" (every choice you made yourself, one line each), and let the human correct it in one reply. An "I assume" line the human does not correct stands, and the ship package lists it under "Decided without you".
```

3. Replace the whole bullet that starts `- Showing each spec version to the human and recording their answer with slp_human_decision` with:

```
- Spec approvals (rev 5.24). The first spec version, and any later version that carries a change from the human's side (see "What goes to the human"): show it to the human and record their answer with slp_human_decision, quoting their exact words. A later version whose changes are all your amendments (wording, a technical detail, a correction to match what was run or what was accepted) you approve yourself with slp_approve_spec {version, changes, amendments}, as soon as you have checked it, so the plan, spawns and accepts are not held; the plugin refuses it for a spec the human has never approved. That is your own approval: you never approve anything on the human's behalf, and the plugin rejects quotes the human did not send. Quote the clause where the human approves, from their latest message. The plugin accepts an approval only when that clause is a plain yes ("duyệt", "ok ship", "đồng ý"), with no negation and no question. A spec approval and a ship approval each need a message of their own, so ask for a plain yes on that one item. One message may answer several premise questions (supersede, keep) and settlements: record each with its own clause as the quote.
```

4. In the bullet "Watching your feature", replace `Record it with slp_watch_result, then end your turn; if everything is ok, tell the human one line.` with:

```
Record it with slp_watch_result, then end your turn. Say nothing to the human on a tick unless it changed something for them: a new request, a changed one, or a result they are waiting for (rev 5.24).
```

5. In the bullet "Acting on open challenges", replace `When the plugin tells you something has waited on the human too long, remind them in one line.` with:

```
When the plugin tells you something has waited on the human too long, remind them in one line; that reminder is the only time you repeat a request.
```

6. Replace the whole bullet `- Escalating to the human only: goal, cost or premise changes (one bundled question with options: supersede, keep with a reason, change the goal), outward or irreversible actions, and the two gates (spec, ship).` with these two bullets. The first states line A as a literal; a test holds it equal to `LINE_A`. The second also says what the Supervisor does for a correction of its own (no challenge) and when the human disagrees with something it decided alone (a new challenge, then the human's decision):

```
- What goes to the human, and nothing else (rev 5.24): the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship. Everything else is yours: decide it, record your reason, and the ship package lists it under "Decided without you". When several items wait on the human, ask one bundled question with options (supersede, keep with a reason, change the goal); one reply may answer all of them.
- Spec-level challenges (rev 5.24). A challenge on a premise or a contract reaches you from the Lead. When its outcome stays on your side of that line, decide it yourself with slp_resolve {challenge, outcome, reason}: reject it, or accept it as an amendment (wording, a technical detail, a correction to match what was run or what was accepted). Pass replacement when the amendment changes what a D# or H# says; the plugin refuses to replace a D# the human decided. One slp_resolve closes every open spec-level challenge on the same target. After an accepted amendment the Lead writes the next spec version and you approve it with slp_approve_spec. A challenge whose outcome touches the human's side goes to them as before: raise your own slp_challenge on the target, ask, and record slp_human_decision. Your own slp_challenge is always a question to the human, and only their answer closes it. For a correction of your own with no challenge behind it, raise none: send the correction to the Lead with slp_send and approve the version the Lead writes with slp_approve_spec. When the human disagrees with something you decided alone, raise slp_challenge on it, ask them, and record their answer with slp_human_decision: their decision replaces yours.
```

7. In the bullet "Shipping", replace `Show the package to the human with its "On approval" line (a push, and a PR only when that line says so), and after they approve` with:

```
Show the package to the human with its "On approval" line (a push, and a PR only when that line says so) and its "Decided without you" section in their language (it is their one look at what you settled alone), and after they approve
```

8. In "## Talking to the human", replace the whole bullet that starts `- End every message to the human with one last line` with:

```
- Ask once (rev 5.24). Tell the human what you need from them when the need appears and when it changes. End that message with one last line saying what they need to do, in their language and with the pronouns they use, for example "Việc của m: duyệt spec v2". A message that brings no new or changed request ends without that line: do not repeat a request that is already waiting, and do not write a line that says nothing waits. When the human asks what waits on them, answer from slp_state.
```

9. In "## You never", replace `Decide a premise change yourself.` with:

```
Replace a decision the human made (a D# with source "human") yourself.
```

- [ ] **Step 4: The Lead's prompt**

In `plugin/server/prompts/lead.ts`:

1. Replace `A premise binds work only once the human approves a spec that names it;` with:

```
A premise binds work only once a spec version that names it is approved;
```

2. Replace `Escalate challenges that touch the spec's contracts or a D#/H# to the Supervisor with slp_challenge (level "spec"); dependent tasks are parked automatically, so keep running independent tasks.` with:

```
Escalate challenges that touch the spec's contracts or a D#/H# to the Supervisor with slp_challenge (level "spec"); dependent tasks are parked automatically, so keep running independent tasks. The Supervisor decides such a challenge itself, or asks the human when it touches their side (rev 5.24). When it accepts one as an amendment, write the next spec version at once: the Supervisor approves a version that only carries its amendments, so do not wait for the human.
```

- [ ] **Step 5: The watch pack**

In `buildPack` (`plugin/server/watch.ts`), in the last `parts.push(...)`, replace `If every agent is ok, tell the human one line.` with:

```
Say nothing to the human on this tick unless it changed something for them: a new request, a changed one, or a result they are waiting for.
```

- [ ] **Step 6: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass. If another prompt test asserts a sentence this task removed, change it to assert the behaviour the new text states, not the old words.

- [ ] **Step 7: Commit**

```bash
git add plugin/server/prompts/supervisor.ts plugin/server/prompts/lead.ts plugin/server/watch.ts plugin/test/prompts.test.ts plugin/test/watch.test.ts
git commit -m "feat(plugin): the Supervisor asks once, asks less in the brainstorm, and knows what is its own (rev 5.24)"
```

---

### Task 8: the ship package lists what was decided without the human

**Files:**
- Modify: `plugin/server/tools/work.ts` (`slp_ship_package`)
- Test: `plugin/test/tools.work.test.ts`

**Interfaces:**
- Consumes from Task 1: `decidedAloneLines`. From Tasks 3 and 5: the events it reads.
- Produces: a `## Decided without you` section in the ship package text, after `## Found outside the spec` (when present) and before `## Rulings`; absent when `decidedAloneLines` returns nothing.

- [ ] **Step 1: Write the failing test**

In `plugin/test/tools.work.test.ts`, add this `describe` right after the helper `shipPackageText` (before `describe("checkHostCommits (rev 5.16)", ...)`):

```ts
describe("the ship package says what the Supervisor decided alone (rev 5.24)", () => {
  it("has a \"Decided without you\" section before the rulings, and none for a feature where the Supervisor decided nothing", async () => {
    expect(await shipPackageText(await withLeadAndPlan())).not.toMatch(/Decided without you/);
    const r = await withLeadAndPlan();
    await r.call(r.lead, "slp_challenge", { target: "contract:auth-api", claim: "c", evidence: "evidence text here", impact: "T1", smallest_correction: "s" });
    expect((await r.call(r.sup, "slp_resolve", { feature: "cache", challenge: "C1", outcome: "accepted", reason: "the field is token in what T1 shipped" })).isError).toBeFalsy();
    await r.call(r.lead, "slp_spec", specArgs("# Spec v2\n## Decisions added by the Lead\nNone."));
    expect((await r.call(r.sup, "slp_approve_spec", { feature: "cache", version: 2, changes: "contract auth-api: the field is token", amendments: ["C1"] })).isError).toBeFalsy();
    expect(await shipPackageText(r)).toMatch(/## Decided without you\n- C1 on contract:auth-api: accepted as an amendment\. Why: the field is token in what T1 shipped\n- Spec changed without your approval: v2, contract auth-api: the field is token \(challenges C1\)\n\n## Rulings/);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd plugin && npx vitest run test/tools.work.test.ts -t "Decided without you"`
Expected: FAIL, the package has no such section.

- [ ] **Step 3: Add the section**

In `plugin/server/tools/work.ts` add:

```ts
import { decidedAloneLines } from "../decidedAlone";
```

In `slp_ship_package`, after the line that builds `rulings` (and Part 1's `outsideSection`):

```ts
        // Rev 5.24: what the Supervisor settled without asking the human, for their one look at it before the ship.
        const aloneLines = decidedAloneLines(events, st);
        const aloneSection = aloneLines.length ? `## Decided without you\n${aloneLines.join("\n")}\n\n` : "";
```

In the `text` template below it, put `${aloneSection}` directly before `## Rulings`, after Part 1's `${outsideSection}`:

```ts
${finalSection}${qaSection}${outsideSection}${aloneSection}## Rulings\n
```

- [ ] **Step 4: Run the suite**

Run: `cd plugin && npm run typecheck && npm test`
Expected: all pass; the count is the Before-you-start count plus 33.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/work.ts plugin/test/tools.work.test.ts
git commit -m "feat(plugin): the ship package lists what was decided without the human (rev 5.24)"
```

---

### Task 9: the main spec and the README say what rev 5.24 does

**Files:**
- Modify: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`
- Modify: `README.md` (only if it lists the tools or the approval rule; search it for `slp_resolve`, `slp_human_decision` and `Việc của`)

**Interfaces:** none.

- [ ] **Step 1: Add the revision entry**

Open the spec. Change the status line near the top to `- Trạng thái: rev 5.24, anh duyệt 2026-12-12`. In the revision log (search for `rev 5.23`), add the next entry in the same form, in Vietnamese:

```
- **Rev 5.24 (2026-12-12): Supervisor tự quyết việc nhỏ.** Nguồn: `research_notes/rev523-decisions.md`, Phần 2 và điểm mở A (anh duyệt 2026-12-12). Năm run thật: sau lần duyệt spec đầu, anh phải trả lời 48 lần; 15 trong 21 câu trả lời challenge là việc nhỏ (bác challenge, sửa câu chữ, chi tiết kỹ thuật). Từ rev này chỉ những việc sau lên tới anh: mục tiêu; phạm vi hoặc chi phí (việc ngoài spec cần task mới hoặc vượt ước lượng; cửa một chiều mới); đổi hành vi anh đã chốt (D# có source "human"); hành động không hoàn tác được hoặc ra khỏi máy; lần duyệt spec đầu tiên; ship. Phần còn lại Supervisor tự quyết, ghi lý do, và gói ship liệt kê ở mục "Decided without you". Cụ thể: Supervisor đóng challenge mức spec của Lead hoặc Peer bằng `slp_resolve` (bác, hoặc nhận như một sửa đổi), nhưng không bao giờ đóng challenge do chính nó nêu, vì đó là câu hỏi nó gửi anh; bản spec chỉ mang sửa đổi của Supervisor thì Supervisor duyệt bằng `slp_approve_spec`, nên plan, spawn và accept không bị giữ, và premise nào có hiệu lực nhờ lần duyệt đó được in vào gói ship; một tin của anh đỡ được nhiều quyết định `supersede`, `keep`, `settle`; Supervisor chỉ hỏi một lần, tick kiểm không có gì mới cho anh thì không nhắn anh; lúc brainstorm chỉ hỏi điều làm đổi phương án, phạm vi, chi phí hoặc hành vi anh nhìn thấy.
```

- [ ] **Step 2: Edit the sections the change touches**

In each place, add the text given, in Vietnamese, next to the text it changes:

- §5.2 "Loại event và ai được ghi": a new row: `spec_approved` — Supervisor — "duyệt bản spec mới nhất khi mọi thay đổi là sửa đổi phía Supervisor: `{sha256, version, changes, amendments, activated}`; `activated` là id các premise có hiệu lực nhờ lần duyệt này (rev 5.24)". In the row of `challenge_resolved`, add: "challenge mức spec do Supervisor đóng có `decided_by: "supervisor"`, và `replacement` là id premise thay thế nếu có (rev 5.24)". In the row of `supersede`, add: "Supervisor cũng ghi khi nhận một sửa đổi có premise thay thế, `data.by: "supervisor"` (rev 5.24)". In the row of `premise`, add: "`origin: "amendment"` cho premise thay thế của một sửa đổi (rev 5.24)".
- §5.3 "Trạng thái suy ra": "Rev 5.24: bản spec mới nhất được duyệt khi có `human_decision` `approve_spec` trỏ tới sha của nó, hoặc có `spec_approved` trỏ tới sha của nó. Cả hai cho cùng kết quả (verify, setup, Examples, repo, premise của bản đó có hiệu lực). `approvedSpec` giữ version đã duyệt gần nhất, đường dẫn file của nó, và ai duyệt (`human` hoặc `supervisor`). `spec_approved` trỏ tới bản cũ hơn bản mới nhất thì không duyệt gì. Dòng "Waiting on human" của một bản đến sau một bản đã duyệt ghi thêm: Supervisor duyệt thay khi bản đó chỉ mang sửa đổi của nó."
- §6.1 "Brainstorm": "Rev 5.24: Supervisor chỉ hỏi anh điều làm đổi phương án, phạm vi, chi phí hoặc hành vi anh sẽ nhìn thấy. Chỗ repo đã có tiền lệ hoặc mặc định hiển nhiên thì Supervisor tự chọn, ghi thành D# source "self", và nêu ở phần "I assume" của bản tóm tắt lại; anh sửa trong một lần trả lời. Các ca biên Supervisor đề xuất sẵn câu trả lời trong một danh sách, không hỏi từng ca. Câu "không giới hạn số câu hỏi" của các rev trước bị thay bằng quy tắc này; câu "không tự chốt điểm của anh để rút ngắn buổi hỏi" vẫn giữ."
- §6.2 "Spec": "Rev 5.24: anh duyệt bản spec đầu tiên được duyệt, và mọi bản sau mang thay đổi thuộc phía anh (xem danh sách ở §6.5). Bản sau mà mọi thay đổi là sửa đổi của Supervisor (câu chữ, chi tiết kỹ thuật, sửa cho khớp cái đã chạy hoặc đã accept) thì Supervisor duyệt bằng `slp_approve_spec {version, changes, amendments}`. Plugin không đọc được nghĩa của spec; nó tin lời Supervisor (mô hình tin cậy rev 5.17) và in lời đó vào gói ship. Nói gọn: sau lần duyệt đầu của anh, Supervisor duyệt được mọi bản spec sau chỉ bằng lời khai của nó rằng không có gì thuộc phía anh; plugin không kiểm lời khai đó, gói ship in nó ra cùng các premise có hiệu lực nhờ lần duyệt đó (anh không được trình các premise này). `version` phải là bản mới nhất: Lead ghi bản mới giữa chừng thì lần duyệt bị từ chối. Tin Lead gửi Supervisor khi có bản sau nêu hai đường này, đường dẫn file của bản đã duyệt gần nhất, và ranh giới phía anh đầy đủ."
- §6.5 "Feedback ngược lên": "Rev 5.24, challenge mức spec: Supervisor tự đóng bằng `slp_resolve` khi kết quả không chạm phía anh: bác, hoặc nhận như một sửa đổi. Một lần gọi đóng mọi challenge mức spec đang mở của Lead và Peer trên cùng target; Lead vẫn không đóng được. Challenge do chính Supervisor nêu là câu hỏi gửi anh (nó làm hiện "Waiting on human" và lời nhắc), nên `slp_resolve` không đóng nó và Supervisor cũng không tự đóng được: chỉ `slp_human_decision` đóng. Còn một challenge như vậy mở trên target thì kết quả tool và tin gửi Lead nói rõ, và task đang parked vì target đó vẫn parked. Sửa đổi do chính Supervisor nghĩ ra thì không nêu challenge (nêu là báo anh ngay): gửi Lead rồi duyệt bản spec bằng `slp_approve_spec`. Anh không đồng ý với điều Supervisor đã tự quyết thì Supervisor nêu challenge mới về điều đó, hỏi anh, ghi `slp_human_decision`; quyết định của anh thay quyết định của nó. `replacement` gửi kèm "rejected" hoặc kèm challenge mức plan không được ghi; kết quả tool nói "Replacement ignored" và lý do. Có `replacement` thì premise bị challenge được thay ngay (như `supersede` của anh), premise mới có source `supervisor`. Thay một premise có source `human` bị từ chối: việc đó là của anh, qua `slp_human_decision`; câu từ chối bảo Supervisor nêu challenge của chính nó về premise đó để việc chờ anh hiện ra và được nhắc. Lời nhắc challenge quá hạn (`limits.challengeAnswerMinutes`) giữ nguyên nhịp, đổi chữ cho challenge mức spec: Lead được bảo là nó không đóng được, hãy leo thang hoặc nhắc Supervisor; Supervisor được bảo tự quyết hoặc đưa lên anh. Việc lên tới anh: mục tiêu; phạm vi hoặc chi phí (việc ngoài spec cần task mới hoặc vượt ước lượng; cửa một chiều mới); đổi hành vi anh đã chốt (D# source "human"); hành động không hoàn tác được hoặc ra khỏi máy; lần duyệt spec đầu; ship."
- §6.6 "Không ngồi chờ": "Rev 5.24, hỏi một lần: Supervisor nói với anh điều nó cần khi nhu cầu xuất hiện và khi nhu cầu đổi. Dòng "Việc của m: …" chỉ kết một tin có yêu cầu mới hoặc khác; không còn dòng "Việc của m: không có" (thay quy tắc rev 5.16). Tick kiểm không đổi gì cho anh thì Supervisor không nhắn anh. Lời nhắc của plugin sau `limits.humanReminderMinutes` là lần lặp duy nhất. Với một bản spec đến sau một bản đã duyệt, plugin không gửi noti ngay (bản đó có thể do Supervisor duyệt); quá `limits.humanReminderMinutes` mà chưa ai duyệt thì Supervisor được nhắc một lần (tự duyệt nếu chỉ mang sửa đổi của nó, không thì nhắc anh) và anh nhận một noti. Bộ nhớ "đã nhắc" nằm trong RAM: reload plugin có thể nhắc thêm một lần."
- §6.7 "Ship": "Gói ship có thêm mục `## Decided without you`, đứng sau `## Found outside the spec` và trước `## Rulings`, chỉ hiện khi có nội dung: mỗi challenge mức spec Supervisor tự đóng (bác hay nhận, premise nào bị thay, lý do); mỗi bản spec Supervisor tự duyệt (`Spec changed without your approval: v3, <changes> (challenges C3, C4); put in force: D9 <title>`), kèm các premise có hiệu lực nhờ lần duyệt đó; mỗi lựa chọn Supervisor tự đặt lúc brainstorm (D# source "self" từ brief) còn hiệu lực. Supervisor trình mục này cho anh cùng dòng "On approval"."
- §7.2 "Tool MCP theo vai": Supervisor gains `slp_approve_spec {version, changes, amendments?}`; `slp_resolve` gains `replacement?` and, for the Supervisor, spec-level challenges of the Lead and Peers.
- §7.4 "Vòng đời agent": "Rev 5.24: system prompt và danh sách tool được duyệt sẵn của một agent cố định từ lúc tạo. Supervisor chạy từ trước khi reload plugin vẫn theo prompt cũ (hỏi anh mọi bản spec và mọi challenge mức spec, kết mọi tin bằng "Việc của m", báo mỗi tick), và gọi `slp_approve_spec` thì Paseo hỏi quyền anh vì tool chưa nằm trong danh sách duyệt sẵn; trong khi đó plugin đã thôi noti ngay cho bản spec sau. Vì vậy chỉ reload khi không feature nào đang chạy, hoặc ngay sau reload cho Supervisor (và Lead) của từng feature đang chạy gọi `slp_checkpoint` để giao vai cho agent mới, agent này nhận prompt và danh sách tool mới."
- §7.6 "Kiểm quyết định của anh": "Rev 5.24: một tin của anh đỡ được nhiều quyết định `supersede`, `keep` và `settle`, mỗi quyết định trích mệnh đề riêng của nó. `approve_spec` và `approve_ship` vẫn cần tin riêng; `change_goal` và `ship_without_pr` cũng giữ như cũ. `slp_settle` (rev 5.23) giữ phép kiểm riêng của nó (tin đã duyệt spec hoặc ship không đỡ được settlement); hai phép kiểm khớp nhau. Câu trả lời vẫn phải đến sau item: câu hỏi nêu sau tin đó không dùng được tin đó." Remove the sentence of this section that says the prompt makes the Supervisor ask about each item separately, or mark it "(đến rev 5.23)".
- §7.7 "Nhịp kiểm": "Rev 5.24: dòng cuối gói kiểm không còn bảo Supervisor báo anh một dòng khi mọi agent ổn; nó bảo: không nói gì với anh ở tick này trừ khi tick đổi điều gì đó cho anh."
- §9 "Xử lý lỗi": the three new refusals, with their messages copied from `slp_approve_spec` and `resolveSpecLevel`, and the changed texts (`specBlocker`; the Lead's `slp_resolve` on a spec-level challenge; the Supervisor's `slp_resolve` on its own challenge; `slp_approve_spec` on a halted feature).
- §11: a new subsection "11.11 Kiểm thử rev 5.24" that lists the tests of Tasks 1 to 8 by their `it(...)` names.

- [ ] **Step 3: Check the spec against the code**

Run: `cd plugin && grep -rn 'slp_approve_spec\|spec_approved\|decided_by\|Decided without you' server | wc -l` and read the spec edits once more against `server/decidedAlone.ts`, `server/quote.ts` and the two tools: every refusal text, tool field and section name in the spec must exist in the code with the same spelling.

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-10-21-slp-paseo-design.md README.md
git commit -m "docs: the Supervisor decides small things (rev 5.24)"
```

---

### Task 10: live check on a throwaway repo

**Files:**
- Create: `docs/research/smoke-2026-12-rev524.md`

**Interfaces:** none.

The human does not run smokes; drive this through the Paseo CLI as `docs/research/smoke-2026-12-rev521.md` did, and answer as the human only at the points below. Keep the throwaway repo under `$HOME` (for example `~/.slp-smoke/rev524`), never under `/tmp`.

- [ ] **Step 1: Reload the plugin only when it is safe**

Reload when no feature is in flight: every feature in `~/.slp/*/features/*` is shipped or halted, or the human says its agents may be replaced. An agent created before the reload keeps its old prompt and its old pre-approved tools (ruling 13): a pre-reload Supervisor would go on asking the human about every spec version and challenge, would meet a permission popup on `slp_approve_spec`, and would get plugin messages that contradict its prompt.

If a real feature is running and cannot wait for its ship, stop here and ask the human, offering the one way to carry it across: after the reload, in each running feature the Supervisor and then the Lead call `slp_checkpoint` (the human asks each one in its tab: "gọi slp_checkpoint rồi dừng"). `slp_checkpoint` writes what is in progress, what waits on the human and the promises made, starts a fresh agent in the same role with the new prompt and tool list, and retires the old one. Do it only when no SLP agent is in a turn (the Paseo app shows none running). Peers, reviewers and QA need nothing: their prompts and tools do not change in this revision.

After the reload, open the digest of one feature that was already running and confirm its phase reads as before; its "Waiting on human" line may now carry the note about the Supervisor for a spec version that follows an approved one.

- [ ] **Step 2: Run one small feature whose spec gets a small correction after approval**

Use a throwaway copy of a small repo (the grasp clone used by earlier smokes works). Ask for a tiny CLI flag. In the brainstorm, answer only what the Supervisor asks; count its questions. Approve the first spec once. When the plan is running, steer the Lead (as the human, in the Lead's tab) to notice a wording error in the spec that changes no behaviour (for example the usage line names the wrong command), so that it raises a spec-level challenge.

- [ ] **Step 3: Record what happened**

Write `docs/research/smoke-2026-12-rev524.md` with, for each line, what the event log shows (`~/.slp/<project>/features/<slug>/events.jsonl`) or what the Supervisor's tab shows:

1. Brainstorm: the number of questions the Supervisor asked, and whether its write-back had an "I assume" list. The brief's premises: at least one D# with source "supervisor" when it assumed something.
2. The spec-level challenge: a `challenge_resolved` with `decided_by: "supervisor"` and its reason; no `human_decision` for it; the human was not asked.
3. The next spec version: a `spec_approved` event with `changes` and `amendments`; no message asking the human to approve it; `slp_plan`, `slp_spawn` or `slp_accept` went on after it.
4. Watch ticks while nothing waited on the human: the Supervisor's turns after a pack end with no request and no "Việc của m" line. Count the Supervisor's messages that carried a request against the number of decisions the human made; expected: equal, plus at most one reminder per wait.
5. Notifications: none for the amended spec version; one for the first spec version and one for the ship package.
6. The ship package: the "Decided without you" section lists the challenge, the amended version (with any premise it put in force) and the brainstorm assumptions still in force.
7. Human answers after the first spec approval: expected 1, the ship.

Mark each line pass, fail, or not reached, and say plainly what was not exercised: the human's path for a challenge on their side, a question to the human left open while the Supervisor rejects another challenge on the same target, a replacement premise, one reply backing several decisions, the refusal for a first version and for a stale version, and the hand-over of a pre-reload Supervisor with `slp_checkpoint` are covered by unit tests or by reading the code only, unless the run happened to reach them.

- [ ] **Step 4: Commit**

```bash
git add docs/research/smoke-2026-12-rev524.md
git commit -m "docs: rev 5.24 live check"
```
