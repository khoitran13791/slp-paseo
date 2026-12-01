import { appendPlugin, leadAddress, notify, repoOf, supervisorAddress, type Ctx } from "./context";
import { git, hooksDir, isProtectedPath, isSensitivePath, nestedRepos } from "./git";
import type { Identity } from "./identity";
import { deriveFeature } from "./store/derive";

/** Commits and files kept and shown per host_commit; the event keeps the full counts (final review I4). */
const SHOWN = 10;
/** Flagged files kept per host_commit: each gets its own line in the ship package. */
const FLAGGED = 50;
const more = (shown: number, total: number, what: string) => (total > shown ? ` +${total - shown} more ${what}` : "");

/**
 * Rev 5.16 (spec §4 "Supervisor làm việc host"): the plugin cannot tell host chores from feature code, so it records every move of the base
 * branch at the end of a Supervisor turn. Remote mode: the base is "<remote>/<branch>" and the Supervisor commits on the local <branch>;
 * commits by another committer (a pull) are not recorded (final review I4, rev 5.17). Protected, secret and nested-repo files are named (I5).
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
  // Rev 5.17 (spec §4): a commit the Supervisor pushed in the same turn still counts; a pull brings commits made elsewhere, told
  // apart by committer email. The same email from another machine counts too: recording too much is safe, missing one is not.
  // `git var` gives the email git commits with (GIT_COMMITTER_EMAIL over user.email); none set → record all, not git's guess from the host name.
  const set = Boolean(process.env.GIT_COMMITTER_EMAIL || process.env.EMAIL) || git(repo, ["config", "user.email"], true).stdout.trim() !== "";
  const me = set ? (/<([^>]*)>/.exec(git(repo, ["var", "GIT_COMMITTER_IDENT"], true).stdout)?.[1] ?? "").trim().toLowerCase() : "";
  const mine = git(repo, ["log", "--format=%h%x09%ce%x09%s", `${prev}..${head}`], true).stdout.split("\n").filter(Boolean)
    .map((l) => l.split("\t")).filter(([, email]) => !me || email?.toLowerCase() === me);
  const commits = mine.map(([hash, , subject]) => `${hash} ${subject}`);
  // Nothing left (a pull): move the silent mark so the next check starts here, and tell nobody.
  if (!commits.length) { appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "host_base", branch, head } }); return; }
  // --cc: a merge commit lists only what it changed itself, not what it brought in from the other parent.
  const files = [...new Set(git(repo, ["show", "--format=", "--name-only", "--cc", ...mine.map(([hash]) => hash!)], true).stdout.split("\n").filter(Boolean))];
  const hooks = hooksDir(repo);
  const nested = new Set(nestedRepos(repo));
  const flaggedAll = files.filter((f) => isProtectedPath(f, hooks) || isSensitivePath(f) || nested.has(f));
  const flagged = flaggedAll.slice(0, FLAGGED);
  appendPlugin(ctx, ident.project, feature, { kind: "host_commit", data: {
    branch, from: prev, head, commits: commits.slice(0, SHOWN), commitCount: commits.length, files: files.slice(0, SHOWN), fileCount: files.length, flagged, flaggedCount: flaggedAll.length,
    summary: `host commits on ${branch}: ${commits.length}${flaggedAll.length ? `, ${flaggedAll.length} protected file(s)` : ""}`,
  } });
  const list = `${commits.slice(0, SHOWN).join("; ")}${more(SHOWN, commits.length, "commits")}`;
  const hits = flaggedAll.length ? `${flaggedAll.slice(0, SHOWN).join(", ")}${more(SHOWN, flaggedAll.length, "files")}` : "";
  notify(ctx, supervisorAddress(ident.project, feature), `The base branch ${branch} moved in the main checkout with commits that did not come through SLP: ${list}. If they are yours, tell the human in one line what you committed and why. The ship package will list them.${hits ? ` Also tell the human: these commits change protected files: ${hits}.` : ""}`);
  if (!ctx.identities.current("lead", ident.project, feature)) return;
  const leadHits = hits ? ` They change protected files: ${hits}; the human has been told.` : "";
  notify(ctx, leadAddress(ident.project, feature), remote
    ? `The base branch ${branch} moved in the main checkout with commits that did not come through SLP: ${list}. If the Supervisor pushed them to ${ctx.config.ship.remote}, merge them with slp_merge_main before your next spawn; otherwise they reach this feature after ${branch} is pushed.${leadHits}`
    : `The base branch ${branch} moved in the main checkout with commits that did not come through SLP: ${list}. Merge it into this feature with slp_merge_main before your next spawn.${leadHits}`);
}
