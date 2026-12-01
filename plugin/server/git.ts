import { spawnSync } from "node:child_process";
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix } from "node:path";
import { matchTouch } from "./touch";

const HARDEN = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
export interface GitResult { code: number; stdout: string; stderr: string }
export class UntrustedGitDirError extends Error {}

const trusted = new Set<string>(); // realpath of each registered repo's common dir

function spawnGit(cwd: string, args: string[], allowFail: boolean, commonDir?: string): GitResult {
  // maxBuffer: a big repo's `ls-files` passes Node's 1 MiB default; timeout: a hung credential helper must not stall the plugin.
  // GIT_COMMON_DIR: git ignores a worktree's own `commondir` file, which a host run could rewrite to a copy with planted config (final review I1).
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, timeout: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_COMMON_DIR: commonDir } });
  // A spawn error (ENOBUFS, ETIMEDOUT, ENOENT) is a failed call, never a success with truncated output.
  const out = r.error
    ? { code: r.status || 1, stdout: r.stdout ?? "", stderr: String(r.error.message) }
    : { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  if (!allowFail && out.code !== 0) throw new Error(`git ${args.join(" ")} failed (${out.code}): ${out.stderr.trim()}`);
  return out;
}

/** Registers a project repo. Its common dir is the only source the plugin trusts for git metadata. */
export function trustRepo(repo: string): void {
  const dotGit = join(realpathSync(repo), ".git");
  if (!existsSync(join(dotGit, "HEAD"))) throw new UntrustedGitDirError(`SLP: ${repo} is not the main checkout of a git repo`);
  trusted.add(dotGit);
}

const safeReal = (p: string): string | null => { try { return realpathSync(p); } catch { return null; } };

function gitDirFor(cwd: string): { gitDir: string; common: string } {
  const real = safeReal(cwd);
  if (real) {
    for (const common of trusted) {
      if (real === dirname(common)) return { gitDir: common, common };
      const admin = join(common, "worktrees");
      for (const name of existsSync(admin) ? readdirSync(admin) : []) {
        let back: string;
        try { back = readFileSync(join(admin, name, "gitdir"), "utf8").trim(); } catch { continue; }
        if (safeReal(dirname(back)) === real) return { gitDir: join(admin, name), common };
      }
    }
  }
  throw new UntrustedGitDirError(`SLP: ${cwd} is not a registered repo or one of its worktrees`);
}

function run(cwd: string, args: string[], allowFail: boolean, harden: string[]): GitResult {
  const { gitDir, common } = gitDirFor(cwd);
  return spawnGit(cwd, [...harden, `--git-dir=${gitDir}`, `--work-tree=${cwd}`, ...args], allowFail, common);
}

/** Every plugin git call: hooks and fsmonitor off, git dir pinned from the trusted common dir. */
export function git(cwd: string, args: string[], allowFail = false): GitResult {
  return run(cwd, args, allowFail, HARDEN);
}

export const headOf = (cwd: string): string => git(cwd, ["rev-parse", "HEAD"]).stdout.trim();
export const currentBranch = (cwd: string): string => git(cwd, ["branch", "--show-current"]).stdout.trim();
export const gitCommonDir = (cwd: string): string => realpathSync(git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.trim());
export const isAncestor = (cwd: string, ancestor: string, descendant: string): boolean => git(cwd, ["merge-base", "--is-ancestor", ancestor, descendant], true).code === 0;
export const diffStat = (cwd: string, from: string, to: string): string => git(cwd, ["diff", "--stat", `${from}...${to}`]).stdout.trim();
export const deleteBranch = (repo: string, branch: string): void => { git(repo, ["branch", "-D", branch], true); };

function porcelain(worktree: string, untracked: "all" | "no"): string[] {
  const parts = git(worktree, ["status", "--porcelain=v1", "-z", `--untracked-files=${untracked}`, "--ignore-submodules=all"]).stdout.split("\0").filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    files.push(entry.slice(3));
    if (entry[0] === "R" || entry[0] === "C") i++; // skip the rename source path
  }
  return files;
}
export const changedFiles = (worktree: string): string[] => porcelain(worktree, "all");
export const trackedChanges = (worktree: string): string[] => porcelain(worktree, "no");

/** Repo-relative paths of tracked files (rev 5.16: which manifests a repo has). */
export const trackedFiles = (root: string): string[] => git(root, ["ls-files", "-z"]).stdout.split("\0").filter(Boolean);

/** Nested repositories: gitlinks in the index, or new directories with their own .git. Git would run their own config (filters, fsmonitor) outside the sandbox, so the plugin never stages them. */
export function nestedRepos(worktree: string): string[] {
  const linked = git(worktree, ["ls-files", "-s", "-z"]).stdout.split("\0").filter((l) => l.startsWith("160000 ")).map((l) => l.slice(l.indexOf("\t") + 1));
  const fresh = porcelain(worktree, "all").filter((p) => p.endsWith("/") && existsSync(join(worktree, p, ".git"))).map((p) => p.slice(0, -1));
  return [...new Set([...linked, ...fresh])];
}

// Case-insensitive: macOS and Windows filesystems match `.ENV` and `Key.PEM` to the same files.
// Not .npmrc (ruling R38): a repo's .npmrc holds registry settings the Peers' installs need.
const SENSITIVE = [/^\.env(\..*)?$/i, /^\.(envrc|netrc|pgpass)$/i, /\.pem$/i, /\.key$/i, /^id_(rsa|ed25519|ecdsa)(\.pub)?$/i, /\.(p12|pfx|jks)$/i, /^credentials\.json$/i];
/** Rev 5.16: env templates hold no secret and are host chores the human wants committed. */
const ENV_TEMPLATE = /^\.env\.(example|sample|template)$/i;
export const isSensitivePath = (p: string): boolean => {
  const b = basename(p);
  return !ENV_TEMPLATE.test(b) && SENSITIVE.some((re) => re.test(b));
};

/** Folders the secret walk never enters: dependency, build and cache trees, which hold copies, not the human's secrets. */
const WALK_SKIP = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", "target", ".next", ".turbo", ".cache", "coverage", "vendor", ".gradle", ".pnpm-store"]);
/** Entries one secretFilesIn call may visit; beyond it the Claude Code glob deny rules still cover the file tools. */
const WALK_BUDGET = 20_000;

/** Recursive walk of one collapsed folder (a wholly ignored dir or an untracked nested repo). Symlinks are not followed. */
function walkSecrets(root: string, rel: string, budget: { left: number }, found: Set<string>): void {
  if (budget.left <= 0) return;
  let entries: Dirent[];
  try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (budget.left-- <= 0) return;
    const child = join(rel, e.name);
    if (e.isDirectory()) { if (!WALK_SKIP.has(e.name)) walkSecrets(root, child, budget, found); }
    else if (e.isFile() && isSensitivePath(e.name)) found.add(join(root, child));
  }
}

/**
 * Secret files present now: tracked, untracked or ignored. git lists a wholly ignored or untracked-nested folder as one `dir/`
 * entry, so each such folder is then walked on disk (skip list above, budget WALK_BUDGET).
 */
export function secretFilesIn(root: string): string[] {
  const list = (args: string[]) => git(root, ["ls-files", "-z", ...args]).stdout.split("\0").filter(Boolean);
  const listed = new Set([...list([]), ...list(["--others", "--exclude-standard"]), ...list(["--others", "--ignored", "--exclude-standard", "--directory"])]);
  const found = new Set<string>();
  for (const p of listed) if (!p.endsWith("/") && isSensitivePath(p)) found.add(join(root, p));
  const budget = { left: WALK_BUDGET };
  for (const p of listed) {
    if (!p.endsWith("/")) continue;
    const dir = p.slice(0, -1);
    if (!WALK_SKIP.has(basename(dir))) walkSecrets(root, dir, budget, found);
  }
  return [...found];
}

const PROTECTED_DIRS = [".husky", ".githooks", ".claude", ".codex"];
const PROTECTED_FILES = ["paseo.json", ".mcp.json"];
/** Absolute protected paths for a sandbox's denyWrite: the fixed names at the root (present or not), the hooks dir, and deeper ones among `files`. */
export function protectedPathsIn(root: string, files: readonly string[], hookDir: string | null): string[] {
  // An absolute core.hooksPath is taken as it is; a relative one is under the root.
  const hookPath = hookDir && hookDir !== "." ? (isAbsolute(hookDir) ? posix.normalize(hookDir) : join(root, hookDir)) : null;
  const out = new Set([...[...PROTECTED_DIRS, ...PROTECTED_FILES].map((p) => join(root, p)), ...(hookPath ? [hookPath] : [])]);
  for (const f of files) {
    const segs = f.split("/");
    const i = segs.findIndex((s) => PROTECTED_DIRS.includes(s.toLowerCase()));
    if (i >= 0) out.add(join(root, ...segs.slice(0, i + 1)));
    else if (PROTECTED_FILES.includes(segs[segs.length - 1]!.toLowerCase())) out.add(join(root, f));
  }
  return [...out];
}

/** core.hooksPath as configured: absolute kept, relative normalized as hooksDir does; null when unset. */
export function hooksPathOf(root: string): string | null {
  const v = run(root, ["config", "--get", "core.hooksPath"], true, ["-c", "core.fsmonitor=false"]).stdout.trim();
  if (!v) return null;
  // git expands a leading ~ to the home directory; an unexpanded value would be joined under the repo root.
  if (v === "~" || v.startsWith("~/")) return posix.normalize(join(homedir(), v.slice(1)));
  return isAbsolute(v) ? posix.normalize(v) : posix.normalize(v).replace(/\/$/, "") || ".";
}

/** Repo-relative core.hooksPath (husky: ".husky"); null when unset or absolute. Read without the hooksPath override. */
export function hooksDir(cwd: string): string | null {
  const v = run(cwd, ["config", "--get", "core.hooksPath"], true, ["-c", "core.fsmonitor=false"]).stdout.trim();
  return v && !isAbsolute(v) ? posix.normalize(v).replace(/\/$/, "") || "." : null; // "." / "./" = the repo root
}

/**
 * Files run outside any sandbox: git hooks and paseo.json when Paseo creates a worktree, and agent settings
 * (.claude/, .codex/, .mcp.json: hooks and MCP servers) when an agent session opens in a checkout of the branch.
 */
export function isProtectedPath(p: string, hookDir: string | null): boolean {
  const fold = (s: string) => s.toUpperCase().toLowerCase().replace(/\/+$/, "");
  const segments = fold(p).split("/");
  // Settings and hook directories count at any depth (a package's own .claude/, a husky install in a subfolder); so do paseo.json and .mcp.json.
  if (segments.some((s) => [".husky", ".githooks", ".claude", ".codex"].includes(s))) return true;
  if (["paseo.json", ".mcp.json"].includes(segments[segments.length - 1]!)) return true;
  if (hookDir === null) return false;
  const h = posix.normalize(fold(hookDir)).replace(/\/$/, "");
  if (h === "" || h === ".") return true; // hooks path = the repo root: fail closed, nothing is committed
  const q = segments.join("/");
  return [h, ...(h.endsWith("/_") ? [h.slice(0, -2)] : [])].some((d) => q === d || q.startsWith(`${d}/`)); // husky v9 hooks live in <dir>/_
}

/**
 * SLP's own worktree, made with hooks off (HARDEN). Paseo never creates or archives it: the agent gets a "directory" workspace,
 * and Paseo runs worktree.setup only when it creates a worktree and worktree.teardown only for worktrees under ~/.paseo/worktrees
 * (paseo 0.12 session.ts handleWorkspaceCreateLocal, workspace-archive-service.ts maybeRemoveDirectory). So no repo hook, setup,
 * teardown or terminal command runs outside the sandbox for an SLP agent (review Codex 2026-10-22, round 3).
 */
export function addWorktree(repo: string, path: string, branch: string, base: string): void {
  if (existsSync(path)) throw new Error(`${path} already exists; SLP neither reuses nor overwrites it`);
  mkdirSync(dirname(path), { recursive: true });
  // No checkout yet: checkout runs smudge filters, and config can depend on the new branch (includeIf onbranch). Check this
  // worktree's own config first, then populate it (review Codex 2026-10-22, round 5).
  git(repo, ["worktree", "add", "-q", "--no-checkout", "-b", branch, path, base]);
  try {
    const drivers = unsafeGitDrivers(path);
    if (drivers.length) throw new Error(`git config for ${branch} runs commands on checkout/add/status that a Peer could change (${drivers.join("; ")})`);
    git(path, ["reset", "-q", "--hard", "HEAD"]);
  } catch (error) {
    // Any failure after the worktree exists (a driver, a failed LFS download during reset): undo it, branch last (review Codex 2026-10-22, round 6).
    if (removeWorktree(repo, path)) git(repo, ["branch", "-D", branch], true);
    throw error;
  }
}

/** Removes an SLP worktree through git only (hooks off), keeping its branch. A path git does not know as a worktree is left alone. */
export function removeWorktree(repo: string, path: string): boolean {
  const r = git(repo, ["worktree", "remove", "--force", path], true);
  git(repo, ["worktree", "prune"], true);
  return r.code === 0;
}

/**
 * Git config commands that run on `git add`, `status`, `merge` or `diff` (clean/smudge/process filters, merge drivers,
 * textconv): `.gitattributes` in the tree picks them, so they can run files a Peer edits, outside any sandbox, in the
 * plugin's git and in Paseo's own status refresh (review Codex 2026-10-22, round 4). git-lfs is a program, not a repo file.
 */
export function unsafeGitDrivers(cwd: string): string[] {
  const keys = "^(filter\\..*\\.(clean|smudge|process)|merge\\..*\\.driver|diff\\..*\\.(textconv|command))$";
  return run(cwd, ["config", "--get-regexp", keys], true, ["-c", "core.fsmonitor=false"]).stdout.split("\n").filter(Boolean)
    .filter((line) => !LFS.has(line.trim().replace(/\s+/g, " ")));
}
/** Exactly what `git lfs install` writes; anything more ("git-lfs clean -- %f; node x.js") is a shell command (review Codex 2026-10-22, round 5). */
const LFS = new Set(["filter.lfs.clean git-lfs clean -- %f", "filter.lfs.smudge git-lfs smudge -- %f", "filter.lfs.process git-lfs filter-process"]);

export class NoChangesError extends Error {}

/** Stages everything except `exclude` and commits with hooks off. Commits a pending merge as a merge commit. */
export function commitAll(worktree: string, opts: { message: string; trailers: Record<string, string>; exclude: string[] }): string {
  git(worktree, ["add", "-A", "--", ".", ...[...opts.exclude, ...nestedRepos(worktree)].map((p) => `:(exclude,literal)${p}`)]);
  const merging = git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], true).code === 0;
  if (!merging && git(worktree, ["diff", "--cached", "--quiet"], true).code === 0) throw new NoChangesError("nothing to commit");
  const trailers = Object.entries(opts.trailers).map(([k, v]) => `${k}: ${v}`).join("\n");
  git(worktree, ["commit", "--no-verify", "-q", "-m", trailers ? `${opts.message}\n\n${trailers}` : opts.message]);
  return headOf(worktree);
}

export function commitTrailer(cwd: string, rev: string, key: string): string | null {
  const v = git(cwd, ["log", "-1", `--format=%(trailers:key=${key},valueonly)`, rev], true).stdout.trim();
  return v || null;
}

export function mergeNoHooks(worktree: string, ref: string, message: string): { ok: true; hash: string } | { ok: false; conflicts: string[] } {
  if (trackedChanges(worktree).length) throw new Error(`refusing to merge into ${worktree}: uncommitted tracked changes`);
  const r = git(worktree, ["merge", "--no-ff", "--no-verify", "-m", message, ref], true);
  if (r.code === 0) return { ok: true, hash: headOf(worktree) };
  const conflicts = git(worktree, ["diff", "--name-only", "--diff-filter=U", "--ignore-submodules=all"], true).stdout.split("\n").filter(Boolean);
  git(worktree, ["merge", "--abort"], true);
  return { ok: false, conflicts };
}

/** Starts `git merge --no-commit` and leaves conflict markers in place for a Peer to resolve. Returns conflicted files. */
export function startMerge(worktree: string, ref: string): string[] {
  if (trackedChanges(worktree).length) throw new Error(`refusing to merge into ${worktree}: uncommitted tracked changes`);
  const r = git(worktree, ["merge", "--no-ff", "--no-commit", "--no-verify", ref], true);
  const merging = git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], true).code === 0;
  if (r.code !== 0 && !merging) throw new Error(`git merge ${ref} did not start: ${r.stderr.trim()}`);
  return git(worktree, ["diff", "--name-only", "--diff-filter=U", "--ignore-submodules=all"], true).stdout.split("\n").filter(Boolean);
}

/**
 * Push from the project's main checkout, not a worktree: transport config (core.sshCommand, credential helpers) may name a
 * relative script, which must resolve in the tree only the human writes (review Codex 2026-10-22, round 6).
 */
export function pushNoHooks(repo: string, remote: string, branch: string): void {
  git(repo, ["push", "--no-verify", remote, `${branch}:${branch}`]);
}

export const hasRemote = (repo: string, remote: string): boolean => git(repo, ["remote", "get-url", remote], true).code === 0;

/** `local`: the repo has no such remote (rev 5.14 local mode). `warning`: the fetch failed and an older remote-tracking ref was used (gate E6). */
export interface BaseBranch { ref: string; local: boolean; warning: string | null }

/**
 * A feature's base branch (spec §7.4 rev 5.11, 5.14): fetch, then <remote>/HEAD, the upstream of the branch checked out in the main
 * checkout, <remote>/main, <remote>/master. Network git runs in the human's checkout, like pushNoHooks. With no such remote, the
 * branch checked out in the main checkout (its commit on a detached HEAD).
 */
export function resolveBaseBranch(repo: string, remote: string): BaseBranch {
  if (!hasRemote(repo, remote)) return { ref: currentBranch(repo) || headOf(repo), local: true, warning: null };
  // A failed fetch no longer stops the Lead (gate E6): the refs already here are used, and the warning says they may be stale.
  const fetched = git(repo, ["fetch", "--quiet", remote], true);
  const fetchError = fetched.code === 0 ? null : `fetch from ${remote} failed: ${fetched.stderr.trim().split("\n").slice(-2).join(" ") || `exit ${fetched.code}`}`;
  const found = (ref: string): BaseBranch => ({ ref, local: false, warning: fetchError ? `${fetchError}; starting from the ${ref} already in this repo, which may be older than ${remote}. slp_merge_main brings the feature up to date later.` : null });
  const exists = (ref: string) => git(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/${ref}`], true).code === 0;
  const head = git(repo, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`], true).stdout.trim();
  // A HEAD left pointing at a deleted branch is skipped, and so is one pointing at another remote's branch (final review M3).
  if (head.startsWith(`${remote}/`) && exists(head)) return found(head);
  const upstream = git(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], true).stdout.trim();
  if (upstream.startsWith(`${remote}/`) && exists(upstream)) return found(upstream);
  for (const b of ["main", "master"]) if (exists(`${remote}/${b}`)) return found(`${remote}/${b}`);
  throw new Error(`no base branch on ${remote}: tried ${remote}/HEAD, the upstream of the current branch, ${remote}/main and ${remote}/master; push the default branch to ${remote}${fetchError ? ` (${fetchError}; check the network and access to ${remote})` : ""}`);
}

export function filesOutside(files: string[], touchSet: string[]): string[] {
  return files.filter((f) => !touchSet.some((t) => matchTouch(t, f)));
}

export function hookFile(worktree: string, name: string): string | null {
  // core.hooksPath (e.g. husky's ".husky") is relative to the worktree root; otherwise use the repo's hooks dir.
  const configured = run(worktree, ["config", "--get", "core.hooksPath"], true, ["-c", "core.fsmonitor=false"]).stdout.trim();
  const p = configured
    ? join(isAbsolute(configured) ? configured : join(git(worktree, ["rev-parse", "--show-toplevel"]).stdout.trim(), configured), name)
    : run(worktree, ["rev-parse", "--git-path", `hooks/${name}`], false, ["-c", "core.fsmonitor=false"]).stdout.trim();
  const abs = isAbsolute(p) ? p : join(worktree, p);
  return existsSync(abs) ? abs : null;
}
