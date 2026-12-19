import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { agentWorktrees, repoEvidenceBlockers, repoOrder, sameHeads, setupFor, taskRepo, verifyFor, worktreePath, type AgentWorktree } from "../repos";
import { appendAs, appendPlugin, claimContracts, humanMessagesFor, leadAddress, notify, refreshDigest, releaseContracts, repoOf, requireFeature, routeFrom, supervisorAddress, syncHumanMessages, type CreateOptions, type Ctx } from "../context";
import { autopilotOn, routeReview } from "../autopilot";
import { processReport, runSetup, verifyFeature, type PipelineDeps, type ReportOutcome } from "../evidence";
import { addWorktree, type BaseBranch, changedFiles, deleteBranch, diffStat, git, hasRemote, headOf, hooksDir, isProtectedPath, isSensitivePath, mergeNoHooks, pushNoHooks, removeWorktree, resolveBaseBranch, startMerge, unsafeGitDrivers } from "../git";
import type { Identity } from "../identity";
import { stopProcessesIn } from "../reap";
import type { ToolDef } from "../mcp/server";
import { contractQueues, contractsOf, holderOf, isContract } from "../planCheck";
import { FINAL, finalReviewBlockers, finalReviewMissing, finalReviewWanted, renderFinalReview } from "../finalReview";
import { storeReproFiles } from "../repro";
import { firstScreenNote, firstScreenTask, storeTaskPictures } from "../design";
import { finalReviewBrief, leadKickoff, prereviewBrief, reviewBrief, surveyKickoff, taskBrief, type EarlierReview, type PreReview } from "../prompts";
import { latestQaResult, qaBases, renderQa, type QaResult } from "../qa";
import type { SlpEvent } from "../store/events";
import { findHumanQuote, messageUsed, verifyShipApproval } from "../quote";
import { decidedAloneLines } from "../decidedAlone";
import { agreedFixesForBrief, countedTaskReviews, outsideSpecBlocker, outsideSpecLines, settledForBrief } from "../outsideSpec";
import { sectionOf } from "../specSections";
import { missingProfileError, missingProviderError, normalizeModel, providerString, type Role } from "../roles";
import { acceptanceBlockers, deriveFeature, evidencePassed, fullSuiteCommand, specBlocker, surveyPending, taskDef, type FeatureState, type TaskState } from "../store/derive";
import { defineTool, ToolError } from "./define";
import { freeSlot, isRunning, sharedPaths, touchedFiles } from "../parallel";
import { mergeAccepted, needsMergeCheck, queueRunning, runMergeQueue, siblingsMergedSince, withFeatureLock } from "../mergeQueue";
import { headsOf } from "./repoWork";

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);

/** What slp_ship does in one extra repo, fixed with the package (rev 5.21, spec §6.9). */
export interface RepoShip { repo: string; head: string; branch: string; changed: boolean; push: boolean; pr: boolean }

const repoChanged = (st: FeatureState, name: string, head: string): boolean => { const rj = st.repos.get(name)!; return git(rj.path, ["diff", "--quiet", `${rj.baseBranch}...${head}`], true).code !== 0; };

/** Rev 5.21: every extra repo in ship order: no diff → skipped; else its green full suite on its head (run by shipSuites), its diff and its On approval line. */
function packageRepos(ctx: Ctx, project: string, st: FeatureState, events: readonly SlpEvent[], heads: Record<string, string>): Array<RepoShip & { onApproval: string; diff: string }> {
  const out: Array<RepoShip & { onApproval: string; diff: string }> = [];
  for (const name of repoOrder(st)) {
    const rj = st.repos.get(name)!;
    const head = heads[name]!;
    const changed = repoChanged(st, name, head);
    if (!changed) { out.push({ repo: name, head, branch: rj.branch, changed, push: false, pr: false, onApproval: `no changes in ${name}; nothing is pushed`, diff: "" }); continue; }
    const missing = repoEvidenceBlockers(st, events, project, heads, [name]);
    if (missing.length) throw new ToolError(`not ready to ship:\n${missing.map((b) => `- ${b}`).join("\n")}`);
    const { onApproval, ...plan } = shipPlan(ctx, rj.path, rj.branch, () => rj.baseBranch);
    out.push({ repo: name, head, branch: rj.branch, changed, ...plan, onApproval, diff: diffStat(rj.worktree, rj.baseBranch, head) });
  }
  return out;
}

/** A green feature run of exactly this verify on this home commit is in the log (the same test acceptanceBlockers makes). */
const homeGreen = (events: readonly SlpEvent[], commit: string, verify: readonly string[]): boolean => {
  const ev = [...events].reverse().find((e) => e.kind === "evidence" && e.data.scope === "feature" && e.data.commit === commit);
  return !!ev && evidencePassed(ev.data) && ev.data.command === fullSuiteCommand(verify);
};

/** What the full suites before a ship package found: a fatal error, or the home suite's result and what still blocks the ship. */
interface SuitesResult { commit: string; homeOk: boolean; homeFail: string; error: string | null; blockers: string[] }

/**
 * The full suites slp_ship_package needs: the home repo, then each changed extra repo, each on its head with its setup first.
 * A green run of the approved verify on that head already in the log counts and is not run again (Askii check 2026-12-05).
 */
async function runShipSuites(ctx: Ctx, project: string, feature: string, leadWorktree: string, st: FeatureState, heads: Record<string, string> | null): Promise<SuitesResult> {
  const deps = pipelineDeps(ctx, project, feature);
  const commit = headOf(leadWorktree);
  let homeOk = true, homeFail = "";
  if (!homeGreen(deps.store.all(), commit, st.approvedVerify!)) {
    const v = await verifyFeature(deps, feature, leadWorktree, st.approvedVerify!, st.approvedSetup);
    if (v.setupError) return { commit, homeOk: false, homeFail: "", error: `cannot verify: ${v.setupError}`, blockers: [] };
    if (v.runnerError) return { commit, homeOk: false, homeFail: "", error: `cannot verify: ${v.runnerError}. Fix sandbox.runner in ~/.slp/config.json and retry.`, blockers: [] };
    homeOk = v.ok;
    if (!v.ok) homeFail = `Full suite failed (${v.reason ?? "red"}). stderr:\n${v.stderrTail.slice(-800)}`;
  }
  const blockers = acceptanceBlockers(deriveFeature(feature, deps.store.all()), deps.store.all(), commit);
  if (blockers.length || !heads) return { commit, homeOk, homeFail, error: null, blockers };
  for (const name of repoOrder(st)) {
    const head = heads[name]!;
    if (!repoChanged(st, name, head) || !repoEvidenceBlockers(st, deps.store.all(), project, heads, [name]).length) continue;
    const verify = verifyFor(st, project, name);
    if (!verify?.length) return { commit, homeOk, homeFail, error: `${name} has changes but no approved verify; ask the Lead for a spec version that lists ${name} under repos`, blockers };
    const v = await verifyFeature(deps, feature, st.repos.get(name)!.worktree, verify, setupFor(st, project, name), { repo: name });
    const error = v.setupError ? `cannot verify ${name}: ${v.setupError}` : v.runnerError ? `cannot verify ${name}: ${v.runnerError}`
      : v.ok ? null : `not ready to ship: the full suite of ${name} failed on ${v.commit.slice(0, 7)} (${v.reason ?? "red"}). stderr:\n${v.stderrTail.slice(-800)}`;
    if (error) return { commit, homeOk, homeFail, error, blockers };
  }
  return { commit, homeOk, homeFail, error: null, blockers };
}

/** One full-suite run per feature at a time: a second call's setup must never run under a running suite (Askii check 2026-12-05). */
interface ShipRun { started: number; waiters: number; done: Promise<SuitesResult> }
const shipRuns = new WeakMap<Ctx, Map<string, ShipRun>>();

/**
 * Runs (or joins) the feature's full suites and waits at most limits.shipWaitSeconds, since a tool call ends after about a minute.
 * Returns null while they still run; the plugin then tells the Supervisor when they end, unless a call is waiting for the result.
 */
async function shipSuites(ctx: Ctx, project: string, feature: string, leadWorktree: string, st: FeatureState, heads: Record<string, string> | null): Promise<{ result: SuitesResult } | { started: number }> {
  const runs = shipRuns.get(ctx) ?? new Map<string, ShipRun>();
  shipRuns.set(ctx, runs);
  const key = `${project}/${feature}`;
  const deadline = Date.now() + ctx.config.limits.shipWaitSeconds * 1000;
  for (;;) {
    let run = runs.get(key);
    const mine = !run;
    if (!run) {
      const started = Date.now();
      const done = (async () => { try { return await runShipSuites(ctx, project, feature, leadWorktree, st, heads); } finally { runs.delete(key); } })();
      const fresh: ShipRun = { started, waiters: 0, done };
      done.then((r) => { if (!fresh.waiters) notify(ctx, supervisorAddress(project, feature), shipSuitesNotice(feature, r, heads)); },
        (e) => { if (!fresh.waiters) notify(ctx, supervisorAddress(project, feature), `The full-suite run slp_ship_package started for ${feature} ended with an error: ${e instanceof Error ? e.message : String(e)}. Call slp_ship_package again.`); });
      runs.set(key, run = fresh);
    }
    const r = run;
    r.waiters++;
    let timer: NodeJS.Timeout | undefined;
    const out = await Promise.race([r.done, new Promise<null>((res) => { timer = setTimeout(() => res(null), Math.max(0, deadline - Date.now())); })]).finally(() => { clearTimeout(timer); r.waiters--; });
    if (out === null) return { started: r.started };
    if (mine) return { result: out };
    // Another call's run ended in time. It may have covered other heads: go round, to count its green runs or start one on these heads.
  }
}

function shipSuitesNotice(feature: string, r: SuitesResult, heads: Record<string, string> | null): string {
  const outcome = r.error ?? (!r.homeOk ? `the full suite failed on ${r.commit.slice(0, 7)}. ${r.homeFail}`
    : r.blockers.length ? `the full suite passed on ${r.commit.slice(0, 7)}, but it is not ready to ship:\n${r.blockers.map((b) => `- ${b}`).join("\n")}`
    : `the full suite of ${feature} passed on ${heads ? Object.entries(heads).map(([n, h]) => `${n}@${h.slice(0, 7)}`).join(", ") : r.commit.slice(0, 7)}`);
  return `The full-suite run slp_ship_package started for ${feature} has ended: ${outcome}\nCall slp_ship_package again: green runs on these heads count, and only what failed or is missing runs again.`;
}

/** Rev 5.27: every run through these deps carries SLP_SLOT: the task's slot, or 0 for Lead-side runs. */
export function pipelineDeps(ctx: Ctx, project: string, feature: string, slot: number | null = 0): PipelineDeps {
  const env = { SLP_SLOT: String(slot ?? 0) };
  return { store: ctx.stores.feature(project, feature), config: ctx.config, run: (runner, worktree, command, timeout) => ctx.run(runner, worktree, command, timeout, env), now: () => ctx.now() };
}
/** Rev 5.28 (Part 1, Part 2): what a blocking finding lacks besides spec, or null. A contrived trigger blocks only with an exploit.
 *  Rev 5.36: an uncommon trigger blocks only with a loss: in grasp p7 and huskit 1b6, 57% and 75% of blocking findings were uncommon (slow network, second tab), and fixing one race made the next. */
export function blockingProblem(f: { trigger?: string; repro?: string; rule?: string; exploit?: string; loss?: string }): string | null {
  const missing = [!f.trigger && "trigger", !f.repro && "repro", !f.rule && "rule"].filter((m): m is string => typeof m === "string");
  if (missing.length) return `lacks ${missing.join(", ")}`;
  if (f.trigger === "contrived" && !f.exploit) return 'has trigger "contrived" and no exploit';
  if (f.trigger === "uncommon" && !f.loss) return 'has trigger "uncommon" and no loss';
  return null;
}
/** Rev 5.36: from a task's third review, a blocking finding must be still open or critical. p7 T10 failed 9 reviews and T7 8; 13 of T10's 15 blocking findings were new, most in the code the last fix added. */
export const HARD_LIMIT_AFTER_FAILS = 2;
export const stillOpenOrCritical = (issue: string): boolean => /^\s*still open\b/i.test(issue) || /^\s*\[critical\]/i.test(issue);
/** Failed reviews of `task` on commits before `commit`, with their blocking findings, so a re-review checks them first. */
export function earlierReviews(events: readonly SlpEvent[], task: string, commit: string): EarlierReview[] {
  return events.filter((e) => e.kind === "review").map((e) => e.data as { task?: string; commit?: string; verdict?: string; findings?: Array<{ severity?: string; file?: string; line?: number; issue?: string }> })
    .filter((d) => d.task === task && d.commit && d.commit !== commit && d.verdict === "fail")
    .map((d) => ({ commit: d.commit!, findings: (d.findings ?? []).filter((f) => f.severity === "blocking") }))
    .filter((r) => r.findings.length > 0);
}
/** Rev 5.30: the pre-reviews of `task` that found something, oldest first, for the reviewer's brief. */
export function prereviewsFor(events: readonly SlpEvent[], task: string): PreReview[] {
  return events.filter((e) => e.kind === "prereview" && e.data.task === task && typeof e.data.commit === "string")
    .map((e) => ({ commit: String(e.data.commit), findings: (e.data.findings as PreReview["findings"] | undefined) ?? [] }))
    .filter((p) => p.findings.length > 0);
}
export const stateOf = (ctx: Ctx, project: string, feature: string): FeatureState => deriveFeature(feature, ctx.stores.feature(project, feature).all());

/** "origin/main" → "main" for gh's --base, whatever the remote is called (rev 5.11). */
const stripRemote = (ref: string, remote: string): string => (ref.startsWith(`${remote}/`) ? ref.slice(remote.length + 1) : ref);

/** What slp_ship will do, fixed when the package is built and shown in its "On approval" line (spec §6.7 rev 5.14). */
interface ShipPlan { push: boolean; pr: boolean }
const onGitHub = (url: string): boolean => /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?github\.com[:/]/i.test(url);
const ghLoggedIn = (repo: string): boolean => spawnSync("gh", ["auth", "status", "--hostname", "github.com"], { cwd: repo, encoding: "utf8", timeout: 30_000 }).status === 0;

/** `base` is only read when a PR is planned: a feature from before rev 5.11 resolves it, and that can fail. */
function shipPlan(ctx: Ctx, repo: string, branch: string, base: () => string): ShipPlan & { onApproval: string } {
  const { remote, openPr } = ctx.config.ship;
  if (!hasRemote(repo, remote)) return { push: false, pr: false, onApproval: `slp_ship leaves ${branch} in the repo: there is no remote "${remote}", so nothing is pushed and no PR is opened.` };
  const pushes = `slp_ship pushes ${branch} to ${remote}`;
  const withPr = () => ({ push: true, pr: true, onApproval: `${pushes} and opens a PR against ${stripRemote(base(), remote)}.` });
  if (openPr === true) return withPr();
  // Say exactly what slp_ship will do (rev 5.10 F7): with ship.openPr off there is no PR to promise.
  if (openPr === false) return { push: true, pr: false, onApproval: `${pushes}. No PR is opened (ship.openPr is false).` };
  // The URL as configured: `git remote get-url` would expand insteadOf.
  const url = git(repo, ["config", "--get", `remote.${remote}.url`], true).stdout.trim();
  const why = !onGitHub(url) ? `${remote} is not on GitHub` : !ghLoggedIn(repo) ? "gh is not installed or not logged in to github.com (gh auth status failed)" : null;
  return why ? { push: true, pr: false, onApproval: `${pushes}. No PR is opened: ${why} (ship.openPr is "auto").` } : withPr();
}

/** Resolves the base now (rev 5.11; local mode and fetch fallback since rev 5.14), as a tool error when there is none. */
function resolveBase(ctx: Ctx, project: string): BaseBranch {
  try { return resolveBaseBranch(repoOf(ctx, project), ctx.config.ship.remote); } catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); }
}

/** The feature's base branch: the one its first Lead recorded (rev 5.11), else, for a feature from before, resolved now. */
export function featureBase(ctx: Ctx, project: string, feature: string): string {
  return stateOf(ctx, project, feature).baseBranch ?? resolveBase(ctx, project).ref;
}

type Placement =
  | { kind: "worktree"; branch: string; base: string } // SLP creates the worktree off `base` (hooks off) and a directory workspace for it
  | { kind: "workspace"; workspaceId: string; worktree?: string | null } // reuse a workspace (rotation, takeover)
  | { kind: "dir"; cwd: string };                        // the Supervisor's project directory

export { worktreePath }; // moved to repos.ts (rev 5.21); importers of ./work keep working

/** The Paseo project of the repo, so SLP workspaces sit under it instead of becoming projects of their own (T21 B-9). */
async function projectIdOf(ctx: Ctx, repo: string): Promise<string | null> {
  const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
  try {
    const { projects } = await ctx.paseo().projects.list();
    const found = projects.find((p) => real(p.projectRootPath) === real(repo))?.projectId;
    if (found) return found;
  } catch (error) {
    ctx.log("could not list Paseo projects; opening the repo instead", error);
  }
  try {
    // No project yet (or the human removed it from the sidebar): opening the repo makes one, as the app does (spec §7.1 Spawn).
    return (await ctx.paseo().workspaces.open(repo)).projectId ?? null;
  } catch (error) {
    // Only the sidebar suffers (B-9); the work must not stop on it.
    ctx.log("could not open the repo in Paseo; the workspace gets a project of its own", error);
    return null;
  }
}

export async function createAgent(ctx: Ctx, role: Role, o: { project: string; feature: string | null; task: string | null; placement: Placement; reviewCommit?: string | null; parent: string | null; title: string; prompt: string; model?: string; thinking?: string; deferPrompt?: boolean; setup?: string | null; repo?: string | null; beforeStart?: () => void; env?: Record<string, string>; pre?: boolean }): Promise<{ agentId: string; ident: Identity }> {
  try { await ctx.refreshSetup(); } catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); }
  if (ctx.setup().missing.includes(role)) throw new ToolError(missingProviderError(role));
  const profile = ctx.setup().profile[role] ?? {};
  const model = o.model ?? profile.model;
  const providerId = ctx.setup().provider[role]; // rev 5.32: the provider of the vendor ~/.slp/config.json picks for this role
  if (!model) throw new ToolError(missingProfileError(role, providerId));
  // Rev 5.21 (spec §6.9): an agent of a task in an extra repo works there; the feature, its store and its messages stay in o.project.
  const repoName = o.repo ?? o.project;
  const minted = ctx.identities.mint({ role, project: o.project, feature: o.feature, task: o.task, reviewCommit: o.reviewCommit ?? null, parentAgentId: o.parent, ...(o.repo ? { repo: o.repo } : {}), ...(o.pre ? { pre: true } : {}) });
  const opts: CreateOptions = {
    config: { provider: providerString(providerId, model), ...((o.thinking ?? profile.thinkingOptionId) ? { thinkingOptionId: o.thinking ?? profile.thinkingOptionId } : {}), ...(profile.featureValues ? { featureValues: profile.featureValues } : {}) },
    ...(o.parent ? { parent: o.parent } : {}), title: o.title, env: { SLP_TOKEN: minted.token, ...(o.env ?? {}) },
    ...(o.deferPrompt ? {} : { prompt: o.prompt, clientMessageId: ctx.router.issue() }),
  };
  const p = o.placement;
  const repo = repoOf(ctx, repoName);
  if (p.kind !== "dir") {
    const drivers = unsafeGitDrivers(p.kind === "workspace" && p.worktree ? p.worktree : repo);
    if (drivers.length) { ctx.identities.retire(minted.tokenHash); throw new ToolError(`SLP will not run agents in ${repoName}: its git config runs commands on add/status/merge/diff that a Peer could change (${drivers.join("; ")}). Remove them, or keep this repo out of SLP.`); }
  }
  let made: { path: string; branch: string } | null = null;
  let agent: { id: string; workspaceId?: string | null };
  const inNewWorkspace = async (path: string) => {
    const projectId = await projectIdOf(ctx, repo);
    if (!projectId) ctx.log(`no Paseo project for ${repo}; ${o.title} gets a project of its own`);
    const background = role === "peer-impl" || role === "peer-review" || role === "qa";
    const ws = await ctx.paseo().workspaces.create({ source: { kind: "directory", path, ...(projectId ? { projectId } : {}) }, title: o.title, ...(background ? { background: true } : {}) });
    const a = await ws.agents.create(opts);
    return { id: a.id, workspaceId: a.workspaceId ?? ws.id };
  };
  try {
    if (p.kind === "worktree") {
      // An explicit workspace wins over `parent` for placement (create-agent/intent.ts resolvePlacement), and `parent` still nests the agent.
      const path = worktreePath(ctx, repoName, p.branch);
      addWorktree(repo, path, p.branch, p.base);
      made = { path, branch: p.branch }; // only now is there something this call owns and must roll back
      // Dependencies first, inside the runner: the agent must find them installed, and a failure rolls this worktree back (spec §7 rev 5.13).
      if (o.setup && o.feature) {
        const problem = await runSetup(pipelineDeps(ctx, o.project, o.feature, Number(o.env?.SLP_SLOT ?? 0)), o.feature, path, o.setup, { role, task: o.task });
        if (problem) throw new ToolError(problem);
      }
      o.beforeStart?.(); // worktree placements only: once the worktree is ready, before the agent exists (slp_qa records its run here, spec §6.8)
      agent = await inNewWorkspace(path);
    } else if (p.kind === "workspace") {
      try {
        agent = await ctx.paseo().workspaces.ref(p.workspaceId).agents.create(opts);
      } catch (error) {
        // The human archived the workspace and Paseo cannot unarchive one (read-vi-images 2026-12-12); the client throws this before
        // the daemon creates anything, so the agent goes into a new workspace on the same worktree, which the git check above proved is there.
        if (!p.worktree || !String(error instanceof Error ? error.message : error).includes("has no available directory")) throw error;
        ctx.log(`workspace ${p.workspaceId} is archived; ${o.title} opens a new one on ${p.worktree}`);
        agent = await inNewWorkspace(p.worktree);
      }
    } else {
      agent = await ctx.paseo().agents.create({ ...opts, cwd: p.cwd });
    }
  } catch (error) {
    ctx.identities.retire(minted.tokenHash);
    // Undo exactly what this call made: its worktree, then its branch, so a retry can create the same branch again (review Codex 2026-10-22, round 4).
    if (made) { if (removeWorktree(repo, made.path)) deleteBranch(repo, made.branch); else ctx.log(`could not remove ${made.path} after a failed create`); }
    throw error;
  }
  const placed = ctx.identities.byToken(minted.token)!; // the before-create hook (T16) recorded worktree and branch
  if (role !== "supervisor" && !placed.worktree) throw new ToolError("SLP: the plugin hook did not record a worktree for the new agent");
  ctx.identities.place(placed.tokenHash, { worktree: placed.worktree, branch: placed.branch, workspaceId: agent.workspaceId ?? (p.kind === "workspace" ? p.workspaceId : null) });
  return { agentId: agent.id, ident: ctx.identities.byToken(minted.token)! };
}

/** The main checkout of the repo an identity works in (rev 5.21): its `repo`, else its project's. */
export const identRepo = (ctx: Ctx, i: Identity): string => repoOf(ctx, i.repo ?? i.project);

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

/** Peer-impls running in `repo`, whatever feature or home they belong to (rev 5.21, spec §6.9). Rev 5.27: a task in the merge queue does not count. */
function activeWriters(ctx: Ctx, repo: string): Identity[] {
  return ctx.projects.names().flatMap((p) => ctx.identities.active(p)).filter((i) => i.role === "peer-impl" && i.agentId && (i.repo ?? i.project) === repo
    && !(i.feature && i.task && stateOf(ctx, i.project, i.feature).tasks.get(i.task)?.queued));
}

/** Rev 5.27: slots held by unfinished tasks of `repo` in every project and feature. */
function slotsInUse(ctx: Ctx, repo: string): number[] {
  const out: number[] = [];
  for (const p of ctx.projects.names()) for (const f of ctx.stores.features(p)) {
    for (const t of stateOf(ctx, p, f).tasks.values()) if (isRunning(t) && t.slot !== null && taskRepo(t, p) === repo) out.push(t.slot);
  }
  return out;
}

/** The worktrees retireAgent removes for `i`: its own, and a QA's bases and a reviewer's or QA's extra-repo worktrees. */
function lostWorktrees(ctx: Ctx, i: Identity): string[] {
  const own = i.worktree ? [i.worktree] : [];
  if (i.role === "peer-impl" || !i.feature || !i.agentId) return own;
  const events = ctx.stores.feature(i.project, i.feature).all();
  return [...own, ...(i.role === "qa" ? qaBases(events, i.agentId).map((b) => b.worktree) : []), ...agentWorktrees(events, i.agentId).map((x) => x.worktree)];
}

/** Retires the identity, archives the agent and its directory workspace, and removes a Peer's, reviewer's or QA's SLP worktree (a Peer's branch stays). */
export async function retireAgent(ctx: Ctx, i: Identity, repo: string): Promise<void> {
  ctx.identities.retire(i.tokenHash);
  if (i.agentId) ctx.resumes.clear(i.agentId);
  // Messages are addressed by role: a "Verify failed" left for this Peer would reach the next Peer of the same task.
  // Rev 5.28 (Part 4): a pre-reviewer gets no queued messages, and shares its address with the task's official reviewer: dropping would remove that reviewer's.
  if (!i.pre && (i.role === "peer-impl" || i.role === "peer-review" || i.role === "qa")) ctx.router.drop((to) => to.role === i.role && to.project === i.project && to.feature === i.feature && (to.task ?? null) === (i.task ?? null));
  const stopped = i.agentId ? await ctx.paseo().agents.ref(i.agentId).archive().then(() => true, () => false) : true;
  if (i.workspaceId) await ctx.paseo().workspaces.ref(i.workspaceId).archive().catch(() => undefined); // a directory workspace: Paseo only drops the record
  // What the agent left running in the worktrees it loses goes first; only SLP's own worktrees, never the main checkout.
  if (stopped && (i.role === "peer-impl" || i.role === "peer-review" || i.role === "qa")) {
    const left = await stopProcessesIn(lostWorktrees(ctx, i).map((w) => resolve(w)).filter((w) => w.startsWith(`${resolve(ctx.worktreeRoot)}/`)));
    if (left.length) ctx.log(`stopped ${left.length} process(es) ${i.agentId} left in its worktrees: ${left.join(", ")}`);
  }
  if (i.worktree && (i.role === "peer-impl" || i.role === "peer-review" || i.role === "qa")) {
    if (stopped) { if (!removeWorktree(repo, i.worktree)) ctx.log(`git did not remove ${i.worktree}; left in place`); }
    else ctx.log(`kept ${i.worktree}: could not stop agent ${i.agentId}`);
  }
  if ((i.role === "peer-review" || i.role === "qa") && i.branch) deleteBranch(repo, i.branch);
  // QA's base worktrees (slp_qa_base) go with it (spec §6.8), under the same condition as its own worktree.
  if (i.role === "qa" && i.feature && i.agentId && stopped) {
    for (const b of qaBases(ctx.stores.feature(i.project, i.feature).all(), i.agentId)) { const r = b.repo ? repoOf(ctx, b.repo) : repo; if (removeWorktree(r, b.worktree)) deleteBranch(r, b.branch); }
  }
  // Rev 5.21: a final reviewer's or QA's worktrees in extra repos go with it, under the same condition as its own worktree.
  if ((i.role === "peer-review" || i.role === "qa") && i.feature && i.agentId && stopped) removeRepoWorktrees(ctx, agentWorktrees(ctx.stores.feature(i.project, i.feature).all(), i.agentId));
}

export async function retireTaskAgents(ctx: Ctx, project: string, feature: string, task: string): Promise<void> {
  for (const i of ctx.identities.active(project).filter((x) => x.feature === feature && x.task === task && (x.role === "peer-impl" || x.role === "peer-review"))) {
    await retireAgent(ctx, i, identRepo(ctx, i));
  }
}

/** Rev 5.28 (Part 3): after this many counted failed reviews of a task, the Lead's notice asks it to review the approach. Not a cap. */
export const RETHINK_AFTER_FAILS = 3;
/** Rev 5.36: at most two failed final reviews per feature; only failed ones count, so a final review after a QA fix still runs. */
export const FINAL_MAX_FAILS = 2;
export const maxFinalText = (fails: number): string => `The final review has failed ${fails} times, the most a feature gets (rev 5.36): there is no third. Take it to the Supervisor: the human decides to ship with the open findings (slp_rule dismiss_review: ["final"] on the reviewed head, quoting them) or to stop. Do not commit more fixes first: a new head would need a new final review.`;
/** Rev 5.36: what the Lead hears, and the refusal of a fourth reviewer, once a task has failed RETHINK_AFTER_FAILS reviews. */
export const maxReviewsText = (task: string, fails: number): string => `${task} has failed ${fails} reviews, the most a task gets (rev 5.36): there is no fourth review. Accept this commit with slp_rule dismiss_review: ["${task}"], your reason and who fixes the open findings when, or take it to the Supervisor (split the task, drop it, change the spec).`;
/** Failed reviews of a task the plugin counted (review_checked), on any commit. */
export function failedReviewCount(events: readonly SlpEvent[], task: string): number {
  const checked = new Set(events.filter((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.task === task).map((e) => e.data.reviewSeq));
  return events.filter((e) => e.kind === "review" && e.data.task === task && e.data.verdict === "fail" && checked.has(e.seq)).length;
}

/**
 * Rev 5.28 (Part 4): a fresh-context pre-reviewer of a task's first green report, on the slp-peer-review role (the vendor that is not
 * the implementer's), with review.pre's model and thinking, each falling back to review.task's. It never counts as a review.
 */
export async function spawnPrereview(ctx: Ctx, peer: Identity, commit: string, reportPath: string | null): Promise<string> {
  const feature = peer.feature!;
  const st = stateOf(ctx, peer.project, feature);
  const task = st.tasks.get(peer.task!);
  if (!task) throw new Error(`no task ${peer.task} in ${feature}`);
  const { pre, task: light } = ctx.config.review;
  const model = pre.model ?? light.model;
  const thinking = pre.thinkingOptionId ?? light.thinkingOptionId;
  const branch = `slp/${feature}/prereview-${task.id}-${commit.slice(0, 7)}-${randomUUID().slice(0, 8)}`;
  const { agentId } = await createAgent(ctx, "peer-review", {
    project: peer.project, feature, task: task.id, placement: { kind: "worktree", branch, base: commit }, reviewCommit: commit,
    parent: ctx.identities.current("lead", peer.project, feature)?.agentId ?? null, title: `[Pre-review ${task.id}] ${feature}`,
    prompt: prereviewBrief(feature, task, commit, task.base ?? `${commit}~1`, reportPath), setup: setupFor(st, peer.project, peer.repo ?? peer.project),
    repo: peer.repo ?? null, env: { SLP_SLOT: String(task.slot ?? 0) }, pre: true, ...(model ? { model } : {}), ...(thinking ? { thinking } : {}),
  });
  return agentId;
}

/** After a reviewer's turn ends with a clean worktree (T20): count its latest review and pass it to the Lead. Never earlier (review Codex 2026-10-22). */
export async function finalizeReview(ctx: Ctx, rev: Identity): Promise<boolean> {
  const events = ctx.stores.feature(rev.project, rev.feature!).all();
  const review = [...events].reverse().find((e) => e.kind === "review" && e.by_agent === rev.agentId && e.data.commit === rev.reviewCommit);
  if (!review || events.some((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.reviewSeq === review.seq)) return false;
  appendPlugin(ctx, rev.project, rev.feature, { kind: "ops", data: { type: "review_checked", task: rev.task, commit: review.data.commit, agentId: rev.agentId, reviewSeq: review.seq } });
  const findings = (review.data.findings as Array<{ severity: string; spec?: string; file: string; line?: number; issue: string; command?: string; trigger?: string; repro?: string; repro_files?: string[]; rule?: string; instances?: string[] }> | undefined) ?? [];
  const blocking = Number(review.data.blocking ?? 0);
  const outside = findings.filter((f) => f.severity === "outside_spec").length;
  const final = rev.task === FINAL;
  const clean = review.data.verdict === "pass" && blocking === 0;
  const settleFirst = outside ? `\nFindings outside the spec do not block. Decide each one (fix, later or drop) in one slp_rule with settle: {review: "${rev.task}", findings: [...]}; the Supervisor answers with slp_settle, and ${final ? "QA" : "slp_accept"} waits for it.` : "";
  // Rev 5.36: counted after review_checked above, so this review is included.
  const finalFails = final && !clean ? failedReviewCount(ctx.stores.feature(rev.project, rev.feature!).all(), FINAL) : 0;
  // Rev 5.19: a final review ends in a step of the Lead's that no task review has.
  const next = !final ? "" : clean
    ? `\n${outside ? "Once that is settled, tell" : "Tell"} the Supervisor the feature is ready for QA (slp_send to "supervisor").`
    : finalFails >= FINAL_MAX_FAILS ? `\n${maxFinalText(finalFails)}`
    : "\nFix it with new tasks (a new plan version), accept them, then run the final review again; or overrule it with slp_rule dismiss_review: [\"final\"] and your reason (it shows in the ship package). Rev 5.36: the next final review is the last.";
  const label = (f: { severity: string; spec?: string; trigger?: string }) => (f.severity === "blocking" && f.spec ? `blocking ${f.spec}${f.trigger ? ` ${f.trigger}` : ""}` : f.severity);
  // Rev 5.28 (Part 2): the Lead passes these to the Peer as they are, so the fix covers the rule and not only the case.
  const detail = (f: (typeof findings)[number]) => f.severity !== "blocking" ? "" : [
    f.rule ? `\n  rule: ${f.rule}` : "",
    f.repro ? `\n  repro: ${f.repro}${f.repro_files?.length ? ` (files: ${f.repro_files.join(", ")})` : ""}` : "",
    f.instances?.length ? `\n  instances: ${f.instances.join(", ")}` : "",
  ].join("");
  const fails = !final && !clean ? failedReviewCount(ctx.stores.feature(rev.project, rev.feature!).all(), rev.task!) : 0;
  // Rev 5.28 (Part 3): the Claude Code team's rethink-after-three; 1b4 T3's answer was the repo's own pattern, found at its fourth review.
  // Rev 5.36: three reviews is the most a task gets (the human, 2026-12-19, after p7 T10 failed 9 and T7 8).
  const rethink = fails >= RETHINK_AFTER_FAILS ? `\n${maxReviewsText(rev.task!, fails)}` : "";
  const text = `${final ? "Final review" : `Review of ${rev.task}`} @${String(review.data.commit).slice(0, 7)}: ${String(review.data.verdict)}, ${blocking} blocking, ${outside} outside the spec, ${findings.length - blocking - outside} non-blocking.\n${findings.map((f) => `- [${label(f)}] ${f.file}${f.line ? `:${f.line}` : ""} ${f.issue}${f.command ? ` (ran: ${f.command})` : ""}${detail(f)}`).join("\n")}${settleFirst}${next}${rethink}`;
  // Rev 5.35 (Part 1): a clean pass is accepted and an early fail goes to the Peer without waking the Lead.
  if (!final && autopilotOn(ctx) && await routeReview(ctx, rev, review, text)) { refreshDigest(ctx, rev.project, rev.feature!); return true; }
  notify(ctx, leadAddress(rev.project, rev.feature!), text);
  refreshDigest(ctx, rev.project, rev.feature!);
  return true;
}

export async function processReportFor(ctx: Ctx, peer: Identity): Promise<ReportOutcome | null> {
  const events = ctx.stores.feature(peer.project, peer.feature!).all();
  const report = [...events].reverse().find((e) => e.kind === "report" && e.by_agent === peer.agentId);
  if (!report) return null;
  const task = stateOf(ctx, peer.project, peer.feature!).tasks.get(peer.task!);
  if (!task || task.agentId !== peer.agentId) return null;
  if (task.queued) {
    // A report recorded before the accept but taken after it would change the commit under the merge check (re-review R-a): held, the Lead told once.
    if (!events.some((e) => e.kind === "ops" && e.data.type === "report_held" && e.data.reportSeq === report.seq)) {
      appendPlugin(ctx, peer.project, peer.feature!, { kind: "ops", data: { type: "report_held", task: task.id, reportSeq: report.seq, summary: `${task.id}: report ${report.seq} not processed while queued` } });
      notify(ctx, leadAddress(peer.project, peer.feature!), `${task.id}'s Peer reported while ${task.id} was in the merge queue; the report was not processed. The merge check goes on; if the Peer's new work matters, wait for the check, then have the Peer slp_report again.`);
    }
    return null;
  }
  const out = await processReport(pipelineDeps(ctx, peer.project, peer.feature!, task.slot), task, report);
  refreshDigest(ctx, peer.project, peer.feature!);
  return out;
}

const spawnQueue = new Map<string, Promise<unknown>>();
/**
 * One slp_spawn per project at a time. The checks (cap of limits.peersPerFeature Peer-impls per feature, overlap, writer cap, Lead exists) and the assign event
 * then happen with no gap for a parallel call to slip into (review Codex 2026-10-22: two parallel calls both passed the cap).
 */
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (spawnQueue.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  spawnQueue.set(key, next.catch(() => undefined));
  return next;
}

/**
 * Rev 5.19 (spec §6.7): one reviewer of the whole feature at the Lead's head, on the slp-peer-review profile. A final reviewer of an older
 * head is retired: its review no longer counts. One without a checked review on this head is still at work.
 */
async function spawnFinalReview(ctx: Ctx, who: Identity, feature: string, st: FeatureState, leadBrief: string): Promise<string> {
  const blockers = finalReviewBlockers(st);
  const finalFails = failedReviewCount(ctx.stores.feature(who.project, feature).all(), FINAL);
  if (finalFails >= FINAL_MAX_FAILS) throw new ToolError(maxFinalText(finalFails));
  if (blockers.length) throw new ToolError(`not ready for the final review:\n${blockers.map((b) => `- ${b}`).join("\n")}`);
  if (!who.worktree) throw new ToolError("you have no worktree to review");
  const head = headOf(who.worktree);
  const repo = repoOf(ctx, who.project);
  const events = ctx.stores.feature(who.project, feature).all();
  const heads = headsOf(ctx, who.project, st);
  for (const old of ctx.identities.active(who.project).filter((i) => i.feature === feature && i.role === "peer-review" && i.task === FINAL)) {
    const startedOn = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "final_review_start" && e.data.agentId === old.agentId)?.data.heads;
    if (old.reviewCommit !== head || (heads !== null && !sameHeads(startedOn, heads))) { await retireAgent(ctx, old, repo); continue; }
    const counted = events.some((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.agentId === old.agentId);
    if (!counted) throw new ToolError(`the final review of ${head.slice(0, 7)} is already running (agent ${old.agentId}); wait for it`);
  }
  const mergeBase = git(repo, ["merge-base", head, featureBase(ctx, who.project, feature)]).stdout.trim();
  const previous = [...events].reverse().find((e) => e.kind === "review" && e.data.task === FINAL && e.data.commit !== head);
  const extras = heads ? await makeRepoWorktrees(ctx, who.project, feature, st, heads, "review-final") : [];
  let prompt: string;
  // The worktrees just made go again if anything before the reviewer starts throws (a failing merge-base included).
  try { prompt = finalReviewBrief({
    feature, commit: head, mergeBase, previous: previous ? String(previous.data.commit) : null, specPath: st.spec!.path, planPath: st.plan!.path,
    tasks: [...st.tasks.values()].map((t) => ({ id: t.id, title: t.title, status: t.status })), verify: st.approvedVerify ?? [], leadBrief, last: finalFails === FINAL_MAX_FAILS - 1, earlier: earlierReviews(events, FINAL, head), settled: settledForBrief(events, FINAL), agreedFixes: agreedFixesForBrief(events, FINAL),
    repos: extras.map((x) => { const rj = st.repos.get(x.repo)!; return { repo: x.repo, worktree: x.worktree, commit: x.commit, mergeBase: git(rj.path, ["merge-base", x.commit, rj.baseBranch]).stdout.trim(), verify: st.repoVerify.get(x.repo)?.verify ?? [] }; }),
  }); } catch (error) { removeRepoWorktrees(ctx, extras); throw error; }
  const branch = `slp/${feature}/review-final-${head.slice(0, 7)}-${randomUUID().slice(0, 8)}`;
  let agentId: string;
  try { ({ agentId } = await createAgent(ctx, "peer-review", { project: who.project, feature, task: FINAL, placement: { kind: "worktree", branch, base: head }, reviewCommit: head, parent: who.agentId, title: `[Review final] ${feature}`, prompt, setup: st.approvedSetup, env: { SLP_SLOT: "0" } })); }
  catch (error) { removeRepoWorktrees(ctx, extras); throw error; }
  if (heads) {
    recordRepoWorktrees(ctx, who.project, feature, agentId, extras);
    appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "final_review_start", agentId, commit: head, heads, summary: `final review on ${Object.entries(heads).map(([k, v]) => `${k}@${v.slice(0, 7)}`).join(", ")}` } });
  }
  return `Final reviewer ${agentId} started on ${head.slice(0, 7)}: the whole feature since ${mergeBase.slice(0, 7)}. Its review comes to you; on a clean one, tell the Supervisor the feature is ready for QA.`;
}

/** Rev 5.21 (spec §6.9 "Sau ship"): Leads of other features whose home is a shipped repo, or that a shipped repo joined. */
function notifyAfterShip(ctx: Ctx, project: string, feature: string, shippedRepos: readonly string[], otherProjectsOnly = false): void {
  for (const p of ctx.projects.names()) for (const other of ctx.stores.features(p)) {
    if ((p === project && (other === feature || otherProjectsOnly)) || !ctx.identities.current("lead", p, other)) continue;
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
  const prs: Record<string, string | null> = {}; const pushedMap: Record<string, boolean> = {}; const prErrors: Record<string, string> = {}; const declined = new Set<string>();
  for (const i of items) {
    prs[i.repo] = null; pushedMap[i.repo] = i.changed && i.push;
    if (!i.changed) continue;
    if (i.push && !after("pushed", i.repo, i.head)) {
      pushNoHooks(i.path, remote, i.branch);
      appendPlugin(ctx, who.project, feature, { kind: "pushed", data: { repo: i.repo, commit: i.head, branch: i.branch, remote } });
    }
    if (!i.pr) continue;
    // without_pr covers only the repos whose PR failed before (spec §6.9); the others still get their PR.
    const failedEv = withoutPr ? [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "pr_failed" && e.data.repo === i.repo && e.data.commit === i.head) : undefined;
    if (failedEv) { declined.add(i.repo); prErrors[i.repo] = String(failedEv.data.error ?? "gh pr create failed"); continue; }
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
  return `Shipped ${feature}:\n${items.map((i) => `- ${i.repo}: ${!i.changed ? "no changes, nothing pushed" : prs[i.repo] ? prs[i.repo] : i.push ? `pushed ${i.branch} @ ${i.head.slice(0, 7)}${declined.has(i.repo) ? `; no PR, as the human decided (${prErrors[i.repo]}): the human opens it by hand` : prErrors[i.repo] ? `; no PR (${prErrors[i.repo]}): the human opens it by hand` : ""}` : `${i.branch} @ ${i.head.slice(0, 7)} stays in ${i.path} (local mode): after the human's approval the Supervisor merges it into the base there`}`).join("\n")}`;
}

/** A reviewer for a task's latest commit (rev 5.35: out of slp_spawn so the autopilot spawns it the same way). Throws ToolError as the tool did. */
export async function spawnTaskReview(ctx: Ctx, lead: Identity, feature: string, taskId: string, note: string): Promise<string> {
  const st = stateOf(ctx, lead.project, feature);
  const task = st.tasks.get(taskId);
  if (!task) throw new ToolError(`unknown task ${taskId}`);
  // The tool's gates, here too, so the autopilot cannot start a reviewer the Lead could not (final review I6).
  if (st.halted) throw new ToolError(`${feature} is halted: the human changed the goal`);
  if (!st.plan?.approved) throw new ToolError("the plan is not approved yet");
  const held = specBlocker(st);
  if (held) throw new ToolError(held);
  const repoName = taskRepo(task, lead.project);
  const rj = repoName === lead.project ? undefined : st.repos.get(repoName);
  if (repoName !== lead.project && !rj) throw new ToolError(`${task.id} works in ${repoName}, which has not joined ${feature}`);
  if (!task.lastCommit || !task.branch) throw new ToolError(`${task.id} has no commit to review`);
  // Rev 5.36: no fourth review of a task; a review of a merge resolution is not another round on the task's work.
  const fails = failedReviewCount(ctx.stores.feature(lead.project, feature).all(), task.id);
  if (fails >= RETHINK_AFTER_FAILS && !task.mergeCommit) throw new ToolError(maxReviewsText(task.id, fails));
  if (ctx.config.flags.evidenceCheck && !task.evidenceOk) throw new ToolError(`${task.id} has no green evidence on ${task.lastCommit.slice(0, 7)}`);
  const branch = `slp/${feature}/review-${task.id}-${task.lastCommit.slice(0, 7)}-${randomUUID().slice(0, 8)}`;
  // Rev 5.19: review.task sets a lighter model or thinking for a task's reviewer; the final review keeps the profile's.
  const light = ctx.config.review.task;
  const { agentId } = await createAgent(ctx, "peer-review", { project: lead.project, feature, task: task.id, placement: { kind: "worktree", branch, base: task.lastCommit }, reviewCommit: task.lastCommit, parent: lead.agentId, title: `[Review ${task.id}] ${feature}`, prompt: reviewBrief(feature, task, task.lastCommit, note, earlierReviews(ctx.stores.feature(lead.project, feature).all(), task.id, task.lastCommit), settledForBrief(ctx.stores.feature(lead.project, feature).all(), task.id), agreedFixesForBrief(ctx.stores.feature(lead.project, feature).all(), task.id), task.mergeCommit, prereviewsFor(ctx.stores.feature(lead.project, feature).all(), task.id)), setup: setupFor(st, lead.project, repoName), repo: rj ? repoName : null, env: { SLP_SLOT: String(task.slot ?? 0) }, ...(light.model ? { model: light.model } : {}), ...(light.thinkingOptionId ? { thinking: light.thinkingOptionId } : {}) });
  return `Reviewer ${agentId} started on ${task.lastCommit.slice(0, 7)}.`;
}

/** Accept a task and merge it, or queue it behind a merge check (rev 5.35: out of slp_accept so the autopilot accepts the same way). Throws ToolError as the tool did. */
/** The gates slp_accept checks; run again under the feature lock, since state can change while the call waits for it (final review C1). */
function acceptGates(ctx: Ctx, lead: Identity, st: FeatureState, t: TaskState & { lastCommit: string }, taskId: string): void {
  if (st.halted) throw new ToolError(`${lead.feature} is halted: the human changed the goal`);
  if (!st.plan?.approved) throw new ToolError(`plan v${st.plan?.version ?? "?"} is waiting for approval; accept after it is approved`);
  const held = specBlocker(st);
  if (held) throw new ToolError(held);
  if (ctx.config.flags.evidenceCheck && !t.evidenceOk) throw new ToolError(`${taskId} has no green evidence on ${t.lastCommit.slice(0, 7)}`);
  if (t.reviewFails.length) throw new ToolError(`${taskId} has no clean review on ${t.lastCommit.slice(0, 7)}: ${t.reviewFails.map((f) => `reviewer ${f.agentId} still has a failing review (${f.blocking} blocking)`).join("; ")}. A later pass by another reviewer does not cancel it. Have the Peer fix it and review again, have that reviewer review again, or, if you overrule it, record slp_rule with dismiss_review: ["${taskId}"] and your reason (it shows in the ship package).`);
  if (!t.reviewOk) throw new ToolError(`${taskId} has no clean review on ${t.lastCommit.slice(0, 7)}; spawn a peer-review first (a review counts once the reviewer's turn has ended)`);
  // Rev 5.23: findings outside the spec do not fail a review, but the Lead and the Supervisor settle them before the merge.
  const events = ctx.stores.feature(lead.project, lead.feature!).all();
  const outside = outsideSpecBlocker(events, t.id, countedTaskReviews(events, t.id, t.lastCommit), t.lastCommit);
  if (outside) throw new ToolError(outside);
  if ([...st.challenges.values()].some((c) => c.open && c.target === taskId)) throw new ToolError(`${taskId} has an open challenge`);
  if (t.worktree && existsSync(t.worktree)) {
    const hookDir = hooksDir(t.worktree);
    const pending = changedFiles(t.worktree).filter((f) => !isSensitivePath(f) && !isProtectedPath(f, hookDir));
    if (pending.length) throw new ToolError(`${taskId} has uncommitted changes (${pending.slice(0, 5).join(", ")}); accepting would archive them. Wait until the plugin commits the Peer's latest report, or ask the Peer to slp_report.`);
  }
}

export async function acceptTask(ctx: Ctx, lead: Identity, taskId: string, opts: { recheck?: () => void } = {}): Promise<string> {
  const st = stateOf(ctx, lead.project, lead.feature!);
  const t = st.tasks.get(taskId);
  if (!t || !t.lastCommit || !t.branch) throw new ToolError(`${taskId} has no commit`);
  // First: while its checks run, the queue step moves lastCommit (evidence and review reset) and leaves build files; none of that is the Lead's concern.
  const inQueue = `${t.id} is already in the merge queue; you will be told when it is merged or goes back to its Peer.`;
  if (t.queued) return inQueue;
  if (t.status === "accepted") return `${t.id} is accepted; nothing to accept.`;
  if (t.status !== "reported") throw new ToolError(`${taskId} is ${t.status}; only a reported task can be accepted`);
  acceptGates(ctx, lead, st, t as TaskState & { lastCommit: string }, taskId);
  opts.recheck?.();
  // Rev 5.21 (spec §6.9): a task of an extra repo merges into the Lead's feat/<slug> worktree there.
  const rj = t.repo && t.repo !== lead.project ? st.repos.get(t.repo) : undefined;
  if (t.repo && t.repo !== lead.project && !rj) throw new ToolError(`${taskId} works in ${t.repo}, which has not joined ${lead.feature}`);
  const target = rj ? rj.worktree : lead.worktree!;
  const feature = lead.feature!;
  // A merge check holds the feature lock for minutes: do not make the Lead's tool call wait for it. The running loop picks the task up (or the tick does).
  if (queueRunning(lead.project, feature)) {
    appendAs(ctx, lead, feature, { kind: "merge_queued", data: { task: t.id, commit: t.lastCommit, featHead: headOf(target) } });
    return `${t.id} joined the merge queue behind a running merge check; you will be told when it is merged or goes back to its Peer. Go on with other work.`;
  }
  // Rev 5.27 (spec Part 3): under the feature lock, so two accepts in one turn cannot both take the fast path.
  return withFeatureLock(lead.project, feature, async () => {
    const now = stateOf(ctx, lead.project, feature).tasks.get(t.id)!;
    if (now.queued) return inQueue;
    if (now.status !== "reported") return `${t.id} is ${now.status}; nothing to accept.`;
    // The gates above checked t.lastCommit; a commit recorded while this call waited for the lock was not checked (final review C1).
    if (now.lastCommit !== t.lastCommit) return `${t.id} changed while you accepted it; accept it again.`;
    acceptGates(ctx, lead, stateOf(ctx, lead.project, feature), now as TaskState & { lastCommit: string }, taskId);
    opts.recheck?.();
    if (needsMergeCheck(target, now)) {
      const branch = git(target, ["branch", "--show-current"]).stdout.trim();
      const sibs = siblingsMergedSince(target, lead.project, ctx.stores.feature(lead.project, feature).all(), stateOf(ctx, lead.project, feature), now);
      appendAs(ctx, lead, feature, { kind: "merge_queued", data: { task: t.id, commit: now.lastCommit, featHead: headOf(target) } });
      void Promise.resolve().then(() => runMergeQueue(ctx, lead.project, feature)).catch((e) => ctx.log("merge queue failed", e));
      const why = now.mergePending ? "its last merge check failed" : sibs.length ? `merged since it started: ${sibs.map((s) => s.id).join(", ")}` : "the feature branch moved since it started";
      return `${t.id} is behind ${branch} (${why}). The plugin merges ${branch} into its worktree and runs its verify and the merged tasks' verifies there; you will be told when it is merged or goes back to its Peer. Go on with other work.`;
    }
    const merged = await mergeAccepted(ctx, lead.project, feature, now, target, lead);
    if (!merged.ok) throw new ToolError(`merge conflict in: ${merged.conflicts.join(", ")}. Plan a resolve task (slp_spawn with merge_base for conflicts with the base branch).`);
    return `${t.id} accepted and merged (${merged.hash.slice(0, 7)}).`;
  });
}

export function workTools(ctx: Ctx): ToolDef[] {
  return [
    defineTool({
      name: "slp_spawn", description: 'Create a Lead (Supervisor only) or a Peer for a task (Lead only). role: "lead" | "peer-impl" | "peer-review". merge_base: start a Peer-impl with the base branch merged in, to resolve conflicts. final: with role "peer-review" and no task, the final review of the whole feature at your branch head, once every task is accepted or dropped.',
      roles: ["supervisor", "lead"],
      input: z.object({ role: z.enum(["lead", "peer-impl", "peer-review"]), feature: SLUG.optional(), task: z.string().optional(), model: z.string().optional(), prompt: z.string().min(1), merge_base: z.boolean().optional(), final: z.boolean().optional() }),
      run: (who, a) => serial(who.project, async () => {
        try { await ctx.refreshSetup(); } catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); } // the Peer default and the allowlist check read the profile below
        const feature = requireFeature(who, a.feature);
        const repo = repoOf(ctx, who.project);
        const st = stateOf(ctx, who.project, feature);
        if (st.halted) throw new ToolError(`${feature} is halted: the human changed the goal`);
        if (a.role === "lead") {
          if (who.role !== "supervisor") throw new ToolError("only the Supervisor spawns Leads");
          if (a.model) throw new ToolError("the Lead's model comes from its agent profile (slp-lead); drop model"); // T21 B-2
          if (!st.brief) throw new ToolError("write the brief first (slp_brief)");
          if (ctx.identities.current("lead", who.project, feature)) throw new ToolError(`feature ${feature} already has a Lead`);
          const previous = ctx.identities.last("lead", who.project, feature);
          const checkpoint = join(ctx.stores.featureDir(who.project, feature), "checkpoint-lead.md");
          // A new worktree starts from the feature's base branch, fetched and resolved by the first Lead (rev 5.11).
          const resolved: BaseBranch | null = previous?.workspaceId ? null : st.baseBranch ? { ref: st.baseBranch, local: false, warning: null } : resolveBase(ctx, who.project);
          const baseBranch = resolved ? resolved.ref : st.baseBranch;
          const placement: Placement = previous?.workspaceId ? { kind: "workspace", workspaceId: previous.workspaceId, worktree: previous.worktree } : { kind: "worktree", branch: `feat/${feature}`, base: baseBranch! };
          // Rev 5.18 (spec §6.1): the feature's first Lead surveys first when the latest brief has request and goal; it gets only those two.
          const surveyAsked = surveyPending(st, ctx.config.flags.survey) && !!st.brief.request && !!st.brief.goal;
          const surveyFirst = !previous && surveyAsked;
          // A Lead that stopped before its survey: the replacement gets the survey kickoff again, never the Supervisor's note (review 2 F1).
          const surveyAgain = !!previous && st.leadKickoff === "survey" && surveyAsked;
          const kickoff: "survey" | "consult" = previous ? (st.leadKickoff ?? "consult") : surveyFirst ? "survey" : "consult";
          const saved = existsSync(checkpoint) ? `${readFileSync(checkpoint, "utf8")}\n\n` : "";
          const kickRepos = [...st.repos.values()].map((j) => ({ repo: j.repo, worktree: j.worktree, path: j.path }));
          const prompt = surveyAgain
            ? `[SLP] You take over as Lead for feature ${feature}; the previous Lead stopped before submitting its survey.\n\n${surveyKickoff(feature, st.brief.request!, st.brief.goal!, kickRepos)}\n\n${saved}## Current state\n${refreshDigest(ctx, who.project, feature, "lead")}`
            : previous
            ? `[SLP] You take over as Lead for feature ${feature}; the previous Lead stopped. Call slp_state first.\n\n${saved}## Current state\n${refreshDigest(ctx, who.project, feature, "lead")}\n\n## Note from the Supervisor\n${a.prompt}`
            : surveyFirst ? surveyKickoff(feature, st.brief.request!, st.brief.goal!, kickRepos) : leadKickoff(feature, ctx.stores.readDoc(st.brief.path), a.prompt, kickRepos);
          // Messages queued for the Lead (a Supervisor's slp_send) would anchor the survey (review 2 F3): drop them before the Lead exists.
          const dropped = surveyFirst || surveyAgain ? ctx.router.drop((to) => to.role === "lead" && to.project === who.project && to.feature === feature) : 0;
          const { agentId, ident } = await createAgent(ctx, "lead", { project: who.project, feature, task: null, placement, parent: who.agentId, title: `[Lead] ${feature}`, prompt }).catch((error: unknown) => {
            if (!dropped) throw error;
            const message = error instanceof Error ? error.message : String(error);
            throw new ToolError(`${message} (${dropped} queued message(s) for the Lead were already dropped so they do not anchor the survey; resend after the survey if still needed)`);
          });
          appendAs(ctx, who, feature, { kind: "assign", data: { role: "lead", agentId, worktree: ident.worktree, branch: ident.branch, baseBranch: baseBranch ?? null, kickoff, ...(resolved?.warning ? { baseWarning: resolved.warning } : {}) } });
          // Rev 5.14: say what the human may not expect, so the Supervisor can tell them.
          const local = resolved?.local ? ` This is local mode: the repo has no remote "${ctx.config.ship.remote}"; the feature starts from ${baseBranch} as committed in the main checkout, ship leaves ${ident.branch} in the repo, and the Supervisor merges it into the base after the human approves the ship.` : "";
          const warn = resolved?.warning ? ` Warning: ${resolved.warning}` : "";
          const survey = surveyFirst ? " It got the survey kickoff: only the request and the goal of the latest brief. Your prompt was not sent, so the survey is not anchored on your leaning. Wait for its survey; send any material clarification with slp_send."
            : surveyAgain ? " The previous Lead stopped before its survey: the replacement got the survey kickoff again (request and goal only); your prompt was not sent. Wait for its survey." : "";
          const drops = dropped ? ` ${dropped} queued message(s) for the Lead were dropped so they do not anchor the survey; resend after the survey if still needed.` : "";
          return `Lead ${agentId} started in ${ident.worktree} on ${ident.branch}.${survey}${drops}${local}${warn}`;
        }
        if (who.role !== "lead") throw new ToolError("only the Lead spawns Peers");
        if (!st.plan?.approved) throw new ToolError("the plan is not approved yet");
        const held = specBlocker(st);
        if (held) throw new ToolError(held);
        if (a.final) {
          if (a.role !== "peer-review") throw new ToolError('final is for role "peer-review": the final review of the whole feature');
          if (a.task) throw new ToolError("a final review covers the whole feature; drop task");
          if (!ctx.config.flags.finalReview) return "The final review is off (flags.finalReview is false in ~/.slp/config.json): tell the Supervisor the feature is ready for QA.";
          if (st.track === "small") return "A small-track feature has no final review (rev 5.36): tell the Supervisor the feature is ready for QA.";
          return spawnFinalReview(ctx, who, feature, st, a.prompt);
        }
        const task = st.tasks.get(a.task ?? "");
        if (!task) throw new ToolError(`unknown task ${a.task}`);
        // Rev 5.21 (spec §6.9 "Chạy task"): the task's repo; an extra repo works off the Lead's feat/<slug> worktree there.
        const repoName = taskRepo(task, who.project);
        const rj = repoName === who.project ? undefined : st.repos.get(repoName);
        if (repoName !== who.project && !rj) throw new ToolError(`${task.id} works in ${repoName}, which has not joined ${feature}`);
        const taskRepoPath = rj ? rj.path : repo;
        const others = st.repos.size ? [{ repo: who.project, worktree: who.worktree ?? "" }, ...[...st.repos.values()].map((j) => ({ repo: j.repo, worktree: j.worktree }))].filter((x) => x.repo !== repoName) : [];
        const briefRepos = others.length ? { task: repoName, others } : undefined;
        if (a.role === "peer-impl") {
          // A Peer that died leaves its task assigned; a new Peer takes it over in the same workspace (review Codex 2026-10-22).
          const lost = (task.status === "assigned" || task.status === "reported") && !(task.agentId && ctx.identities.byAgent(task.agentId));
          // The queue sends a task that needs a Peer back first (final review C1); a Peer working on a queued task would change what is checked.
          if (task.queued) throw new ToolError(`${task.id} is in the merge queue; the plugin tells you if it needs a Peer.`);
          if (!["pending", "stale"].includes(task.status) && !lost) throw new ToolError(`${task.id} is ${task.status}; only pending or stale tasks can be started`);
          if (!lost) {
            // Rev 5.27 (spec Part 1): a cap per feature instead of one at a time; a queued task's Peer is idle and does not count.
            const cap = ctx.config.limits.peersPerFeature;
            const running = [...st.tasks.values()].filter((t) => t.id !== task.id && (t.status === "assigned" || (t.status === "reported" && !t.queued)));
            if (running.length >= cap) throw new ToolError(`${cap} Peer-impl${cap === 1 ? " already runs" : "s already run"} in ${feature} (limits.peersPerFeature): ${running.map((t) => t.id).join(", ")}; start ${task.id} after one is accepted or released`);
            const mine = touchedFiles(task);
            const hits = [...st.tasks.values()].filter((t) => t.id !== task.id && isRunning(t) && taskRepo(t, who.project) === repoName)
              .map((t) => ({ id: t.id, paths: sharedPaths(mine, touchedFiles(t)) })).filter((h) => h.paths.length);
            if (hits.length) throw new ToolError(`${task.id} overlaps running ${hits.map((h) => `${h.id} (${h.paths.join(", ")})`).join("; ")}; start it after that task is accepted, or give the shared paths to one task in a new plan version`);
          }
          const unmet = task.dependsOn.filter((d) => (st.tasks.has(d) ? st.tasks.get(d)!.status !== "accepted" : st.premises.get(d)?.kind === "hypothesis" && st.premises.get(d)!.status !== "confirmed"));
          if (unmet.length) throw new ToolError(`${task.id} depends on ${unmet.join(", ")}, which ${unmet.length > 1 ? "are" : "is"} not accepted or confirmed yet`);
          claimContracts(ctx, who.project, feature, contractsOf([...st.tasks.values()])); // idempotent; repairs a claim lost to a crash right after approval
          const queues = contractQueues(ctx.stores.project(who.project).all());
          const held = task.touchSet.filter((e) => isContract(e) && holderOf(queues, e) !== feature);
          if (held.length) throw new ToolError(`${task.id} touches ${held.map((c) => `${c} (held by ${holderOf(queues, c)})`).join(", ")}; it can start when that feature ships or stops`);
          if (activeWriters(ctx, repoName).length >= ctx.config.limits.maxWriters) throw new ToolError(repoName === who.project ? `project writer cap reached (${ctx.config.limits.maxWriters}); retry after a task is accepted` : `writer cap of repo ${repoName} reached (${ctx.config.limits.maxWriters}); retry after a task is accepted`);
          const model = task.model ?? a.model ?? ctx.setup().profile["peer-impl"]?.model;
          if (model && ctx.config.models.allowed.length && !ctx.config.models.allowed.map(normalizeModel).includes(normalizeModel(model))) throw new ToolError(`model ${model} is not in models.allowed`);
          // A takeover keeps the task's slot; a fresh start (even of a stale task) takes the smallest free one.
          const slot = lost && task.slot !== null ? task.slot : freeSlot(slotsInUse(ctx, repoName));
          if (lost) {
            const previous = ctx.identities.last("peer-impl", who.project, feature, task.id);
            if (!previous?.workspaceId) throw new ToolError(`the Peer of ${task.id} is gone and its workspace is unknown; slp_release ${task.id} to start it over`);
            const takeoverPrompt = `${taskBrief(feature, task, st.premises, a.prompt, briefRepos, firstScreenTask(st) === task.id)}\n\n## You take over\nThe previous Peer on ${task.id} stopped. Its work in this worktree is kept, committed and uncommitted: read git status and git log first, then continue.`;
            const { agentId, ident } = await createAgent(ctx, "peer-impl", { project: who.project, feature, task: task.id, placement: { kind: "workspace", workspaceId: previous.workspaceId, worktree: previous.worktree }, parent: who.agentId, title: `[Peer ${task.id}] ${feature}`, prompt: takeoverPrompt, model, repo: rj ? repoName : null, env: { SLP_SLOT: String(slot) } });
            appendAs(ctx, who, feature, { kind: "assign", data: { task: task.id, agentId, worktree: ident.worktree, branch: ident.branch, base: task.base, attempt: task.attempt, model: model ?? null, takeover: true, slot } });
            return `Peer-impl ${agentId} took over ${task.id} in ${ident.worktree}.`;
          }
          const attempt = task.attempt + 1;
          const prompt = taskBrief(feature, task, st.premises, a.prompt, briefRepos, firstScreenTask(st) === task.id);
          const { agentId, ident } = await createAgent(ctx, "peer-impl", { project: who.project, feature, task: task.id, placement: { kind: "worktree", branch: `slp/${feature}/${task.id}-${attempt}`, base: rj ? rj.branch : (who.branch ?? `feat/${feature}`) }, parent: who.agentId, title: `[Peer ${task.id}] ${feature}`, prompt, model, deferPrompt: a.merge_base === true, setup: setupFor(st, who.project, repoName), repo: rj ? repoName : null, env: { SLP_SLOT: String(slot) } });
          const base = headOf(ident.worktree!);
          appendAs(ctx, who, feature, { kind: "assign", data: { task: task.id, agentId, worktree: ident.worktree, branch: ident.branch, base, attempt, model: model ?? null, mergeBase: a.merge_base === true, slot } });
          if (a.merge_base) {
            let mergeFrom = "the base branch";
            try {
              mergeFrom = rj ? rj.baseBranch : featureBase(ctx, who.project, feature);
              git(taskRepoPath, ["fetch", "--quiet", ctx.config.ship.remote], true); // network git runs in the human's checkout (T9 pushNoHooks)
              const conflicts = startMerge(ident.worktree!, mergeFrom);
              const note = conflicts.length ? `Resolve the conflict markers in: ${conflicts.join(", ")}.` : "It merged without conflicts; check that the result builds and passes.";
              await ctx.paseo().agents.ref(agentId).send(`${prompt}\n\n## Merge in progress\nThe plugin started merging ${mergeFrom} into your branch. ${note} Do not run git; slp_report when done and the plugin records the merge commit.`, { messageId: ctx.router.issue() });
            } catch (error) {
              // The Peer never got its brief: stop it and return the task, so it is not left assigned to an agent that waits for nothing.
              const message = error instanceof Error ? error.message : String(error);
              await retireAgent(ctx, ident, taskRepoPath);
              appendAs(ctx, who, feature, { kind: "release", data: { task: task.id, outcome: "returned", reason: `merge_base setup failed: ${message}` } });
              throw new ToolError(`merging ${mergeFrom} into the new worktree failed: ${message}`);
            }
          }
          return `Peer-impl ${agentId} started on ${task.id} in ${ident.worktree}.`;
        }
        return spawnTaskReview(ctx, who, feature, task.id, a.prompt);
      }),
    }),
    defineTool({
      name: "slp_report", description: "Report your task. The plugin commits your worktree after your turn ends and runs the verify command. pictures (rev 5.25): when your brief has a \"## Screenshot\" section, absolute paths of screenshots of what the task shows a person, saved outside your worktree; the plugin copies them.",
      roles: ["peer-impl"],
      input: z.object({ status: z.enum(["done", "done_with_concerns", "blocked"]), message: z.string().min(1).max(120), report: z.string().min(1), pictures: z.array(z.string()).default([]) }),
      run(who, a) {
        const task = stateOf(ctx, who.project, who.feature!).tasks.get(who.task!);
        if (!task || task.agentId !== who.agentId) throw new ToolError("this task is not assigned to you");
        // A report would change the commit under the merge check (final review C1).
        if (task.queued) throw new ToolError(`${task.id} is in the merge queue; wait until the plugin says it merged or sent it back.`);
        const reportPath = ctx.stores.writeReport(who.project, who.feature!, who.task!, a.report);
        // Rev 5.25: screenshots of the feature's first visible task (ui "existing"), copied out of the worktree; nobody needs another
        // task's pictures (pre-flight review M7). A bad path is named, never a reason to refuse the report; a blank one is skipped unnamed (final review M5).
        const pictures = a.pictures.filter((p) => p.trim() !== "");
        const wanted = pictures.length > 0 && firstScreenTask(stateOf(ctx, who.project, who.feature!)) === who.task;
        const shots = wanted ? storeTaskPictures(ctx.stores.featureDir(who.project, who.feature!), who.task!, pictures, who.worktree) : { dir: null, stored: [], skipped: [] };
        const first = shots.stored.length > 0 && !ctx.stores.feature(who.project, who.feature!).all().some((e) => e.kind === "report" && Array.isArray(e.data.pictures) && e.data.pictures.length > 0);
        appendAs(ctx, who, who.feature!, { kind: "report", data: { task: who.task, status: a.status, message: a.message, reportPath, ...(shots.stored.length ? { pictures: shots.stored } : {}) } });
        // Only the first pictures of a feature go to the Supervisor by themselves: the human sees the first real screen once.
        if (first) notify(ctx, supervisorAddress(who.project, who.feature!), firstScreenNote(who.feature!, who.task!, shots.stored));
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        const copied = shots.stored.length ? ` ${shots.stored.length} picture${shots.stored.length === 1 ? "" : "s"} copied to ${shots.dir}.` : "";
        const skipped = shots.skipped.length ? ` Not copied: ${shots.skipped.join("; ")}.` : "";
        const ignored = pictures.length > 0 && !wanted ? " Pictures not copied: only the screenshots of the feature's first visible task are kept." : "";
        return `Report recorded.${copied}${skipped}${ignored} End your turn now; the plugin will commit and verify.`;
      },
    }),
    defineTool({
      name: "slp_review", description: "Submit your review of the commit you were assigned.",
      roles: ["peer-review"],
      input: z.object({ commit: z.string(), verdict: z.enum(["pass", "fail"]), findings: z.array(z.object({
        severity: z.enum(["blocking", "outside_spec", "non_blocking"]), spec: z.string().min(1).optional(), file: z.string(), line: z.number().int().optional(), issue: z.string(), command: z.string().optional(),
        // Rev 5.28 (Part 1, Part 2): the evidence a blocking finding carries.
        trigger: z.enum(["normal", "uncommon", "contrived"]).optional(), repro: z.string().min(1).optional(), repro_files: z.array(z.string()).default([]),
        exploit: z.string().min(1).optional(), loss: z.string().min(1).optional(), rule: z.string().min(1).optional(), instances: z.array(z.string()).default([]),
      })).default([]) }),
      run(who, a) {
        if (who.pre) throw new ToolError("you are a pre-reviewer: send slp_prereview {commit, findings}");
        if (a.commit !== who.reviewCommit) throw new ToolError(`you were assigned commit ${who.reviewCommit}, not ${a.commit}`);
        // Rev 5.23: a finding blocks only when it names the spec line the code breaks.
        const unnamed = a.findings.findIndex((f) => f.severity === "blocking" && !f.spec);
        if (unnamed >= 0) throw new ToolError(`finding ${unnamed + 1} is "blocking" but names no spec line: set spec to the contract, Example, decision or verify command the code breaks (C3, E18, D11, "verify"), or file it as "outside_spec"`);
        // Rev 5.28 (Part 1): 45% of blocking findings in seven real runs were contrived, Leads overruled reviews on 15 tasks, and the verify command caught none.
        for (const [i, f] of a.findings.entries()) {
          const problem = f.severity === "blocking" ? blockingProblem(f) : null;
          if (problem) throw new ToolError(`finding ${i + 1} is "blocking" but ${problem}. A blocking finding needs trigger ("normal"; "uncommon" only with loss: which stored data is lost or corrupted, and how; "contrived" only with exploit: who attacks, with what access a real attacker has, and what is lost), repro (a command that shows the problem on this commit) and rule (one sentence naming the rule the code breaks). Add them, or file it as "outside_spec"`);
        }
        const fails = failedReviewCount(ctx.stores.feature(who.project, who.feature!).all(), who.task!);
        const fresh = fails >= (who.task === FINAL ? FINAL_MAX_FAILS - 1 : HARD_LIMIT_AFTER_FAILS) ? a.findings.findIndex((f) => f.severity === "blocking" && !stillOpenOrCritical(f.issue)) : -1;
        if (fresh >= 0) throw new ToolError(`this is review ${fails + 1} of ${who.task}: from a task's third review only a finding that is still open or critical blocks (rev 5.36). finding ${fresh + 1} is new and not critical: file it as "non_blocking" and keep its level in the issue; it becomes an open item the Lead and the Supervisor decide before the final review. A finding that is still open starts its issue with "still open (<commit> <file:line>)"`);
        const blocking = a.findings.filter((f) => f.severity === "blocking").length;
        const outside = a.findings.filter((f) => f.severity === "outside_spec").length;
        if (a.verdict === "fail" && blocking === 0) throw new ToolError('verdict "fail" needs at least one blocking finding (one that names the spec line it breaks). Findings outside the spec do not fail a review: file them as "outside_spec" and send verdict "pass"; the Lead and the Supervisor settle them');
        if (a.verdict === "pass" && blocking > 0) throw new ToolError('verdict "pass" cannot carry a blocking finding: send verdict "fail", or change the finding to "outside_spec" when no spec line covers it');
        const copies = storeReproFiles(ctx.stores.featureDir(who.project, who.feature!), who.task!, a.findings.map((f) => f.repro_files), who.worktree);
        const findings = a.findings.map((f, i) => ({ ...f, repro_files: copies.stored[i] ?? [] }));
        appendAs(ctx, who, who.feature!, { kind: "review", data: { task: who.task, commit: a.commit, verdict: a.verdict, blocking, outside, findings } });
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        const copied = copies.dir ? ` Repro files copied to ${copies.dir}.` : "";
        const skipped = copies.skipped.length ? ` Not copied: ${copies.skipped.join("; ")}.` : "";
        return `Review recorded.${copied}${skipped} End your turn: the plugin checks your worktree, then passes the review to the Lead.`;
      },
    }),
    defineTool({
      name: "slp_prereview", description: "Submit your pre-review of the commit you were assigned (rev 5.28; pre-reviewers only). The plugin sends the findings to the Peer; they block nothing.",
      roles: ["peer-review"],
      input: z.object({ commit: z.string(), findings: z.array(z.object({ file: z.string(), line: z.number().int().optional(), issue: z.string().min(1), command: z.string().min(1), trigger: z.enum(["normal", "uncommon"]) })).default([]) }),
      run(who, a) {
        if (!who.pre) throw new ToolError("only a pre-reviewer sends slp_prereview; send your review with slp_review");
        if (a.commit !== who.reviewCommit) throw new ToolError(`you were assigned commit ${who.reviewCommit}, not ${a.commit}`);
        appendAs(ctx, who, who.feature!, { kind: "prereview", data: { task: who.task, commit: a.commit, findings: a.findings } });
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        return "Pre-review recorded. End your turn: the plugin sends it to the Peer.";
      },
    }),
    defineTool({
      name: "slp_accept", description: "Accept a task: requires green evidence and a clean review on its latest commit. The plugin merges it into the feature branch.",
      roles: ["lead"],
      input: z.object({ task: z.string() }),
      async run(who, a) { return acceptTask(ctx, who, a.task); },
    }),
    defineTool({
      name: "slp_release", description: "Return a task without accepting it (stops its Peers).",
      roles: ["lead"],
      input: z.object({ task: z.string(), reason: z.string().min(1) }),
      async run(who, a) {
        if (stateOf(ctx, who.project, who.feature!).tasks.get(a.task)?.status === "accepted") throw new ToolError(`${a.task} is accepted; nothing to release.`);
        appendAs(ctx, who, who.feature!, { kind: "release", data: { task: a.task, outcome: "returned", reason: a.reason } });
        await retireTaskAgents(ctx, who.project, who.feature!, a.task);
        return `${a.task} returned to pending.`;
      },
    }),
    defineTool({
      name: "slp_merge_main", description: "Merge the base branch into the feature branch (hooks off). Conflicts are reported, not resolved. Rev 5.21: repo names an extra repo of the feature (default: the home repo).",
      roles: ["lead"],
      input: z.object({ repo: z.string().optional() }),
      run(who, a) {
        const repo = repoOf(ctx, who.project);
        const st = stateOf(ctx, who.project, who.feature!);
        if (st.halted) throw new ToolError(`${who.feature} is halted: the human changed the goal`);
        const rj = a.repo && a.repo !== who.project ? st.repos.get(a.repo) : undefined;
        if (a.repo && a.repo !== who.project && !rj) throw new ToolError(`${a.repo} has not joined ${who.feature}; joined: ${[who.project, ...st.repos.keys()].join(", ")}`);
        const base = rj ? rj.baseBranch : featureBase(ctx, who.project, who.feature!);
        git(rj ? rj.path : repo, ["fetch", "--quiet", ctx.config.ship.remote], true); // network git runs in the human's checkout (T9 pushNoHooks)
        const target = rj ? rj.branch : who.branch;
        // Rev 5.27 (final review I2): the feature branch moves only under the feature lock; a running merge check finishes first.
        return withFeatureLock(who.project, who.feature!, async () => {
          const merged = mergeNoHooks(rj ? rj.worktree : who.worktree!, base, `Merge ${base} into ${target}`);
          if (!merged.ok) return `Conflicts in: ${merged.conflicts.join(", ")}. Add a resolve task to the plan, then slp_spawn it as a peer-impl with merge_base: true.`;
          appendPlugin(ctx, who.project, who.feature!, { kind: "merge", data: { source: base, target, hash: merged.hash, ...(rj ? { repo: rj.repo } : {}) } });
          return `Merged ${base}${rj ? ` into ${rj.repo}` : ""} (${merged.hash.slice(0, 7)}). Re-run acceptance before shipping.`;
        });
      },
    }),
    defineTool({
      name: "slp_ship_package", description: "Verify the feature head and build the ship package for the human. Needs a QA result on that head (slp_qa) unless flags.qa is off.",
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), summary: z.string().min(1) }),
      async run(who, a) {
        await syncHumanMessages(ctx, who); // an earlier "ship" must not approve this package
        const feature = requireFeature(who, a.feature);
        const lead = ctx.identities.current("lead", who.project, feature);
        if (!lead?.worktree) throw new ToolError("feature has no Lead worktree");
        // The full-suite command is the one the human approved with the spec (rev 5.11), never a project setting.
        const approved = stateOf(ctx, who.project, feature);
        if (!approved.approvedVerify?.length) {
          throw new ToolError(approved.spec?.approved
            ? `spec v${approved.spec.version} names no verify command; ask the Lead for a new spec version with a "## Verify" section and verify`
            : `not ready to ship:\n- ${approved.spec ? `spec v${approved.spec.version} is not approved` : "no spec"}`);
        }
        const heads = headsOf(ctx, who.project, approved);
        // Rev 5.19 (spec §6.7): a clean final review of exactly this head, checked before QA's and before the suite runs.
        let finalSection = "";
        if (finalReviewWanted(ctx.config.flags.finalReview, approved)) {
          const head = headOf(lead.worktree);
          const all = ctx.stores.feature(who.project, feature).all();
          const missing = finalReviewMissing(all, head, heads);
          if (missing) throw new ToolError(missing);
          finalSection = `## Final review\n${renderFinalReview(all, head, heads)}\n\n`;
        }
        // Rev 5.17 (spec §6.8): QA on exactly this head, checked before the suite runs; a commit after QA needs a new run.
        let qaSection = "";
        if (ctx.config.flags.qa) {
          const head = headOf(lead.worktree);
          const all = ctx.stores.feature(who.project, feature).all();
          const qa = latestQaResult(all, head, heads);
          if (!qa) {
            const last = latestQaResult(all);
            throw new ToolError(`no QA result on ${head.slice(0, 7)}: call slp_qa first${last ? ` (the last QA ran on ${String(last.data.commit).slice(0, 7)}; the commits since need a new run)` : ""}`);
          }
          qaSection = `## QA\n${renderQa(qa.data as unknown as QaResult)}\n\n`;
        }
        const s = await shipSuites(ctx, who.project, feature, lead.worktree, approved, heads);
        if ("started" in s) return `The full suite of ${feature} is still running (started ${Math.round((Date.now() - s.started) / 1000)} s ago; a call waits at most ${ctx.config.limits.shipWaitSeconds} s). No package yet. The plugin tells you when the run ends; then call slp_ship_package again. Calling it before that only waits on the same run.`;
        const v = s.result;
        if (v.error) throw new ToolError(v.error);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        const blockers = acceptanceBlockers(st, events, v.commit);
        if (blockers.length) throw new ToolError(`not ready to ship:\n${blockers.map((b) => `- ${b}`).join("\n")}${v.homeOk ? "" : `\n${v.homeFail}`}`);
        // Rev 5.21 (spec §6.9 "Ship"): every extra repo, after the home repo, in ship order.
        const others = heads ? packageRepos(ctx, who.project, approved, events, heads) : [];
        const base = featureBase(ctx, who.project, feature);
        const branch = lead.branch ?? `feat/${feature}`;
        const { onApproval, ...plan } = shipPlan(ctx, repoOf(ctx, who.project), branch, () => base);
        const dismisses = (e: { data: Record<string, unknown> }) => { const d = (e.data.dismiss_review as string[] | undefined) ?? []; return d.length ? ` — dismisses the failing review of ${d.join(", ")}` : ""; };
        const rulings = events.filter((e) => e.kind === "ruling").map((e) => `- ${e.id}: ${String(e.data.decision)} (cost if wrong: ${String(e.data.cost_if_wrong)})${dismisses(e)}`);
        // Rev 5.23: what the Lead and the Supervisor (or the human) decided about findings outside the spec.
        const outsideLines = outsideSpecLines(events);
        const outsideSection = outsideLines.length ? `## Found outside the spec\n${outsideLines.join("\n")}\n\n` : "";
        // Rev 5.24: what the Supervisor settled without asking the human, for their one look at it before the ship.
        const aloneLines = decidedAloneLines(events, st);
        const aloneSection = aloneLines.length ? `## Decided without you\n${aloneLines.join("\n")}\n\n` : "";
        const openH = [...st.premises.values()].filter((p) => p.status === "open").map((p) => `- ${p.id}: ${p.title}`);
        const hostCommits = events.filter((e) => e.kind === "host_commit").flatMap((e) => {
          const commits = e.data.commits as string[]; const count = typeof e.data.commitCount === "number" ? e.data.commitCount : commits.length;
          const flagged = (e.data.flagged as string[] | undefined) ?? []; const flaggedCount = typeof e.data.flaggedCount === "number" ? e.data.flaggedCount : flagged.length;
          return [
            ...commits.map((c) => `- commit on ${String(e.data.branch)}: ${c}`), ...(count > commits.length ? [`- +${count - commits.length} more commits on ${String(e.data.branch)}`] : []),
            ...flagged.map((f) => `- protected file changed on ${String(e.data.branch)}: ${f}`), ...(flaggedCount > flagged.length ? [`- +${flaggedCount - flagged.length} more protected files on ${String(e.data.branch)}`] : []),
          ];
        });
        const host = hostCommits.length ? `## Supervisor on the host\n${hostCommits.join("\n")}\n\n` : "";
        const repoSection = others.length ? `## Repos (from the approved spec)\n${sectionOf(ctx.stores.readDoc(approved.spec!.path), "Repos") ?? "(the spec has no \"## Repos\" section)"}\n\n${others.map((o) => `### ${o.repo} @ ${o.head.slice(0, 7)}\n${o.changed ? `${o.diff}\n- full suite green on ${o.head}\n` : ""}- On approval: ${o.onApproval}`).join("\n\n")}\n\n` : "";
        const approvalLines = others.length ? `${onApproval}\n${others.map((o) => `- ${o.repo}: ${o.onApproval}`).join("\n")}` : onApproval;
        const text = `# Ship package: ${feature} @ ${v.commit.slice(0, 7)}\n\n${a.summary}\n\n## Diff\n${diffStat(lead.worktree, base, v.commit)}\n\n## Evidence\n- full suite green on ${v.commit}\n\n${finalSection}${qaSection}${outsideSection}${aloneSection}## Rulings\n${rulings.join("\n") || "- none"}\n\n## Open hypotheses\n${openH.join("\n") || "- none"}\n\n${host}${repoSection}## On approval\n${approvalLines}\n`;
        await syncHumanMessages(ctx, who); // a message typed while the suite ran is older than the package; nothing else may be awaited before the append
        appendAs(ctx, who, feature, { kind: "ship_package", data: { commit: v.commit, text, plan, ...(heads ? { heads, repos: others.map(({ onApproval: _o, diff: _d, ...rest }) => rest) } : {}) } });
        return `${text}\nShow this to the human, including its "On approval" line. After they approve, call slp_ship with their exact words.`;
      },
    }),
    defineTool({
      name: "slp_ship", description: 'Do what the latest ship package\'s "On approval" line says (push the feature branch, open a PR, or leave the branch in the repo), only after the human approved that package. Called again, it does only what is still missing. With without_pr, after the branch was pushed and the PR could not be opened, it ends the feature without a PR, if the human said so.',
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), quote: z.string(), without_pr: z.boolean().optional().describe("Only after a push whose PR failed, when the human decided to go on without a PR; quote their words") }),
      async run(who, a) {
        await syncHumanMessages(ctx, who); // the approval usually arrives in this very turn
        const feature = requireFeature(who, a.feature);
        const lead = ctx.identities.current("lead", who.project, feature);
        if (!lead?.worktree) throw new ToolError("feature has no Lead worktree");
        const head = headOf(lead.worktree);
        const events = ctx.stores.feature(who.project, feature).all();
        if (deriveFeature(feature, events).halted) throw new ToolError(`${feature} is halted: the human changed the goal`);
        const repo = repoOf(ctx, who.project);
        const remote = ctx.config.ship.remote;
        const branch = lead.branch ?? `feat/${feature}`;
        const pkg = [...events].reverse().find((e) => e.kind === "ship_package");
        // Rev 5.21 (spec §6.9): a package with several repos ships through shipRepos; the one-repo path below is unchanged.
        if (pkg && Array.isArray(pkg.data.repos)) return shipRepos(ctx, who, feature, a, events, pkg, head);
        // Rev 5.14 (H-4): a retry does only what is missing. Each step counts only after the latest package, on its commit.
        const done = (kind: string, key = "commit") => (pkg && pkg.data.commit === head ? [...events].reverse().find((e) => e.kind === kind && e.seq > pkg.seq && e.data[key] === head) : undefined);
        const shipped = done("shipped");
        if (shipped) return `Already shipped ${head.slice(0, 7)}${shipped.data.pr ? `: ${String(shipped.data.pr)}` : ""}; nothing to do.`;
        const decided = [...events].reverse().find((e) => e.kind === "human_decision" && e.data.decides === "approve_ship" && pkg && e.seq > pkg.seq && e.data.target === head);
        // Never more than the human approved: a package from before rev 5.14 has no plan and follows the config now.
        const plan: ShipPlan | null = pkg ? ((pkg.data.plan as ShipPlan | undefined) ?? shipPlan(ctx, repo, branch, () => featureBase(ctx, who.project, feature))) : null;
        // The words are checked again until something went out for this package: after a failed push the human may have taken them back.
        const wentOut = decided !== undefined && plan !== null && (!plan.push || done("pushed") !== undefined);
        let ok: { seq: number; messageId: string } | null = null;
        if (!wentOut) {
          const q = verifyShipApproval(events, humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, commit: head, extraWords: [feature] });
          if (!q.ok) throw new ToolError(`ship refused: ${q.reason}`);
          ok = q;
        }
        // Anything that arrived after the package (a challenge, red evidence, a new plan) still blocks (review Codex 2026-10-22, round 6).
        const blockers = acceptanceBlockers(deriveFeature(feature, events), events, head);
        if (blockers.length) throw new ToolError(`ship refused, not ready any more:\n${blockers.map((b) => `- ${b}`).join("\n")}`);
        if (!plan) throw new ToolError("ship refused: no ship package"); // verifyShipApproval already says so
        // Rev 5.15 (smoke S3): the PR cannot be opened (origin is not on GitHub, say) and the human chose to stop without one. Their words
        // must come after the push; the decision only ends the feature, the branch is already out.
        let withoutPr = false;
        if (a.without_pr) {
          const pushed = done("pushed");
          if (!plan.pr || !pushed) throw new ToolError("without_pr is only for a feature whose branch was pushed and whose PR could not be opened; call slp_ship without it");
          const q = findHumanQuote(humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, after: pushed.ts });
          if (!q.ok) throw new ToolError(`ship without a PR refused: ${q.reason}`);
          if (messageUsed(events, q.messageId, "ship_without_pr", head)) throw new ToolError("ship without a PR refused: that message already backs another decision; ask the human about the PR separately");
          appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "ship_without_pr", target: head, quote: a.quote, messageSeq: q.seq, messageId: q.messageId } });
          withoutPr = true;
        }
        // Before the push: for a feature from before rev 5.11 this fetches and can fail, and then nothing may be pushed yet (final review M4).
        const prBase = plan.pr ? stripRemote(featureBase(ctx, who.project, feature), remote) : null;
        if (ok && !decided) appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "approve_ship", target: head, quote: a.quote, messageSeq: ok.seq, messageId: ok.messageId } });
        if (plan.push && !done("pushed")) {
          pushNoHooks(repo, remote, branch);
          appendPlugin(ctx, who.project, feature, { kind: "pushed", data: { commit: head, branch, remote } });
        }
        let pr: string | null = null;
        // Without a PR, the shipped event keeps why the PR failed (live check 2026-11-24: the gh error was in no event).
        const lastPrError = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "pr_failed" && e.data.commit === head)?.data.error;
        let prError: string | null = withoutPr && typeof lastPrError === "string" ? lastPrError : null;
        if (plan.pr && !withoutPr) {
          const title = String(events.find((e) => e.kind === "brief")?.data.title ?? feature);
          // A retry after a crash between "gh pr create" and the shipped event finds the PR instead of failing on it (review Codex 2026-10-22).
          const existing = spawnSync("gh", ["pr", "view", branch, "--json", "url,state", "--jq", 'select(.state == "OPEN") | .url'], { cwd: repo, encoding: "utf8", timeout: 120_000 });
          if (existing.status === 0 && existing.stdout.trim()) pr = existing.stdout.trim();
          else {
            const r = spawnSync("gh", ["pr", "create", "--head", branch, "--base", prBase!, "--title", title, "--body", String(pkg!.data.text)], { cwd: repo, encoding: "utf8", timeout: 120_000 });
            // A missing or hung gh has no exit status and no stderr: say why instead of throwing a TypeError.
            if (r.status !== 0) {
              prError = (r.stderr ?? "").trim() || r.error?.message || `exit ${r.status}`;
              if (ctx.config.ship.openPr !== "auto") {
                appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "pr_failed", commit: head, branch, error: prError, summary: `gh pr create failed for ${branch}: ${prError}` } });
                throw new ToolError(`pushed ${branch}, but gh pr create failed: ${prError}. Fix gh and call slp_ship again: it opens the PR only, it does not push again. If the PR cannot be opened here (the remote is not on GitHub) and the human decides to go on without one, call slp_ship with without_pr: true and their words.`);
              }
            } else pr = r.stdout.trim();
          }
        }
        appendPlugin(ctx, who.project, feature, { kind: "shipped", data: { commit: head, pr, pushed: plan.push, ...(prError ? { prError } : {}), ...(withoutPr ? { withoutPr: true } : {}) } });
        releaseContracts(ctx, who.project, feature);
        const merger = plan.push ? "the human merges" : "the Supervisor merges";
        const where = pr ? ` (${pr})` : plan.push ? "" : ` locally: ${branch} stays in the repo, not pushed`;
        for (const other of ctx.stores.features(who.project).filter((f) => f !== feature)) {
          if (!ctx.identities.current("lead", who.project, other)) continue;
          notify(ctx, leadAddress(who.project, other), `Feature ${feature} shipped${where}. After ${merger} it, call slp_merge_main and re-run acceptance.`);
          if (ctx.identities.current("supervisor", who.project, other)) notify(ctx, supervisorAddress(who.project, other), `Feature ${feature} shipped${where}; your Lead will merge main after ${merger} it.`);
        }
        // Rev 5.21: Leads of other projects' features that joined this repo are told too (spec §6.9 "Sau ship").
        notifyAfterShip(ctx, who.project, feature, [who.project], true);
        if (pr) return `Shipped: ${pr}. The human merges.`;
        if (withoutPr) return `Shipped without a PR, as the human decided: ${branch} @ ${head.slice(0, 7)} is on ${remote}. The human merges it.`;
        if (prError) return `Pushed ${branch} @ ${head.slice(0, 7)} to ${remote}, but gh pr create failed: ${prError}. Shipped without a PR (ship.openPr is "auto"): tell the human to open the PR by hand.`;
        if (!plan.push) return `Shipped locally: ${branch} @ ${head.slice(0, 7)} stays in the repo (no remote "${remote}"); nothing was pushed. After the human approved this ship, the Supervisor merges it into the base itself as a host chore.`;
        return `Pushed ${branch} @ ${head.slice(0, 7)}.`;
      },
    }),
    defineTool({
      name: "slp_checkpoint", description: "Hand your role to a fresh agent: write what is in progress, what waits on the human, and promises made.",
      roles: ["supervisor", "lead"],
      input: z.object({ summary: z.string().min(1), pending_human: z.array(z.string()).default([]), promises: z.array(z.string()).default([]) }),
      async run(who, a) {
        if (who.role === "lead" && !who.workspaceId) throw new ToolError("no workspace recorded for this Lead; cannot rotate in place"); // before anything is written
        const feature = requireFeature(who, undefined);
        const body = `# Checkpoint (${who.role} · ${feature})\n\n## In progress\n${a.summary}\n\n## Waiting on the human\n${a.pending_human.map((x) => `- ${x}`).join("\n") || "- none"}\n\n## Promises made to the human\n${a.promises.map((x) => `- ${x}`).join("\n") || "- none"}\n`;
        const file = join(ctx.stores.featureDir(who.project, feature), `checkpoint-${who.role}.md`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body, { mode: 0o600 });
        appendAs(ctx, who, feature, { kind: "checkpoint", data: { path: file } });
        const digest = refreshDigest(ctx, who.project, feature, who.role === "lead" ? "lead" : undefined);
        // A survey Lead that rotates before its survey hands on the survey kickoff too (review 2 F1).
        const st = stateOf(ctx, who.project, feature);
        const again = who.role === "lead" && st.leadKickoff === "survey" && surveyPending(st, ctx.config.flags.survey) && st.brief?.request && st.brief.goal ? `${surveyKickoff(feature, st.brief.request, st.brief.goal)}\n\n` : "";
        // A Supervisor goes back into its predecessor's workspace when one is recorded, so its tab stays where the human was (read-vi-images 2026-12-12).
        const placement: Placement = who.workspaceId ? { kind: "workspace", workspaceId: who.workspaceId } : { kind: "dir", cwd: repoOf(ctx, who.project) };
        // The old Supervisor is archived inside this call, before it can answer the human, who then saw no summary and asked the new one to hand over again.
        const tellHuman = who.role === "supervisor" ? "Your first message to the human, in their language: say you replaced the previous Supervisor of this feature, that its tab is archived and that no other Supervisor is needed; then the checkpoint below in a few lines, with each question still waiting on the human and its options.\n\n" : "";
        // A Lead's parent is the feature's current Supervisor: its recorded parent may have been rotated away ("Caller agent … not found", grasp long-content 2026-12-15).
        const parent = who.role === "lead" ? (ctx.identities.current("supervisor", who.project, feature)?.agentId ?? who.parentAgentId) : who.parentAgentId;
        const { agentId } = await createAgent(ctx, who.role, { project: who.project, feature, task: null, placement, parent, title: who.role === "lead" ? `[Lead] ${feature}` : `[Supervisor] ${feature}`, prompt: `[SLP] You take over the ${who.role} role for feature ${feature} from a previous agent.\n\n${tellHuman}${again}${body}\n\n## Current state\n${digest}` });
        ctx.identities.retire(who.tokenHash);
        if (who.agentId) await ctx.paseo().agents.ref(who.agentId).archive().catch(() => undefined);
        return `Started replacement agent ${agentId}. End your turn now.`;
      },
    }),
  ];
}
