import { appendPlugin, leadAddress, notify, repoOf, supervisorAddress, type Ctx } from "./context";
import { git } from "./git";
import type { Identity } from "./identity";
import { deriveFeature } from "./store/derive";

/**
 * Rev 5.16 (spec §4 "Supervisor làm việc host"): the plugin cannot tell host chores from feature code, so it records every move of the base
 * branch at the end of a Supervisor turn. Remote mode: the base is "<remote>/<branch>" and the Supervisor commits on the local <branch>.
 */
export function checkHostCommits(ctx: Ctx, ident: Identity): void {
  if (ident.role !== "supervisor" || !ident.feature) return;
  const feature = ident.feature;
  const events = ctx.stores.feature(ident.project, feature).all();
  const base = deriveFeature(feature, events).baseBranch;
  if (!base) return;
  const repo = repoOf(ctx, ident.project);
  const remotePrefix = `${ctx.config.ship.remote}/`;
  const remote = base.startsWith(remotePrefix);
  const branch = remote ? base.slice(remotePrefix.length) : base;
  const head = git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], true).stdout.trim();
  if (!head) return; // a detached-HEAD base (a sha) or a branch that is gone
  const last = [...events].reverse().find((e) => e.kind === "host_commit" || (e.kind === "ops" && e.data.type === "host_base"));
  const prev = last ? String(last.data.head) : null;
  if (prev === null) { appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "host_base", branch, head } }); return; }
  if (prev === head) return;
  const commits = git(repo, ["log", "--format=%h %s", `${prev}..${head}`], true).stdout.trim().split("\n").filter(Boolean);
  const files = git(repo, ["diff", "--name-only", prev, head], true).stdout.trim().split("\n").filter(Boolean);
  appendPlugin(ctx, ident.project, feature, { kind: "host_commit", data: { branch, from: prev, head, commits, files, summary: `host commits on ${branch}: ${commits.length}` } });
  const list = commits.slice(0, 10).join("; ");
  notify(ctx, supervisorAddress(ident.project, feature), `You changed ${branch} in the main checkout: ${list}. Tell the human in one line what you committed and why. The ship package will list it.`);
  if (!ctx.identities.current("lead", ident.project, feature)) return;
  notify(ctx, leadAddress(ident.project, feature), remote
    ? `The Supervisor committed on the local ${branch}: ${list}. These are not on ${ctx.config.ship.remote} yet, so merging the base branch into this feature will not bring them; they reach this feature after the human pushes ${branch}.`
    : `The Supervisor committed on ${branch}: ${list}. Merge it into this feature with slp_merge_main before your next spawn.`);
}
