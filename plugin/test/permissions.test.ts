import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Identity } from "../server/identity";
import { alwaysAsks, decidePermission, isReadOnlyCommand } from "../server/permissions";
import { tmpDir } from "./helpers";

const ident = (role: Identity["role"], worktree: string | null): Identity =>
  ({ tokenHash: "t", role, project: "p", feature: "f", task: "T1", worktree, workspaceId: null, branch: null, reviewCommit: null, agentId: "a", parentAgentId: null, createdAt: "", retiredAt: null });
const bash = (command: string, extra: Record<string, unknown> = {}) => ({ id: "r", name: "Bash", kind: "tool", input: { command, ...extra } });

describe("decidePermission", () => {
  it("ignores agents that are not SLP roles", () => {
    expect(decidePermission(bash("rm -rf /"), null)).toEqual({ action: "ignore" });
  });
  it("leaves other MCP servers to the human (slp_* tools are preapproved by toolPolicy)", () => {
    expect(decidePermission({ id: "r", name: "CodexMcpElicitation", title: 'Allow the github MCP server to run tool "x"?' }, ident("peer-review", "/w")).action).toBe("deny"); // a background role never waits on a popup (rev 5.16)
    expect(decidePermission({ id: "r", name: "CodexMcpElicitation", title: 'Allow the github MCP server to run tool "x"?' }, ident("lead", "/w")).action).toBe("defer");
  });
  it("denies any tool that touches the SLP or Paseo state dirs, and WebFetch to loopback", () => {
    const opts = { deniedRoots: ["/home/u/.slp", "/home/u/.paseo"], realpath: (p: string) => p };
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/home/u/.paseo/agents/a.json" } }, ident("peer-impl", "/w"), opts).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Grep", input: { path: "/home/u/.slp" } }, ident("lead", "/w"), opts).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "http://127.0.0.1:47320/mcp" } }, ident("lead", "/w"), opts).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "http://localhost:6767/" } }, ident("lead", "/w"), opts).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "https://docs.example.com/" } }, ident("lead", "/w"), opts).action).toBe("allow"); // the Lead reads the web now (rev 5.16)
  });
  it.each(["/Applications/Paseo.app/Contents/Resources/bin/paseo ls", "paseo send x hi", "cd x && paseo ls", "git push origin main", "git commit -m x", "git -c core.hooksPath=/dev/null commit -m x", "git merge main", "git worktree add ../x"])(
    "denies plugin-reserved command: %s", (command) => {
      expect(decidePermission(bash(command), ident("peer-impl", "/w")).action).toBe("deny");
    });
  it("denies requests to leave the sandbox and defers other shell commands", () => {
    expect(decidePermission(bash("npm install", { dangerouslyDisableSandbox: true }), ident("peer-impl", "/w")).action).toBe("deny");
    expect(decidePermission(bash("git status && npm test"), ident("lead", "/w"))).toEqual({ action: "defer", reason: "shell: git status && npm test" });
    expect(decidePermission(bash("git status && npm test"), ident("peer-impl", "/w"))).toMatchObject({ action: "deny", message: expect.stringMatching(/slp_ask/) });
    expect(decidePermission({ id: "r", name: "CodexBash", input: { command: "paseo ls", cwd: "/w" } }, ident("peer-review", "/w")).action).toBe("deny");
  });
  it("lets only a Peer-impl edit, and only inside its worktree after resolving symlinks", () => {
    const root = tmpDir(); const wt = join(root, "wt"); const outside = join(root, "outside");
    mkdirSync(join(wt, "src"), { recursive: true }); mkdirSync(outside); symlinkSync(outside, join(wt, "escape"));
    const peer = ident("peer-impl", wt);
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "src", "new.ts") } }, peer)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Edit", input: { file_path: join(wt, "deep", "missing", "x.ts") } }, peer)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "escape", "x.ts") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "..", "x.ts") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "src", "a.ts") } }, ident("lead", wt))).toEqual({ action: "deny", message: "SLP: role lead does not edit files." });
  });
  it("denies edits to the worktree's .git link", () => {
    const wt = tmpDir(); const peer = ident("peer-impl", wt);
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, ".git") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Edit", input: { file_path: join(wt, ".git", "config") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "paseo.json") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, ".husky", "post-checkout") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, ".claude", "settings.json") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Edit", input: { file_path: join(wt, ".codex", "config.toml") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, ".mcp.json") } }, peer).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, ".github", "ci.yml") } }, peer).action).toBe("allow");
  });
  it("denies case, Unicode and bare-name variants of protected paths (macOS folds case and ſ to s)", () => {
    const wt = tmpDir(); const peer = ident("peer-impl", wt);
    for (const p of [join(wt, ".CLAUDE", "settings.json"), join(wt, "Paseo.json"), join(wt, ".huſky", "pre-commit"), join(wt, ".claude"), join(wt, ".GIT", "config")]) {
      expect(decidePermission({ id: "r", name: "Write", input: { file_path: p } }, peer).action, p).toBe("deny");
    }
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "src", ".claude-notes.md") } }, peer)).toEqual({ action: "allow" });
  });
  it("denies protected paths at any depth, not only at the repo root", () => {
    const wt = tmpDir(); const peer = ident("peer-impl", wt);
    for (const p of [join(wt, "pkg", ".claude", "settings.json"), join(wt, "pkg", ".mcp.json"), join(wt, "a", "b", ".codex", "config.toml"), join(wt, "docs", "paseo.json"), join(wt, "frontend", ".husky", "pre-commit")]) {
      expect(decidePermission({ id: "r", name: "Write", input: { file_path: p } }, peer).action, p).toBe("deny");
    }
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "src", "claude", "x.ts") } }, peer)).toEqual({ action: "allow" });
  });
  it("checks every path key of a write, not only the first one present", () => {
    const root = tmpDir(); const wt = join(root, "wt"); const outside = join(root, "outside");
    mkdirSync(join(wt, "src"), { recursive: true }); mkdirSync(outside);
    const peer = ident("peer-impl", wt);
    const edit = (input: Record<string, unknown>) => decidePermission({ id: "r", name: "NotebookEdit", input }, peer);
    expect(edit({ file_path: join(wt, "src", "a.ipynb"), notebook_path: join(outside, "n.ipynb") }).action).toBe("deny");
    expect(edit({ notebook_path: join(wt, "src", "a.ipynb"), path: join(outside, "n.ipynb") }).action).toBe("deny");
    expect(edit({ file_path: join(wt, "src", "a.ipynb"), notebook_path: join(wt, ".claude", "n.ipynb") }).action).toBe("deny");
    expect(edit({ file_path: join(wt, "src", "a.ipynb"), notebook_path: join(wt, "src", "b.ipynb") })).toEqual({ action: "allow" });
    expect(edit({ notebook_path: join(wt, "src", "b.ipynb") })).toEqual({ action: "allow" });
    expect(edit({}).action).toBe("deny");
    expect(edit({ file_path: "" }).action).toBe("deny");
  });
  it("denies writes through dangling symlinks, symlink loops and raw .. segments", () => {
    const root = tmpDir(); const wt = join(root, "wt"); const outside = join(root, "outside");
    mkdirSync(join(wt, "src"), { recursive: true }); mkdirSync(outside);
    writeFileSync(join(wt, "src", "real.ts"), "");
    symlinkSync(join(outside, "nonexistent.txt"), join(wt, "dangling.txt"));
    symlinkSync(join(outside, "nonexistent-dir"), join(wt, "dangdir"));
    symlinkSync(join(wt, "loop"), join(wt, "loop"));
    symlinkSync(outside, join(wt, "escape"));
    symlinkSync(join(wt, "src", "real.ts"), join(wt, "alias.ts"));
    const peer = ident("peer-impl", wt);
    const write = (file_path: string) => decidePermission({ id: "r", name: "Write", input: { file_path } }, peer).action;
    expect(write(join(wt, "dangling.txt"))).toBe("deny");
    expect(write(join(wt, "dangdir", "x.ts"))).toBe("deny");
    expect(write(join(wt, "loop"))).toBe("deny");
    expect(write(join(wt, "loop", "x.ts"))).toBe("deny");
    expect(write(`${wt}/escape/../x.ts`)).toBe("deny");
    expect(write(join(wt, "alias.ts"))).toBe("allow");
  });
  it("denies state dirs however the path is spelled: ~, case, Unicode, relative", () => {
    const home = homedir();
    const opts = { deniedRoots: [join(home, ".paseo")], realpath: (p: string) => p };
    const read = (file_path: string) => decidePermission({ id: "r", name: "Read", input: { file_path } }, ident("peer-impl", "/w"), opts).action;
    expect(read("~/.paseo/agents/a.json")).toBe("deny");
    expect(read(`${home}/.PASEO/x`)).toBe("deny");
    expect(read(`${home}/.paſeo/x`)).toBe("deny");
    const wt = tmpDir();
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: ".slp/x" } }, ident("lead", wt), { deniedRoots: [join(wt, ".slp")], realpath: (p: string) => p }).action).toBe("deny");
  });
  it("accepts /tmp paths that resolve inside a /private/tmp worktree", () => {
    const viaTmp = mkdtempSync("/tmp/slp-wt-");          // on macOS /tmp is a symlink to /private/tmp
    const wt = realpathSync(viaTmp);
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(viaTmp, "a.ts") } }, ident("peer-impl", wt))).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Write", input: { file_path: join(wt, "a.ts") } }, ident("peer-impl", viaTmp))).toEqual({ action: "allow" });
  });
  it("defers everything else", () => {
    expect(decidePermission({ id: "r", name: "AskUserQuestion", kind: "question" }, ident("lead", "/w"))).toEqual({ action: "defer", reason: "question: AskUserQuestion" });
    expect(decidePermission({ id: "r", name: "AskUserQuestion", kind: "question" }, ident("peer-impl", "/w")).action).toBe("deny");
  });
});

describe("decidePermission rev 5.9", () => {
  const claude = { deniedRoots: ["/home/u/.slp", "/home/u/.paseo"], vendor: "claude" as const, readRoots: ["/repo", "/wts/p"], realpath: (p: string) => p };
  const codex = { ...claude, vendor: "codex" as const };
  it("allows a Claude role's sandboxed shell, compound commands included (T21 B-8)", () => {
    for (const command of ["cd /wts/p/feat && npm test >/dev/null 2>&1; echo $?", "out=$(npm test 2>&1); rc=$?", "printf x > src/a.js && npm test | grep ok", "cat > f <<'EOF'\nx\nEOF"]) {
      expect(decidePermission(bash(command), ident("lead", "/wts/p/feat"), claude)).toEqual({ action: "allow" });
    }
  });
  it.each(["bash -c 'paseo ls'", "echo $(git push origin main)", "true && git -c a=b commit -m x", "sh -c \"git merge main\"", "\"paseo\" ls", "pa\"\"seo ls", "p\\aseo ls", "git -C /repo commit -m x", "git --git-dir=/repo/.git push", "git --no-pager -c x=y merge main", "git -C '/repo with spaces' commit -m x"])(
    "still denies a reserved command hidden in a compound command: %s", (command) => {
      expect(decidePermission(bash(command), ident("peer-impl", "/wts/p/T1"), claude).action).toBe("deny");
    });
  it("denies a Claude request to leave the sandbox even when shell is auto-allowed", () => {
    expect(decidePermission(bash("npm install", { dangerouslyDisableSandbox: true }), ident("peer-impl", "/wts/p/T1"), claude).action).toBe("deny");
  });
  it("denies every Codex shell approval: for Codex it asks to run outside the sandbox", () => {
    expect(decidePermission({ id: "r", name: "exec_command", input: { command: "npm test" } }, ident("peer-review", "/wts/p/rev"), codex).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "CodexBash", input: { command: "cat x" } }, ident("peer-review", "/wts/p/rev"), codex).action).toBe("deny");
  });
  it("denies Paseo's own MCP tools (T21 B-3)", () => {
    expect(decidePermission({ id: "r", name: "mcp__paseo__create_terminal", input: {} }, ident("lead", "/wts/p/feat"), claude).action).toBe("deny");
  });
  it("allows reads inside the repo and the project's SLP worktrees, leaves other reads to the human", () => {
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/wts/p/T1/test/a.test.js" } }, ident("lead", "/wts/p/feat"), claude)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Grep", input: { path: "/repo/src", pattern: "x" } }, ident("supervisor", null), claude)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Glob", input: { pattern: "**/*.ts" } }, ident("lead", "/wts/p/feat"), claude)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/etc/hosts" } }, ident("lead", "/wts/p/feat"), claude).action).toBe("defer");
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/wts/other/x.ts" } }, ident("lead", "/wts/p/feat"), claude).action).toBe("defer");
  });
  it("leaves a Glob whose pattern reaches outside to the human", () => {
    for (const input of [{ pattern: "/home/u/.paseo/**" }, { path: "/repo", pattern: "/etc/**" }, { pattern: "~/.ssh/*" }, { path: "/repo", pattern: "../**/*.env" }]) {
      expect(decidePermission({ id: "r", name: "Glob", input }, ident("lead", "/wts/p/feat"), claude).action).toBe("defer");
    }
  });
  it("still allows ordinary read-only git and commands that only mention a reserved word", () => {
    for (const command of ["git log --oneline -5", "git diff HEAD~1 -- src/commit.ts", "git status --short"]) {
      expect(decidePermission(bash(command), ident("peer-impl", "/wts/p/T1"), claude)).toEqual({ action: "allow" });
    }
  });
  it("does not allow a read that escapes the worktree through a symlink", () => {
    const root = tmpDir(); const wt = join(root, "wt"); const outside = join(root, "secret");
    mkdirSync(wt); mkdirSync(outside); writeFileSync(join(outside, "notes.txt"), "x"); symlinkSync(outside, join(wt, "escape"));
    const opts = { deniedRoots: [], vendor: "claude" as const, readRoots: [wt] };
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: join(wt, "escape", "notes.txt") } }, ident("lead", wt), opts).action).toBe("defer");
  });
  it("denies every role's read of a secret file inside the repo, env templates still allowed (C1)", () => {
    for (const role of ["lead", "supervisor", "peer-impl"] as const) {
      expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/repo/.env" } }, ident(role, "/wts/p/feat"), claude), role).toMatchObject({ action: "deny" });
    }
    expect(decidePermission({ id: "r", name: "Grep", input: { path: "/wts/p/feat/config/server.key", pattern: "x" } }, ident("lead", "/wts/p/feat"), claude)).toMatchObject({ action: "deny" });
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: "/repo/.env.example" } }, ident("lead", "/wts/p/feat"), claude)).toEqual({ action: "allow" });
  });
  it("denies a read that reaches a secret file through a symlink with a harmless name (C1)", () => {
    const root = tmpDir(); writeFileSync(join(root, ".env"), "K=1\n"); symlinkSync(join(root, ".env"), join(root, "notes.txt"));
    expect(decidePermission({ id: "r", name: "Read", input: { file_path: join(root, "notes.txt") } }, ident("lead", root), { deniedRoots: [], vendor: "claude", readRoots: [root] })).toMatchObject({ action: "deny" });
  });
});

describe("rev 5.16 decisions by role and mode", () => {
  const sup = (modeId: string | null) => ({ deniedRoots: ["/home/u/.slp", "/home/u/.paseo"], vendor: "claude" as const, modeId, hostRoot: "/repo", realpath: (p: string) => p, readRoots: ["/repo"] });
  it("asks the human for a background role's request only by denying it with a pointer to the Lead", () => {
    for (const role of ["peer-impl", "peer-review"] as const) {
      const d = decidePermission({ id: "r", name: "WebFetch", input: { url: "https://docs.example.com/" } }, ident(role, "/w"), { deniedRoots: [] });
      expect(d).toMatchObject({ action: "deny" });
      expect((d as { message: string }).message).toMatch(/slp_ask/);
    }
  });
  it("denies a Peer's SandboxNetworkAccess request with the slp_ask pointer", () => {
    const d = decidePermission({ id: "r", name: "SandboxNetworkAccess", input: { host: "example.com" } }, ident("peer-impl", "/w"), { deniedRoots: [], vendor: "claude" });
    expect(d).toMatchObject({ action: "deny" });
    expect((d as { message: string }).message).toMatch(/slp_ask/);
  });
  it("lets the Lead read the web and its allowed MCP servers without asking, loopback still denied", () => {
    const o = { deniedRoots: [], mcpAllowed: ["context7"] };
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "https://docs.example.com/" } }, ident("lead", "/w"), o)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "WebSearch", input: { query: "pnpm offline" } }, ident("lead", "/w"), o)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "mcp__context7__query-docs", input: {} }, ident("lead", "/w"), o)).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "mcp__github__create_pr", input: {} }, ident("lead", "/w"), o).action).toBe("defer");
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "http://127.0.0.1:47320/mcp" } }, ident("lead", "/w"), o).action).toBe("deny");
  });
  it("runs Supervisor shell by mode", () => {
    const s = ident("supervisor", null);
    expect(decidePermission(bash("git status"), s, sup("default"))).toEqual({ action: "allow" });
    expect(decidePermission(bash("pnpm add zod"), s, sup("default")).action).toBe("defer");
    expect(decidePermission(bash("pnpm add zod"), s, sup("acceptEdits"))).toEqual({ action: "allow" });
    expect(decidePermission(bash("git commit -m deps"), s, sup("auto"))).toEqual({ action: "allow" });
    expect(decidePermission(bash("git reset --hard HEAD~1"), s, sup("auto")).action).toBe("defer");
    expect(decidePermission(bash("rm -rf dist"), s, sup("acceptEdits")).action).toBe("defer");
    expect(decidePermission(bash("rm -rf dist"), s, sup("bypassPermissions"))).toEqual({ action: "allow" });
    expect(decidePermission(bash("git status"), s, sup("plan"))).toEqual({ action: "allow" });
  });
  it("in Plan mode runs read-only commands and refuses the rest with a pointer to the mode, no popup (final review M1)", () => {
    const s = ident("supervisor", null);
    for (const d of [decidePermission(bash("pnpm add zod"), s, sup("plan")), decidePermission({ id: "r", name: "Edit", input: { file_path: "/repo/src/a.ts" } }, s, sup("plan"))]) {
      expect(d).toMatchObject({ action: "deny" });
      expect((d as { message: string }).message).toMatch(/Plan mode.*ask the human to switch the mode/);
    }
  });
  it.each(["git update-index --add --cacheinfo 100755,abc,.husky/pre-commit", "printf x | git hash-object -w --stdin", "git hash-object --stdin -w", "git read-tree abc", "git commit-tree abc -m x", "git update-ref refs/heads/main abc", "git apply --cached p.diff"])(
    "asks before index-writing git plumbing in Accept File Edits (final review I5): %s", (c) => {
      expect(decidePermission(bash(c), ident("supervisor", null), sup("acceptEdits")).action).toBe("defer");
    });
  it("still runs plain hash-object and apply without asking in Accept File Edits", () => {
    for (const c of ["git hash-object README.md", "git apply p.diff"]) expect(decidePermission(bash(c), ident("supervisor", null), sup("acceptEdits"))).toEqual({ action: "allow" });
  });
  it("treats an unknown or unreadable mode like Always Ask, never like Bypass", () => {
    const s = ident("supervisor", null);
    for (const m of [null, "", "yolo"]) {
      expect(decidePermission(bash("pnpm add zod"), s, sup(m)).action).toBe("defer");
      expect(decidePermission(bash("ls"), s, sup(m))).toEqual({ action: "allow" });
    }
  });
  it("never auto-runs a write hidden behind a read-only first word in Always Ask", () => {
    const s = ident("supervisor", null);
    for (const c of ["cat x > y", "ls; rm -rf z", "find . -delete", "echo $(rm x)"]) expect(decidePermission(bash(c), s, sup("default")).action).toBe("defer");
  });
  it("lets the Supervisor use the MCP servers the human allowed, and shows slp_host_run's command", () => {
    const s = ident("supervisor", null);
    expect(decidePermission({ id: "r", name: "mcp__context7__query-docs", input: {} }, s, { ...sup("default"), mcpAllowed: ["context7"] })).toEqual({ action: "allow" });
    expect(decidePermission({ id: "r", name: "mcp__context7__query-docs", input: {} }, s, sup("default")).action).toBe("defer");
  });
  it("still denies plugin-only and outward commands for the Supervisor in every mode", () => {
    const s = ident("supervisor", null);
    for (const c of ["git push origin main", "paseo ls", "git worktree add ../x", "git -C /repo push"]) expect(decidePermission(bash(c), s, sup("bypassPermissions")).action).toBe("deny");
    expect(decidePermission(bash("ls", { dangerouslyDisableSandbox: true }), s, sup("bypassPermissions")).action).toBe("deny");
  });
  it("lets the Supervisor edit inside the repo by mode, never .git, protected, secret or outside files", () => {
    const s = ident("supervisor", null);
    const edit = (file_path: string, m: string) => decidePermission({ id: "r", name: "Edit", input: { file_path } }, s, sup(m));
    expect(edit("/repo/.env.example", "acceptEdits")).toEqual({ action: "allow" });
    expect(edit("/repo/package.json", "default").action).toBe("defer");
    for (const p of ["/repo/.git/config", "/repo/.husky/pre-commit", "/repo/.claude/settings.json", "/repo/.env", "/elsewhere/x.txt"]) expect(edit(p, "bypassPermissions").action).toBe("deny");
  });
  it("denies a Supervisor edit of .git through a case-changed repo path", () => {
    const s = ident("supervisor", null);
    for (const p of ["/REPO/.git/hooks/pre-commit", "/Repo/.GIT/config", "/REPO/.husky/pre-commit"]) expect(decidePermission({ id: "r", name: "Edit", input: { file_path: p } }, s, sup("bypassPermissions")).action).toBe("deny");
    expect(decidePermission({ id: "r", name: "Edit", input: { file_path: "/REPO/src/a.ts" } }, s, sup("acceptEdits"))).toEqual({ action: "allow" });
  });
  it("denies the Lead's WebFetch to every loopback spelling", () => {
    for (const url of ["http://localhost.:6767/", "http://app.localhost:6767/", "http://[::ffff:127.0.0.1]:6767/", "http://[::ffff:7f00:1]/", "http://[::1]/", "http://0.0.0.0/", "http://127.1.2.3/", "http://LOCALHOST/"])
      expect(decidePermission({ id: "r", name: "WebFetch", input: { url } }, ident("lead", "/w"), { deniedRoots: [] }).action, url).toBe("deny");
  });
  it("shows the command in the popup reason for slp_host_run", () => {
    const d = decidePermission({ id: "r", name: "mcp__slp__slp_host_run", input: { command: "node scripts/real-run.mjs", why: "real run" } }, ident("supervisor", null), sup("default"));
    expect(d).toEqual({ action: "defer", reason: "host: node scripts/real-run.mjs" });
  });
});

describe("isReadOnlyCommand / alwaysAsks", () => {
  it.each(["git status", "git log -5 --oneline", "git diff HEAD~1 -- src", "ls -la", "cat package.json | head -20", "cd src && ls", "grep -rn foo src 2>/dev/null", "rg -n bar", "find . -name '*.ts'", "sed -n 1,20p a.ts", "git -C /repo show HEAD:package.json", "grep -nE 'a|b' f | head", "diff a b", "git merge-base --is-ancestor abc main && echo Y || echo N", "sed -n '5p' f", "sed -n '1,$p' f", "sort -rn", "sort -t, -k2 a", "git log | sort | uniq -c", "tree -L 2 -I node_modules", "sed -n '$p' f", "awk -F: '{print $1}' /etc/passwd", "git log --oneline -5", "grep '#' f", "rg --pretty foo", "sort -t ' ' -k2 a", "awk -F ' ' '{print $2}' a", "cat a >/dev/null 2>&1", "ls test/* 2>&1|head", "grep -lE 'x' *.jsonl 2>/dev/null | head"])("read-only: %s", (c) => expect(isReadOnlyCommand(c)).toBe(true));
  it.each(["cat a > b", "ls; rm -rf z", "find . -delete", "find . -exec rm {} +", "echo $(rm x)", "echo `rm x`", "sed -i s/a/b/ f", "git checkout main", "pnpm install", "tee out.txt", "git branch -D x", "ls\nrm x", "ls & rm x", "echo \\\"; rm x; \\\"", "echo \"unbalanced", "sort -o f f", "find . -fprint out", "awk 'BEGIN{system(\"rm x\")}'", "ls # \x27\nrm -rf z # \x27", "find . -f\\\nls out", "sed -n 'w f' a", "sed -n 's/a/b/w f' a", "sed -n -i s/a/b/ f", "sed -n --in-place s/a/b/ f", "sed -n '1e rm x' a", "awk 'BEGIN{print \"rm x\" | \"sh\"}'", "awk 'BEGIN{\"rm x\" | getline}'", "awk 'BEGIN{x=1; system(\"rm x\")}'", "awk -f prog.awk", "git diff --output=f", "git log --output=f", "git show HEAD --output=f", "git log -p --output f", "uniq in.txt out.txt", "tree -o out.txt", "sort -oout.txt a", "sort -uo out.txt a", "rg --pre ./evil foo", "find . -okdir rm {} ;", "awk 'BEGIN{sys''tem(\\\"rm x\\\")}'", "awk -v c=rm\\ x BEGIN{sys\\tem\\(c\\)}", "find . -e\\xec rm {} +", "find . -de''lete", "find . -f\\ls out", "sort -'o' x a", "sort -\\o x a", "git log --out''put=f", "rg --p''re ./evil foo", "sort -t'|' -o out.txt a", "tree -I 'node_modules|dist' -o out.txt", "sort --out=x a", "uniq - out.txt", "cat a | uniq - out.txt", "uniq in.txt", "sed -n 1p -e 'w f' a", "sed -n 1p --expression='w f' a", "sed -n 1p -f s.sed a", "sed -n 1p --i f", "ls () ( rm -rf z ); ls", "ls () ( rm -rf z )\nls", "sort --compress-program=./evil -S 1 a", "file -C -m x", "tree -R -L 1 -H .", "awk -E prog.awk", "awk -l ./evil", "awk '@include \"evil.awk\"'", "sort -t ' ' -o out.txt a", "sort -t' ' -o out.txt a", "sort -t\\  -o out.txt a", "tree -I ' ' -o out.txt", "awk -F ' ' -f evil.awk data", "awk -F' ' -f evil.awk data", "awk -v 'x=a b' -f evil.awk data", "awk -F 'a b' -f evil.awk", "awk '@load \"./evil\"'", "file --compile -m x", "file --co -m x",
    // Fix round 4 (ruling R26): whitespace other than space/tab, expansions and escaped separators outside quotes.
    "sort -t\v -o out.txt a", "sort -t\f -o out.txt a", "sort -t\r -o out.txt a", "sort -t\v --compress-program=./evil a", "awk -F\v -f evil.awk data", "tree -I\v -o out.txt", "sort -t\u00a0 -o out.txt a",
    "sort {-o,out.txt} a", "sort ${x:--o} out.txt a", "sort \"${x:--o}\" out.txt a", "sort $'-o' out.txt a", "tree {-o,out.txt}", "tree $'-o' out.txt", "awk {-f,evil.awk} data", "awk ${x:--f} evil.awk data", "sed -n 1p {-i,x}", "sed -n 1p $'-i' x", "file {-C,-m} x",
    "tree . \\; ls -o out.txt", "sed -n 1p \\; ls -i x",
    "echo a#b", // was read-only; an unquoted # is outside the R26 character set
    "sort -k1>/dev/null -o out a", // bash reads -k1 then >/dev/null; stripping 1>/dev/null would leave -k swallowing -o
    "awk 'BEGIN{print 1 >/dev/null; print 2}'", // the /dev/null strip runs on unquoted text only
    "sort *", "sort ''* a", "tree *", "rg foo *", "find *", "git log *", "sed -n 1p *", "file *", "awk '{print}' ?", "sort ^x", // a glob can expand to a file named -o, --pre=x, -delete
    "grep x \"$HOME\"/f", "ls !(x)", "cat <a", "ls\u2028rm x"])("not read-only: %s", (c) => expect(isReadOnlyCommand(c)).toBe(false));
  it.each(["git reset --hard", "git clean -fdx", "git branch -D old", "git checkout -- .", "git restore src/a.ts", "rm -rf node_modules", "rm -fr x", "npm publish", "pnpm publish --access public", "git stash drop", "gem push pkg-1.0.gem", "twine upload dist/*", "cargo publish --allow-dirty"])("always asks: %s", (c) => expect(alwaysAsks(c)).toBe(true));
  it.each(["git commit -m x", "git merge feat/x", "pnpm add zod", "rm file.txt", "git branch -d merged"])("does not always ask: %s", (c) => expect(alwaysAsks(c)).toBe(false));
  it("covers most commands the P2 Supervisor ran (H3)", () => {
    const { commands } = JSON.parse(readFileSync(new URL("./fixtures/p2-supervisor-commands.json", import.meta.url), "utf8")) as { commands: string[] };
    const ro = commands.filter(isReadOnlyCommand);
    expect(ro.length).toBe(22);
  });
});
