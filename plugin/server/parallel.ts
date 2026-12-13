import { existsSync } from "node:fs";
import { changedFiles, git, unsafeGitDrivers } from "./git";
import { isContract, touchOverlaps } from "./planCheck";
import type { PlanTask, TaskState } from "./store/derive";

/** Rev 5.27: touch-set entries that name paths; contracts keep their own rule (spec §6.4). */
export const fileEntries = (touchSet: readonly string[]): string[] => touchSet.filter((e) => !isContract(e));

/** Every entry of either side that overlaps an entry of the other: a directory ("x/") overlaps the paths under it. */
export function sharedPaths(a: readonly string[], b: readonly string[]): string[] {
  const fa = fileEntries(a); const fb = fileEntries(b);
  const out = new Set<string>();
  for (const x of fa) for (const y of fb) if (touchOverlaps(x, y)) { out.add(x); out.add(y); }
  return [...out].sort();
}

/** For each task, the tasks it depends on directly or through others (premise ids ignored). */
export function taskAncestors(tasks: readonly Pick<PlanTask, "id" | "dependsOn">[]): Map<string, Set<string>> {
  const byId = new Map(tasks.map((x) => [x.id, x]));
  const memo = new Map<string, Set<string>>();
  const walk = (id: string, seen: Set<string>): Set<string> => {
    const hit = memo.get(id);
    if (hit) return hit;
    const out = new Set<string>();
    for (const d of byId.get(id)?.dependsOn ?? []) {
      if (!byId.has(d) || seen.has(d)) continue;
      out.add(d);
      for (const x of walk(d, new Set([...seen, d]))) out.add(x);
    }
    memo.set(id, out);
    return out;
  };
  for (const x of tasks) walk(x.id, new Set([x.id]));
  return memo;
}

export interface Schedule { levels: string[][]; serial: Array<{ a: string; b: string; paths: string[] }>; hubs: string[] }

/** Rev 5.27 (spec Part 1): levels by dependency depth among open tasks, and the pairs that could run together but share paths. */
export function schedule(tasks: readonly PlanTask[], done: ReadonlySet<string> = new Set()): Schedule {
  const open = tasks.filter((x) => !done.has(x.id));
  const anc = taskAncestors(tasks);
  const level = new Map<string, number>();
  for (const x of open) { // plan order puts dependencies first (checkPlan forward_dependency)
    const deps = [...(anc.get(x.id) ?? [])].filter((d) => level.has(d));
    level.set(x.id, deps.length ? Math.max(...deps.map((d) => level.get(d)!)) + 1 : 0);
  }
  const levels: string[][] = [];
  for (const x of open) (levels[level.get(x.id)!] ??= []).push(x.id);
  const serial: Schedule["serial"] = [];
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
    const a = open[i]!; const b = open[j]!;
    if (anc.get(a.id)!.has(b.id) || anc.get(b.id)!.has(a.id)) continue;
    const paths = sharedPaths(a.touchSet, b.touchSet);
    if (paths.length) serial.push(a.id < b.id ? { a: a.id, b: b.id, paths } : { a: b.id, b: a.id, paths });
  }
  serial.sort((x, y) => (x.a === y.a ? x.b.localeCompare(y.b) : x.a.localeCompare(y.a)));
  return { levels: levels.filter(Boolean), serial, hubs: [...new Set(serial.flatMap((s) => s.paths))].sort() };
}

export function scheduleText(s: Schedule, cap: number): string {
  const lines = [`Parallel schedule (up to ${cap} Peer-impl${cap === 1 ? "" : "s"} at once):`, `- ${s.levels.map((l) => l.join(" ‖ ")).join(" → ") || "nothing left to run"}`];
  if (s.serial.length) {
    lines.push("Run one after the other (they share paths):", ...s.serial.map((x) => `- ${x.a}, ${x.b}: ${x.paths.join(", ")}`));
    lines.push(`Hub paths: ${s.hubs.join(", ")}. Give each to one task, or let a skeleton task create what the others fill, to run more in parallel.`);
  }
  return lines.join("\n");
}

export const isRunning = (t: TaskState): boolean => t.status === "assigned" || t.status === "reported";

/**
 * Files changed in `worktree` since `base`: committed and uncommitted tracked changes, and untracked files.
 * When the worktree merged another head (a merge in progress, or the task's recorded merge commit `mergeCommit`), the files that
 * merge brought in are not the task's edits (final review I1): a tracked file counts only if it differs from both `base` and that head.
 */
export function changedSinceBase(worktree: string, base: string, mergeCommit: string | null = null): string[] {
  const diff = (ref: string) => git(worktree, ["diff", "--name-only", "--no-renames", "--ignore-submodules=all", ref], true).stdout.split("\n").filter(Boolean);
  const tracked = diff(base);
  const mergeHead = git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], true);
  const theirs = mergeHead.code === 0 ? mergeHead.stdout.trim() : mergeCommit ? git(worktree, ["rev-parse", "-q", "--verify", `${mergeCommit}^2`], true).stdout.trim() : "";
  if (!theirs) return [...new Set([...tracked, ...changedFiles(worktree)])].sort();
  const notTheirs = new Set(diff(theirs));
  const untracked = git(worktree, ["ls-files", "--others", "--exclude-standard", "-z"], true).stdout.split("\0").filter(Boolean);
  return [...new Set([...tracked.filter((f) => notTheirs.has(f)), ...untracked])].sort();
}

/** Rev 5.27 (spec Part 2): what a task touches: its touch set plus what its worktree changed. Only the touch set when git there is unsafe or missing. */
export function touchedFiles(task: Pick<TaskState, "touchSet" | "worktree" | "base" | "mergeCommit">): string[] {
  const planned = fileEntries(task.touchSet);
  if (!task.worktree || !task.base || !existsSync(task.worktree) || unsafeGitDrivers(task.worktree).length) return planned;
  return [...new Set([...planned, ...changedSinceBase(task.worktree, task.base, task.mergeCommit)])].sort();
}

export function freeSlot(used: readonly number[]): number {
  let n = 1;
  while (used.includes(n)) n++;
  return n;
}
