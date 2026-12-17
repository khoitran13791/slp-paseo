import { existsSync } from "node:fs";
import { appendAs, appendPlugin, leadAddress, notify, refreshDigest, type Ctx } from "./context";
import { commitExclusions, runSetup, verifyMerge } from "./evidence";
import { changedFiles, commitAll, commitTrailer, git, headOf, isAncestor, mergeNoHooks, startMerge } from "./git";
import type { Identity } from "./identity";
import { afterAccepted } from "./autopilot";
import { isRunning } from "./parallel";
import { taskRepo } from "./repos";
import { deriveFeature, taskDef, type FeatureState, type TaskState } from "./store/derive";
import type { SlpEvent } from "./store/events";
import { pipelineDeps, retireTaskAgents } from "./tools/work";

const locks = new Map<string, Promise<unknown>>();
const running = new Set<string>();
const key = (project: string, feature: string) => `${project}/${feature}`;

/** Rev 5.27: one merge into a feature branch at a time: the fast path of slp_accept and every queue step. */
export function withFeatureLock<T>(project: string, feature: string, fn: () => Promise<T>): Promise<T> {
  const k = key(project, feature);
  const next = (locks.get(k) ?? Promise.resolve()).catch(() => undefined).then(fn);
  locks.set(k, next.catch(() => undefined));
  return next;
}
export const queueRunning = (project: string, feature: string): boolean => running.has(key(project, feature));

/** The worktree a task merges into: the Lead's feat/<slug>, or its worktree in the task's extra repo (rev 5.21). */
export function targetOf(ctx: Ctx, project: string, feature: string, st: FeatureState, task: TaskState): string | null {
  if (task.repo && task.repo !== project) return st.repos.get(task.repo)?.worktree ?? null;
  return (ctx.identities.current("lead", project, feature) ?? ctx.identities.last("lead", project, feature))?.worktree ?? null;
}

export function needsMergeCheck(target: string, task: TaskState): boolean {
  return task.mergePending || !isAncestor(target, headOf(target), task.lastCommit!);
}

export function siblingsMergedSince(target: string, project: string, events: readonly SlpEvent[], st: FeatureState, task: TaskState): Array<{ id: string; title: string; verify: string; files: string[]; hash: string }> {
  const out: Array<{ id: string; title: string; verify: string; files: string[]; hash: string }> = [];
  for (const e of events) {
    if (e.kind !== "merge" || e.data.task === task.id || typeof e.data.hash !== "string") continue;
    if (task.base && isAncestor(target, e.data.hash, task.base)) continue;
    const t = st.tasks.get(String(e.data.task));
    if (!t || taskRepo(t, project) !== taskRepo(task, project)) continue;
    const files = git(target, ["diff", "--name-only", "--no-renames", `${e.data.hash}^1`, e.data.hash], true).stdout.split("\n").filter(Boolean);
    out.push({ id: t.id, title: t.title, verify: t.verify, files, hash: e.data.hash });
  }
  return out;
}

export const checkCommands = (task: TaskState, siblings: ReadonlyArray<{ verify: string }>): string[] => [...new Set([task.verify, ...siblings.map((s) => s.verify)])];

const siblingLines = (siblings: ReadonlyArray<{ id: string; title: string; files: string[] }>) =>
  siblings.map((s) => `- ${s.id} ${s.title}: ${s.files.slice(0, 10).join(", ")}${s.files.length > 10 ? ", …" : ""}`).join("\n");

/** Rev 5.27: the one place a task lands on its feature branch. The caller holds the feature lock. */
export async function mergeAccepted(ctx: Ctx, project: string, feature: string, task: TaskState, target: string, by: Identity | null): Promise<{ ok: true; hash: string } | { ok: false; conflicts: string[] }> {
  const merged = mergeNoHooks(target, task.lastCommit!, `Merge ${task.id}: ${task.title}`);
  if (!merged.ok) return merged;
  const st = deriveFeature(feature, ctx.stores.feature(project, feature).all());
  const branch = git(target, ["branch", "--show-current"]).stdout.trim();
  appendPlugin(ctx, project, feature, { kind: "merge", data: { task: task.id, source: task.branch, commit: task.lastCommit, target: branch, hash: merged.hash, ...(task.repo && task.repo !== project ? { repo: task.repo } : {}) } });
  const release = { kind: "release" as const, data: { task: task.id, outcome: "accepted", commit: task.lastCommit, def: taskDef(task) } };
  if (by) appendAs(ctx, by, feature, release); else appendPlugin(ctx, project, feature, release);
  await retireTaskAgents(ctx, project, feature, task.id);
  const files = git(target, ["diff", "--name-only", "--no-renames", `${merged.hash}^1`, merged.hash], true).stdout.split("\n").filter(Boolean);
  for (const t of st.tasks.values()) {
    // A queued task's Peer is idle and must not be woken: a report from it would change the commit under its check (final review C1).
    if (t.id === task.id || !isRunning(t) || t.queued || taskRepo(t, project) !== taskRepo(task, project)) continue;
    notify(ctx, { role: "peer-impl", project, feature, task: t.id }, `${task.id} merged into ${branch}: ${task.title}; files: ${files.slice(0, 15).join(", ")}${files.length > 15 ? ", …" : ""}. Your branch does not have it yet; the plugin merges it in when your task is accepted. If your work uses the same code, read it on ${branch} (git show ${merged.hash.slice(0, 7)}:<path>) and keep to its interfaces.`);
  }
  refreshDigest(ctx, project, feature);
  return merged;
}

/** Rev 5.27 (spec Part 3): process queued tasks in queue order, one at a time, under the feature lock. */
export function runMergeQueue(ctx: Ctx, project: string, feature: string): Promise<void> {
  return withFeatureLock(project, feature, async () => {
    running.add(key(project, feature));
    const redos = new Map<string, number>();
    try {
      for (;;) {
        const events = ctx.stores.feature(project, feature).all();
        const st = deriveFeature(feature, events);
        if (st.halted) return;
        const order = events.filter((e) => e.kind === "merge_queued").map((e) => String(e.data.task));
        const next = [...new Set(order)].map((id) => st.tasks.get(id)).find((t) => t?.queued);
        if (!next) return;
        try {
          await step(ctx, project, feature, st, events, next, redos);
        } catch (error) {
          // A step that throws must leave the queue, or the tick would retry it forever. `lost` clears `queued`.
          ctx.log(`merge queue step for ${next.id} failed`, error);
          // The merge and its release were recorded before the throw: the task is accepted, nothing to accept again.
          if (deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(next.id)?.status === "accepted") continue;
          appendPlugin(ctx, project, feature, { kind: "merge_check", data: { task: next.id, outcome: "lost", featHead: null, error: String(error) } });
          notify(ctx, leadAddress(project, feature), `${next.id} left the merge queue: ${String(error)}; ${landAgain(ctx, project, feature, next.id)} after fixing the cause.`);
        }
      }
    } finally { running.delete(key(project, feature)); }
  });
}

/**
 * What the Lead does to land a task that left the queue (final review I5): accept it again; or, once the queue's merge commit is its
 * latest commit (evidence and review reset), first have the Peer report so the plugin verifies that commit, then a review.
 */
function landAgain(ctx: Ctx, project: string, feature: string, id: string): string {
  const t = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(id);
  if (!t?.lastCommit || ((t.evidenceOk || !ctx.config.flags.evidenceCheck) && t.reviewOk)) return "accept it again";
  return `tell its Peer (slp_send {to: "${id}"}) to slp_report again with no changes (spawn a takeover Peer for ${id} if it is gone) so the plugin verifies ${t.lastCommit.slice(0, 7)}, have that commit reviewed, and accept it again`;
}

const MAX_REDOS = 3;
const MOVED = "the feature branch kept moving during the check";

async function step(ctx: Ctx, project: string, feature: string, st: FeatureState, events: readonly SlpEvent[], t: TaskState, redos: Map<string, number>): Promise<void> {
  const target = targetOf(ctx, project, feature, st, t);
  const lead = leadAddress(project, feature);
  const peer = { role: "peer-impl" as const, project, feature, task: t.id };
  const liveLead = ctx.identities.current("lead", project, feature);
  const check = (data: Record<string, unknown>) => appendPlugin(ctx, project, feature, { kind: "merge_check", data: { task: t.id, ...data } });
  if (!target || !t.worktree || !existsSync(t.worktree) || !t.lastCommit) {
    check({ outcome: "lost", featHead: null });
    notify(ctx, lead, `${t.id} left the merge queue: its worktree is gone. slp_release it and start it again.`);
    return;
  }
  const featHead = headOf(target);
  const branch = git(target, ["branch", "--show-current"]).stdout.trim();
  const siblings = siblingsMergedSince(target, project, events, st, t);
  // Asked when the message is sent: a Peer can die during the minutes the checks take.
  const takeover = () => (t.agentId && ctx.identities.byAgent(t.agentId) ? "" : ` Its Peer is gone: spawn a takeover Peer for ${t.id} (slp_spawn peer-impl); it gets this message.`);
  let commit = t.lastCommit;
  // A merge commit the plugin made before a restart and never recorded (final review I5.1): record it and reuse it.
  const head = headOf(t.worktree);
  if (head !== commit && isAncestor(t.worktree, commit, head) && commitTrailer(t.worktree, head, "SLP-Task") === t.id && commitTrailer(t.worktree, head, "SLP-Merge")) {
    commit = head;
    appendPlugin(ctx, project, feature, { kind: "commit", data: { task: t.id, hash: commit, base: t.base, scope: "merge", featHead: commitTrailer(t.worktree, head, "SLP-Merge"), files: [] } });
  }
  const behind = !isAncestor(t.worktree, featHead, commit);
  // A merge the plugin started before a restart and never committed (no conflict was recorded, or the task would not be queued).
  if (behind && git(t.worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], true).code === 0) git(t.worktree, ["merge", "--abort"], true);
  // Work left in the worktree after the accept was never reviewed: the merge commit below would sweep it in (re-review R-a). Checked on the
  // task's first step of this run only: a redo after the feature branch moved follows a check, whose untracked build files are not new work.
  if (!redos.has(t.id)) {
    const files = changedFiles(t.worktree);
    const ex = commitExclusions(t.worktree, files);
    if (files.some((f) => !ex.excludedSensitive.includes(f) && !ex.excludedProtected.includes(f))) {
      check({ outcome: "stopped", featHead, commit });
      notify(ctx, lead, `${t.id}'s worktree changed after it was accepted; have the Peer slp_report, then review and accept it again.`);
      return;
    }
  }
  if (behind) {
    const conflicts = startMerge(t.worktree, featHead);
    if (conflicts.length) {
      check({ outcome: "conflict", featHead, files: conflicts });
      notify(ctx, peer, `To land ${t.id}, the plugin merged ${branch} (${featHead.slice(0, 7)}) into your worktree. It conflicts in: ${conflicts.join(", ")}.\nMerged since you started:\n${siblingLines(siblings)}\nResolve the conflict markers keeping both sides' intent, run your verify, then slp_report. Do not run git: the plugin commits the merge.`);
      notify(ctx, lead, `${t.id} conflicts with ${branch} in ${conflicts.join(", ")}; it went back to its Peer. Accept it again after its report and review.${takeover()}`);
      return;
    }
    // The same files the report path never commits (an untracked .env passes slp_accept's gate and must not land on the feature branch).
    const ex = commitExclusions(t.worktree, changedFiles(t.worktree));
    commit = commitAll(t.worktree, { message: `${t.id}: merge ${branch}`, trailers: { "SLP-Task": t.id, "SLP-Merge": featHead }, exclude: [...ex.excludedSensitive, ...ex.excludedProtected] });
    appendPlugin(ctx, project, feature, { kind: "commit", data: { task: t.id, hash: commit, base: t.base, scope: "merge", featHead, files: [] } });
  }
  const deps = pipelineDeps(ctx, project, feature, t.slot);
  const setup = t.repo && t.repo !== project ? st.repoVerify.get(t.repo)?.setup ?? null : st.approvedSetup;
  const problem = setup ? await runSetup(deps, feature, t.worktree, setup, { scope: "merge_check", task: t.id }) : null;
  const result = problem ? { ok: false as const, command: setup!, tail: problem, reason: "setup failed" } : await verifyMerge(deps, feature, t.worktree, t.id, commit, checkCommands(t, siblings));
  // Halted, released or otherwise taken out of the queue while the checks ran: record it, merge nothing, tell nobody.
  const after = deriveFeature(feature, ctx.stores.feature(project, feature).all());
  const still = after.tasks.get(t.id);
  if (after.halted || !still || !still.queued || still.status !== "reported") { check({ outcome: "stopped", featHead, commit }); return; }
  // A result applies only to the commit that was checked (final review C1).
  if (still.lastCommit !== commit) {
    check({ outcome: "stopped", featHead, commit });
    notify(ctx, lead, `${t.id} changed while its merge check ran; review its new commit and accept it again.`);
    return;
  }
  if (!result.ok) {
    check({ outcome: "red", featHead, commit, command: result.command, tail: result.tail });
    notify(ctx, peer, `After merging ${branch} into your worktree (committed as ${commit.slice(0, 7)}), \`${result.command}\` failed (${result.reason}):\n${result.tail}\nMerged since you started:\n${siblingLines(siblings)}\nFix it in your worktree, run your verify, then slp_report.`);
    notify(ctx, lead, `${t.id}: after merging ${branch}, \`${result.command}\` failed (${result.reason}); it went back to its Peer.${takeover()}`);
    return;
  }
  // The feature branch moved anyway (git run by hand): record nothing; the loop picks the task again and merges the new head into it (final review I2).
  if (headOf(target) !== featHead) {
    const n = (redos.get(t.id) ?? 0) + 1;
    redos.set(t.id, n);
    if (n <= MAX_REDOS) return;
    check({ outcome: "lost", featHead, error: MOVED });
    notify(ctx, lead, `${t.id} left the merge queue: ${MOVED}; ${landAgain(ctx, project, feature, t.id)}.`);
    return;
  }
  check({ outcome: "green", featHead, commit });
  const fresh = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(t.id)!;
  const merged = await mergeAccepted(ctx, project, feature, fresh, target, liveLead);
  if (!merged.ok) { // cannot happen under the lock: the commit contains the head; recorded, never silent
    check({ outcome: "conflict", featHead, files: merged.conflicts });
    notify(ctx, lead, `${t.id} passed its merge check but did not merge into ${branch} (${merged.conflicts.join(", ")}); tell the human, this is a plugin bug.`);
    return;
  }
  // Rev 5.35 (Part 1): a task the plugin accepted lands without waking the Lead; it hears what to start next instead.
  const evs = ctx.stores.feature(project, feature).all();
  // The plugin records auto_accept after acceptTask queued the task, so it follows this round's merge_queued; a later accept by the Lead queues again.
  const queuedAt = [...evs].reverse().find((e) => e.kind === "merge_queued" && e.data.task === t.id)?.seq ?? 0;
  if (ctx.config.flags.leadAutopilot && evs.some((e) => e.kind === "ops" && e.data.type === "auto_accept" && e.data.task === t.id && e.seq > queuedAt)) { await afterAccepted(ctx, project, feature); return; }
  notify(ctx, lead, `${t.id} merged into ${branch} (${merged.hash.slice(0, 7)}) after its verify and ${siblings.length} sibling verify${siblings.length === 1 ? "" : "s"} passed on the merged code.`);
}
