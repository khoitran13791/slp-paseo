import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { appendPlugin, leadAddress, notify, type Ctx } from "../context";
import { addWorktree, git, headOf, resolveBaseBranch } from "../git";
import { joinNotice, worktreePath } from "../repos";
import { deriveFeature, type FeatureState, type RepoJoin } from "../store/derive";
import { ToolError } from "./define";

/** A leading `~/` is the home folder; nothing else is expanded. */
export const expandHome = (input: string): string => (input === "~" || input.startsWith("~/") ? join(homedir(), input.slice(1)) : input);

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
    const path = expandHome(input);
    if (!known && !isAbsolute(path)) throw new ToolError(`SLP: name a repo by its project name or by the absolute path of its main checkout (got "${input}")`);
    reg = known ? { name: input, repo: known.repo } : ctx.projects.register(path);
  } catch (error) {
    if (error instanceof ToolError) throw error;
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
