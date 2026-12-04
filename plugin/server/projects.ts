import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { trustRepo, unsafeGitDrivers } from "./git";
import { writeJson } from "./jsonFile";

/** A repo SLP has taken on (spec §7.4 rev 5.11); `repo` is the realpath of its main checkout. */
export interface ProjectEntry { repo: string }
export class ProjectError extends Error {}

/** Walks up from `cwd` to the first folder holding `.git`, reading the file system only: no git runs in a folder SLP does not trust yet. */
export function findRepoRoot(cwd: string): { root: string; dotGit: "dir" | "file" } | null {
  let dir = realpathSync(cwd);
  for (;;) {
    const p = join(dir, ".git");
    if (existsSync(p)) return { root: dir, dotGit: statSync(p).isDirectory() ? "dir" : "file" };
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * The main checkout of a linked worktree, from its `.git` file ("gitdir: <repo>/.git/worktrees/<name>") and that folder's
 * `commondir`; null for a submodule (no commondir) or a broken file. File reads only, like findRepoRoot.
 */
export function mainCheckoutOf(worktree: string): string | null {
  try {
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(worktree, ".git"), "utf8"))?.[1]?.trim();
    if (!gitdir) return null;
    const admin = resolve(worktree, gitdir);
    const common = resolve(admin, readFileSync(join(admin, "commondir"), "utf8").trim());
    return basename(common) === ".git" ? realpathSync(dirname(common)) : null;
  } catch { return null; }
}

/** A projects.json value SLP can use: a map of names to `{ repo }` (final review I3). */
const isEntries = (v: unknown): v is Record<string, ProjectEntry> =>
  v !== null && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((p) => p !== null && typeof p === "object" && typeof (p as { repo?: unknown }).repo === "string");
const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);
const realHome = (): string => { try { return realpathSync(homedir()); } catch { return homedir(); } };

/**
 * SLP's own folders in ~/.slp (runtime.ts), next to each project's ~/.slp/<name>/: a project must not be named like one (final review M8).
 * The files there all have a dot in their name, which a slug never has.
 */
const RESERVED = new Set(["codex-home", "codex-home-supervisor", "codex-runner"]);

export const projectSlug = (dir: string): string => basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "repo";

/** `~/.slp/projects.json`: the repos SLP registered when a Supervisor started in them. Only the plugin writes it. */
export class ProjectRegistry {
  private entries: Record<string, ProjectEntry> = {};
  private corrupt = false;
  constructor(private readonly file: string, private readonly log: (message: string, error?: unknown) => void = () => undefined) {
    this.load();
  }

  /** Reads the file again, so an entry the human deleted stays deleted (spec §8; final review I4). */
  private load(): void {
    this.entries = {}; this.corrupt = false;
    if (!existsSync(this.file)) return;
    const kept = "starting with no projects, the file is kept as projects.json.bad on the next write";
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(this.file, "utf8")); } catch (error) { this.corrupt = true; this.log(`${this.file}: projects.json is not valid JSON; ${kept}`, error); return; }
    if (isEntries(raw)) this.entries = raw;
    else { this.corrupt = true; this.log(`${this.file}: projects.json is not a map of project names to { repo }; ${kept}`); }
  }

  /** After a restart: trust every registered repo again. A repo that is gone or now runs git drivers is logged and left untrusted. */
  trustAll(): void {
    for (const [name, p] of Object.entries(this.entries)) {
      try {
        trustRepo(p.repo);
        const drivers = unsafeGitDrivers(p.repo);
        if (drivers.length) this.log(`project ${name}: git config runs commands a Peer could change (${drivers.join("; ")}); SLP will refuse to start agents here until they are removed.`);
      } catch (error) { this.log(`project ${name}: ${String(error)}; skipped`); }
    }
  }

  names(): string[] { return Object.keys(this.entries); }
  get(name: string): ProjectEntry | null { return this.entries[name] ?? null; }

  /** The project of a Supervisor started in `cwd`, registered on first use. Throws ProjectError saying how to fix the repo. */
  register(cwd: string): { name: string; repo: string } {
    const found = findRepoRoot(cwd);
    if (!found) throw new ProjectError(`SLP: ${cwd} is not inside a git repo. Open a git repo's folder in Paseo and start the Supervisor there.`);
    // A worktree (a Paseo worktree workspace, say) stands for its main checkout: that is the repo SLP takes on (gate A2, loosened 2026-12-03).
    const repo = found.dotGit === "dir" ? found.root : mainCheckoutOf(found.root);
    if (!repo) throw new ProjectError(`SLP: ${found.root} is a git submodule, or its .git file does not lead to a main checkout. Open the repo itself in Paseo and start the Supervisor there.`);
    // A Supervisor in a plain folder under a home kept in git would otherwise take on the whole home, ~/.ssh included (final review I2).
    if (within(realHome(), repo)) throw new ProjectError(`SLP: ${repo} is your home folder or a folder above it, so SLP will not take it on. Open a project's own repo (with its own .git, below your home) in Paseo and start the Supervisor there.`);
    // trustRepo would refuse it too, but without a way out (spec §7.4, §9; final review M9).
    if (!existsSync(join(repo, ".git", "HEAD"))) throw new ProjectError(`SLP: ${join(repo, ".git")} has no HEAD, so the repo looks broken or incomplete (an interrupted clone or git init?). Run "git status" in ${repo} to see what git says; repair .git or clone the repo again, then start the Supervisor there.`);
    trustRepo(repo);
    const drivers = unsafeGitDrivers(repo);
    if (drivers.length) throw new ProjectError(`SLP: ${repo}'s git config runs commands a Peer could change (${drivers.join("; ")}). Remove them, or keep this repo out of SLP.`);
    // Rev 5.14 (gate A6): a repo without the ship remote is taken on too and runs in local mode (git.ts resolveBaseBranch, slp_ship).
    this.load();
    const known = Object.entries(this.entries).find(([, p]) => p.repo === repo);
    if (known) return { name: known[0], repo };
    const slug = projectSlug(repo);
    const hash = createHash("sha256").update(repo).digest("hex");
    let name = slug;
    // A taken or reserved name gets 4 hash characters, then more while that is taken too, so no other repo's entry is overwritten (final review M2, M8).
    for (let n = 4; this.entries[name] || RESERVED.has(name); n++) {
      if (n > hash.length) throw new ProjectError(`SLP: every name for ${repo} is taken in ${this.file}. Remove the entries of repos you no longer use there, then start the Supervisor again.`);
      name = `${slug}-${hash.slice(0, n)}`;
    }
    this.entries[name] = { repo };
    if (this.corrupt) { copyFileSync(this.file, `${this.file}.bad`); this.corrupt = false; }
    // A torn in-place write would read as corrupt, and every project would be unknown (final review M1).
    writeJson(this.file, this.entries);
    return { name, repo };
  }
}
