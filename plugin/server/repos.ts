import { join } from "node:path";
import type { Ctx } from "./context";
import type { FeatureState, PlanTask, RepoJoin } from "./store/derive";
import { evidencePassed, fullSuiteCommand } from "./store/derive";
import type { SlpEvent } from "./store/events";

/** Where an SLP worktree for `branch` of `project`'s repo lives: outside ~/.paseo/worktrees, so Paseo never runs setup or teardown for it (T9). */
export const worktreePath = (ctx: Pick<Ctx, "worktreeRoot">, project: string, branch: string): string => join(ctx.worktreeRoot, project, branch.replaceAll("/", "-"));

/** The repo a task works in: its `repo`, else the feature's home project (spec §6.9). */
export const taskRepo = (task: Partial<PlanTask>, home: string): string => task.repo ?? home;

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

/** What a Lead hears when a repo joins its feature (spec §6.9 "Repo vào feature"). */
export const joinNotice = (j: RepoJoin, remote: string): string =>
  `Repo ${j.repo} joined this feature: your worktree ${j.worktree} on ${j.branch}, from ${j.baseBranch}${j.local ? ` (local mode: ${j.repo} has no remote "${remote}")` : ""}${j.warning ? `. Warning: ${j.warning}` : ""}. Main checkout: ${j.path}. Read its CLAUDE.md and AGENTS.md. Tasks in it name repo: "${j.repo}"; you never run git there either.`;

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
