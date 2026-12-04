import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { headOf } from "../server/git";
import { findRepoRoot, ProjectRegistry, projectSlug } from "../server/projects";
import { initRepo, sh, tmpDir } from "./helpers";

function withOrigin(name?: string): string { const r = initRepo(name); sh(r, "git", ["remote", "add", "origin", join(tmpDir(), "o.git")]); return r; }
const registry = (file = join(tmpDir(), "projects.json"), log?: (m: string) => void) => new ProjectRegistry(file, log);

describe("findRepoRoot and projectSlug", () => {
  it("walks up from a subfolder to the folder holding .git, telling a main checkout from a worktree", () => {
    const r = initRepo(); mkdirSync(join(r, "a", "b"), { recursive: true });
    expect(findRepoRoot(join(r, "a", "b"))).toEqual({ root: r, dotGit: "dir" });
    const wt = join(tmpDir(), "wt"); sh(r, "git", ["worktree", "add", "-q", "-b", "x", wt]);
    expect(findRepoRoot(wt)).toEqual({ root: wt, dotGit: "file" });
    expect(findRepoRoot(tmpDir())).toBeNull();
  });
  it("names a project after its folder, lower case, other characters as -", () => {
    expect(projectSlug("/x/My App")).toBe("my-app");
    expect(projectSlug("/x/beepo")).toBe("beepo");
    expect(projectSlug("/x/Ứng dụng")).toBe("ng-d-ng");
    expect(projectSlug("/x/___")).toBe("repo");
  });
});

describe("ProjectRegistry.register (rev 5.11)", () => {
  it("registers the repo of a subfolder under its folder name, trusts it, and writes projects.json", () => {
    const r = withOrigin("My App"); mkdirSync(join(r, "src"));
    const file = join(tmpDir(), "projects.json");
    expect(registry(file).register(join(r, "src"))).toEqual({ name: "my-app", repo: r });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ "my-app": { repo: r } });
    expect(() => headOf(r)).not.toThrow();
  });
  it("gives the same name to the same repo, through a symlink too, and a hashed name to another repo with the same folder name", () => {
    const reg = registry();
    const a = withOrigin("api"); const b = withOrigin("api");
    const link = join(tmpDir(), "link"); symlinkSync(a, link);
    expect(reg.register(a).name).toBe("api");
    expect(reg.register(link).name).toBe("api");
    expect(reg.register(b).name).toMatch(/^api-[0-9a-f]{4}$/);
    expect(reg.register(b).name).toBe(reg.register(b).name);
  });
  it("takes more of the hash when the hashed name is taken too, never overwriting another repo's entry (final review M2)", () => {
    const file = join(tmpDir(), "projects.json"); const reg = registry(file);
    const a = withOrigin("api"); const b = withOrigin("api"); const c = withOrigin("other");
    const hash = createHash("sha256").update(b).digest("hex");
    writeFileSync(file, JSON.stringify({ api: { repo: a }, [`api-${hash.slice(0, 4)}`]: { repo: c } }));
    expect(reg.register(b).name).toBe(`api-${hash.slice(0, 5)}`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ api: { repo: a }, [`api-${hash.slice(0, 4)}`]: { repo: c }, [`api-${hash.slice(0, 5)}`]: { repo: b } });
  });
  it("gives a hashed name to a repo named like one of SLP's own folders in ~/.slp (final review M8)", () => {
    const reg = registry();
    expect(reg.register(withOrigin("codex-home")).name).toMatch(/^codex-home-[0-9a-f]{4}$/);
    expect(reg.register(withOrigin("Codex Runner")).name).toMatch(/^codex-runner-[0-9a-f]{4}$/);
    expect(reg.register(withOrigin("codex-home-supervisor")).name).toMatch(/^codex-home-supervisor-[0-9a-f]{4}$/);
  });
  it("refuses a .git folder without HEAD as broken, saying what to try (final review M9)", () => {
    const r = withOrigin(); rmSync(join(r, ".git", "HEAD"));
    expect(() => registry().register(r)).toThrow(/\.git has no HEAD, so the repo looks broken or incomplete.*git status.*clone the repo again/);
  });
  it("registers a worktree's main checkout, under the same name as from the main checkout itself (gate A2 loosened, huskit 2026-12-03)", () => {
    const reg = registry();
    const r = withOrigin("app"); const wt = join(tmpDir(), "wt"); sh(r, "git", ["worktree", "add", "-q", "-b", "x", wt]);
    mkdirSync(join(wt, "src"));
    expect(reg.register(join(wt, "src"))).toEqual({ name: "app", repo: r });
    expect(reg.register(r)).toEqual({ name: "app", repo: r });
    expect(reg.names()).toEqual(["app"]);
  });
  it("still refuses a submodule: its .git file points into the parent repo, not at a main checkout", () => {
    const sub = withOrigin("lib"); const parent = withOrigin("parent");
    sh(parent, "git", ["-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "lib"]);
    expect(() => registry().register(join(parent, "lib"))).toThrow(/submodule/);
  });
  it("refuses a folder outside any git repo and a repo with command-running git drivers, saying how to fix each", () => {
    const reg = registry();
    expect(() => reg.register(tmpDir())).toThrow(/not inside a git repo/);
    const d = withOrigin(); sh(d, "git", ["config", "filter.fmt.clean", "node x.js"]);
    expect(() => reg.register(d)).toThrow(/filter\.fmt\.clean/);
    expect(reg.names()).toEqual([]);
  });
  it("registers a repo without any remote: it runs in local mode (rev 5.14, gate A6)", () => {
    const reg = registry();
    const local = initRepo("offline");
    expect(reg.register(local)).toEqual({ name: "offline", repo: local });
  });
  it("comes back after a restart: a new registry reads the file and trusts its repos again, logging and skipping one that is gone", () => {
    const file = join(tmpDir(), "projects.json");
    const keep = withOrigin("keep"); const gone = withOrigin("gone");
    const first = registry(file); first.register(keep); first.register(gone);
    rmSync(gone, { recursive: true, force: true });
    const logs: string[] = [];
    const again = registry(file, (m) => logs.push(m)); again.trustAll();
    expect(again.get("keep")).toEqual({ repo: keep });
    expect(again.names().sort()).toEqual(["gone", "keep"]);
    expect(logs.join("\n")).toMatch(/project gone: .*skipped/);
  });
  it("keeps a corrupt projects.json aside instead of losing it", () => {
    const file = join(tmpDir(), "projects.json"); writeFileSync(file, "{ not json");
    const logs: string[] = [];
    const reg = registry(file, (m) => logs.push(m));
    expect(reg.names()).toEqual([]);
    expect(logs.join("\n")).toMatch(/projects\.json is not valid JSON/);
    reg.register(withOrigin("fresh"));
    expect(existsSync(`${file}.bad`)).toBe(true);
    expect(readFileSync(`${file}.bad`, "utf8")).toBe("{ not json");
  });
  it("refuses the home folder, or a folder above it, as a project (final review I2)", () => {
    const saved = process.env.HOME;
    try {
      const home = withOrigin("home"); mkdirSync(join(home, "scratch"));
      process.env.HOME = home;
      expect(() => registry().register(join(home, "scratch"))).toThrow(/is your home folder or a folder above it/);
      const top = withOrigin("top"); mkdirSync(join(top, "u", "me"), { recursive: true });
      process.env.HOME = join(top, "u", "me");
      expect(() => registry().register(top)).toThrow(/is your home folder or a folder above it/);
    } finally { process.env.HOME = saved; }
  });
  it("treats a projects.json that is valid JSON but not a map of repos as corrupt (final review I3)", () => {
    for (const bad of ["null", "[]", '{"x": null}', '{"x": {"repo": 3}}']) {
      const file = join(tmpDir(), "projects.json"); writeFileSync(file, bad);
      const logs: string[] = [];
      const reg = registry(file, (m) => logs.push(m));
      expect(reg.names()).toEqual([]);
      expect(() => reg.trustAll()).not.toThrow();
      expect(logs.join("\n")).toMatch(/projects\.json is not a map of project names to \{ repo \}/);
      expect(reg.register(withOrigin("fresh")).name).toBe("fresh");
      expect(readFileSync(`${file}.bad`, "utf8")).toBe(bad);
      expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toEqual(["fresh"]);
    }
  });
  it("writes projects.json atomically, through a new file renamed over the old one, readable only by the user (final review M1)", () => {
    const file = join(tmpDir(), "projects.json"); const reg = registry(file);
    reg.register(withOrigin("a"));
    const before = statSync(file).ino;
    reg.register(withOrigin("b"));
    expect(statSync(file).ino).not.toBe(before); // an in-place write keeps the inode, and a crash mid-write leaves a torn file
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["a", "b"]);
  });
  it("does not bring back an entry the human deleted while the plugin runs (final review I4)", () => {
    const file = join(tmpDir(), "projects.json"); const reg = registry(file);
    const a = withOrigin("a"); const b = withOrigin("b"); const c = withOrigin("c");
    reg.register(a); reg.register(b);
    writeFileSync(file, JSON.stringify({ a: { repo: a } }));
    reg.register(c);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["a", "c"]);
    expect(reg.names().sort()).toEqual(["a", "c"]);
  });
});
