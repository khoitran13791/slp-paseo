import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SlpConfig } from "./config";
import { changedFiles, commitAll, filesOutside, git, headOf, hookFile, hooksDir, isProtectedPath, isSensitivePath, nestedRepos, NoChangesError, trackedChanges, unsafeGitDrivers } from "./git";
import type { RunFn, SandboxResult } from "./sandbox";
import { defCovers, evidencePassed, fullSuiteCommand, taskDef, type TaskState } from "./store/derive";
import type { EventStore, SlpEvent } from "./store/events";

export interface PipelineDeps { store: EventStore; config: SlpConfig; run: RunFn; now(): Date }
export interface CommitFlags { outsideTouchSet: string[]; excludedSensitive: string[]; excludedProtected: string[] }
export type ReportOutcome =
  | { outcome: "committed"; commit: string; evidenceOk: boolean | null; flags: CommitFlags; runnerError?: string; recovered?: true }
  | { outcome: "rejected"; reason: string }
  | { outcome: "blocked" };

const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** Why a verify run is red, in words (rev 5.14, M-18): the stop reason is in the evidence, and the Peer and the Lead must see it. */
export function verifyFailReason(d: Record<string, unknown>, timeoutSeconds: number): string {
  const parts: string[] = [];
  if (d.timedOut === true) parts.push(`timed out after ${timeoutSeconds} s`);
  else if (d.exitCode !== 0) parts.push(`exit ${String(d.exitCode ?? "unknown")}`);
  if (Array.isArray(d.dirty) && d.dirty.length) parts.push(`verify changed tracked files: ${d.dirty.join(", ")}`);
  return parts.join("; ") || "evidence from another task definition";
}

/** Latest task evidence for `commit` under this task definition; null when there is none for it yet. */
function evidenceOkFor(store: EventStore, commit: string, task: TaskState): boolean | null {
  const def = taskDef(task);
  // Rev 5.35 (Part 2): evidence from before a ruling widened the touch set still counts.
  const ev = [...store.all()].reverse().find((e) => e.kind === "evidence" && e.data.scope === "task" && e.data.commit === commit && (e.data.def === undefined || defCovers(e.data.def as ReturnType<typeof taskDef>, def)));
  return ev ? evidencePassed(ev.data) : null;
}

/**
 * Probes the runner first, so a broken runner is reported as infrastructure, never as a failing test.
 * Afterwards `dirty` lists tracked files the run changed (and "HEAD moved"): such a run proves nothing about the commit (review Codex 2026-10-22).
 * In the Lead worktree, which no agent may write, tracked files are put back so later merges and verifies start clean.
 */
async function runEvidence(deps: PipelineDeps, feature: string | null, worktree: string, command: string, data: Record<string, unknown>): Promise<(SandboxResult & { dirty: string[] }) | { runnerError: string }> {
  // Every git call below (and the callers' before it) would run clean/smudge filters, merge drivers or textconv that a Peer may have configured.
  const drivers = unsafeGitDrivers(worktree);
  if (drivers.length) {
    const runnerError = `the repo's git config runs commands on add/status (${drivers.join("; ")}); the plugin will not run git here until a human removes them`;
    deps.store.append({ feature, kind: "ops", by_role: "plugin", by_agent: null, data: { ...data, type: "unsafe_git_config", error: runnerError, summary: runnerError.slice(0, 200) } }, deps.now());
    return { runnerError };
  }
  const probe = await deps.run(deps.config.sandbox.runner, worktree, "true", 60);
  if (probe.exitCode !== 0) {
    const runnerError = `sandbox runner failed (exit ${probe.exitCode}): ${probe.stderrTail.trim().slice(-300)}`;
    deps.store.append({ feature, kind: "ops", by_role: "plugin", by_agent: null, data: { ...data, type: "runner_failed", error: runnerError, summary: `sandbox runner broken: ${runnerError.slice(0, 160)}` } }, deps.now());
    return { runnerError };
  }
  // The commit the evidence names must be the one under test, before and after: a merge during the runner probe would otherwise be tested under the old name (review Codex 2026-10-22, round 2).
  const expected = typeof data.commit === "string" ? data.commit : headOf(worktree);
  const before = headOf(worktree);
  const r = await deps.run(deps.config.sandbox.runner, worktree, command, deps.config.limits.verifyTimeoutSeconds);
  const after = headOf(worktree);
  const dirty = [...trackedChanges(worktree), ...(before !== expected || after !== expected ? [`HEAD is ${(before !== expected ? before : after).slice(0, 7)}, not ${expected.slice(0, 7)}`] : [])];
  if (dirty.length && data.scope === "feature") git(worktree, ["checkout", "--", "."], true);
  deps.store.append({ feature, kind: "evidence", by_role: "plugin", by_agent: null, data: { ...data, command, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, stdoutTail: r.stdoutTail, stderrTail: r.stderrTail, dirty } }, deps.now());
  return { ...r, dirty };
}

async function verifyTask(deps: PipelineDeps, feature: string | null, worktree: string, task: TaskState, hash: string, flags: CommitFlags, recovered: boolean): Promise<ReportOutcome> {
  const base = { outcome: "committed" as const, commit: hash, flags, ...(recovered ? { recovered: true as const } : {}) };
  if (!deps.config.flags.evidenceCheck) return { ...base, evidenceOk: null };
  const hook = hookFile(worktree, "pre-commit");
  const command = hook ? `${shQuote(hook)} && ${task.verify}` : task.verify;
  const r = await runEvidence(deps, feature, worktree, command, { scope: "task", task: task.id, commit: hash, def: taskDef(task) });
  if ("runnerError" in r) return { ...base, evidenceOk: null, runnerError: r.runnerError };
  return { ...base, evidenceOk: r.exitCode === 0 && !r.timedOut && r.dirty.length === 0 };
}

/** A report the Peer cannot fix by editing files: its own git moved the branch. Only the Lead can recover (rev 5.17, final review). */
export class OwnCommitsError extends Error {
  override name = "OwnCommitsError";
}
const ASK_LEAD = "The Peer must not run git to fix this; the Lead is told. The Lead runs slp_release, then slp_spawn for a new Peer (slp_spawn refuses while this Peer is alive).";

/** The files the plugin never commits: sensitive paths, and protected hook-dir files or nested repos. Shared by the report path and the merge queue. */
export function commitExclusions(worktree: string, files: readonly string[]): { excludedSensitive: string[]; excludedProtected: string[] } {
  const hookDir = hooksDir(worktree);
  const nested = new Set(nestedRepos(worktree));
  return {
    excludedSensitive: files.filter(isSensitivePath),
    excludedProtected: files.filter((f) => !isSensitivePath(f) && (isProtectedPath(f, hookDir) || nested.has(f.replace(/\/$/, "")))),
  };
}

export async function processReport(deps: PipelineDeps, task: TaskState, report: SlpEvent): Promise<ReportOutcome> {
  const worktree = task.worktree;
  const prior = deps.store.all().find((e) => e.data.reportSeq === report.seq && (e.kind === "commit" || (e.kind === "ops" && ["report_rejected", "report_blocked", "report_unchanged"].includes(String(e.data.type)))));
  if (prior?.kind === "commit" || prior?.data.type === "report_unchanged") {
    const hash = String(prior.data.hash);
    const flags = prior.data.flags as CommitFlags;
    const ok = evidenceOkFor(deps.store, hash, task);
    if (ok === null && deps.config.flags.evidenceCheck && worktree) return verifyTask(deps, report.feature, worktree, task, hash, flags, prior.data.recovered === true);
    return { outcome: "committed", commit: hash, evidenceOk: ok, flags, ...(prior.data.recovered === true ? { recovered: true as const } : {}) };
  }
  if (prior?.data.type === "report_blocked") return { outcome: "blocked" };
  if (prior) return { outcome: "rejected", reason: String(prior.data.reason) };

  const reject = (reason: string): ReportOutcome => {
    deps.store.append({ feature: report.feature, kind: "ops", by_role: "plugin", by_agent: null, data: { type: "report_rejected", task: task.id, reportSeq: report.seq, reason, summary: `${task.id}: ${reason}` } }, deps.now());
    return { outcome: "rejected", reason };
  };
  if (!worktree) return reject("task has no worktree");
  const drivers = unsafeGitDrivers(worktree); // `git status` would already run them
  if (drivers.length) return reject(`the repo's git config runs commands on add/status (${drivers.join("; ")}); the plugin will not commit until a human removes them`);
  const files = changedFiles(worktree);
  // Rev 5.27: the plugin left a merge of the feature branch for the Peer to resolve; what it brings in is not the Peer's work.
  const merging = git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], true).code === 0;
  if (merging) {
    // Final review I3: a conflicted file that still has a marker line is not resolved; committing would land the markers.
    const unmerged = git(worktree, ["diff", "--name-only", "--diff-filter=U", "--ignore-submodules=all"], true).stdout.split("\n").filter(Boolean);
    // Only <<<<<<< and >>>>>>> lines: a bare ======= is also a setext heading (re-review R-b). A conflicted submodule is a directory, not a file.
    const isFile = (f: string) => { try { return statSync(join(worktree, f)).isFile(); } catch { return false; } };
    const marked = unmerged.filter((f) => isFile(f) && /^(<<<<<<<|>>>>>>>)( |$)/m.test(readFileSync(join(worktree, f), "utf8")));
    if (marked.length) return reject(`conflict markers remain in: ${marked.join(", ")}; resolve them, then slp_report`);
  }
  const hookDir = hooksDir(worktree);
  const nested = new Set(nestedRepos(worktree)); const isNested = (f: string) => nested.has(f.replace(/\/$/, ""));
  const { excludedSensitive, excludedProtected } = commitExclusions(worktree, files);
  const kept = files.filter((f) => !isSensitivePath(f) && !isProtectedPath(f, hookDir) && !isNested(f));
  // Rev 5.17 (spec §7.1): nothing stops a Peer from committing. Its own commits since the task's last recorded commit are its work, and
  // they pass the same filter and file limit as the plugin's commits; a hit fails the step (report_failed, the Lead is told), never silently.
  // This also covers a commit the plugin made but never recorded (a crash between commit and append): an SLP-Task trailer proves nothing.
  const tip = task.lastCommit ?? task.base;
  const head = headOf(worktree);
  // HEAD behind the tip (a `git reset`): the recorded work is gone from the branch, and the tree there is no new work (final review 2026-12-01).
  // An amend or a rebase (HEAD neither ahead nor behind) is taken as the Peer's own commits below.
  if (tip !== null && head !== tip && git(worktree, ["merge-base", "--is-ancestor", head, tip], true).code === 0) {
    throw new OwnCommitsError(`HEAD moved back from ${tip.slice(0, 7)} to ${head.slice(0, 7)} (a reset); ${task.lastCommit ? "the task's recorded work is not on the branch" : "the branch lost commits the task started from"}. ${ASK_LEAD}`);
  }
  const unrecorded = tip !== null && head !== tip && !deps.store.all().some((e) => e.kind === "commit" && e.data.hash === head);
  const names = (args: string[]) => git(worktree, [...args, "-z", "--no-renames", `${tip}..${head}`]).stdout.split("\0").filter(Boolean);
  // The recorded file list: everything the branch now changes, a merge's upstream files included.
  const own = unrecorded ? names(["diff", "--name-only"]) : [];
  // What the Peer's commits touched themselves: first-parent history, and of a merge only what it changed against both parents (its
  // conflict resolutions), not the files it brought from the base branch. Every commit counts, so a secret committed and deleted again is caught.
  const ownTouched = unrecorded ? [...new Set(names(["log", "--first-parent", "--cc", "--name-only", "--format="]))] : [];
  const ownBad = ownTouched.filter((f) => isSensitivePath(f) || isProtectedPath(f, hookDir) || isNested(f)).sort();
  const range = () => `${tip!.slice(0, 7)}..${head.slice(0, 7)}`;
  if (ownBad.length) {
    throw new OwnCommitsError(`the Peer's own commits (${range()}) include files the plugin never commits: ${ownBad.slice(0, 20).join(", ")}${ownBad.length > 20 ? ` and ${ownBad.length - 20} more` : ""}. ${ASK_LEAD}`);
  }
  if (ownTouched.length > deps.config.limits.maxCommitFiles) {
    throw new OwnCommitsError(`the Peer's own commits (${range()}) change ${ownTouched.length} files (limit ${deps.config.limits.maxCommitFiles}); check .gitignore. ${ASK_LEAD}`);
  }

  let hash: string;
  let committed: string[];
  let recovered = false;
  if (kept.length === 0 && own.length) {
    hash = head; recovered = true;
    committed = own;
  } else if (kept.length === 0) {
    if (report.data.status === "blocked") {
      deps.store.append({ feature: report.feature, kind: "ops", by_role: "plugin", by_agent: null, data: { type: "report_blocked", task: task.id, reportSeq: report.seq, summary: `${task.id}: blocked, no changes` } }, deps.now());
      return { outcome: "blocked" };
    }
    if (task.lastCommit && headOf(worktree) === task.lastCommit) {
      // Nothing new on top of the recorded commit (a Peer that took over, or one answering without edits): keep that commit,
      // and verify it again only if its evidence ran under another task definition (review Codex 2026-10-22, round 2).
      const flags: CommitFlags = { outsideTouchSet: [], excludedSensitive, excludedProtected };
      deps.store.append({ feature: report.feature, kind: "ops", by_role: "plugin", by_agent: null, data: { type: "report_unchanged", task: task.id, reportSeq: report.seq, hash: task.lastCommit, flags, summary: `${task.id}: no new changes on ${task.lastCommit.slice(0, 7)}` } }, deps.now());
      const ok = evidenceOkFor(deps.store, task.lastCommit, task);
      if (ok === null && deps.config.flags.evidenceCheck) return verifyTask(deps, report.feature, worktree, task, task.lastCommit, flags, false);
      return { outcome: "committed", commit: task.lastCommit, evidenceOk: ok, flags };
    }
    const excluded = [...excludedSensitive, ...excludedProtected];
    return reject(excluded.length ? `only sensitive or protected files changed: ${excluded.join(", ")}` : "no changes in worktree");
  } else {
    if (!merging && kept.length > deps.config.limits.maxCommitFiles) return reject(`${kept.length} files changed (limit ${deps.config.limits.maxCommitFiles}); check .gitignore`);
    try {
      hash = commitAll(worktree, { message: `${task.id}: ${String(report.data.message ?? "update")}`, trailers: { "SLP-Task": task.id, "SLP-Agent": String(report.by_agent) }, exclude: [...excludedSensitive, ...excludedProtected] });
    } catch (error) {
      if (error instanceof NoChangesError) return reject("no changes in worktree");
      throw error;
    }
    // A merge records only the files its commit changes against both parents: the Peer's resolutions, not the files merged in clean.
    committed = merging
      ? [...new Set(git(worktree, ["log", "-1", "--cc", "--name-only", "--format=", hash]).stdout.split("\n").filter(Boolean))]
      : [...new Set([...own, ...kept])];
  }
  const flags: CommitFlags = { outsideTouchSet: deps.config.flags.touchSetGuard ? filesOutside(committed, task.touchSet) : [], excludedSensitive, excludedProtected };
  deps.store.append({ feature: report.feature, kind: "commit", by_role: "plugin", by_agent: null, data: { task: task.id, hash, base: task.base, files: [...committed].sort(), flags, reportSeq: report.seq, ...(recovered ? { recovered: true } : {}), ...(merging ? { merge: true } : {}) } }, deps.now());
  return verifyTask(deps, report.feature, worktree, task, hash, flags, recovered);
}

export async function processChallengeEvidence(deps: PipelineDeps, task: TaskState, challenge: SlpEvent): Promise<{ commit: string | null; exitCode: number | null; runnerError?: string } | null> {
  if (deps.store.all().some((e) => e.data.challengeSeq === challenge.seq)) return null;
  const worktree = task.worktree;
  if (!worktree) return null;
  const drivers = unsafeGitDrivers(worktree);
  if (drivers.length) {
    deps.store.append({ feature: challenge.feature, kind: "ops", by_role: "plugin", by_agent: null, data: { type: "challenge_evidence", challenge: challenge.id, challengeSeq: challenge.seq, summary: `${challenge.id}: the repo's git config runs commands on add/status (${drivers.join("; ")}); no evidence until a human removes them` } }, deps.now());
    return { commit: null, exitCode: null };
  }
  let commit: string | null = null;
  const hookDir = hooksDir(worktree);
  const nested = new Set(nestedRepos(worktree)); const isNested = (f: string) => nested.has(f.replace(/\/$/, ""));
  const files = changedFiles(worktree);
  const excluded = files.filter((f) => isSensitivePath(f) || isProtectedPath(f, hookDir) || isNested(f));
  const kept = files.filter((f) => !excluded.includes(f));
  if (kept.length > 0 && kept.length <= deps.config.limits.maxCommitFiles) {
    commit = commitAll(worktree, { message: `${task.id}: evidence for ${challenge.id}`, trailers: { "SLP-Task": task.id, "SLP-Agent": String(challenge.by_agent) }, exclude: excluded });
    deps.store.append({ feature: challenge.feature, kind: "commit", by_role: "plugin", by_agent: null, data: { task: task.id, hash: commit, scope: "challenge", challenge: challenge.id, challengeSeq: challenge.seq, files: kept.sort() } }, deps.now());
  }
  const repro = typeof challenge.data.repro_command === "string" ? challenge.data.repro_command : null;
  if (!repro) {
    deps.store.append({ feature: challenge.feature, kind: "ops", by_role: "plugin", by_agent: null, data: { type: "challenge_evidence", challenge: challenge.id, challengeSeq: challenge.seq, summary: `${challenge.id}: no repro command` } }, deps.now());
    return { commit, exitCode: null };
  }
  const r = await runEvidence(deps, challenge.feature, worktree, repro, { scope: "challenge", task: task.id, challenge: challenge.id, challengeSeq: challenge.seq, commit: commit ?? headOf(worktree) });
  if ("runnerError" in r) return { commit, exitCode: null, runnerError: r.runnerError };
  return { commit, exitCode: r.exitCode };
}

/**
 * Spec §7 rev 5.13: installs the repo's dependencies through the runner (rev 5.17: with network).
 * It must leave the tree as it found it apart from ignored files: a package store it leaves in the worktree would be committed
 * with the Peer's work, and a changed lockfile would be tested under the commit's name. Returns null when it passed.
 */
export async function runSetup(deps: PipelineDeps, feature: string, worktree: string, command: string, data: Record<string, unknown>): Promise<string | null> {
  const drivers = unsafeGitDrivers(worktree);
  if (drivers.length) return `the repo's git config runs commands on add/status (${drivers.join("; ")}); the plugin will not run git here until a human removes them`;
  const probe = await deps.run(deps.config.sandbox.runner, worktree, "true", 60);
  if (probe.exitCode !== 0) return `sandbox runner failed (exit ${probe.exitCode}): ${probe.stderrTail.trim().slice(-300)}`;
  const before = new Set(changedFiles(worktree));
  const timeout = deps.config.limits.verifyTimeoutSeconds;
  const r = await deps.run(deps.config.sandbox.runner, worktree, command, timeout);
  const tracked = trackedChanges(worktree);
  if (tracked.length) git(worktree, ["checkout", "--", "."], true);
  const added = changedFiles(worktree).filter((f) => !before.has(f) && !tracked.includes(f));
  const problem = r.timedOut ? `timed out after ${timeout}s`
    : r.exitCode !== 0 ? `exit ${r.exitCode}`
    : tracked.length ? `changed tracked files: ${tracked.join(", ")}`
    : added.length ? `left untracked files that .gitignore does not cover: ${added.slice(0, 5).join(", ")}${added.length > 5 ? ` and ${added.length - 5} more` : ""}`
    : null;
  deps.store.append({ feature, kind: "ops", by_role: "plugin", by_agent: null, data: { ...data, type: "setup", command, worktree, ok: problem === null, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, stdoutTail: r.stdoutTail, stderrTail: r.stderrTail, summary: problem ? `setup failed: ${problem}` : "setup ok" } }, deps.now());
  if (!problem) return null;
  const tailText = `${r.stdoutTail}\n${r.stderrTail}`.trim().slice(-800);
  return `setup \`${command}\` failed (${problem})${tailText ? `:\n${tailText}` : ""}`;
}

export async function verifyFeature(deps: PipelineDeps, feature: string, leadWorktree: string, commands: readonly string[], setup?: string | null, tag: Record<string, unknown> = {}): Promise<{ commit: string; ok: boolean; stderrTail: string; reason?: string; runnerError?: string; setupError?: string }> {
  const commit = headOf(leadWorktree);
  // Merged tasks may have changed the lockfile, and nobody ever installed into the Lead worktree (spec §6.7 rev 5.13).
  if (setup) {
    const setupError = await runSetup(deps, feature, leadWorktree, setup, { scope: "feature", commit, ...tag });
    if (setupError) return { commit, ok: false, stderrTail: "", setupError };
  }
  const r = await runEvidence(deps, feature, leadWorktree, fullSuiteCommand(commands), { scope: "feature", commit, ...tag });
  if ("runnerError" in r) return { commit, ok: false, stderrTail: "", runnerError: r.runnerError };
  const ok = r.exitCode === 0 && !r.timedOut && r.dirty.length === 0;
  return { commit, ok, stderrTail: r.dirty.length ? `verify changed tracked files: ${r.dirty.join(", ")}\n${r.stderrTail}` : r.stderrTail, ...(ok ? {} : { reason: verifyFailReason({ exitCode: r.exitCode, timedOut: r.timedOut, dirty: r.dirty }, deps.config.limits.verifyTimeoutSeconds) }) };
}

/** Rev 5.27 (spec Part 3): the merge check: each command on the merged commit in the task's worktree, stopping at the first red. */
export async function verifyMerge(deps: PipelineDeps, feature: string, worktree: string, task: string, commit: string, commands: readonly string[]): Promise<{ ok: true } | { ok: false; command: string; tail: string; reason: string }> {
  for (const command of commands) {
    const r = await runEvidence(deps, feature, worktree, command, { scope: "merge_check", task, commit });
    if ("runnerError" in r) return { ok: false, command, tail: "", reason: r.runnerError };
    if (r.exitCode !== 0 || r.timedOut || r.dirty.length) return { ok: false, command, tail: `${r.stdoutTail}\n${r.stderrTail}`.trim().slice(-1500), reason: verifyFailReason({ exitCode: r.exitCode, timedOut: r.timedOut, dirty: r.dirty }, deps.config.limits.verifyTimeoutSeconds) };
  }
  return { ok: true };
}
