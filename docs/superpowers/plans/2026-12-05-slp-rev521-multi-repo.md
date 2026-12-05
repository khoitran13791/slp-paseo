# SLP rev 5.21: one feature across several repos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One SLP feature changes and checks several repos at once (first user: Askii + askii-desktop). It has one Supervisor, one Lead, one spec, one plan and one ship approval. A feature with no extra repo runs exactly as before.

**Architecture:**
- A new pure module `server/repos.ts` holds:
  - the worktree path;
  - a task's repo;
  - head-set comparison;
  - setup and verify per repo;
  - ship order;
  - an agent's extra worktrees;
  - per-repo evidence blockers.
- A new tool-layer module `server/tools/repoWork.ts` holds `checkRepo`, `joinRepo` and `headsOf`.
- `deriveFeature` gains `repos`, `repoVerify` and `approvedRepos`. `PlanTask` gains `repo`, and `Identity` gains `repo`.
- Every multi-repo branch in a tool runs only when the feature has a joined repo (`st.repos.size > 0`) or the event carries `repos`/`heads`. The one-repo path is untouched, so the existing suite passes unchanged.

**Tech Stack:** TypeScript (Node 22), zod 4, vitest; Paseo plugin API (`@getpaseo/plugin` 0.12.0 types; the machine runs Paseo 0.18.1, CLI `/Applications/Paseo.app/Contents/Resources/bin/paseo`).

**Spec:** `docs/superpowers/specs/2026-10-21-slp-paseo-design.md`, rev 5.21. Read the revision log entry (line ~180), §6.9 (the whole design), §11.8 (tests), and the rev 5.21 sentences in §6.4, §7.1 ("Canh touch set") and §8 (`limits.maxWriters`). Background: §6.7 (ship), §6.8 (QA), §7.4 (taking on a repo, base branch, local mode).

**Core mechanism:**
1. `slp_brief {repos: [path]}` or `slp_spec {repos: [{repo, verify, setup?}]}` → `checkRepo` (§7.4 checks through `ProjectRegistry.register`, a commit, no `feat/<slug>` yet) → `joinRepo`: the Lead's worktree on `feat/<slug>` from that repo's base, a `repo_join` event, and a notice to a live Lead.
2. Spec approval fixes `approvedRepos` and each repo's verify/setup (`repoVerify`).
3. Plan tasks carry `repo`. Peer, review, accept and `merge_main` run in the task's repo; setup is per repo; the writer cap counts per repo.
4. Final review and QA get one extra worktree per joined repo at its head, recorded as `ops agent_worktree`. Their results carry `heads`, the head set, and count only while it holds.
5. `slp_ship_package` verifies each changed repo and builds one package with `heads`, `repos` and an "On approval" line per repo. `slp_ship` → `shipRepos` pushes and opens PRs per repo, does only what is missing when called again, and records `shipped` once.

**Rulings (where the spec leaves it to the plan):**
1. **Contracts stay per home project** (spec §6.9 "Song song"). Only touch-set alerts and the writer cap go by repo.
2. **Slug collision:** joining refuses when the repo already has a `feat/<slug>` branch, naming it. `git worktree add -b` would fail there anyway; this only makes the message clear. It is not a new gate.
3. **The home repo named in `repos`:** in `slp_brief` it is skipped silently. In `slp_spec` it is an input error, because its verify and setup are `slp_spec`'s own fields.
4. **Ship order:** home first, then `approvedRepos` in spec order, then other joined repos by name (`repoOrder`).
5. **Verify per repo:** taken from the latest approved spec that listed the repo (`repoVerify` keeps the last known value). A changed repo with no verify at all makes `slp_ship_package` refuse, naming the repo. This is unreachable in practice: a repo with no approved spec entry has no tasks.
6. **`heads` only for multi-repo features:** `final_review_start`, the `heads` field and `agent_worktree` ops are written only when `st.repos.size > 0`. Events of a one-repo feature keep their old shape.
7. **`## Repos` missing** is a warning in the Supervisor's spec message, not a refusal (spec §6.9 lists exactly three new refusals).
8. **No diff** means `git diff --quiet <base>...<head>` exits 0 in that repo.
9. **PR body:** the package text plus a `## Same feature` list of the other changed repos and their branches. No cross-PR comment after the fact.
10. **After ship:** Leads of other features are told when their home is one of the shipped repos, or when that repo joined their feature.

## Global Constraints

- **Language:**
  - Code, tests, comments, commit messages, README and this plan are English.
  - Spec edits are Vietnamese.
  - Prompts and tool texts are English.
- **Baseline:** after every task, `cd plugin && npm test` (baseline at plan time: 692 passed, 1 skipped; the count only grows) and `npm run typecheck` (clean). Existing tests are not edited, except where a task names the change.
- **Commits:**
  - One logical change per commit, conventional-commit style, on `main`; no new branches, no push.
  - Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Refusals (spec §6.9 "Từ chối mới"), exactly three new ones:**
  - an extra repo that fails the §7.4 checks, has no commit, or (ruling 2) already has `feat/<slug>`;
  - a plan task whose `repo` is not in the latest approved spec (`repo_not_in_spec`);
  - a spec with ≥ 2 repos and no `## Run` while `flags.qa` is on.

  Input errors are not gates: duplicate names, or the home repo in `slp_spec.repos`. Everything else only warns or records.
- **Names:**
  - event kind `repo_join`, writer `plugin`;
  - ops types `agent_worktree` and `final_review_start`;
  - plan issue code `repo_not_in_spec`;
  - tool fields `slp_brief.repos: string[]`, `slp_spec.repos: {repo, verify[], setup?}[]`, plan task `repo`, `slp_merge_main.repo`.
- **Unchanged:**
  - quote checks (`quote.ts`), beyond the optional `heads` in `verifyShipApproval`;
  - contract queues and `Waits on`;
  - the `slp_accept` gates;
  - the one-repo ship, QA and final-review paths, and their texts.
- **Live check:**
  - Clones live under `$HOME` (`~/slp-spike/…`), never `/tmp`.
  - Popups are only ever denied.
  - The controller drives it with the Paseo CLI; the human does not run it.

## Review Focus

1. **The same repo named by two paths** (a symlink, a trailing slash, a relative path) **or by its project name:** one `repo_join`, one worktree. Test in Task 2.
2. **An extra repo whose main checkout is dirty or on another branch:** the Lead's worktree has the base's committed content, never the uncommitted file. In local mode the base is the checked-out branch, as in §7.4. Test in Task 2.
3. **A Lead that rotates or dies:** the replacement finds every extra worktree in the digest's `Repos:` line. Test in Task 2.
4. **Creating the extra worktrees fails half-way** (the second repo's setup fails): no worktree or branch is left in any repo, and no agent starts. Test in Task 6.
5. **`slp_ship` retried after a partial push, or after the human takes the approval back:** a repo already pushed is not pushed again. If nothing went out in any repo, the approval words are checked again. Test in Task 9.

---

## File Structure

- Create `plugin/server/repos.ts`: pure helpers (`worktreePath`, `taskRepo`, `sameHeads`, `setupFor`, `verifyFor`, `repoOrder`, `agentWorktrees`, `joinNotice`, `repoEvidenceBlockers`). It imports only `node:path`, types, and `store/derive` (runtime: `evidencePassed`, `fullSuiteCommand`).
- Create `plugin/server/tools/repoWork.ts`: `checkRepo`, `joinRepo`, `headsOf` (imports `context`, `git`, `repos`, `store/derive`, `tools/define`; never `tools/work`).
- Create `plugin/test/repos.test.ts`: every rev 5.21 test.
- Modify `plugin/server/store/events.ts` (`repo_join`), `plugin/server/authority.ts` (`repo_join: ["plugin"]`).
- Modify `plugin/server/store/derive.ts`: `SpecRepo`, `RepoJoin`, `FeatureState.repos/repoVerify/approvedRepos`, `DocState.repos`, `PlanTask.repo`, `taskDef` with `repo` when set.
- Modify `plugin/server/identity.ts`: `Identity.repo`.
- Modify `plugin/server/touch.ts`: `qualify`.
- Modify `plugin/server/store/digest.ts`: the `Repos:` line.
- Modify `plugin/server/specSections.ts`: `subsectionOf`.
- Modify `plugin/server/planCheck.ts`: `repos` option, `repo_not_in_spec`.
- Modify `plugin/server/context.ts`: `featuresTouching` across projects, by repo.
- Modify `plugin/server/hooks.ts`: touch alert across projects; reviewer dirty check over extra worktrees; retire in the identity's repo.
- Modify `plugin/server/finalReview.ts`: `heads` filter.
- Modify `plugin/server/qa.ts`: `latestQaResult` `heads`, `qaBases` `repo`.
- Modify `plugin/server/quote.ts`: `verifyShipApproval` `heads`.
- Modify `plugin/server/evidence.ts`: `verifyFeature` `tag`.
- Modify `plugin/server/tools/decisions.ts`: `slp_brief.repos`, `slp_spec.repos` and its checks, plan `repo`, `otherFeatures` across projects.
- Modify `plugin/server/tools/work.ts`:
  - `createAgent.repo`, `identRepo`, writer cap per repo;
  - spawn, review, accept and `merge_main` per repo;
  - `makeRepoWorktrees`, `removeRepoWorktrees`, `recordRepoWorktrees`;
  - final review across repos;
  - ship package and `shipRepos`.
- Modify `plugin/server/tools/qa.ts`: QA and QA base across repos; heads on the result.
- Modify `plugin/server/prompts/lead.ts`, `supervisor.ts`, `peerImpl.ts`, `peerReview.ts`, `qa.ts`: kickoff repo lists, briefs, role rules.
- Modify `README.md`: a "Features across several repos (rev 5.21)" section.
- Create `docs/research/smoke-2026-12-rev521.md` (Task 12).

**Task groups:**
- **Model and joining (Tasks 1–3).** The model comes first; joining needs it; spec rules need joining.
- **Plan and work (Tasks 4–5).** Plans need `approvedRepos` (Task 3). Work needs task `repo` (Task 4).
- **Checks of the whole (Tasks 6–7).** Both need `headsOf` (Task 2) and `makeRepoWorktrees` (Task 6, reused in Task 7).
- **Ship (Tasks 8–9).** These need heads in final review and QA.
- **Prompts, docs, live (Tasks 10–12).**

---

### Task 1: repo model — event, derive, identity, pure helpers

**Files:**
- Modify: `plugin/server/store/events.ts:5-11` (EVENT_KINDS)
- Modify: `plugin/server/authority.ts` (WRITERS)
- Modify: `plugin/server/store/derive.ts`
- Modify: `plugin/server/identity.ts:6-13`
- Modify: `plugin/server/touch.ts`
- Create: `plugin/server/repos.ts`
- Modify: `plugin/server/tools/work.ts:73-74` (worktreePath moves to repos.ts)
- Test: `plugin/test/repos.test.ts` (new)

**Interfaces:**
- Produces:
  - `RepoJoin { repo; path; worktree; branch; baseBranch; local; warning: string | null; seq }`, `SpecRepo { repo; verify: string[]; setup?: string }`;
  - `FeatureState.repos: Map<string, RepoJoin>`, `repoVerify: Map<string, {verify: string[]; setup: string | null}>`, `approvedRepos: string[] | null`;
  - `DocState.repos?: SpecRepo[]`, `PlanTask.repo?: string`, `Identity.repo?: string | null`;
  - from `repos.ts`: `worktreePath(ctx, project, branch)`, `taskRepo(task, home)`, `sameHeads(recorded, now)`, `setupFor(st, home, repo)`, `verifyFor(st, home, repo)`, `repoOrder(st)`, `AgentWorktree`, `agentWorktrees(events, agentId)`;
  - from `touch.ts`: `qualify(entry, repo, viewer)`.

- [ ] **Step 1: Write the failing tests**

Create `plugin/test/repos.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { canWrite } from "../server/authority";
import { agentWorktrees, repoOrder, sameHeads, setupFor, taskRepo, verifyFor } from "../server/repos";
import { deriveFeature, taskDef } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";
import { qualify } from "../server/touch";

let seq = 0;
const ev = (kind: SlpEvent["kind"], data: Record<string, unknown> = {}, extra: Partial<SlpEvent> = {}): SlpEvent =>
  ({ seq: ++seq, ts: new Date(Date.UTC(2026, 11, 5, 0, seq)).toISOString(), feature: "f", kind, id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data, ...extra });
const joinEv = (repo: string) => ev("repo_join", { repo, path: `/r/${repo}`, worktree: `/w/${repo}`, branch: "feat/f", baseBranch: "origin/main", local: false });
const specEv = (v: number, repos: unknown[]) => ev("spec", { version: v, sha256: `s${v}`, path: `/s${v}`, verify: ["npm test"], setup: "npm ci", repos }, { by_role: "lead" });
const okEv = (v: number) => ev("human_decision", { decides: "approve_spec", target: `s${v}` }, { by_role: "supervisor" });

describe("repo model (rev 5.21)", () => {
  it("derives joined repos once each, and per-repo verify from the latest approved spec that listed them", () => {
    const st = deriveFeature("f", [joinEv("api"), joinEv("web"), joinEv("api"), specEv(1, [{ repo: "api", verify: ["pytest"], setup: "uv sync" }]), okEv(1), specEv(2, []), okEv(2)]);
    expect([...st.repos.keys()]).toEqual(["api", "web"]);
    expect(st.repos.get("api")).toMatchObject({ path: "/r/api", worktree: "/w/api", branch: "feat/f", baseBranch: "origin/main", local: false, warning: null });
    expect(st.approvedRepos).toEqual([]);
    expect(st.repoVerify.get("api")).toEqual({ verify: ["pytest"], setup: "uv sync" }); // kept from v1: v2 no longer lists it
    expect(verifyFor(st, "home", "api")).toEqual(["pytest"]);
    expect(setupFor(st, "home", "api")).toBe("uv sync");
    expect(verifyFor(st, "home", "home")).toEqual(["npm test"]);
    expect(setupFor(st, "home", "home")).toBe("npm ci");
    expect(verifyFor(st, "home", "web")).toBeNull();
    expect(setupFor(st, "home", "web")).toBeNull();
  });
  it("orders repos as the latest approved spec lists them, then the other joined ones by name", () => {
    const st = deriveFeature("f", [joinEv("zeta"), joinEv("api"), joinEv("web"), specEv(1, [{ repo: "web", verify: ["t"] }, { repo: "api", verify: ["t"] }]), okEv(1)]);
    expect(st.approvedRepos).toEqual(["web", "api"]);
    expect(repoOrder(st)).toEqual(["web", "api", "zeta"]);
  });
  it("gives a one-repo feature no repos, and keeps its spec without repos", () => {
    const st = deriveFeature("f", [ev("spec", { version: 1, sha256: "s1", path: "/s1", verify: ["t"] }, { by_role: "lead" }), okEv(1)]);
    expect(st.repos.size).toBe(0);
    expect(st.approvedRepos).toEqual([]);
    expect(st.spec!.repos).toBeUndefined();
    expect(repoOrder(st)).toEqual([]);
  });
  it("keeps taskDef as before for a task without repo, adds repo when set, and reads a task's repo", () => {
    const t = { id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["b", "a"], verify: "x" };
    expect(taskDef(t)).toEqual({ verify: "x", touchSet: ["a", "b"], dependsOn: [], verifies: [] });
    expect(taskDef({ ...t, repo: "api" })).toEqual({ verify: "x", touchSet: ["a", "b"], dependsOn: [], verifies: [], repo: "api" });
    expect(taskRepo(t, "home")).toBe("home");
    expect(taskRepo({ repo: "api" }, "home")).toBe("api");
  });
  it("compares head sets; null stands for a one-repo feature, whose events carry none", () => {
    expect(sameHeads(undefined, null)).toBe(true);
    expect(sameHeads({ a: "1" }, null)).toBe(false);
    expect(sameHeads({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(sameHeads({ a: "1" }, { a: "1", b: "2" })).toBe(false);
    expect(sameHeads({ a: "1", b: "3" }, { a: "1", b: "2" })).toBe(false);
    expect(sameHeads(undefined, { a: "1" })).toBe(false);
  });
  it("qualifies touch entries by repo as seen from a home, and leaves contracts bare", () => {
    expect(qualify("src/x.ts", "home", "home")).toBe("src/x.ts");
    expect(qualify("src/x.ts", "api", "home")).toBe("api:src/x.ts");
    expect(qualify("contract:proto", "api", "home")).toBe("contract:proto");
  });
  it("lists an agent's extra worktrees from its agent_worktree ops", () => {
    const events = [
      ev("ops", { type: "agent_worktree", agentId: "a1", repo: "api", worktree: "/w1", branch: "b1", commit: "c1" }),
      ev("ops", { type: "agent_worktree", agentId: "a2", repo: "api", worktree: "/w2", branch: "b2", commit: "c2" }),
    ];
    expect(agentWorktrees(events, "a1")).toEqual([{ repo: "api", worktree: "/w1", branch: "b1", commit: "c1" }]);
  });
  it("lets only the plugin write repo_join", () => {
    expect(canWrite("plugin", "repo_join")).toBe(true);
    expect(canWrite("lead", "repo_join")).toBe(false);
    expect(canWrite("supervisor", "repo_join")).toBe(false);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts`
Expected: FAIL — `Cannot find module '../server/repos'` (and `qualify` not exported).

- [ ] **Step 3: Implement**

`server/store/events.ts`, the last line of `EVENT_KINDS`:

```ts
  "qa", "qa_result", "survey", "repo_join",
```

`server/authority.ts`, in `WRITERS` after `survey: ["lead"],`:

```ts
  repo_join: ["plugin"],
```

`server/store/derive.ts`:

```ts
/** `outcome`: what the human or the next task can do once the task is done (descriptive; not part of taskDef). `repo` (rev 5.21): the repo it works in; absent = the home repo. */
export interface PlanTask { id: string; title: string; outcome?: string; dependsOn: string[]; verifies: string[]; touchSet: string[]; verify: string; model?: string; waitsOn?: string[]; repo?: string }
```

Add, next to `DocState`:

```ts
/** Rev 5.21 (spec §6.9): an extra repo of a spec version, with its full-suite verify and its setup. */
export interface SpecRepo { repo: string; verify: string[]; setup?: string }
/** Rev 5.21 (spec §6.9): an extra repo that joined the feature, and the Lead's worktree on feat/<slug> in it. */
export interface RepoJoin { repo: string; path: string; worktree: string; branch: string; baseBranch: string; local: boolean; warning: string | null; seq: number }
```

`DocState` gains `repos?: SpecRepo[]` (after `goal?: string`). `FeatureState` gains, after `leadKickoff`:

```ts
  /** Rev 5.21 (spec §6.9): the extra repos that joined, by name, in join order; empty for a one-repo feature. */
  repos: Map<string, RepoJoin>;
  /** Rev 5.21: verify and setup of each extra repo, from the latest approved spec that listed it. */
  repoVerify: Map<string, { verify: string[]; setup: string | null }>;
  /** Rev 5.21: the extra repos the latest approved spec lists, in its order; null before any approved spec. */
  approvedRepos: string[] | null;
```

`taskDef`:

```ts
export const taskDef = (t: PlanTask) => ({ verify: t.verify, touchSet: [...t.touchSet].sort(), dependsOn: [...t.dependsOn].sort(), verifies: [...t.verifies].sort(), ...(t.repo ? { repo: t.repo } : {}) });
```

In `deriveFeature`:
- Add to the `st` initializer: `repos: new Map(), repoVerify: new Map(), approvedRepos: null`.
- In the `brief`/`spec`/`plan` case, add this spread inside the object literal, after the `examples` spread: `...(e.kind === "spec" && Array.isArray(e.data.repos) ? { repos: e.data.repos as SpecRepo[] } : {})`.
- In `human_decision` / `approve_spec`, after `st.approvedExamples = …`:

```ts
          st.approvedRepos = (st.spec.repos ?? []).map((r) => r.repo);
          for (const r of st.spec.repos ?? []) st.repoVerify.set(r.repo, { verify: r.verify, setup: r.setup ?? null });
```

- A new case before `case "assign":`:

```ts
      case "repo_join": {
        const name = String(e.data.repo);
        if (!st.repos.has(name)) st.repos.set(name, { repo: name, path: String(e.data.path), worktree: String(e.data.worktree), branch: String(e.data.branch), baseBranch: String(e.data.baseBranch), local: e.data.local === true, warning: typeof e.data.warning === "string" ? e.data.warning : null, seq: e.seq });
        break;
      }
```

`server/identity.ts`:

```ts
export interface Identity {
  tokenHash: string; role: Role; project: string; feature: string | null; task: string | null;
  worktree: string | null; workspaceId: string | null; branch: string | null;
  reviewCommit: string | null; agentId: string | null; parentAgentId: string | null;
  createdAt: string; retiredAt: string | null;
  /** Rev 5.21 (spec §6.9): the project name of the repo its worktree is in, when that is not `project`. */
  repo?: string | null;
}
export type IdentityMeta = Pick<Identity, "role" | "project" | "feature" | "task" | "reviewCommit" | "parentAgentId"> & { repo?: string | null };
```

`server/touch.ts`, append:

```ts
/** Rev 5.21 (spec §6.9): a touch entry as seen from the home repo `viewer`: bare in that repo, "<repo>:" in another; contracts stay bare. */
export function qualify(entry: string, repo: string, viewer: string): string {
  return entry.startsWith("contract:") || repo === viewer ? entry : `${repo}:${entry}`;
}
```

Create `server/repos.ts`:

```ts
import { join } from "node:path";
import type { Ctx } from "./context";
import type { FeatureState, PlanTask } from "./store/derive";
import type { SlpEvent } from "./store/events";

/** Where an SLP worktree for `branch` of `project`'s repo lives: outside ~/.paseo/worktrees, so Paseo never runs setup or teardown for it (T9). */
export const worktreePath = (ctx: Pick<Ctx, "worktreeRoot">, project: string, branch: string): string => join(ctx.worktreeRoot, project, branch.replaceAll("/", "-"));

/** The repo a task works in: its `repo`, else the feature's home project (spec §6.9). */
export const taskRepo = (task: Pick<PlanTask, "repo">, home: string): string => task.repo ?? home;

/** A recorded head set matches `now`; `now` null is a one-repo feature, whose events carry no heads (spec §6.9 "Tập head"). */
export function sameHeads(recorded: unknown, now: Record<string, string> | null): boolean {
  if (now === null) return recorded === undefined || recorded === null;
  if (!recorded || typeof recorded !== "object") return false;
  const r = recorded as Record<string, unknown>;
  const keys = Object.keys(now);
  return Object.keys(r).length === keys.length && keys.every((k) => r[k] === now[k]);
}

/** The approved setup of `repo`: the spec's own for the home repo, else the latest approved spec that listed it (spec §6.9). */
export const setupFor = (st: FeatureState, home: string, repo: string): string | null => (repo === home ? st.approvedSetup : st.repoVerify.get(repo)?.setup ?? null);
export const verifyFor = (st: FeatureState, home: string, repo: string): string[] | null => (repo === home ? st.approvedVerify : st.repoVerify.get(repo)?.verify ?? null);

/** The extra repos in ship order: the latest approved spec's order, then any other joined repo by name. The home repo is not in it. */
export function repoOrder(st: FeatureState): string[] {
  const listed = (st.approvedRepos ?? []).filter((r) => st.repos.has(r));
  return [...listed, ...[...st.repos.keys()].filter((r) => !listed.includes(r)).sort()];
}

/** A worktree the plugin made for a final reviewer or QA in an extra repo (ops agent_worktree, spec §6.9). */
export interface AgentWorktree { repo: string; worktree: string; branch: string; commit: string }
export function agentWorktrees(events: readonly SlpEvent[], agentId: string): AgentWorktree[] {
  return events.filter((e) => e.kind === "ops" && e.data.type === "agent_worktree" && e.data.agentId === agentId)
    .map((e) => ({ repo: String(e.data.repo), worktree: String(e.data.worktree), branch: String(e.data.branch), commit: String(e.data.commit) }));
}
```

`server/tools/work.ts`: replace the `worktreePath` definition (and its doc comment) with an import and a re-export, so `tools/qa.ts` and the tests keep importing it from `./work`:

```ts
import { worktreePath } from "../repos";
export { worktreePath };
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; full suite 692 + 8 passed, 1 skipped; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/store/events.ts plugin/server/authority.ts plugin/server/store/derive.ts plugin/server/identity.ts plugin/server/touch.ts plugin/server/repos.ts plugin/server/tools/work.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): repo model for features across repos (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: a repo joins the feature — `checkRepo`, `joinRepo`, `slp_brief.repos`, kickoffs, digest

**Files:**
- Create: `plugin/server/tools/repoWork.ts`
- Modify: `plugin/server/repos.ts` (`joinNotice`)
- Modify: `plugin/server/tools/decisions.ts` (`slp_brief`)
- Modify: `plugin/server/tools/work.ts` (Lead branch of `slp_spawn`: kickoff repo list)
- Modify: `plugin/server/prompts/lead.ts` (`leadKickoff`, `surveyKickoff`)
- Modify: `plugin/server/store/digest.ts` (`Repos:` line)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: Task 1's `RepoJoin`, `worktreePath`, `repo_join`.
- Produces:
  - `checkRepo(ctx, project, feature, input): { name: string; repo: string; input: string; joined: boolean }`;
  - `joinRepo(ctx, project, feature, input): { name: string; join: RepoJoin | null }` (`join` null for the home repo);
  - `headsOf(ctx, project, st): Record<string, string> | null`;
  - `joinNotice(join, remote): string`;
  - `KickoffRepo { repo: string; worktree: string; path: string }`, and an optional last parameter `repos: readonly KickoffRepo[] = []` on `leadKickoff` and `surveyKickoff`.

- [ ] **Step 1: Write the failing tests**

Add to the imports of `plugin/test/repos.test.ts`:

```ts
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refreshDigest } from "../server/context";
import { headOf } from "../server/git";
import { initRepo, ready, sh, tmpDir } from "./helpers";
```

Append:

```ts
/** `ready()` plus a second repo "api" with its own bare origin; `brief(repos)` writes brief v2 naming them. */
async function withApi(over: Record<string, unknown> = {}, opts: { remote?: boolean } = {}) {
  const r = await ready(over);
  const api = initRepo("api");
  const apiOrigin = join(r.home, "api-origin.git");
  if (opts.remote !== false) { sh(r.home, "git", ["init", "-q", "--bare", apiOrigin]); sh(api, "git", ["remote", "add", "origin", apiOrigin]); sh(api, "git", ["push", "-q", "origin", "main"]); }
  const brief = (repos: string[], extra: Record<string, unknown> = {}) => r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief v2", premises: [], repos, ...extra });
  const joins = () => r.events().filter((e) => e.kind === "repo_join");
  return { ...r, api, apiOrigin, brief, joins };
}

describe("a repo joins the feature (rev 5.21)", () => {
  it("takes the repo on, makes the Lead's worktree on feat/<slug> from its base, and lists it in the brief result", async () => {
    const r = await withApi();
    const out = await r.brief([r.api]);
    expect(out.isError, out.text).toBeFalsy();
    const j = r.joins();
    expect(j).toHaveLength(1);
    expect(j[0]!.data).toMatchObject({ repo: "api", path: r.api, branch: "feat/cache", baseBranch: "origin/main", local: false });
    const wt = String(j[0]!.data.worktree);
    expect(wt).toBe(join(r.ctx.worktreeRoot, "api", "feat-cache"));
    expect(headOf(wt)).toBe(sh(r.api, "git", ["rev-parse", "origin/main"]));
    expect(r.ctx.projects.get("api")).toEqual({ repo: r.api });
    expect(out.text).toContain(`Repos: api → ${wt}`);
  });
  it("joins a repo once, whether named again by path, by a symlink or by its project name (Review Focus 1)", async () => {
    const r = await withApi();
    const link = join(r.home, "api-link"); symlinkSync(r.api, link);
    await r.brief([r.api]);
    expect((await r.brief([link, `${r.api}/`])).isError).toBeFalsy();
    expect((await r.brief(["api"])).isError).toBeFalsy();
    expect(r.joins()).toHaveLength(1);
  });
  it("skips the home repo and refuses a folder that is no repo, a repo with no commit, a taken feat/<slug>, or git drivers, writing no brief", async () => {
    const r = await withApi();
    expect((await r.brief([r.repo])).isError).toBeFalsy();
    expect(r.joins()).toHaveLength(0);
    const versions = () => r.events().filter((e) => e.kind === "brief").length;
    const before = versions();
    const plain = tmpDir("slp-plain-");
    expect((await r.brief([plain])).text).toMatch(/not inside a git repo/);
    const empty = join(tmpDir("slp-empty-"), "empty"); mkdirSync(empty); sh(empty, "git", ["init", "-q", "-b", "main"]);
    expect((await r.brief([empty])).text).toMatch(/has no commit yet/);
    sh(r.api, "git", ["branch", "feat/cache"]);
    expect((await r.brief([r.api])).text).toMatch(/already has a branch feat\/cache/);
    const driven = initRepo("driven"); sh(driven, "git", ["config", "filter.x.clean", "node x.js"]);
    expect((await r.brief([driven])).text).toMatch(/runs commands/);
    expect(versions()).toBe(before);
    expect(r.joins()).toHaveLength(0);
  });
  it("in local mode starts from the checked-out branch's last commit, never an uncommitted file (Review Focus 2)", async () => {
    const r = await withApi({}, { remote: false });
    writeFileSync(join(r.api, "dirty.txt"), "not committed\n");
    await r.brief([r.api]);
    const d = r.joins()[0]!.data;
    expect(d).toMatchObject({ local: true, baseBranch: "main" });
    expect(existsSync(join(String(d.worktree), "dirty.txt"))).toBe(false);
    expect(existsSync(join(String(d.worktree), "README.md"))).toBe(true);
  });
  it("names the joined repos in the Lead's kickoff, survey kickoff included, and tells a live Lead about a later join", async () => {
    const r = await withApi();
    await r.brief([r.api], { request: "make the desktop show X", goal: "X visible" });
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const kickoff = String(r.paseo.created[0]!.prompt);
    expect(kickoff).toContain("## Other repos of this feature");
    expect(kickoff).toContain(`- api: your worktree ${join(r.ctx.worktreeRoot, "api", "feat-cache")} (main checkout ${r.api})`);
    expect(kickoff).not.toContain("# Brief v2");
    const web = initRepo("web");
    await r.brief([r.api, web]);
    await r.ctx.router.flush();
    const lead = r.paseo.created[0]!.id;
    expect(r.paseo.sent.some((s) => s.agentId === lead && s.text.includes("Repo web joined this feature"))).toBe(true);
  });
  it("lists every joined repo in the digest, so a replacement Lead finds its worktrees (Review Focus 3)", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    const digest = refreshDigest(r.ctx, "demo", "cache");
    expect(digest).toContain(`Repos: api → ${join(r.ctx.worktreeRoot, "api", "feat-cache")} (feat/cache from origin/main; main checkout ${r.api})`);
    expect(readFileSync(join(r.ctx.stores.featureDir("demo", "cache"), "digest.md"), "utf8")).toContain("Repos: api");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "joins the feature"`
Expected: FAIL. The brief schema strips the unknown `repos` key, so no `repo_join` events are written and the text has no `Repos:`.

- [ ] **Step 3: Implement**

`server/repos.ts`, append (imports: add `import type { RepoJoin } from "./store/derive";`):

```ts
/** What a Lead hears when a repo joins its feature (spec §6.9 "Repo vào feature"). */
export const joinNotice = (j: RepoJoin, remote: string): string =>
  `Repo ${j.repo} joined this feature: your worktree ${j.worktree} on ${j.branch}, from ${j.baseBranch}${j.local ? ` (local mode: ${j.repo} has no remote "${remote}")` : ""}${j.warning ? `. Warning: ${j.warning}` : ""}. Main checkout: ${j.path}. Read its CLAUDE.md and AGENTS.md. Tasks in it name repo: "${j.repo}"; you never run git there either.`;
```

Create `server/tools/repoWork.ts`:

```ts
import { appendPlugin, leadAddress, notify, type Ctx } from "../context";
import { addWorktree, git, headOf, resolveBaseBranch } from "../git";
import { joinNotice, worktreePath } from "../repos";
import { deriveFeature, type FeatureState, type RepoJoin } from "../store/derive";
import { ToolError } from "./define";

const joinedRepo = (ctx: Ctx, project: string, feature: string, name: string): RepoJoin | undefined =>
  deriveFeature(feature, ctx.stores.feature(project, feature).all()).repos.get(name);

/**
 * Rev 5.21 (spec §6.9): the checks before a repo joins, with nothing written to the feature: the §7.4 checks (ProjectRegistry.register:
 * main checkout, no submodule, not the home folder, no git drivers), a commit to start from, and no feat/<slug> there yet.
 * `input` is a path, or the name of a registered project. Registering the repo in projects.json is not feature state.
 */
export function checkRepo(ctx: Ctx, project: string, feature: string, input: string): { name: string; repo: string; input: string; joined: boolean } {
  let reg: { name: string; repo: string };
  try {
    const known = ctx.projects.get(input);
    reg = known ? { name: input, repo: known.repo } : ctx.projects.register(input);
  } catch (error) {
    // ProjectRegistry's texts speak of starting the Supervisor in the repo; say which extra repo and feature this is about.
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolError(`SLP: cannot take on ${input} as a repo of ${feature}: ${message.replace(/^SLP: /, "")}`);
  }
  if (reg.name === project || joinedRepo(ctx, project, feature, reg.name)) return { ...reg, input, joined: true };
  if (git(reg.repo, ["rev-parse", "--verify", "--quiet", "HEAD"], true).code !== 0) throw new ToolError(`SLP: ${reg.repo} has no commit yet, so there is nothing to start ${feature} from. Make a first commit there, then name it again.`);
  const branch = `feat/${feature}`;
  if (git(reg.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], true).code === 0) throw new ToolError(`SLP: ${reg.name} (${reg.repo}) already has a branch ${branch}: another feature there uses the slug ${feature}. Start this idea with another slug, or finish that feature first.`);
  return { ...reg, input, joined: false };
}

/**
 * Rev 5.21 (spec §6.9 "Repo vào feature"): `input` joins the feature: the Lead's worktree on feat/<slug> from that repo's base (§7.4:
 * fetched, local mode without the remote, a warning when the fetch fails), a repo_join event, and a notice to a live Lead.
 * Joining again, or naming the home repo, changes nothing.
 */
export function joinRepo(ctx: Ctx, project: string, feature: string, input: string): { name: string; join: RepoJoin | null } {
  const c = checkRepo(ctx, project, feature, input);
  if (c.name === project) return { name: project, join: null };
  const have = joinedRepo(ctx, project, feature, c.name);
  if (have) return { name: c.name, join: have };
  const branch = `feat/${feature}`;
  let base;
  try { base = resolveBaseBranch(c.repo, ctx.config.ship.remote); } catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); }
  const worktree = worktreePath(ctx, c.name, branch);
  try { addWorktree(c.repo, worktree, branch, base.ref); } catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); }
  appendPlugin(ctx, project, feature, { kind: "repo_join", data: { repo: c.name, path: c.repo, worktree, branch, baseBranch: base.ref, local: base.local, ...(base.warning ? { warning: base.warning } : {}), summary: `repo ${c.name} joined at ${base.ref}` } });
  const join = joinedRepo(ctx, project, feature, c.name)!;
  if (ctx.identities.current("lead", project, feature)) notify(ctx, leadAddress(project, feature), joinNotice(join, ctx.config.ship.remote));
  return { name: c.name, join };
}

/** Rev 5.21 (spec §6.9 "Tập head"): every repo's feature-branch head, home first; null for a one-repo feature. */
export function headsOf(ctx: Ctx, project: string, st: FeatureState): Record<string, string> | null {
  if (!st.repos.size) return null;
  const lead = ctx.identities.current("lead", project, st.slug) ?? ctx.identities.last("lead", project, st.slug);
  if (!lead?.worktree) throw new ToolError("feature has no Lead worktree");
  const out: Record<string, string> = { [project]: headOf(lead.worktree) };
  for (const r of st.repos.values()) out[r.repo] = headOf(r.worktree);
  return out;
}
```

`server/tools/decisions.ts`, `slp_brief`:
- Add `import { checkRepo, joinRepo } from "./repoWork";`.
- Description: append ` Rev 5.21: repos: main checkout paths of other repos this feature must change or read; each joins the feature and the Lead gets a worktree in it.`
- Input: add `repos: z.array(z.string().min(1)).default([]),`.
- In `run`, right after the hypothesis `verify_by` loop (before `if (!who.feature) {…}`):

```ts
        // Rev 5.21 (spec §6.9): check every repo before anything is written; a refused repo leaves no brief and no feature behind.
        const checked = a.repos.map((input) => checkRepo(ctx, who.project, feature, input));
```

- Add `...(checked.length ? { repos: [...new Set(checked.map((c) => c.name).filter((n) => n !== who.project))] } : {})` to the `brief` event's data.
- After that `appendAs(…brief…)`, before `const after = …`:

```ts
        const joined = checked.map((c) => joinRepo(ctx, who.project, feature, c.input).join).filter((j): j is NonNullable<typeof j> => j !== null);
        const repoLine = joined.length ? ` Repos: ${[...new Map(joined.map((j) => [j.repo, j])).values()].map((j) => `${j.repo} → ${j.worktree}`).join("; ")}.` : "";
```

- Append `${repoLine}` to the result string, right after `Use these ids in the record, …in your next slp_brief.`, before ` This is the brainstorm record:`.

`server/prompts/lead.ts`:

```ts
/** Rev 5.21 (spec §6.9): an extra repo as a kickoff names it. */
export interface KickoffRepo { repo: string; worktree: string; path: string }
const repoList = (repos: readonly KickoffRepo[]): string =>
  repos.length ? `\n\n## Other repos of this feature\n${repos.map((r) => `- ${r.repo}: your worktree ${r.worktree} (main checkout ${r.path})`).join("\n")}\nRead each one's CLAUDE.md and AGENTS.md too, and survey or probe it in your worktree, not in its main checkout.` : "";
```

Then give `leadKickoff(feature, briefMarkdown, note, repos: readonly KickoffRepo[] = [])` and `surveyKickoff(feature, request, goal, repos: readonly KickoffRepo[] = [])` a `${repoList(repos)}` at the very end of their returned strings. With no repos both texts stay byte-for-byte the same. Export `KickoffRepo` from `prompts/index.ts` (`export { leadKickoff, surveyKickoff, type KickoffRepo } from "./lead";`).

`server/tools/work.ts`, Lead branch of `slp_spawn`: before `const prompt = surveyAgain …`, add:

```ts
          const kickRepos = [...st.repos.values()].map((j) => ({ repo: j.repo, worktree: j.worktree, path: j.path }));
```

Pass `kickRepos` as the new last argument of the two `surveyKickoff(…)` calls and the one `leadKickoff(…)` call in that expression. A replacement Lead finds them in the digest.

`server/store/digest.ts`, right after the `Survey:` lines:

```ts
  // Rev 5.21 (spec §6.9): a replacement Lead or Supervisor finds every extra repo's worktree and main checkout here.
  if (st.repos.size) lines.push(`Repos: ${[...st.repos.values()].map((r) => `${one(r.repo)} → ${r.worktree} (${r.branch} from ${one(r.baseBranch)}; main checkout ${r.path})`).join("; ")}`);
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/repoWork.ts plugin/server/repos.ts plugin/server/tools/decisions.ts plugin/server/tools/work.ts plugin/server/prompts/lead.ts plugin/server/prompts/index.ts plugin/server/store/digest.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): a repo joins a feature through slp_brief, with the Lead's worktree in it (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: spec rules — `slp_spec.repos`, a `### <repo>` subsection per repo, `## Run`

**Files:**
- Modify: `plugin/server/specSections.ts`
- Modify: `plugin/server/tools/decisions.ts` (`verifySectionProblem`, `slp_spec`)
- Test: `plugin/test/repos.test.ts`, `plugin/test/specSections.test.ts`

**Interfaces:**
- Consumes: `checkRepo`, `joinRepo` (Task 2); `SpecRepo` (Task 1).
- Produces:
  - `subsectionOf(section, name): string | null`;
  - a `spec` event with `repos: SpecRepo[]` when the spec names extra repos;
  - test helpers `multiSpec(extra?)` and `multiArgs(over?)` in `repos.test.ts`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/specSections.test.ts`, append (add `subsectionOf` to its import):

```ts
describe("subsectionOf (rev 5.21)", () => {
  it("reads a ### subsection up to the next ### heading, with or without backticks around the name", () => {
    const s = "### demo\n`true`\n### `api`\n`pytest`\nbaseline ok\n### web\nx";
    expect(subsectionOf(s, "demo")).toBe("`true`");
    expect(subsectionOf(s, "api")).toBe("`pytest`\nbaseline ok");
    expect(subsectionOf(s, "nope")).toBeNull();
    expect(subsectionOf(s, "de")).toBeNull();
  });
});
```

`plugin/test/repos.test.ts`: add `deriveFeature` (already imported) and `EXAMPLES` to the `./helpers` import, then append:

```ts
const multiSpec = (extra = "", run = "## Run\nstart api, then demo against it\n") =>
  `# Spec\n## Repos\n- demo: home\n- api: backend\n## Decisions added by the Lead\nNone.\n${EXAMPLES}${run}## Verify\n### demo\n\`true\`\n### api\n\`test -f README.md\`\n${extra}`;
const multiArgs = (over: Record<string, unknown> = {}) => ({ markdown: multiSpec(), verify: ["true"], repos: [{ repo: "api", verify: ["test -f README.md"] }], ...over });

describe("spec rules for several repos (rev 5.21)", () => {
  async function withLead(over: Record<string, unknown> = {}) {
    const r = await withApi(over);
    await r.brief([r.api]);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    return { ...r, lead };
  }
  it("records each extra repo's verify and setup; once approved they are the repo's", async () => {
    const r = await withLead();
    const out = await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("`npm ci`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "npm ci" }] }));
    expect(out.isError, out.text).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "spec").at(-1)!.data.repos).toEqual([{ repo: "api", verify: ["test -f README.md"], setup: "npm ci" }]);
    await r.human("duyệt spec");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt spec" })).isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.approvedRepos).toEqual(["api"]);
    expect(st.repoVerify.get("api")).toEqual({ verify: ["test -f README.md"], setup: "npm ci" });
  });
  it("wants every repo's commands, the home repo's included, under its own ### subsection", async () => {
    const r = await withLead();
    const noHome = multiSpec().replace("### demo\n", "");
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: noHome }))).text).toMatch(/"### demo" subsection/);
    const swapped = multiSpec().replace("### demo\n`true`\n### api\n`test -f README.md`", "### demo\n`test -f README.md`\n### api\n`true`");
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: swapped }))).text).toMatch(/"### demo" subsection: true/);
  });
  it("needs a ## Run with more than one repo while QA is on, and not while it is off", async () => {
    const r = await withLead();
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("", "") }))).text).toMatch(/needs a "## Run" section/);
    r.ctx.config.flags.qa = false;
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("", "") }))).isError).toBeFalsy();
  });
  it("takes on a repo the spec names by path, and refuses the home repo or a repo twice", async () => {
    const r = await withLead();
    const web = initRepo("web");
    const md = multiSpec().replace("### api", "### web\n`true`\n### api");
    const out = await r.call(r.lead, "slp_spec", multiArgs({ markdown: md, repos: [{ repo: web, verify: ["true"] }, { repo: "api", verify: ["test -f README.md"] }] }));
    expect(out.isError, out.text).toBeFalsy();
    expect(r.joins().map((e) => e.data.repo)).toEqual(["api", "web"]);
    expect((await r.call(r.lead, "slp_spec", multiArgs({ repos: [{ repo: "demo", verify: ["true"] }] }))).text).toMatch(/home repo demo/);
    expect((await r.call(r.lead, "slp_spec", multiArgs({ repos: [{ repo: "api", verify: ["true"] }, { repo: r.api, verify: ["true"] }] }))).text).toMatch(/names api twice/);
  });
  it("tells the Supervisor each repo's commands and the ship order, and warns when ## Repos is missing", async () => {
    const r = await withLead();
    await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec().replace("## Repos\n- demo: home\n- api: backend\n", "") }));
    await r.ctx.router.flush();
    const msg = r.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text).join("\n");
    expect(msg).toContain("Repos: api — verify `test -f README.md` (ship order: demo, api).");
    expect(msg).toContain('Warning: the spec has no "## Repos" section');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts test/specSections.test.ts`
Expected: FAIL — `subsectionOf` is not exported; `slp_spec` strips `repos`.

- [ ] **Step 3: Implement**

`server/specSections.ts`, append:

```ts
/** Rev 5.21 (spec §6.9): the body of "### <name>" (the name may sit in backticks) inside a section's body, up to the next "### "; null when absent. */
export function subsectionOf(section: string, name: string): string | null {
  const all = section.split("\n");
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = all.findIndex((l) => new RegExp(`^###\\s+\`?${esc}\`?\\s*$`).test(l));
  if (start < 0) return null;
  const rest = all.slice(start + 1);
  const end = rest.findIndex((l) => /^###\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}
```

`server/tools/decisions.ts`:
- Import `subsectionOf` next to `sectionOf`.
- Replace `verifySectionProblem` with:

```ts
/**
 * The spec's "## Verify" section must show every full-suite command slp_spec records (spec §6.2 rev 5.11), each as a line of its own
 * (a leading "$ " is fine) or a whole `code` span, so the command the human approves is the one ship runs (final review I1).
 * Rev 5.21 (spec §6.9): with `sub`, inside that repo's "### <sub>" subsection.
 */
function verifySectionProblem(markdown: string, verify: readonly string[], what = "these verify commands are", sub?: string): string | null {
  const whole = sectionOf(markdown, "Verify");
  if (whole === null) return 'the spec needs a "## Verify" section: the command(s) that run the whole test suite, and the result of running them once before the spec (rev 5.11)';
  const section = sub === undefined ? whole : subsectionOf(whole, sub);
  if (section === null) return `the "## Verify" section needs a "### ${sub}" subsection with ${sub}'s command(s) and baseline (rev 5.21: one subsection per repo, the home repo included)`;
  const lines = section.split("\n").map((l) => l.trim().replace(/^\$\s+/, ""));
  const spans = [...section.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!.trim());
  const absent = verify.filter((c) => !lines.includes(c) && !spans.includes(c));
  return absent.length ? `${what} not in the "## Verify" section${sub === undefined ? "" : `'s "### ${sub}" subsection`}: ${absent.join("; ")} (write each as a line of its own or a \`code\` span)` : null;
}
```

- `slp_spec` description: append ` Rev 5.21: repos: [{repo, verify, setup?}] for every other repo the feature changes (a name, or a main checkout path); then "## Verify" has a "### <repo>" subsection per repo, the home repo included, and "## Run" says how to run them together.`
- Input: add `repos: z.array(z.object({ repo: z.string().min(1), verify: z.array(z.string().trim().min(1)).min(1), setup: z.string().trim().min(1).optional() })).default([]),`.
- In `run`, replace the line `const verifyProblem = …` and the `if (verifyProblem) …` after it with:

```ts
        // Rev 5.21 (spec §6.9): check the extra repos before anything is written.
        const regs = a.repos.map((r) => checkRepo(ctx, who.project, feature, r.repo));
        const names = regs.map((g) => g.name);
        if (names.includes(who.project)) throw new ToolError(`repos lists the home repo ${who.project}; its verify and setup are slp_spec's own verify and setup`);
        const twice = names.find((n, i) => names.indexOf(n) !== i);
        if (twice) throw new ToolError(`repos names ${twice} twice`);
        const sub = names.length ? who.project : undefined;
        const verifyProblem = verifySectionProblem(a.markdown, a.verify, undefined, sub) ?? (a.setup ? verifySectionProblem(a.markdown, [a.setup], "the setup command is", sub) : null)
          ?? a.repos.map((r, i) => verifySectionProblem(a.markdown, r.verify, `${names[i]}'s verify command(s) are`, names[i]) ?? (r.setup ? verifySectionProblem(a.markdown, [r.setup], `${names[i]}'s setup command is`, names[i]) : null)).find((p) => p !== null) ?? null;
        if (verifyProblem) throw new ToolError(verifyProblem);
        if (names.length && ctx.config.flags.qa && sectionOf(a.markdown, "Run") === null) throw new ToolError(`a spec with more than one repo needs a "## Run" section: how to run ${[who.project, ...names].join(" and ")} together, so QA can run the feature end to end (rev 5.21)`);
```

- Right after `const doc = ctx.stores.writeDoc(…)`, add `for (const g of regs) joinRepo(ctx, who.project, feature, g.input);`.
- Add `...(names.length ? { repos: a.repos.map((r, i) => ({ repo: names[i]!, verify: r.verify, ...(r.setup ? { setup: r.setup } : {}) })) } : {})` to the `spec` event's data.
- Before the `routeFrom(…Spec v…)` call:

```ts
        const repoNote = names.length ? ` Repos: ${a.repos.map((r, i) => `${names[i]} — verify ${r.verify.map((c) => `\`${c}\``).join("; ")}${r.setup ? `, setup \`${r.setup}\`` : ""}`).join("; ")} (ship order: ${[who.project, ...names].join(", ")}).${sectionOf(a.markdown, "Repos") === null ? ' Warning: the spec has no "## Repos" section; ask the Lead for one (one line per repo: name, main checkout, role; the merge order if it matters).' : ""}` : "";
```

  Append `${repoNote}` to that message right after the sentence that names the setup command, so it comes before ` Check it against the brainstorm record`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts test/specSections.test.ts && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/specSections.ts plugin/server/tools/decisions.ts plugin/test/repos.test.ts plugin/test/specSections.test.ts
git commit -m "feat(plugin): slp_spec records verify and setup per repo, with a ## Verify subsection each and a ## Run (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: plans with repos — task `repo`, `repo_not_in_spec`, touch sets across repos

**Files:**
- Modify: `plugin/server/planCheck.ts` (`checkPlan` ctx `repos`)
- Modify: `plugin/server/tools/decisions.ts` (`Task` schema, `otherFeatures`, `slp_plan`, `slp_approve_plan`)
- Modify: `plugin/server/context.ts` (`featuresTouching`)
- Modify: `plugin/server/hooks.ts` (`alertTouchingSupervisors`)
- Test: `plugin/test/repos.test.ts`, `plugin/test/planCheck.test.ts`

**Interfaces:**
- Consumes: `qualify` (Task 1), `approvedRepos` (Task 3).
- Produces:
  - `checkPlan(tasks, { …, repos?: { home: string; allowed: readonly string[] } })`, issue code `repo_not_in_spec`;
  - `featuresTouching(ctx, project, feature, files, repo = project): Array<{ project: string; slug: string; files: string[] }>`;
  - test helpers `withApiPlan(tasks?, over?)` and `API_TASKS`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/planCheck.test.ts`, append:

```ts
describe("repos (rev 5.21)", () => {
  it("refuses a task in a repo the approved spec does not list, and allows the home repo and the listed ones", () => {
    const t = (id: string, repo?: string) => ({ id, title: id, dependsOn: [], verifies: [], touchSet: [], verify: "true", ...(repo ? { repo } : {}) });
    const issues = checkPlan([t("T1"), t("T2", "demo"), t("T3", "api"), t("T4", "web")], { premises: new Map(), others: [], modelsAllowed: [], repos: { home: "demo", allowed: ["api"] } });
    expect(issues.filter((i) => i.code === "repo_not_in_spec").map((i) => i.task)).toEqual(["T4"]);
  });
});
```

`plugin/test/repos.test.ts`: add `featuresTouching` to the `../server/context` import, then append:

```ts
const API_TASKS = [
  { id: "T1", title: "home side", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "test -f src.ts" },
  { id: "T2", title: "api side", repo: "api", dependsOn: [], verifies: [], touchSet: ["api.ts"], verify: "test -f api.ts" },
];
/** A feature "cache" in demo with repo api joined, the multi-repo spec approved, and an approved plan. */
async function withApiPlan(tasks: Array<Record<string, unknown>> = API_TASKS, over: Record<string, unknown> = {}, opts: { remote?: boolean; spec?: Record<string, unknown> } = {}) {
  const r = await withApi(over, opts);
  await r.brief([r.api]);
  expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
  const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
  const spec = await r.call(lead, "slp_spec", multiArgs(opts.spec));
  expect(spec.isError, spec.text).toBeFalsy();
  await r.human("spec ok");
  expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
  const plan = await r.call(lead, "slp_plan", { markdown: "# Plan", tasks });
  expect(plan.isError, plan.text).toBeFalsy();
  expect((await r.call(r.sup, "slp_approve_plan", { feature: "cache", sha256: deriveFeature("cache", r.events()).plan!.sha256 })).isError).toBeFalsy();
  const apiWt = deriveFeature("cache", r.events()).repos.get("api")!.worktree;
  return { ...r, lead, apiWt };
}
/** A running feature "other" in project api with one unfinished task touching src/x.ts (its own repo). */
const otherInApi = (r: { ctx: import("../server/context").Ctx }) =>
  r.ctx.stores.feature("api", "other").append({ feature: "other", kind: "plan", by_role: "lead", by_agent: "lead-x", data: { version: 1, sha256: "p", path: "/p", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" }] } }, new Date());

describe("plans across repos (rev 5.21)", () => {
  it("keeps a task's repo through plan approval, and refuses a repo the approved spec does not list", async () => {
    const r = await withApiPlan();
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.repo).toBe("api");
    const out = await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: [...API_TASKS, { id: "T3", title: "web", repo: "web", dependsOn: [], verifies: [], touchSet: [], verify: "true" }] });
    expect(out.text).toMatch(/repo_not_in_spec: T3 works in web/);
  });
  it("warns about an overlap with a feature of another home in the same repo, and not across repos", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    otherInApi(r);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    await r.call(lead, "slp_spec", multiArgs());
    await r.human("ok spec"); await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "ok spec" });
    const plan = await r.call(lead, "slp_plan", { markdown: "# Plan", tasks: [
      { id: "T1", title: "home", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" },
      { id: "T2", title: "api", repo: "api", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" },
    ] });
    expect(plan.text).toContain("T2 touches api:src/x.ts, also in feature api/other");
    expect(plan.text).not.toMatch(/T1 touches/);
  });
  it("finds the features that touch a committed file in the same repo, whatever their home", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    otherInApi(r);
    expect(featuresTouching(r.ctx, "demo", "cache", ["src/x.ts"], "api")).toEqual([{ project: "api", slug: "other", files: ["src/x.ts"] }]);
    expect(featuresTouching(r.ctx, "demo", "cache", ["src/x.ts"])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts test/planCheck.test.ts`
Expected: FAIL. The `Task` schema strips `repo`, there is no `repo_not_in_spec`, and `featuresTouching` returns no `project` and ignores `repo`.

- [ ] **Step 3: Implement**

`server/planCheck.ts`: add `repos?: { home: string; allowed: readonly string[] }` to `checkPlan`'s ctx type. In the task loop, after the `model_not_allowed` line:

```ts
    if (ctx.repos && t.repo && t.repo !== ctx.repos.home && !ctx.repos.allowed.includes(t.repo)) err("repo_not_in_spec", t.id, `${t.id} works in ${t.repo}, which the latest approved spec does not list under repos; add it there (slp_spec repos) and have the spec approved first (rev 5.21)`);
```

`server/tools/decisions.ts`:
- `Task` schema: add `repo: SLUG.optional(),`.
- Import `qualify` from `"../touch"`.
- Replace `otherFeatures`:

```ts
/** Running features' unfinished touch sets as seen from `project`: every project's features, entries qualified by repo (rev 5.21, spec §6.9). */
function otherFeatures(ctx: Ctx, project: string, feature: string) {
  return ctx.projects.names().flatMap((p) => ctx.stores.features(p).filter((f) => !(p === project && f === feature)).map((slug) => ({
    slug: p === project ? slug : `${p}/${slug}`,
    touchSet: [...deriveFeature(slug, ctx.stores.feature(p, slug).all()).tasks.values()].filter((t) => t.status !== "accepted" && t.status !== "dropped").flatMap((t) => t.touchSet.map((e) => qualify(e, t.repo ?? p, project))),
  })));
}
/** The plan's tasks with touch entries qualified the same way, for checkPlan only; the plan keeps the Lead's entries. */
const qualified = (tasks: readonly PlanTask[], home: string): PlanTask[] => tasks.map((t) => ({ ...t, touchSet: t.touchSet.map((e) => qualify(e, t.repo ?? home, home)) }));
```

- `slp_plan`: in the `checkPlan(…)` call, pass `qualified(tasks, who.project)` in place of `tasks`, and add `repos: { home: who.project, allowed: st.approvedRepos ?? [] }` to its ctx object.
- `slp_approve_plan`:
  - the rebuilt `tasks` keep `repo`: `({ id, title, dependsOn, verifies, touchSet, verify, model, waitsOn, repo }) => ({ id, title, dependsOn, verifies, touchSet, verify, model, waitsOn, ...(repo ? { repo } : {}) })`;
  - its `checkPlan(…)` gets `qualified(tasks, who.project)` and the same `repos` option;
  - `claimContracts` keeps the unqualified `tasks`.

`server/context.ts`, replace `featuresTouching`:

```ts
/** Other running features whose unfinished tasks in `repo` list any of `files` in their touch sets, in every project (rev 5.21, spec §6.9). */
export function featuresTouching(ctx: Ctx, project: string, feature: string, files: string[], repo: string = project): Array<{ project: string; slug: string; files: string[] }> {
  const out: Array<{ project: string; slug: string; files: string[] }> = [];
  for (const p of ctx.projects.names()) for (const slug of ctx.stores.features(p)) {
    if (p === project && slug === feature) continue;
    const events = ctx.stores.feature(p, slug).all();
    const st = deriveFeature(slug, events);
    if (st.halted || events.some((e) => e.kind === "shipped")) continue;
    const touch = [...st.tasks.values()].filter((t) => t.status !== "accepted" && t.status !== "dropped" && (t.repo ?? p) === repo).flatMap((t) => t.touchSet);
    const hits = files.filter((f) => touch.some((entry) => matchTouch(entry, f)));
    if (hits.length) out.push({ project: p, slug, files: hits });
  }
  return out;
}
```

`server/hooks.ts`, the loop in `alertTouchingSupervisors`:

```ts
    const repo = ident.repo ?? ident.project;
    for (const other of featuresTouching(ctx, ident.project, feature, (commitEv?.data.files as string[] | undefined) ?? [], repo)) {
      if (ctx.identities.current("supervisor", other.project, other.slug)) notify(ctx, supervisorAddress(other.project, other.slug), `${feature} ${ident.task} committed files in your touch set${other.project !== ident.project ? ` (repo ${repo})` : ""}: ${other.files.join(", ")}. Check with your Lead whether the plans collide.`);
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts test/planCheck.test.ts && npm test && npm run typecheck`
Expected: PASS; the existing touch-set and plan tests pass unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/planCheck.ts plugin/server/tools/decisions.ts plugin/server/context.ts plugin/server/hooks.ts plugin/test/repos.test.ts plugin/test/planCheck.test.ts
git commit -m "feat(plugin): plan tasks name their repo; touch-set checks go by repo across projects (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: tasks in an extra repo — Peer, review, accept, `merge_main`, writer cap, retire, task brief

**Files:**
- Modify: `plugin/server/tools/work.ts` (`createAgent`, `identRepo`, `activeWriters`, `retireTaskAgents`, `slp_spawn` peer/review branches, `slp_accept`, `slp_merge_main`)
- Modify: `plugin/server/hooks.ts:174` (retire in the identity's repo)
- Modify: `plugin/server/tools/qa.ts:162,170,210` (same)
- Modify: `plugin/server/prompts/peerImpl.ts` (`taskBrief` repo section)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: `taskRepo`, `setupFor` (Task 1); `withApiPlan` (Task 4).
- Produces:
  - `createAgent(ctx, role, { …, repo?: string | null })`;
  - `identRepo(ctx, ident): string`, the main checkout of the identity's repo;
  - `slp_merge_main {repo?}`;
  - a fifth optional parameter on `taskBrief`: `repos?: { task: string; others: ReadonlyArray<{ repo: string; worktree: string }> }`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/repos.test.ts`: add `bound` to the `./helpers` import, and `import { finalizeReview, processReportFor } from "../server/tools/work";`. Append:

```ts
describe("tasks in an extra repo (rev 5.21)", () => {
  it("runs a task's Peer and reviewer in that repo, and accepts into the Lead's worktree there", async () => {
    const r = await withApiPlan();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "do the api side" })).isError).toBeFalsy();
    const made = r.paseo.created.at(-1)!;
    const peer = r.ctx.identities.byAgent(made.id)!;
    expect(peer.repo).toBe("api");
    expect(peer.worktree).toBe(join(r.ctx.worktreeRoot, "api", "slp-cache-T2-1"));
    expect(sh(peer.worktree!, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"])).toBe(join(r.api, ".git"));
    expect(r.paseo.openedWorkspaces).toContain(r.api); // the workspace sits under api's Paseo project
    expect(String(made.prompt)).toContain("## Repos\nYou work in api, in this worktree.");
    expect(String(made.prompt)).toContain(`- demo: ${r.lead.worktree}`);
    writeFileSync(join(peer.worktree!, "api.ts"), "export const api = 1;\n");
    await r.call(peer, "slp_report", { status: "done", message: "api", report: "added api.ts" });
    expect(await processReportFor(r.ctx, peer)).toMatchObject({ outcome: "committed", evidenceOk: true });
    const commit = deriveFeature("cache", r.events()).tasks.get("T2")!.lastCommit!;
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T2", prompt: "review" })).isError).toBeFalsy();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    expect(rev.repo).toBe("api");
    expect(headOf(rev.worktree!)).toBe(commit);
    await r.call(rev, "slp_review", { commit, verdict: "pass", findings: [] });
    finalizeReview(r.ctx, rev);
    const acc = await r.call(r.lead, "slp_accept", { task: "T2" });
    expect(acc.isError, acc.text).toBeFalsy();
    expect(sh(r.apiWt, "git", ["log", "-1", "--format=%s"])).toBe("Merge T2: api side");
    expect(sh(r.lead.worktree!, "git", ["log", "-1", "--format=%s"])).not.toBe("Merge T2: api side");
    expect(r.events().filter((e) => e.kind === "merge").at(-1)!.data).toMatchObject({ task: "T2", repo: "api", target: "feat/cache" });
    expect(existsSync(peer.worktree!)).toBe(false);
    expect(existsSync(rev.worktree!)).toBe(false);
  });
  it("runs each repo's own setup in its worktrees", async () => {
    const r = await withApiPlan(API_TASKS, {}, { spec: { markdown: multiSpec("`true # api setup`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "true # api setup" }] } });
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const setups = r.events().filter((e) => e.kind === "ops" && e.data.type === "setup");
    expect(setups.map((e) => [e.data.command, e.data.worktree])).toEqual([["true # api setup", peer.worktree]]);
  });
  it("merges a repo's base into its feature branch with slp_merge_main {repo}, and names the joined repos for an unknown one", async () => {
    const r = await withApiPlan();
    const other = join(tmpDir("slp-clone-"), "api2"); sh(r.home, "git", ["clone", "-q", r.apiOrigin, other]);
    sh(other, "git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "upstream change"]); sh(other, "git", ["push", "-q", "origin", "main"]);
    const out = await r.call(r.lead, "slp_merge_main", { repo: "api" });
    expect(out.isError, out.text).toBeFalsy();
    expect(sh(r.apiWt, "git", ["log", "--format=%s"])).toContain("upstream change");
    expect((await r.call(r.lead, "slp_merge_main", { repo: "web" })).text).toMatch(/web has not joined cache; joined: demo, api/);
  });
  it("counts the writer cap per repo, across homes", async () => {
    const r = await withApiPlan(API_TASKS, { limits: { maxWriters: 1 } });
    bound(r.ctx, { role: "peer-impl", project: "api", feature: "other", task: "T1", reviewCommit: null, parentAgentId: null }, "peer-of-api");
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" })).text).toMatch(/writer cap of repo api reached \(1\)/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "extra repo"`
Expected: FAIL. The Peer worktree is made in `demo` under `demo/`, there is no `repo` on the identity, and `slp_merge_main` takes no input.

- [ ] **Step 3: Implement**

`server/tools/work.ts`. Imports: add `taskRepo`, `setupFor` from `"../repos"`.

`createAgent`: add `repo?: string | null` to the options type, and change its start:

```ts
  // Rev 5.21 (spec §6.9): an agent of a task in an extra repo works there; the feature, its store and its messages stay in o.project.
  const repoName = o.repo ?? o.project;
  const minted = ctx.identities.mint({ role, project: o.project, feature: o.feature, task: o.task, reviewCommit: o.reviewCommit ?? null, parentAgentId: o.parent, ...(o.repo ? { repo: o.repo } : {}) });
```

(replacing the existing `minted` line). Change `const repo = repoOf(ctx, o.project);` to `const repo = repoOf(ctx, repoName);`. In the driver error, change `in ${o.project}` to `in ${repoName}`. Change `const path = worktreePath(ctx, o.project, p.branch);` to `const path = worktreePath(ctx, repoName, p.branch);`.

Add after `createAgent`:

```ts
/** The main checkout of the repo an identity works in (rev 5.21): its `repo`, else its project's. */
export const identRepo = (ctx: Ctx, i: Identity): string => repoOf(ctx, i.repo ?? i.project);
```

`activeWriters`:

```ts
/** Peer-impls running in `repo`, whatever feature or home they belong to (rev 5.21, spec §6.9). */
function activeWriters(ctx: Ctx, repo: string): Identity[] {
  return ctx.projects.names().flatMap((p) => ctx.identities.active(p)).filter((i) => i.role === "peer-impl" && i.agentId && (i.repo ?? i.project) === repo);
}
```

`retireTaskAgents`: drop its `const repo = …` line and call `await retireAgent(ctx, i, identRepo(ctx, i));`. In `hooks.ts` `afterReviewTurn`, and at the three `retireAgent(ctx, ident, repoOf(ctx, ident.project))` calls in `tools/qa.ts`, replace `repoOf(ctx, ident.project)` with `identRepo(ctx, ident)`, and import `identRepo` from `./tools/work` / `./work`.

`slp_spawn`, peer-impl branch, right after `const task = st.tasks.get(…)` and its unknown-task check, before `if (a.role === "peer-impl")`:

```ts
        // Rev 5.21 (spec §6.9 "Chạy task"): the task's repo; an extra repo works off the Lead's feat/<slug> worktree there.
        const repoName = taskRepo(task, who.project);
        const rj = repoName === who.project ? undefined : st.repos.get(repoName);
        if (repoName !== who.project && !rj) throw new ToolError(`${task.id} works in ${repoName}, which has not joined ${feature}`);
        const taskRepoPath = rj ? rj.path : repo;
        const others = st.repos.size ? [{ repo: who.project, worktree: who.worktree ?? "" }, ...[...st.repos.values()].map((j) => ({ repo: j.repo, worktree: j.worktree }))].filter((x) => x.repo !== repoName) : [];
        const briefRepos = others.length ? { task: repoName, others } : undefined;
```

In the peer-impl branch:
- The writer-cap line becomes:

```ts
          if (activeWriters(ctx, repoName).length >= ctx.config.limits.maxWriters) throw new ToolError(repoName === who.project ? `project writer cap reached (${ctx.config.limits.maxWriters}); retry after a task is accepted` : `writer cap of repo ${repoName} reached (${ctx.config.limits.maxWriters}); retry after a task is accepted`);
```

- Both `taskBrief(feature, task, st.premises, a.prompt)` calls get `briefRepos` as a fifth argument.
- The takeover `createAgent(…)` gets `repo: rj ? repoName : null`.
- The new-Peer `createAgent(…)` gets `placement: { kind: "worktree", branch: \`slp/${feature}/${task.id}-${attempt}\`, base: rj ? rj.branch : (who.branch ?? \`feat/${feature}\`) }`, `setup: setupFor(st, who.project, repoName)` and `repo: rj ? repoName : null`.
- In the `merge_base` block: `mergeFrom = rj ? rj.baseBranch : featureBase(ctx, who.project, feature);`, `git(taskRepoPath, ["fetch", …], true)`, and `await retireAgent(ctx, ident, taskRepoPath);`.

In the peer-review branch, the `createAgent(…)` gets `setup: setupFor(st, who.project, repoName)` and `repo: rj ? repoName : null`.

`slp_accept`, replace the merge block (from `// Merge the commit that was verified…` to the `appendPlugin(…merge…)` line) with:

```ts
        // Rev 5.21 (spec §6.9): a task of an extra repo merges into the Lead's feat/<slug> worktree there.
        const rj = t.repo && t.repo !== who.project ? st.repos.get(t.repo) : undefined;
        if (t.repo && t.repo !== who.project && !rj) throw new ToolError(`${a.task} works in ${t.repo}, which has not joined ${who.feature}`);
        // Merge the commit that was verified and reviewed, not the branch tip: a challenge commit may sit on top (review Codex 2026-10-22).
        const merged = mergeNoHooks(rj ? rj.worktree : who.worktree!, t.lastCommit, `Merge ${t.id}: ${t.title}`);
        if (!merged.ok) throw new ToolError(`merge conflict in: ${merged.conflicts.join(", ")}. Plan a resolve task (slp_spawn with merge_base for conflicts with the base branch).`);
        appendPlugin(ctx, who.project, who.feature!, { kind: "merge", data: { task: t.id, source: t.branch, commit: t.lastCommit, target: rj ? rj.branch : who.branch, hash: merged.hash, ...(rj ? { repo: rj.repo } : {}) } });
```

`slp_merge_main`:
- Description: append ` Rev 5.21: repo names an extra repo of the feature (default: the home repo).`
- Input: `z.object({ repo: z.string().optional() })`.
- `run(who, a)`:

```ts
        const repo = repoOf(ctx, who.project);
        const st = stateOf(ctx, who.project, who.feature!);
        if (st.halted) throw new ToolError(`${who.feature} is halted: the human changed the goal`);
        const rj = a.repo && a.repo !== who.project ? st.repos.get(a.repo) : undefined;
        if (a.repo && a.repo !== who.project && !rj) throw new ToolError(`${a.repo} has not joined ${who.feature}; joined: ${[who.project, ...st.repos.keys()].join(", ")}`);
        const base = rj ? rj.baseBranch : featureBase(ctx, who.project, who.feature!);
        git(rj ? rj.path : repo, ["fetch", "--quiet", ctx.config.ship.remote], true); // network git runs in the human's checkout (T9 pushNoHooks)
        const target = rj ? rj.branch : who.branch;
        const merged = mergeNoHooks(rj ? rj.worktree : who.worktree!, base, `Merge ${base} into ${target}`);
        if (!merged.ok) return `Conflicts in: ${merged.conflicts.join(", ")}. Add a resolve task to the plan, then slp_spawn it as a peer-impl with merge_base: true.`;
        appendPlugin(ctx, who.project, who.feature!, { kind: "merge", data: { source: base, target, hash: merged.hash, ...(rj ? { repo: rj.repo } : {}) } });
        return `Merged ${base}${rj ? ` into ${rj.repo}` : ""} (${merged.hash.slice(0, 7)}). Re-run acceptance before shipping.`;
```

The old `stateOf(…).halted` check moves into these lines. With no `repo`, the result text is unchanged.

`server/prompts/peerImpl.ts`, `taskBrief`: add the parameter `repos?: { task: string; others: ReadonlyArray<{ repo: string; worktree: string }> }`, and append this to the returned string when it is given:

```ts
${repos ? `\n## Repos\nYou work in ${repos.task}, in this worktree. Other repos of this feature, read only (the Lead's worktrees; never edit or run git there):\n${repos.others.map((o) => `- ${o.repo}: ${o.worktree}`).join("\n")}\n` : ""}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; "enforces models.allowed and the project writer cap" still passes unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/work.ts plugin/server/hooks.ts plugin/server/tools/qa.ts plugin/server/prompts/peerImpl.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): Peers, reviews, accept and merge_main run in the task's repo; writer cap per repo (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: the final review across repos

**Files:**
- Modify: `plugin/server/tools/work.ts` (`makeRepoWorktrees`, `removeRepoWorktrees`, `recordRepoWorktrees`, `retireAgent`, `spawnFinalReview`)
- Modify: `plugin/server/finalReview.ts` (`heads` parameter)
- Modify: `plugin/server/hooks.ts` (`afterReviewTurn` dirty check)
- Modify: `plugin/server/prompts/peerReview.ts` (`finalReviewBrief` `repos`)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: `headsOf` (Task 2), `agentWorktrees`, `sameHeads`, `repoOrder`, `setupFor` (Task 1).
- Produces:
  - `makeRepoWorktrees(ctx, project, feature, st, heads, label, atBase = false): Promise<AgentWorktree[]>`;
  - `removeRepoWorktrees(ctx, list)`;
  - `recordRepoWorktrees(ctx, project, feature, agentId, list)`;
  - `finalReviewOn(events, head, heads: Record<string, string> | null = null)`; `finalReviewMissing` and `renderFinalReview` take the same third parameter;
  - ops `final_review_start {agentId, commit, heads}`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/repos.test.ts`: add `import { finalReviewMissing } from "../server/finalReview";`, `import { onTurnEnded } from "../server/hooks";`, `import { headsOf } from "../server/tools/repoWork";`, and `dropAll` to the `./helpers` import. Append:

```ts
const commitIn = (wt: string, file: string) => { writeFileSync(join(wt, file), `${file}\n`); sh(wt, "git", ["add", file]); sh(wt, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", `change ${file}`]); };

describe("the final review across repos (rev 5.21)", () => {
  async function started(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { finalReview: true }, ...over }, opts);
    dropAll(r);
    const out = await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "look at the protocol" });
    return { ...r, out };
  }
  it("gives the reviewer a worktree per extra repo at its head, records the heads, and lists the repos in its brief", async () => {
    const r = await started();
    expect(r.out.isError, r.out.text).toBeFalsy();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const extra = r.events().filter((e) => e.kind === "ops" && e.data.type === "agent_worktree");
    expect(extra).toHaveLength(1);
    expect(extra[0]!.data).toMatchObject({ agentId: rev.agentId, repo: "api", commit: headOf(r.apiWt) });
    expect(headOf(String(extra[0]!.data.worktree))).toBe(headOf(r.apiWt));
    const start = r.events().find((e) => e.kind === "ops" && e.data.type === "final_review_start")!;
    expect(start.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain("## Other repos of this feature");
    expect(prompt).toContain(`- api: ${String(extra[0]!.data.worktree)}`);
  });
  it("counts the review only while every repo's head holds, and retires a reviewer of older heads with its worktrees", async () => {
    const r = await started();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(rev, "slp_review", { commit: rev.reviewCommit, verdict: "pass", findings: [] });
    finalizeReview(r.ctx, rev);
    const st = () => deriveFeature("cache", r.events());
    expect(finalReviewMissing(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", st()))).toBeNull();
    const oldApiWt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    commitIn(r.apiWt, "late.ts");
    expect(finalReviewMissing(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", st()))).toMatch(/no clean final review/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "again" })).isError).toBeFalsy();
    expect(r.ctx.identities.byAgent(rev.agentId!)).toBeNull();
    expect(existsSync(oldApiWt)).toBe(false);
  });
  it("leaves no worktree or branch behind and starts no reviewer when an extra repo's setup fails (Review Focus 4)", async () => {
    const r = await started({}, { spec: { markdown: multiSpec("`false`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "false" }] } });
    expect(r.out.isError).toBe(true);
    expect(r.out.text).toMatch(/^api: setup `false` failed/);
    expect(r.paseo.created.filter((c) => String((c.config as { provider: string }).provider).startsWith("slp-peer-review"))).toHaveLength(0);
    expect(sh(r.api, "git", ["branch", "--list", "slp/cache/review-final-*"])).toBe("");
    expect(sh(r.api, "git", ["worktree", "list"]).split("\n")).toHaveLength(2); // the main checkout and the Lead's feat/cache
  });
  it("invalidates the review when the reviewer changes a tracked file in an extra repo's worktree", async () => {
    const r = await started();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    writeFileSync(join(wt, "README.md"), "changed\n");
    await onTurnEnded(r.ctx, { agent: { id: rev.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().some((e) => e.kind === "ops" && e.data.type === "review_invalidated")).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "final review across"`
Expected: FAIL — no `agent_worktree` or `final_review_start` ops.

- [ ] **Step 3: Implement**

`server/tools/work.ts`. Imports: add `agentWorktrees`, `repoOrder`, `sameHeads`, `type AgentWorktree` from `"../repos"`, and `headsOf` from `"./repoWork"`. Add after `identRepo`:

```ts
/**
 * Rev 5.21 (spec §6.9): one worktree per extra repo for a final reviewer or QA: at that repo's head, or with `atBase` at its merge-base
 * with the repo's base, with the repo's setup run. All or nothing: a failure removes what this call made (Review Focus 4).
 */
export async function makeRepoWorktrees(ctx: Ctx, project: string, feature: string, st: FeatureState, heads: Record<string, string>, label: string, atBase = false): Promise<AgentWorktree[]> {
  const made: AgentWorktree[] = [];
  try {
    for (const name of repoOrder(st)) {
      const rj = st.repos.get(name)!;
      const commit = atBase ? git(rj.path, ["merge-base", heads[name]!, rj.baseBranch]).stdout.trim() : heads[name]!;
      const branch = `slp/${feature}/${label}-${name}-${randomUUID().slice(0, 8)}`;
      const worktree = worktreePath(ctx, name, branch);
      addWorktree(rj.path, worktree, branch, commit);
      made.push({ repo: name, worktree, branch, commit });
      const setup = setupFor(st, project, name);
      if (setup) {
        const problem = await runSetup(pipelineDeps(ctx, project, feature), feature, worktree, setup, { role: label, repo: name });
        if (problem) throw new ToolError(`${name}: ${problem}`);
      }
    }
  } catch (error) {
    removeRepoWorktrees(ctx, made);
    throw error;
  }
  return made;
}
export function removeRepoWorktrees(ctx: Ctx, list: readonly AgentWorktree[]): void {
  for (const x of list) {
    const repo = repoOf(ctx, x.repo);
    if (removeWorktree(repo, x.worktree)) deleteBranch(repo, x.branch); else ctx.log(`git did not remove ${x.worktree}; left in place`);
  }
}
export function recordRepoWorktrees(ctx: Ctx, project: string, feature: string, agentId: string, list: readonly AgentWorktree[]): void {
  for (const x of list) appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "agent_worktree", agentId, ...x, summary: `${x.repo} worktree for ${agentId} at ${x.commit.slice(0, 7)}` } });
}
```

`retireAgent`, at the end:

```ts
  // Rev 5.21: a final reviewer's or QA's worktrees in extra repos go with it, under the same condition as its own worktree.
  if ((i.role === "peer-review" || i.role === "qa") && i.feature && i.agentId && stopped) removeRepoWorktrees(ctx, agentWorktrees(ctx.stores.feature(i.project, i.feature).all(), i.agentId));
```

`spawnFinalReview`:
- After `const events = …`, add `const heads = headsOf(ctx, who.project, st);`.
- The retire condition in the `old` loop becomes:

```ts
    const startedOn = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "final_review_start" && e.data.agentId === old.agentId)?.data.heads;
    if (old.reviewCommit !== head || (heads !== null && !sameHeads(startedOn, heads))) { await retireAgent(ctx, old, repo); continue; }
```

- Before `const prompt = finalReviewBrief(…)`, add `const extras = heads ? await makeRepoWorktrees(ctx, who.project, feature, st, heads, "review-final") : [];`.
- Add to the `finalReviewBrief` argument object:

```ts
    repos: extras.map((x) => { const rj = st.repos.get(x.repo)!; return { repo: x.repo, worktree: x.worktree, commit: x.commit, mergeBase: git(rj.path, ["merge-base", x.commit, rj.baseBranch]).stdout.trim(), verify: st.repoVerify.get(x.repo)?.verify ?? [] }; }),
```

- Replace `const { agentId } = await createAgent(…);` with:

```ts
  let agentId: string;
  try { ({ agentId } = await createAgent(ctx, "peer-review", { project: who.project, feature, task: FINAL, placement: { kind: "worktree", branch, base: head }, reviewCommit: head, parent: who.agentId, title: `[Review final] ${feature}`, prompt, setup: st.approvedSetup })); }
  catch (error) { removeRepoWorktrees(ctx, extras); throw error; }
  if (heads) {
    recordRepoWorktrees(ctx, who.project, feature, agentId, extras);
    appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "final_review_start", agentId, commit: head, heads, summary: `final review on ${Object.entries(heads).map(([k, v]) => `${k}@${v.slice(0, 7)}`).join(", ")}` } });
  }
```

`server/finalReview.ts`:
- Import `sameHeads` from `"./repos"`. `repos.ts` imports only `node:path`, types and `store/derive`, so this adds no cycle.
- `finalReviewOn(events, head, heads: Record<string, string> | null = null)`. At its start:

```ts
  // Rev 5.21 (spec §6.9): with several repos, only reviewers started on these heads count.
  const startHeads = new Map(events.filter((e) => e.kind === "ops" && e.data.type === "final_review_start").map((e) => [String(e.data.agentId), e.data.heads]));
  const fits = (agentId: string) => heads === null || sameHeads(startHeads.get(agentId), heads);
```

  In the loop: `if (e.kind === "review") { if (fits(String(e.by_agent))) latest.set(String(e.by_agent), e); }`; and in the `review_checked` branch, `if (!fits(String(e.data.agentId))) continue;` comes first.

- `finalReviewMissing(events, head, heads: Record<string, string> | null = null)` passes `heads` on. So does `renderFinalReview(events, head, heads: Record<string, string> | null = null)`.

`server/hooks.ts`, `afterReviewTurn`: replace its first condition with:

```ts
  const extra = ident.feature && ident.agentId ? agentWorktrees(ctx.stores.feature(ident.project, ident.feature).all(), ident.agentId) : [];
  if ((ident.worktree && trackedChanges(ident.worktree).length > 0) || extra.some((x) => existsSync(x.worktree) && trackedChanges(x.worktree).length > 0)) {
```

(import `agentWorktrees` from `./repos`; `existsSync` is already imported there).

`server/prompts/peerReview.ts`, `finalReviewBrief`: add `repos?: ReadonlyArray<{ repo: string; worktree: string; commit: string; mergeBase: string; verify: readonly string[] }>` to `o`, and append before the closing `${earlierSection}`:

```ts
${o.repos?.length ? `\n## Other repos of this feature (worktrees at their heads)\n${o.repos.map((r) => `- ${r.repo}: ${r.worktree} — git -C ${r.worktree} diff ${r.mergeBase}..${r.commit}${r.verify.length ? `; verify: ${r.verify.join(" && ")}` : ""}`).join("\n")}\nReview where the repos meet: messages between them, shared data shapes, versions, and what happens when one side runs against the other side's older release. Do not change tracked files in any of these worktrees.\n` : ""}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; the rev 5.19 final-review tests pass unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/work.ts plugin/server/finalReview.ts plugin/server/hooks.ts plugin/server/prompts/peerReview.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): the final review sees every repo of the feature and counts only on the same heads (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: QA across repos

**Files:**
- Modify: `plugin/server/tools/qa.ts` (`slp_qa`, `slp_qa_base`, `afterQaTurn`)
- Modify: `plugin/server/qa.ts` (`latestQaResult`, `qaBases`)
- Modify: `plugin/server/tools/work.ts` (`retireAgent`: QA bases per repo)
- Modify: `plugin/server/prompts/qa.ts` (`qaBrief` `worktrees`)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: `makeRepoWorktrees`, `recordRepoWorktrees`, `removeRepoWorktrees` (Task 6); `headsOf` (Task 2).
- Produces:
  - a `qa` event and a `qa_result` with `heads` (multi-repo only);
  - `latestQaResult(events, commit?, heads?: Record<string, string> | null)`;
  - `qaBases(…)` entries with an optional `repo`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/repos.test.ts`, append (add `latestQaResult` from `"../server/qa"` to the imports):

```ts
describe("QA across repos (rev 5.21)", () => {
  async function qaStarted() {
    const r = await withApiPlan(); dropAll(r);
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    const qa = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    return { ...r, qa };
  }
  it("records the heads, gives QA a worktree per repo, and names them with ## Run in its brief", async () => {
    const r = await qaStarted();
    expect(r.events().find((e) => e.kind === "qa")!.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    const extra = r.events().filter((e) => e.kind === "ops" && e.data.type === "agent_worktree" && e.data.agentId === r.qa.agentId);
    expect(extra.map((e) => e.data.repo)).toEqual(["api"]);
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain(`## Worktrees\n- ${"demo"} (home): your own worktree, at ${headOf(r.lead.worktree!)}\n- api: ${String(extra[0]!.data.worktree)} at ${headOf(r.apiWt)}`);
    expect(prompt).toContain("## Run (from the approved spec)\nstart api, then demo against it");
  });
  it("gives a base worktree for every repo, and the same ones when asked again", async () => {
    const r = await qaStarted();
    const first = await r.call(r.qa, "slp_qa_base", {});
    expect(first.isError, first.text).toBeFalsy();
    const bases = r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_base");
    expect(bases.map((e) => e.data.repo ?? "demo")).toEqual(["demo", "api"]);
    expect(String(bases[1]!.data.commit)).toBe(sh(r.api, "git", ["merge-base", headOf(r.apiWt), "origin/main"]));
    const again = await r.call(r.qa, "slp_qa_base", {});
    expect(again.text).toBe(`Base worktree: ${String(bases[0]!.data.worktree)} at ${String(bases[0]!.data.commit).slice(0, 7)}.\nBase worktree (api): ${String(bases[1]!.data.worktree)} at ${String(bases[1]!.data.commit).slice(0, 7)}.`);
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_base")).toHaveLength(2);
  });
  it("invalidates a run that changed a tracked file in an extra repo's worktree", async () => {
    const r = await qaStarted();
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    writeFileSync(join(wt, "README.md"), "changed\n");
    await r.call(r.qa, "slp_qa_result", { commit: r.qa.reviewCommit, examples: [{ id: "E1", verdict: "pass", did: "ran it", saw: "it worked", evidence: [] }] });
    await onTurnEnded(r.ctx, { agent: { id: r.qa.agentId! }, outcome: { kind: "completed" } });
    const bad = r.events().find((e) => e.kind === "ops" && e.data.type === "qa_invalid")!;
    expect(String(bad.data.reason)).toContain("api:README.md");
  });
  it("counts a result only on the heads it ran on, and retires QA with its worktrees", async () => {
    const r = await qaStarted();
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    await r.call(r.qa, "slp_qa_result", { commit: r.qa.reviewCommit, examples: [{ id: "E1", verdict: "pass", did: "ran it", saw: "it worked", evidence: [] }] });
    await onTurnEnded(r.ctx, { agent: { id: r.qa.agentId! }, outcome: { kind: "completed" } });
    const heads = headsOf(r.ctx, "demo", deriveFeature("cache", r.events()));
    expect(latestQaResult(r.events(), headOf(r.lead.worktree!), heads)).toBeDefined();
    expect(existsSync(wt)).toBe(false);
    commitIn(r.apiWt, "late.ts");
    expect(latestQaResult(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", deriveFeature("cache", r.events())))).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "QA across"`
Expected: FAIL — the `qa` event has no `heads`, there is no QA `agent_worktree`, and the brief has no `## Worktrees`.

- [ ] **Step 3: Implement**

`server/qa.ts`:
- Import `sameHeads` from `./repos`.

```ts
export const latestQaResult = (events: readonly SlpEvent[], commit?: string, heads?: Record<string, string> | null): SlpEvent | undefined =>
  [...events].reverse().find((e) => e.kind === "qa_result" && (commit === undefined || e.data.commit === commit) && (heads === undefined || sameHeads(e.data.heads, heads)));
```

- `qaBases` returns `Array<{ worktree: string; branch: string; commit: string; repo?: string }>`, adding `...(typeof e.data.repo === "string" ? { repo: e.data.repo } : {})` to each entry.

`server/tools/work.ts`, `retireAgent`'s QA-base loop:

```ts
    for (const b of qaBases(ctx.stores.feature(i.project, i.feature).all(), i.agentId)) { const r = b.repo ? repoOf(ctx, b.repo) : repo; if (removeWorktree(r, b.worktree)) deleteBranch(r, b.branch); }
```

`server/prompts/qa.ts`, `qaBrief`: add `worktrees?: ReadonlyArray<{ repo: string; path: string; commit: string }>; home?: string` to `o`. Insert before `## Run (from the approved spec)`:

```ts
${o.worktrees?.length ? `## Worktrees\n- ${o.home} (home): your own worktree, at ${o.commit}\n${o.worktrees.map((w) => `- ${w.repo}: ${w.path} at ${w.commit}`).join("\n")}\n"## Run" names the repos: run each part in its worktree here, never in a main checkout, and change no tracked file in any of them.\n\n` : ""}
```

`server/tools/qa.ts`. Imports: `headsOf` from `./repoWork`; `agentWorktrees` from `../repos`; `makeRepoWorktrees`, `recordRepoWorktrees`, `removeRepoWorktrees` from `./work`.

In `slp_qa`:
- after `const head = headOf(lead.worktree);`, add `const heads = headsOf(ctx, who.project, st);`;
- `finalReviewMissing(events, head)` becomes `finalReviewMissing(events, head, heads)`;
- before `const prompt = qaBrief(…)`, add `const extras = heads ? await makeRepoWorktrees(ctx, who.project, feature, st, heads, \`qa-${round}\`) : [];`;
- add `worktrees: extras.map((x) => ({ repo: x.repo, path: x.worktree, commit: x.commit })), home: who.project` to the `qaBrief` argument;
- in `beforeStart`, the `qa` event's data gains `...(heads ? { heads } : {})`;
- the `createAgent` call becomes:

```ts
          const { agentId } = await createAgent(ctx, "qa", { project: who.project, feature, task: null, placement: { kind: "worktree", branch, base: head }, reviewCommit: head, parent: who.agentId, title: `[QA ${round}] ${feature}`, prompt, setup: st.approvedSetup, beforeStart });
          if (extras.length) recordRepoWorktrees(ctx, who.project, feature, agentId, extras);
```

  and its `catch` block starts with `removeRepoWorktrees(ctx, extras);`.

In `slp_qa_base`, replace the body after `if (!run) …`:

```ts
        const have = who.agentId ? qaBases(events, who.agentId) : [];
        if (have.length) return have.map((b) => `Base worktree${b.repo ? ` (${b.repo})` : ""}: ${b.worktree} at ${b.commit.slice(0, 7)}.`).join("\n");
```

(this replaces the earlier `have …at(-1)` lines; with one repo the text is as before). After the home base worktree and its setup are made, and before its `appendPlugin(…qa_base…)`:

```ts
        // Rev 5.21 (spec §6.9): a base worktree for every extra repo too, each at its merge-base with that repo's base.
        const st = deriveFeature(feature, events);
        let extraBases: AgentWorktree[] = [];
        if (st.repos.size) {
          try { extraBases = await makeRepoWorktrees(ctx, who.project, feature, st, run.data.heads as Record<string, string>, `qa-base-${String(run.data.round)}`, true); }
          catch (error) { if (removeWorktree(repo, path)) deleteBranch(repo, branch); throw error; }
        }
```

After the home `appendPlugin(…qa_base…)`:

```ts
        for (const x of extraBases) appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_base", round: run.data.round, agentId: who.agentId, repo: x.repo, worktree: x.worktree, branch: x.branch, commit: x.commit, summary: `QA base worktree in ${x.repo} at ${x.commit.slice(0, 7)}` } });
        if (extraBases.length) return [`Base worktree: ${path} at ${commit.slice(0, 7)}.`, ...extraBases.map((x) => `Base worktree (${x.repo}): ${x.worktree} at ${x.commit.slice(0, 7)}.`)].join("\n") + " Run the same steps there; do not change tracked files in them either.";
```

`setup` for the home base keeps using `approvedSetup` (already there). Import `type AgentWorktree` from `../repos`.

In `afterQaTurn`, replace the `bases`/`dirty` lines:

```ts
    const bases = qaBases(events, agentId);
    const extra = agentWorktrees(events, agentId);
    const dirty = [
      ...(ident.worktree && existsSync(ident.worktree) ? trackedChanges(ident.worktree) : []),
      ...bases.filter((b) => existsSync(b.worktree)).flatMap((b) => trackedChanges(b.worktree).map((f) => `base ${b.repo ? `${b.repo}:` : ""}${f}`)),
      ...extra.filter((x) => existsSync(x.worktree)).flatMap((x) => trackedChanges(x.worktree).map((f) => `${x.repo}:${f}`)),
    ];
```

The `qa_result` append gains the heads of its run: `data: { ...result, ...(run.data.heads ? { heads: run.data.heads } : {}), summary: … }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; `tools.qa.test.ts` passes unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/tools/qa.ts plugin/server/qa.ts plugin/server/tools/work.ts plugin/server/prompts/qa.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): QA runs the feature across every repo, with base worktrees per repo and results tied to the heads (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: the ship package across repos

**Files:**
- Modify: `plugin/server/evidence.ts` (`verifyFeature` `tag`)
- Modify: `plugin/server/repos.ts` (`repoEvidenceBlockers`)
- Modify: `plugin/server/tools/work.ts` (`packageRepos`, `slp_ship_package`)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: `headsOf`, `verifyFor`, `setupFor`, `repoOrder`; the heads of the final review (Task 6) and QA (Task 7).
- Produces:
  - `verifyFeature(deps, feature, leadWorktree, commands, setup?, tag: Record<string, unknown> = {})`;
  - `repoEvidenceBlockers(st, events, home, heads, changed): string[]`;
  - a `ship_package` event that also carries `heads` and `repos: RepoShip[]`, where `RepoShip { repo; head; branch; changed; push; pr }`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/repos.test.ts`, append:

```ts
describe("the ship package across repos (rev 5.21)", () => {
  async function readyToShip(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { qa: false }, ...over }, opts);
    dropAll(r);
    return r;
  }
  it("verifies every changed repo and gives each a section and an On approval line", async () => {
    const r = await readyToShip();
    commitIn(r.apiWt, "api.ts");
    r.ctx.config.ship.openPr = false;
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both sides" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toContain(`### api @ ${headOf(r.apiWt).slice(0, 7)}`);
    expect(pkg.text).toContain(`- full suite green on ${headOf(r.apiWt)}`);
    expect(pkg.text).toContain("- api: slp_ship pushes feat/cache to origin. No PR is opened (ship.openPr is false).");
    expect(pkg.text).toContain("## Repos (from the approved spec)\n- demo: home\n- api: backend");
    const ev = r.events().filter((e) => e.kind === "ship_package").at(-1)!;
    expect(ev.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    expect(ev.data.repos).toEqual([{ repo: "api", head: headOf(r.apiWt), branch: "feat/cache", changed: true, push: true, pr: false }]);
    expect(r.events().some((e) => e.kind === "evidence" && e.data.scope === "feature" && e.data.repo === "api" && e.data.commit === headOf(r.apiWt))).toBe(true);
  });
  it("skips a repo with no changes and says so", async () => {
    const r = await readyToShip();
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "home only" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toContain("- api: no changes in api; nothing is pushed");
    expect(r.events().some((e) => e.kind === "evidence" && e.data.repo === "api")).toBe(false);
  });
  it("builds no package when an extra repo's full suite fails, and names the repo", async () => {
    const r = await readyToShip({}, { spec: { repos: [{ repo: "api", verify: ["test -f nope"] }], markdown: multiSpec().replace("`test -f README.md`", "`test -f nope`") } });
    commitIn(r.apiWt, "api.ts");
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError).toBe(true);
    expect(pkg.text).toMatch(/the full suite of api failed on [0-9a-f]{7}/);
    expect(r.events().some((e) => e.kind === "ship_package")).toBe(false);
  });
  it("wants QA on the current heads of every repo", async () => {
    const r = await readyToShip({ flags: { qa: true } });
    commitIn(r.apiWt, "api.ts");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/no QA result on [0-9a-f]{7}/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "ship package across"`
Expected: FAIL — the package has no `### api` section; the event has no `heads`.

- [ ] **Step 3: Implement**

`server/evidence.ts`, `verifyFeature`: add the parameter `tag: Record<string, unknown> = {}`. Spread it into the `runSetup` data (`{ scope: "feature", commit, ...tag }`) and into the `runEvidence` data (`{ scope: "feature", commit, ...tag }`).

`server/repos.ts`. Add the runtime import `import { evidencePassed, fullSuiteCommand } from "./store/derive";` (`derive.ts` imports only types, so this adds no cycle), then append:

```ts
/** Rev 5.21 (spec §6.9 "Ship"): each changed extra repo needs green full-suite evidence on its head, from its approved verify. */
export function repoEvidenceBlockers(st: FeatureState, events: readonly SlpEvent[], home: string, heads: Record<string, string>, changed: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of changed) {
    const head = heads[name]!;
    const verify = verifyFor(st, home, name);
    if (!verify?.length) { out.push(`${name} has changes but no approved verify; ask the Lead for a spec version that lists ${name} under repos`); continue; }
    const ev = [...events].reverse().find((e) => e.kind === "evidence" && e.data.scope === "feature" && e.data.repo === name && e.data.commit === head);
    if (!ev || !evidencePassed(ev.data)) out.push(`no green full-suite evidence for ${name} on ${head.slice(0, 7)}`);
    else if (ev.data.command !== fullSuiteCommand(verify)) out.push(`the full suite of ${name} on ${head.slice(0, 7)} ran \`${String(ev.data.command)}\`, not its approved verify \`${fullSuiteCommand(verify)}\`; build a new ship package`);
  }
  return out;
}
```

`server/tools/work.ts`: import `verifyFor` and `repoEvidenceBlockers` from `../repos`, and `sectionOf` from `../specSections`. Add above `workTools`:

```ts
/** What slp_ship does in one extra repo, fixed with the package (rev 5.21, spec §6.9). */
export interface RepoShip { repo: string; head: string; branch: string; changed: boolean; push: boolean; pr: boolean }

/** Rev 5.21: every extra repo in ship order: no diff → skipped; else its setup and verify on its head, its diff and its On approval line. */
async function packageRepos(ctx: Ctx, project: string, feature: string, st: FeatureState, heads: Record<string, string>): Promise<Array<RepoShip & { onApproval: string; diff: string }>> {
  const out: Array<RepoShip & { onApproval: string; diff: string }> = [];
  for (const name of repoOrder(st)) {
    const rj = st.repos.get(name)!;
    const head = heads[name]!;
    const changed = git(rj.path, ["diff", "--quiet", `${rj.baseBranch}...${head}`], true).code !== 0;
    if (!changed) { out.push({ repo: name, head, branch: rj.branch, changed, push: false, pr: false, onApproval: `no changes in ${name}; nothing is pushed`, diff: "" }); continue; }
    const verify = verifyFor(st, project, name);
    if (!verify?.length) throw new ToolError(`${name} has changes but no approved verify; ask the Lead for a spec version that lists ${name} under repos`);
    const v = await verifyFeature(pipelineDeps(ctx, project, feature), feature, rj.worktree, verify, setupFor(st, project, name), { repo: name });
    if (v.setupError) throw new ToolError(`cannot verify ${name}: ${v.setupError}`);
    if (v.runnerError) throw new ToolError(`cannot verify ${name}: ${v.runnerError}`);
    if (!v.ok) throw new ToolError(`not ready to ship: the full suite of ${name} failed on ${v.commit.slice(0, 7)} (${v.reason ?? "red"}). stderr:\n${v.stderrTail.slice(-800)}`);
    const { onApproval, ...plan } = shipPlan(ctx, rj.path, rj.branch, () => rj.baseBranch);
    out.push({ repo: name, head, branch: rj.branch, changed, ...plan, onApproval, diff: diffStat(rj.worktree, rj.baseBranch, head) });
  }
  return out;
}
```

In `slp_ship_package`:
- After the `approvedVerify` check, add `const heads = headsOf(ctx, who.project, approved);`.
- In the final-review block: `finalReviewMissing(all, head, heads)` and `renderFinalReview(all, head, heads)`.
- In the QA block: `latestQaResult(all, head, heads)`; the fallback `latestQaResult(all)` stays.
- Right after the `if (blockers.length) throw …` line (so a red home suite fails before any extra repo runs), add:

```ts
        // Rev 5.21 (spec §6.9 "Ship"): every extra repo, after the home repo, in ship order.
        const others = heads ? await packageRepos(ctx, who.project, feature, approved, heads) : [];
```

- Build two text pieces before `const text = …`:

```ts
        const repoSection = others.length ? `## Repos (from the approved spec)\n${sectionOf(ctx.stores.readDoc(approved.spec!.path), "Repos") ?? "(the spec has no \"## Repos\" section)"}\n\n${others.map((o) => `### ${o.repo} @ ${o.head.slice(0, 7)}\n${o.changed ? `${o.diff}\n- full suite green on ${o.head}\n` : ""}- On approval: ${o.onApproval}`).join("\n\n")}\n\n` : "";
        const approvalLines = others.length ? `${onApproval}\n${others.map((o) => `- ${o.repo}: ${o.onApproval}`).join("\n")}` : onApproval;
```

- In `text`, insert `${repoSection}` right before `## On approval`, and use `${approvalLines}` in place of `${onApproval}` there.
- The `ship_package` event data becomes `{ commit: v.commit, text, plan, ...(heads ? { heads, repos: others.map(({ onApproval: _o, diff: _d, ...rest }) => rest) } : {}) }`.

With one repo, `others` is empty and the package text is byte-for-byte as before.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; the existing ship package tests pass unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/evidence.ts plugin/server/repos.ts plugin/server/tools/work.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): one ship package verifies and shows every repo of the feature (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: `slp_ship` across repos

**Files:**
- Modify: `plugin/server/quote.ts` (`verifyShipApproval` `heads`)
- Modify: `plugin/server/tools/work.ts` (`shipRepos`, `notifyAfterShip`, the branch in `slp_ship`)
- Test: `plugin/test/repos.test.ts`

**Interfaces:**
- Consumes: the `ship_package` `heads` and `repos` (Task 8); `repoEvidenceBlockers` (Task 8).
- Produces:
  - `verifyShipApproval(…, { …, heads?: Record<string, string> | null })`;
  - events `pushed {repo, commit, branch, remote}`, `ops pr_failed {repo, …}`, and `shipped {commit, heads, prs, pushed, prErrors?, withoutPr?}`.

- [ ] **Step 1: Write the failing tests**

`plugin/test/repos.test.ts`: add `chmodSync` to the `node:fs` import. Append:

```ts
describe("slp_ship across repos (rev 5.21)", () => {
  async function packaged(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { qa: false }, ...over }, opts);
    dropAll(r);
    commitIn(r.lead.worktree!, "home.ts");
    commitIn(r.apiWt, "api.ts");
    r.ctx.config.ship.openPr = false;
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both sides" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    return r;
  }
  it("pushes every changed repo in order and records shipped once with the heads", async () => {
    const r = await packaged();
    await r.human("ok ship");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(out.isError, out.text).toBeFalsy();
    expect(sh(r.origin, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
    expect(sh(r.apiOrigin, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.apiWt));
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo", "api"]);
    const shipped = r.events().filter((e) => e.kind === "shipped");
    expect(shipped).toHaveLength(1);
    expect(shipped[0]!.data).toMatchObject({ heads: { demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) }, pushed: { demo: true, api: true } });
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/^Already shipped/);
  });
  it("after a partial push, a retry pushes only what is missing, without asking again (Review Focus 5)", async () => {
    const r = await packaged();
    sh(r.api, "git", ["remote", "set-url", "origin", join(r.home, "missing.git")]);
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).isError).toBe(true);
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo"]);
    sh(r.api, "git", ["remote", "set-url", "origin", r.apiOrigin]);
    await r.human("khoan đã");
    const again = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(again.isError, again.text).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo", "api"]);
  });
  it("checks the words again when nothing went out in any repo, so a retraction stops the retry (Review Focus 5)", async () => {
    const r = await packaged();
    for (const repo of [r.repo, r.api]) sh(repo, "git", ["remote", "set-url", "origin", join(r.home, "missing.git")]);
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).isError).toBe(true);
    expect(r.events().some((e) => e.kind === "pushed")).toBe(false);
    await r.human("khoan, đừng ship nữa");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/ship refused/);
  });
  it("refuses a package one of whose repos moved since", async () => {
    const r = await packaged();
    commitIn(r.apiWt, "later.ts");
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/new commits since the latest ship package/);
  });
  it("leaves a repo with no remote in place (local mode), pushing the other", async () => {
    const r = await packaged({}, { remote: false });
    await r.human("ok ship");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(out.isError, out.text).toBeFalsy();
    expect(out.text).toContain("- api: feat/cache @");
    expect(out.text).toContain("stays in");
    expect(r.events().find((e) => e.kind === "shipped")!.data.pushed).toEqual({ demo: true, api: false });
  });
  it("opens a PR per repo whose body names the other repo's branch", async () => {
    const r = await packaged();
    const dir = join(r.home, "fake-gh"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "gh"), `#!/bin/sh\nprintf '%s\\n---\\n' "$*" >> "${dir}/calls"\ncase "$1 $2" in\n  "pr view") exit 1;;\n  "pr create") echo "https://github.com/o/$(basename "$PWD")/pull/1";;\nesac\n`);
    chmodSync(join(dir, "gh"), 0o755);
    r.ctx.config.ship.openPr = true;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both" })).isError).toBeFalsy();
    await r.human("ok ship");
    const saved = process.env.PATH; process.env.PATH = `${dir}:${saved}`;
    let out;
    try { out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" }); } finally { process.env.PATH = saved; }
    expect(out.isError, out.text).toBeFalsy();
    const calls = readFileSync(join(dir, "calls"), "utf8");
    expect(calls).toContain("## Same feature\n- api: feat/cache");
    expect(calls).toContain("## Same feature\n- demo: feat/cache");
    expect(r.events().find((e) => e.kind === "shipped")!.data.prs).toEqual({ demo: "https://github.com/o/demo/pull/1", api: "https://github.com/o/api/pull/1" });
  });
  it("tells the Lead of a feature homed in a shipped repo to merge its base after the human merges", async () => {
    const r = await packaged();
    bound(r.ctx, { role: "lead", project: "api", feature: "other", task: null, reviewCommit: null, parentAgentId: null }, "lead-of-api");
    r.ctx.stores.feature("api", "other").append({ feature: "other", kind: "brief", by_role: "supervisor", by_agent: "s", data: { version: 1, sha256: "b", path: "/b" } }, new Date());
    await r.human("ok ship");
    await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "lead-of-api" && s.text.includes("call slp_merge_main and re-run acceptance"))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd plugin && npx vitest run test/repos.test.ts -t "slp_ship across"`
Expected: FAIL — only the home repo is pushed, and `shipped` has no `heads`.

- [ ] **Step 3: Implement**

`server/quote.ts`: import `sameHeads` from `./repos`. `verifyShipApproval`'s `opts` gains `heads?: Record<string, string> | null`. After the commit check:

```ts
  if (opts.heads !== undefined && !sameHeads(pkg.data.heads, opts.heads)) return { ok: false, reason: "a repo of the feature has new commits since the latest ship package; build a new one" };
```

`server/tools/work.ts`, add above `workTools`:

```ts
/** Rev 5.21 (spec §6.9 "Sau ship"): Leads of other features whose home is a shipped repo, or that a shipped repo joined. */
function notifyAfterShip(ctx: Ctx, project: string, feature: string, shippedRepos: readonly string[]): void {
  for (const p of ctx.projects.names()) for (const other of ctx.stores.features(p)) {
    if ((p === project && other === feature) || !ctx.identities.current("lead", p, other)) continue;
    const ost = deriveFeature(other, ctx.stores.feature(p, other).all());
    const touched = shippedRepos.filter((r) => r === p || ost.repos.has(r));
    if (!touched.length) continue;
    const how = touched.map((r) => `slp_merge_main${r === p ? "" : ` {repo: "${r}"}`}`).join(", ");
    notify(ctx, leadAddress(p, other), `Feature ${feature} (${project}) shipped changes to ${touched.join(", ")}. Once they are merged (by the human, or by the Supervisor for a repo that stayed local), call ${how} and re-run acceptance.`);
    if (ctx.identities.current("supervisor", p, other)) notify(ctx, supervisorAddress(p, other), `Feature ${feature} (${project}) shipped changes to ${touched.join(", ")}; your Lead merges them in once they are merged.`);
  }
}

/**
 * Rev 5.21 (spec §6.9 "Ship"): slp_ship for a package with several repos. Same order and rules as the one-repo path (§6.7): approval
 * (checked again until something went out in any repo), blockers, push → pushed → PR, per repo in ship order; a retry does only what
 * is missing; shipped once, when every repo is done.
 */
async function shipRepos(ctx: Ctx, who: Identity, feature: string, a: { quote: string; without_pr?: boolean }, events: readonly SlpEvent[], pkg: SlpEvent, head: string): Promise<string> {
  const st = deriveFeature(feature, events);
  const heads = headsOf(ctx, who.project, st)!;
  const remote = ctx.config.ship.remote;
  const lead = ctx.identities.current("lead", who.project, feature)!;
  const homePlan = pkg.data.plan as ShipPlan;
  const items = [
    { repo: who.project, head, branch: lead.branch ?? `feat/${feature}`, changed: true, push: homePlan.push, pr: homePlan.pr, path: repoOf(ctx, who.project), base: featureBase(ctx, who.project, feature) },
    ...(pkg.data.repos as RepoShip[]).map((r) => ({ ...r, path: st.repos.get(r.repo)!.path, base: st.repos.get(r.repo)!.baseBranch })),
  ];
  const current = pkg.data.commit === head && sameHeads(pkg.data.heads, heads);
  const after = (kind: string, repo: string, commit: string) => (current ? [...events].reverse().find((e) => e.kind === kind && e.seq > pkg.seq && e.data.repo === repo && e.data.commit === commit) : undefined);
  if (current && events.some((e) => e.kind === "shipped" && e.seq > pkg.seq && sameHeads(e.data.heads, heads))) return `Already shipped ${items.map((i) => `${i.repo}@${i.head.slice(0, 7)}`).join(", ")}; nothing to do.`;
  const decided = current ? [...events].reverse().find((e) => e.kind === "human_decision" && e.data.decides === "approve_ship" && e.seq > pkg.seq && e.data.target === head) : undefined;
  const pushers = items.filter((i) => i.changed && i.push);
  const wentOut = decided !== undefined && (pushers.length === 0 || pushers.some((i) => after("pushed", i.repo, i.head) !== undefined));
  let ok: { seq: number; messageId: string } | null = null;
  if (!wentOut) {
    const q = verifyShipApproval(events, humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, commit: head, heads, extraWords: [feature] });
    if (!q.ok) throw new ToolError(`ship refused: ${q.reason}`);
    ok = q;
  }
  const blockers = [...acceptanceBlockers(st, events, head), ...repoEvidenceBlockers(st, events, who.project, heads, items.filter((i) => i.repo !== who.project && i.changed).map((i) => i.repo))];
  if (blockers.length) throw new ToolError(`ship refused, not ready any more:\n${blockers.map((b) => `- ${b}`).join("\n")}`);
  let withoutPr = false;
  if (a.without_pr) {
    const pushed = items.filter((i) => i.pr).map((i) => after("pushed", i.repo, i.head)).filter((e): e is SlpEvent => e !== undefined);
    if (!pushed.length) throw new ToolError("without_pr is only for a feature whose branch was pushed and whose PR could not be opened; call slp_ship without it");
    const lastPush = pushed.reduce((x, y) => (x.seq > y.seq ? x : y));
    const q = findHumanQuote(humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, after: lastPush.ts });
    if (!q.ok) throw new ToolError(`ship without a PR refused: ${q.reason}`);
    if (messageUsed(events, q.messageId, "ship_without_pr", head)) throw new ToolError("ship without a PR refused: that message already backs another decision; ask the human about the PR separately");
    appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "ship_without_pr", target: head, quote: a.quote, messageSeq: q.seq, messageId: q.messageId } });
    withoutPr = true;
  }
  if (ok && !decided) appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "approve_ship", target: head, quote: a.quote, messageSeq: ok.seq, messageId: ok.messageId } });
  const title = String(events.find((e) => e.kind === "brief")?.data.title ?? feature);
  const prs: Record<string, string | null> = {}; const pushedMap: Record<string, boolean> = {}; const prErrors: Record<string, string> = {};
  for (const i of items) {
    prs[i.repo] = null; pushedMap[i.repo] = i.changed && i.push;
    if (!i.changed) continue;
    if (i.push && !after("pushed", i.repo, i.head)) {
      pushNoHooks(i.path, remote, i.branch);
      appendPlugin(ctx, who.project, feature, { kind: "pushed", data: { repo: i.repo, commit: i.head, branch: i.branch, remote } });
    }
    if (!i.pr || withoutPr) {
      const failed = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "pr_failed" && e.data.repo === i.repo && e.data.commit === i.head)?.data.error;
      if (withoutPr && typeof failed === "string") prErrors[i.repo] = failed;
      continue;
    }
    const existing = spawnSync("gh", ["pr", "view", i.branch, "--json", "url,state", "--jq", 'select(.state == "OPEN") | .url'], { cwd: i.path, encoding: "utf8", timeout: 120_000 });
    if (existing.status === 0 && existing.stdout.trim()) { prs[i.repo] = existing.stdout.trim(); continue; }
    const same = items.filter((x) => x.repo !== i.repo && x.changed).map((x) => `- ${x.repo}: ${x.branch}`).join("\n");
    const r = spawnSync("gh", ["pr", "create", "--head", i.branch, "--base", stripRemote(i.base, remote), "--title", title, "--body", `${String(pkg.data.text)}\n\n## Same feature\n${same}`], { cwd: i.path, encoding: "utf8", timeout: 120_000 });
    if (r.status === 0) { prs[i.repo] = r.stdout.trim(); continue; }
    const error = (r.stderr ?? "").trim() || r.error?.message || `exit ${r.status}`;
    if (ctx.config.ship.openPr !== "auto") {
      appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "pr_failed", repo: i.repo, commit: i.head, branch: i.branch, error, summary: `gh pr create failed for ${i.repo} ${i.branch}: ${error}` } });
      throw new ToolError(`pushed ${i.repo} ${i.branch}, but gh pr create failed: ${error}. Fix gh and call slp_ship again: it does only what is still missing. If the PR cannot be opened here and the human decides to go on without one, call slp_ship with without_pr: true and their words.`);
    }
    prErrors[i.repo] = error;
  }
  appendPlugin(ctx, who.project, feature, { kind: "shipped", data: { commit: head, heads, prs, pushed: pushedMap, ...(Object.keys(prErrors).length ? { prErrors } : {}), ...(withoutPr ? { withoutPr: true } : {}) } });
  releaseContracts(ctx, who.project, feature);
  notifyAfterShip(ctx, who.project, feature, items.filter((i) => i.changed).map((i) => i.repo));
  return `Shipped ${feature}:\n${items.map((i) => `- ${i.repo}: ${!i.changed ? "no changes, nothing pushed" : prs[i.repo] ? prs[i.repo] : i.push ? `pushed ${i.branch} @ ${i.head.slice(0, 7)}${prErrors[i.repo] ? `; no PR (${prErrors[i.repo]}): the human opens it by hand` : ""}` : `${i.branch} @ ${i.head.slice(0, 7)} stays in ${i.path} (local mode): after the human's approval the Supervisor merges it into the base there`}`).join("\n")}`;
}
```

In `slp_ship`, right after `const pkg = [...events].reverse().find((e) => e.kind === "ship_package");`:

```ts
        // Rev 5.21 (spec §6.9): a package with several repos ships through shipRepos; the one-repo path below is unchanged.
        if (pkg && Array.isArray(pkg.data.repos)) return shipRepos(ctx, who, feature, a, events, pkg, head);
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/repos.test.ts && npm test && npm run typecheck`
Expected: PASS; every existing ship test passes unedited.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/quote.ts plugin/server/tools/work.ts plugin/test/repos.test.ts
git commit -m "feat(plugin): slp_ship pushes and opens a PR per repo, retries only what is missing, ships once (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: role prompts — Lead and Supervisor rules for several repos

**Files:**
- Modify: `plugin/server/prompts/lead.ts`
- Modify: `plugin/server/prompts/supervisor.ts`
- Test: `plugin/test/prompts.test.ts`

**Interfaces:**
- Consumes: the tool fields of Tasks 2–5 (`slp_brief.repos`, `slp_spec.repos`, task `repo`, `slp_merge_main {repo}`).
- Produces: a `## Several repos (rev 5.21)` section in both role prompts. It is always present: it costs nothing when unused, and a feature can gain a repo at any brief.

- [ ] **Step 1: Write the failing test**

`plugin/test/prompts.test.ts`, append:

```ts
describe("several repos (rev 5.21)", () => {
  it("tells the Lead how a feature across repos is specced and planned", () => {
    const p = leadPrompt("f");
    expect(p).toContain("## Several repos (rev 5.21)");
    for (const s of ['"## Repos"', "slp_spec repos", '"### <repo name>"', '"## Run"', 'repo: "<name>"', 'slp_merge_main {repo: "<name>"}']) expect(p).toContain(s);
  });
  it("tells the Supervisor to pass other repos in slp_brief and to run host chores in each repo's main checkout", () => {
    const p = supervisorPrompt("demo", "f");
    expect(p).toContain("## Several repos (rev 5.21)");
    for (const s of ["slp_brief repos", 'digest\'s "Repos:" line', "merge feat/<slug> into the base of every repo that stayed local"]) expect(p).toContain(s);
  });
});
```

The file already imports `leadPrompt` from `../server/prompts/lead`; add `import { supervisorPrompt } from "../server/prompts/supervisor";` next to it.

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd plugin && npx vitest run test/prompts.test.ts -t "several repos"`
Expected: FAIL — neither prompt has the section.

- [ ] **Step 3: Implement**

`server/prompts/lead.ts`, add a constant and put `${LEAD_REPOS}` right before `## Running tasks`:

```ts
/** Rev 5.21 (spec §6.9): a feature that changes several repos. */
const LEAD_REPOS = `## Several repos (rev 5.21)
- A feature may change more than one repo. When the plugin tells you a repo joined (in your kickoff, or a "Repo <name> joined" message), you have a worktree on feat/<slug> in it; the digest's "Repos:" line lists each with its main checkout. Read each repo's CLAUDE.md and AGENTS.md, and survey or probe it in your worktree there, never in its main checkout.
- If the work needs a repo that has not joined, tell the Supervisor, or name it by its main checkout path in slp_spec repos: the plugin takes it on.
- A spec with more than one repo has: a "## Repos" section, one line per repo (name, main checkout, its role in this feature), the home repo first, in the order to ship them, saying if one must be merged before another; slp_spec repos: [{repo, verify, setup}] for every repo besides the home repo; in "## Verify" a "### <repo name>" subsection per repo, the home repo included, with that repo's commands and baseline; and a "## Run" section saying how to run the repos together (for example: build one, start the other against that build), because QA runs the feature end to end across them.
- In the plan each task works in one repo: repo: "<name>" (default: the home repo), with touchSet paths relative to that repo. A change on both sides is two tasks; the contract between them goes in the spec.
- slp_merge_main {repo: "<name>"} merges that repo's base into its feature branch.

`;
```

`server/prompts/supervisor.ts`, add a constant and put `${SUPERVISOR_REPOS}` right before `## Host work`:

```ts
/** Rev 5.21 (spec §6.9): a feature that changes several repos. */
const SUPERVISOR_REPOS = `## Several repos (rev 5.21)
- When the feature must change or read another repo too (the human names it, or the code shows a sibling repo the change needs), pass that repo's main checkout path in slp_brief repos. The plugin takes it on and gives the Lead a worktree in it; the digest's "Repos:" line lists each repo with its main checkout.
- Check the spec of such a feature for "## Repos", a "### <repo>" subsection of "## Verify" per repo, and "## Run" saying how the repos run together; walk the human through each repo's part.
- Host chores for a repo run in that repo's main checkout. After a ship, merge feat/<slug> into the base of every repo that stayed local.

`;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && npx vitest run test/prompts.test.ts && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/server/prompts/lead.ts plugin/server/prompts/supervisor.ts plugin/test/prompts.test.ts
git commit -m "feat(plugin): Lead and Supervisor prompts for features across repos (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: README, spec cross-check, full suite

**Files:**
- Modify: `README.md`
- Check: `docs/superpowers/specs/2026-10-21-slp-paseo-design.md` §6.9, §11.8

- [ ] **Step 1: README section**

In `README.md`, after the "Use it on any repo" list (before "### Settings you may want to change"), add:

```markdown
### Features across several repos (rev 5.21)

A feature may change more than one repo, for example a desktop app and the web app it ships. Start the Supervisor in one of them (the home repo) and tell it about the other; it passes the other repo's main checkout path in `slp_brief`. Each extra repo must pass the same checks as the home repo (a main checkout, no git drivers, at least one commit) and must not have a `feat/<slug>` branch yet.

- The Lead gets a worktree on `feat/<slug>` in every repo of the feature, cut from that repo's own base (local mode when it has no remote).
- The spec lists the repos in `## Repos`, has a `### <repo>` subsection of `## Verify` for each repo (the home repo included), and a `## Run` that says how to run them together. You approve it once.
- Each plan task works in one repo. Its Peer, review and merge run there, with that repo's setup. `limits.maxWriters` counts per repo.
- The final review and QA get a worktree of every repo at its head, and count only while no repo moves.
- One ship package verifies every changed repo. `slp_ship` pushes and opens a PR per repo (each PR names the other branches under "Same feature"); a repo without changes is skipped. Called again, it does only what is missing.
- Features homed in a shipped repo are told to run `slp_merge_main` after you merge.

SLP's records stay in the home repo's `~/.slp/<project>/`; worktrees of an extra repo live in `~/.slp-worktrees/<its project name>/`.
```

- [ ] **Step 2: Cross-check the spec against the code**

Read §6.9 sentence by sentence and point each one at a test in `test/repos.test.ts`. Do the same for each unit-test row of §11.8. Every sentence that is not backed is either a missing test (add it to the owning task's tests, in a `fix(plugin): … (rev 5.21 cross-check)` commit) or a spec sentence the plan changed on purpose (Rulings 1–10). For the latter, add one Vietnamese line to the rev 5.21 log entry: `- Plan chốt: <ruling>.`

- [ ] **Step 3: Full suite and typecheck**

Run: `cd plugin && npm test && npm run typecheck`
Expected: every test passes (692 + the new ones), 1 skipped, typecheck clean.

- [ ] **Step 4: Commit**

```bash
git add README.md docs/superpowers/specs/2026-10-21-slp-paseo-design.md
git commit -m "docs: features across several repos in the README; spec cross-check (rev 5.21)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: live check through Paseo (spec §11.8)

The controller drives this with the Paseo CLI and plays the human with `paseo send`. Popups are only ever denied; the human does not run anything.

**Files:**
- Create: `docs/research/smoke-2026-12-rev521.md`
- Throwaway: `~/slp-spike/mr-web`, `~/slp-spike/mr-api`, `~/slp-spike/askii`, `~/slp-spike/askii-desktop` (never under `/tmp`)

- [ ] **Step 1: Load the plugin**

```bash
cd ~/Documents/Projects/slp-paseo/plugin && npm test && npm run typecheck
P=/Applications/Paseo.app/Contents/Resources/bin/paseo; $P --version; $P plugin reload slp
```

- [ ] **Step 2: Mechanics on two throwaway repos (§11.8 step 1)**

```bash
for n in mr-web mr-api; do d=~/slp-spike/$n; rm -rf "$d"; mkdir -p "$d" && cd "$d" && git init -q -b main && npm init -y >/dev/null \
  && node -e 'const p=require("./package.json");p.scripts={test:"node --test"};require("fs").writeFileSync("package.json",JSON.stringify(p,null,2))' \
  && mkdir test && printf 'import t from "node:test";\nt("ok",()=>{});\n' > test/ok.test.mjs && git add . && git commit -qm init; done
$P run --provider slp-supervisor --mode acceptEdits --cwd ~/slp-spike/mr-web "Add GET /version to mr-api returning {version} from package.json, and make mr-web print it on start. mr-api is at ~/slp-spike/mr-api."
```

Play the human with short answers. When the Supervisor asks, say that mr-api must change too. Approve the spec ("duyệt") and the ship ("ship") as the plain-yes lines the Supervisor asks for. Watch with `$P ls`, `$P logs <id>` and `$P permit ls --json`; deny every popup and note it.

| Row | Check (`E=~/.slp/mr-web/features/<slug>/events.jsonl`) | Pass |
|---|---|---|
| M1 | `jq -c 'select(.kind=="repo_join")|.data' "$E"` | one `mr-api` join, worktree under `~/.slp-worktrees/mr-api/` |
| M2 | the plan's tasks (`jq -c 'select(.kind=="plan")|.data.tasks[]|{id,repo}' "$E"`) and the `assign` worktrees | one task per repo, each Peer worktree under its repo's folder |
| M3 | the final review and QA (`agent_worktree` ops, `qa.data.heads`) | each covers both repos |
| M4 | the ship package text | an `### mr-api @` section, and an "On approval" line per repo |
| M5 | `shipped.data.heads`; `git -C ~/slp-spike/mr-api branch --list feat/<slug>`; after the Supervisor's local merges, `git -C <repo> log -1 main` | heads of both repos; `feat/<slug>` in both; both merged into `main` |

- [ ] **Step 3: Askii (§11.8 step 2)**

Inputs to ask the human once, in Vietnamese, before this step:
1. a small shell↔page protocol change to use as the request (the spec says it is settled at plan time);
2. a yes to letting QA open an Electron window on their screen.

```bash
git clone -q ~/Documents/Projects/moneta/gpt-portal/sources/gpt-portal ~/slp-spike/askii
git clone -q ~/Documents/Projects/moneta/gpt-portal/sources/askii-desktop/askii-desktop ~/slp-spike/askii-desktop
for d in ~/slp-spike/askii ~/slp-spike/askii-desktop; do (cd "$d" && for r in $(git remote); do git remote remove "$r"; done); done
$P run --provider slp-supervisor --mode acceptEdits --cwd ~/slp-spike/askii-desktop "<the request from the human>"
```

Tell the Supervisor that the page side lives in `~/slp-spike/askii`. Run the feature to a local ship, with QA on.

| Row | Check | Pass |
|---|---|---|
| A1 | the spec's `## Run` builds the Askii wheel from QA's `askii` worktree and runs desktop dev with `ASKII_LOCAL_WHEEL` | present and approved |
| A2 | the QA result: a verdict per `E#`, with evidence from the app running both sides (screenshots or CDP output under the evidence folder), or real findings | present |
| A3 | the ship package has a section for each changed repo | present |

Measure, as evidence only (not pass conditions): each repo's `setup` duration (ops `setup` `durationMs`), the wheel build time from QA's evidence, and the number of QA rounds.

- [ ] **Step 4: Fix, record, commit**

Each failed row gets a test in `test/repos.test.ts`, a fix, and its own commit (`fix(plugin): … (rev 5.21 live check <row>)`). Then rerun that row.

Archive every agent of the runs (`$P ls`, then `$P archive <id>`).

Write `docs/research/smoke-2026-12-rev521.md`:
- versions (Paseo, plugin commit);
- each row with its evidence (event seq numbers, paths, log excerpts);
- popups seen;
- the measures;
- fixes made.

```bash
cd ~/Documents/Projects/slp-paseo
git add docs/research/smoke-2026-12-rev521.md
git commit -m "docs: rev 5.21 live check (two throwaway repos, Askii + askii-desktop)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Spec coverage

| Spec requirement (rev 5.21) | Task |
|---|---|
| Terms: home repo, extra repo, repo name, head set; state stays in the home project | 1 |
| A repo joins through `slp_brief.repos` / `slp_spec.repos`; §7.4 checks; registered in `projects.json` | 2, 3 |
| The Lead's worktree on `feat/<slug>` from that repo's base at join time; `repo_join`; Lead told; survey kickoff lists repos | 2 |
| A repo never leaves; a repo with no tasks has no diff and is skipped at ship | 2, 8 |
| Supervisor reads extra repos; host chores per repo; main checkout paths in the digest | 2, 10 |
| `## Repos`; `slp_spec.repos` verify/setup; a `### <repo>` subsection per repo; `## Run` with ≥ 2 repos and QA on; spec message per repo | 3 |
| Task `repo`; `repo_not_in_spec`; one repo per task | 4 |
| Peer/review/accept/`merge_main` in the task's repo; setup per repo; identity `repo`; retire in the right repo; task brief lists the other repos | 5 |
| `heads` on final review, QA, ship package, approval, pushed, shipped; old results lapse when a repo moves | 6, 7, 8, 9 |
| One final reviewer with a worktree per repo; brief names the meeting points; no tracked change anywhere | 6 |
| QA worktrees per repo + `## Worktrees` + `## Run`; `slp_qa_base` for every repo; dirty check everywhere | 7 |
| Package: per-repo setup/verify/diff/On approval; no-diff skipped; failing repo named; merge order from `## Repos` | 8 |
| Ship: push → pushed → PR per repo in order; "Same feature" in PR bodies; retry does only what is missing; approval re-check until anything went out; `without_pr` per repo; mixed local/remote; shipped once | 9 |
| After ship: Leads of features in any shipped repo told `slp_merge_main {repo}` | 9 |
| Touch-set alerts and `limits.maxWriters` by repo across homes; contracts and `Waits on` unchanged | 4, 5 |
| Unchanged: one-repo features, old events, no new config key | every task (suite unedited) |
| §11.8 unit tests; live check steps 1–2; acceptance is the human's run | 1–9, 12 |
| README | 11 |
