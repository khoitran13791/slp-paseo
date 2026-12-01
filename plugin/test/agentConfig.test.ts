import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bindSession, claudeDenyRules, codeThePluginRuns, claudeSandbox, ensureCodexHome, ensureHostRunnerHome, ensureRunnerHome, findSuperpowersDir, hostScope, pluginRoot, roleEnv, secretEnvBlanks, sessionOpen, stripCodexSandbox, transformCreate } from "../server/agentConfig";
import { parseSlpConfig } from "../server/config";
import { headOf, trustRepo } from "../server/git";
import { IdentityRegistry, type Identity } from "../server/identity";
import { ProjectRegistry } from "../server/projects";
import type { Role, RoleSetup } from "../server/roles";
import { initRepo, sh, tmpDir } from "./helpers";

const STATE = ["/home/u/.slp", "/home/u/.paseo"];
const CREDS = [".cargo/credentials", ".cargo/credentials.toml", ".gem/credentials", ".git-credentials", ".netrc", ".docker/config.json", ".kube", ".config/gcloud", ".azure"];
const DENY = [...STATE, ...[".slp", ".paseo", ".npmrc", ".pypirc", ".ssh", ".aws", ".config/gh", ...CREDS].map((p) => join(homedir(), p))];
const PLUGIN_DIR = "/home/u/.claude/plugins/cache/claude-plugins-official/superpowers/6.4.1";
const CODEX_HOME = "/home/u/.slp/codex-home";
const ISOLATION = { additionalDirectories: [] as string[], extraArgs: { "setting-sources": "", "strict-mcp-config": null, "plugin-dir": PLUGIN_DIR }, disallowedTools: ["Agent", "Task", "AskUserQuestion"] };
function deps() {
  const repo = initRepo("demo"); trustRepo(repo); sh(repo, "git", ["remote", "add", "origin", join(tmpDir(), "o.git")]);
  const config = parseSlpConfig({});
  const projects = new ProjectRegistry(join(tmpDir(), "projects.json"));
  const identities = new IdentityRegistry(join(tmpDir(), "ids.json"));
  const setup: RoleSetup = { vendor: { supervisor: "claude", lead: "claude", "peer-impl": "claude", "peer-review": "codex" }, profile: {} };
  const d = { identities, config, projects, setup: () => setup, mcpUrl: () => "http://127.0.0.1:47320/mcp", promptFor: (i: { role: string }) => `PROMPT ${i.role}`, toolNames: (r: Role) => ["slp_state", `slp_${r}`], stateDirs: STATE, claudePluginDir: PLUGIN_DIR as string | null, codexHome: () => CODEX_HOME, worktreeRoot: "/home/u/.slp-worktrees" };
  return { repo, config, identities, d };
}
const ident = (role: Role): Identity => ({ tokenHash: "t", role, project: "demo", feature: "f", task: null, worktree: "/w", workspaceId: null, branch: null, reviewCommit: null, agentId: "a", parentAgentId: null, createdAt: "", retiredAt: null });
function worktree(repo: string, branch: string): string {
  const wt = join(tmpDir(), branch.replaceAll("/", "-"));
  sh(repo, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "-b", branch, wt, "main"]);
  return wt;
}
const peerMeta = { role: "peer-impl" as const, project: "demo", feature: "f", task: "T1", reviewCommit: null, parentAgentId: "lead-1" };

describe("transformCreate", () => {
  it("takes AskUserQuestion away from every Claude role, so the human answers in chat where SLP records it (rev 5.10 G1)", () => {
    const { d, repo } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d);
    expect((out.config.providerOptions as { disallowedTools: string[] }).disallowedTools).toContain("AskUserQuestion");
  });
  it("leaves non-SLP providers untouched", () => {
    const { d } = deps();
    const req = { config: { provider: "claude/claude-haiku-4-5", cwd: "/x" } };
    expect(transformCreate(req, d)).toBe(req);
  });
  it("registers the repo and mints a Supervisor for it, and wires prompt, MCP, tool policy, mode and sandbox", () => {
    const { d, repo, identities } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, mcpServers: { other: { type: "http", url: "u" } } } }, d);
    const token = out.env!.SLP_TOKEN!;
    expect(identities.byToken(token)).toMatchObject({ role: "supervisor", project: "demo", feature: null });
    expect(out.config.modeId).toBeUndefined();
    expect(out.config).toMatchObject({ systemPrompt: "PROMPT supervisor" });
    expect(out.config.mcpServers).toMatchObject({ other: { type: "http", url: "u" }, slp: { type: "http", url: "http://127.0.0.1:47320/mcp", headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } });
    expect(out.config.toolPolicy).toMatchObject({ preapproved: [{ kind: "mcp", server: "slp", tool: "slp_state" }, { kind: "mcp", server: "slp", tool: "slp_supervisor" }] });
    expect(out.config.providerOptions).toMatchObject({ sandbox: { enabled: true, failIfUnavailable: true }, ...ISOLATION, additionalDirectories: [repo] });
    expect(out.env).toMatchObject({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
  });
  it("registers the repo of a new Supervisor's folder, and refuses a folder outside any git repo (rev 5.11)", () => {
    const { d, identities } = deps();
    const other = initRepo("my-app"); sh(other, "git", ["remote", "add", "origin", join(tmpDir(), "o.git")]); mkdirSync(join(other, "src"));
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: join(other, "src") } }, d);
    expect(identities.byToken(out.env!.SLP_TOKEN!)).toMatchObject({ role: "supervisor", project: "my-app" });
    expect(() => transformCreate({ config: { provider: "slp-supervisor", cwd: tmpDir() } }, d)).toThrow(/not inside a git repo/);
  });
  it("keeps the operator's and the repo's settings, hooks and MCP servers out of Claude roles, whatever the caller passed", () => {
    const { d, repo } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, providerOptions: { extraArgs: { "setting-sources": "user,project,local", verbose: null } } } }, d);
    expect((out.config.providerOptions as { extraArgs: unknown }).extraArgs).toEqual({ verbose: null, "setting-sources": "", "strict-mcp-config": null, "plugin-dir": PLUGIN_DIR });
    const bare = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...d, claudePluginDir: null });
    expect((bare.config.providerOptions as { extraArgs: unknown }).extraArgs).toEqual({ "setting-sources": "", "strict-mcp-config": null });
  });
  it("keeps one command chain: no Claude subagents, no Ultra Code, the caller's other disallowed tools kept", () => {
    const { d, repo } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, providerOptions: { disallowedTools: ["WebSearch", "Task"] } } }, d);
    expect((out.config.providerOptions as { disallowedTools: unknown }).disallowedTools).toEqual(["WebSearch", "Task", "Agent", "AskUserQuestion"]);
    expect(() => transformCreate({ config: { provider: "slp-supervisor", cwd: repo, thinkingOptionId: "ultracode" } }, d)).toThrow(/ultracode/);
    expect(transformCreate({ config: { provider: "claude", cwd: repo, thinkingOptionId: "ultracode" } }, d).config.thinkingOptionId).toBe("ultracode");
  });
  it("refuses a Supervisor outside any project and starts one Supervisor per idea, each without a feature yet", () => {
    const { d, repo, identities } = deps();
    expect(() => transformCreate({ config: { provider: "slp-supervisor", cwd: tmpDir() } }, d)).toThrow(/not inside a git repo/);
    const first = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d);
    identities.bind(first.env!.SLP_TOKEN!, "sup-1");
    const second = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d);
    expect(second.env!.SLP_TOKEN).not.toBe(first.env!.SLP_TOKEN);
    expect(identities.byToken(second.env!.SLP_TOKEN!)).toMatchObject({ role: "supervisor", feature: null });
  });
  it("refuses Lead and Peer agents created outside slp_spawn, and mismatched tokens", () => {
    const { d, identities, repo } = deps();
    expect(() => transformCreate({ config: { provider: "slp-lead", cwd: "/x" } }, d)).toThrow(/only be created through slp_spawn/);
    const peer = identities.mint(peerMeta);
    expect(() => transformCreate({ config: { provider: "slp-lead", cwd: worktree(repo, "slp/f/T1-1") }, env: { SLP_TOKEN: peer.token } }, d)).toThrow(/does not match/);
  });
  it("records the worktree and branch Paseo created, and refuses the main checkout", () => {
    const { d, identities, repo } = deps();
    const wt = worktree(repo, "slp/f/T1-1");
    const peer = identities.mint(peerMeta);
    transformCreate({ config: { provider: "slp-peer-impl/claude-sonnet-5", cwd: wt }, env: { SLP_TOKEN: peer.token } }, d);
    expect(identities.byToken(peer.token)).toMatchObject({ worktree: wt, branch: "slp/f/T1-1" });
    const other = identities.mint({ ...peerMeta, task: "T2" });
    expect(() => transformCreate({ config: { provider: "slp-peer-impl", cwd: repo }, env: { SLP_TOKEN: other.token } }, d)).toThrow(/did not create a worktree/);
  });
  it("sees through a symlinked path: an alias of the main checkout is still refused, an alias of a worktree is recorded by its real path", () => {
    const { d, identities, repo } = deps();
    const alias = join(tmpDir(), "main-alias"); symlinkSync(repo, alias);
    const peer = identities.mint(peerMeta);
    expect(() => transformCreate({ config: { provider: "slp-peer-impl", cwd: alias }, env: { SLP_TOKEN: peer.token } }, d)).toThrow(/did not create a worktree/);
    const lead = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "sup" });
    expect(() => transformCreate({ config: { provider: "slp-lead", cwd: alias }, env: { SLP_TOKEN: lead.token } }, d)).toThrow(/did not create a worktree/);

    const wt = worktree(repo, "slp/f/T1-1");
    const wtAlias = join(tmpDir(), "wt-alias"); symlinkSync(wt, wtAlias);
    const impl = identities.mint({ ...peerMeta, task: "T2" });
    const out = transformCreate({ config: { provider: "slp-peer-impl", cwd: wtAlias }, env: { SLP_TOKEN: impl.token } }, d);
    expect(out.config.cwd).toBe(wtAlias); // Paseo owns cwd; only SLP's own decisions use the real path
    expect((out.config.providerOptions as { sandbox: { filesystem: unknown } }).sandbox.filesystem).toEqual({ denyWrite: [join(realpathSync(wt), ".git")], denyRead: DENY });
    expect((out.config.providerOptions as { additionalDirectories: unknown }).additionalDirectories).toEqual([realpathSync(wt)]);
    expect(identities.byToken(impl.token)).toMatchObject({ worktree: realpathSync(wt), branch: "slp/f/T1-1" });
  });
  it("gives a Peer-impl no network by default and only the domains the human opts in to, and denies writing the .git link and reading state dirs (rev 5.14, M-13)", () => {
    const { d, identities, repo } = deps();
    const wt0 = worktree(repo, "slp/f/T1-0");
    const first = transformCreate({ config: { provider: "slp-peer-impl/claude-sonnet-5", cwd: wt0 }, env: { SLP_TOKEN: identities.mint(peerMeta).token } }, d);
    expect((first.config.providerOptions as { sandbox: { network: unknown } }).sandbox.network).toEqual({ allowedDomains: [], allowLocalBinding: false });
    d.config.sandbox.claudeAllowedDomains = ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org"];
    const wt = worktree(repo, "slp/f/T1-1");
    const peer = identities.mint(peerMeta);
    const out = transformCreate({ config: { provider: "slp-peer-impl/claude-sonnet-5", cwd: wt }, env: { SLP_TOKEN: peer.token } }, d);
    expect((out.config.providerOptions as { sandbox: unknown }).sandbox).toEqual({ enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: { denyWrite: [join(wt, ".git")], denyRead: DENY }, network: { allowedDomains: ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org"], allowLocalBinding: false } });
  });
  it("drops sandbox and profile keys that a Codex request brings in", () => {
    expect(stripCodexSandbox({ sandbox_mode: "danger-full-access", default_permissions: ":danger", permissions: {}, model_reasoning_effort: "high" })).toEqual({ model_reasoning_effort: "high" });
  });
  it("configures a Codex reviewer with no legacy sandbox, so its CODEX_HOME profile decides, at exactly the review commit", () => {
    const { d, identities, repo } = deps();
    const wt = worktree(repo, "slp/f/review-T1-1");
    const rev = identities.mint({ ...peerMeta, role: "peer-review", reviewCommit: headOf(wt) });
    const out = transformCreate({ config: { provider: "slp-peer-review", cwd: wt, modeId: "auto", providerOptions: { sandbox_mode: "workspace-write" } }, env: { SLP_TOKEN: rev.token } }, d);
    expect(out.config.modeId).toBeUndefined();
    expect(out.config.providerOptions).toEqual({ approval_policy: "on-request", sandbox_workspace_write: { network_access: false } });
    expect(out.env).toMatchObject({ CODEX_HOME, SLP_TOKEN: rev.token });
    expect(out.env).not.toHaveProperty("CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD");
    const stale = identities.mint({ ...peerMeta, role: "peer-review", reviewCommit: "0".repeat(40) });
    expect(() => transformCreate({ config: { provider: "slp-peer-review", cwd: worktree(repo, "slp/f/review-T1-2") }, env: { SLP_TOKEN: stale.token } }, d)).toThrow(/not at the review commit/);
  });
});

describe("ensureCodexHome", () => {
  it("writes a Codex home whose default profile denies reading the state dirs", () => {
    const src = tmpDir(); writeFileSync(join(src, "auth.json"), "{}");
    const dir = ensureCodexHome(join(tmpDir(), "codex-home"), src, ["/h/.slp", "/h/.paseo"]);
    const toml = readFileSync(join(dir, "config.toml"), "utf8");
    expect(toml).toContain('default_permissions = "slp-review"');
    expect(toml).toContain('[permissions.slp-review.filesystem]');
    expect(toml).toContain('"/h/.paseo" = "deny"');
    expect(toml).not.toContain("trust_level");
  });
  it("writes a runner home with the slp-verify profile", () => {
    const dir = ensureRunnerHome(join(tmpDir(), "runner"), ["/h/.slp"]);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).toContain('[permissions.slp-verify]\nextends = ":workspace"');
  });
  it("keeps files that run code later read-only in the host profile, and deny still listed", () => {
    const repo = initRepo(); trustRepo(repo); mkdirSync(join(repo, ".husky")); writeFileSync(join(repo, ".husky", "pre-commit"), "x"); sh(repo, "git", ["add", ".husky"]); sh(repo, "git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "h"]);
    const toml = readFileSync(join(ensureHostRunnerHome(join(tmpDir(), "host"), ["/s/.slp"], "/wts", repo), "config.toml"), "utf8");
    for (const p of [join(homedir(), ".gitconfig"), join(homedir(), "Library/LaunchAgents"), join(repo, ".git/hooks"), join(repo, ".git/config"), join(repo, ".husky")]) expect(toml).toContain(`${JSON.stringify(p)} = "read"`);
    // A rewritten worktree commondir or worktree config would reach the plugin's own git, outside every sandbox (final review I1).
    for (const p of [".git/worktrees", ".git/modules", ".git/config.worktree", ".git/info"]) expect(toml).toContain(`${JSON.stringify(join(repo, p))} = "read"`);
    for (const d of [".slp", ".paseo", ".ssh", ".config/gh"]) expect(toml).toContain(`${JSON.stringify(join(homedir(), d))} = "deny"`);
    expect(toml.indexOf('"write"')).toBeLessThan(toml.indexOf('= "read"'));
    expect(toml.indexOf('= "read"')).toBeLessThan(toml.indexOf('= "deny"'));
  });
  it("writes the host runner home: proxy on, every domain, loopback off, home writable, worktrees read-only, deny paths denied", () => {
    const repo0 = initRepo(); trustRepo(repo0);
    const dir = ensureHostRunnerHome(join(tmpDir(), "host"), ["/s/.slp", "/s/state"], "/wts", repo0);
    const toml = readFileSync(join(dir, "config.toml"), "utf8");
    expect(toml).toContain("network_proxy = true");
    expect(toml).toContain('"*" = "allow"');
    expect(toml).toContain("allow_local_binding = false");
    expect(toml).toContain(`${JSON.stringify(homedir())} = "write"`);
    expect(toml).toContain('"/wts" = "read"');
    for (const p of ["/s/.slp", "/s/state", ...[".slp", ".paseo", ".ssh", ".config/gh"].map((d) => join(homedir(), d))]) expect(toml).toContain(`${JSON.stringify(p)} = "deny"`);
    expect(toml).not.toContain("auth.json");
  });
  it("adds sandbox.denyRead and the built-in credential paths to the Claude sandbox's denyRead", () => {
    const cfg = parseSlpConfig({ sandbox: { denyRead: ["~/.slp", "~/.ssh"] } }); // a config.json written before the credential list
    const sb = claudeSandbox(ident("lead"), cfg, "/w", ["/state/.slp"]) as { filesystem: { denyRead: string[] } };
    expect(sb.filesystem.denyRead).toEqual(["/state/.slp", ...[".slp", ".ssh", ...CREDS].map((p) => join(homedir(), p))]);
  });
  it("denies the credential paths and the new secret names to the Lead's file tools too (final review I3)", () => {
    const { d, repo, identities } = deps();
    const wt = worktree(repo, "feat/f");
    const { token } = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "sup" });
    d.projects.register(repo);
    const po = transformCreate({ config: { provider: "slp-lead", cwd: wt }, env: { SLP_TOKEN: token } }, d).config.providerOptions as { sandbox: Record<string, any>; settings: { permissions: { deny: string[] } } };
    const root = d.projects.get("demo")!.repo; const h = homedir();
    expect(po.sandbox.filesystem.denyRead).toEqual(expect.arrayContaining(CREDS.map((p) => join(h, p))));
    expect(po.settings.permissions.deny).toEqual(expect.arrayContaining([`Read(/${join(h, ".kube")}/**)`, `Read(/${join(h, ".cargo/credentials.toml")})`, ...[".envrc", ".netrc", ".pgpass", "*.pfx", "*.jks"].map((g) => `Read(/${root}/**/${g})`)]));
    expect(po.settings.permissions.deny).not.toContain(`Read(/${root}/**/.npmrc)`);
  });
  it("shares only auth.json, rewrites config.toml on every call, and fails without a Codex login", () => {
    const source = tmpDir(); writeFileSync(join(source, "auth.json"), "{}"); writeFileSync(join(source, "config.toml"), "[mcp_servers.cua_repl]\ncommand = \"x\"\n");
    const dir = join(tmpDir(), "codex-home");
    expect(ensureCodexHome(dir, source, [])).toBe(dir);
    expect(lstatSync(join(dir, "auth.json")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dir, "auth.json"))).toBe(join(source, "auth.json"));
    expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toMatch(/^\[(mcp_servers|projects)/m);
    writeFileSync(join(dir, "config.toml"), `[projects."/x"]\ntrust_level = "trusted"\n`); // Codex may record trust here
    ensureCodexHome(dir, source, []);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toMatch(/trust_level/);
    expect(() => ensureCodexHome(join(tmpDir(), "h"), tmpDir(), [])).toThrow(/log in to Codex/);
  });
});

describe("findSuperpowersDir", () => {
  it("picks the newest numeric version and returns null when Superpowers is absent", () => {
    const home = tmpDir(); const root = join(home, "plugins", "cache", "claude-plugins-official", "superpowers");
    for (const v of ["6.4.1", "6.10.0", "6.9.9", "notes"]) mkdirSync(join(root, v), { recursive: true });
    expect(findSuperpowersDir(home)).toBe(join(root, "6.10.0"));
    expect(findSuperpowersDir(tmpDir())).toBeNull();
  });
});

describe("bindSession", () => {
  it("binds the token from env to the agent id and ignores agents without a token", () => {
    const { identities } = deps();
    const lead = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "sup" });
    bindSession({ agentId: "lead-1", env: { SLP_TOKEN: lead.token } }, identities);
    expect(identities.byAgent("lead-1")?.tokenHash).toBe(lead.tokenHash);
    expect(() => bindSession({ agentId: "x", env: {} }, identities)).not.toThrow();
  });
});

describe("sessionOpen (rev 5.10 F6)", () => {
  const base = { workspaceId: null, cwd: "/w", purpose: "interactive" as const };
  it("gives an SLP role its env back at every session open, refresh included, and binds the token at create", () => {
    const { identities, d } = deps();
    const rev = identities.mint({ role: "peer-review", project: "demo", feature: "f", task: "T1", reviewCommit: "abc", parentAgentId: "lead-1" });
    expect(sessionOpen({ ...base, agentId: "rev-1", provider: "slp-peer-review", reason: "create", env: { SLP_TOKEN: rev.token } }, d)?.env).toEqual({ SLP_TOKEN: rev.token, CODEX_HOME });
    expect(identities.byAgent("rev-1")?.tokenHash).toBe(rev.tokenHash);
    expect(sessionOpen({ ...base, agentId: "rev-1", provider: "slp-peer-review", reason: "refresh", env: {} }, d)?.env).toEqual({ CODEX_HOME });
    expect(sessionOpen({ ...base, agentId: "lead-1", provider: "slp-lead/claude-opus-5-5", reason: "resume", env: { KEEP: "1" } }, d)?.env).toMatchObject({ KEEP: "1", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
  });
  it("leaves a non-SLP session alone, and still restores env for a retired SLP agent (Review Focus)", () => {
    const { identities, d } = deps();
    expect(sessionOpen({ ...base, agentId: "x", provider: "codex/gpt-5.5", reason: "refresh", env: { A: "1" } }, d)).toBeUndefined();
    const rev = identities.mint({ role: "peer-review", project: "demo", feature: "f", task: "T1", reviewCommit: "abc", parentAgentId: "lead-1" });
    identities.bind(rev.token, "rev-2");
    identities.retire(rev.tokenHash);
    expect(sessionOpen({ ...base, agentId: "rev-2", provider: "slp-peer-review", reason: "refresh", env: {} }, d)?.env).toEqual({ CODEX_HOME });
  });
});

const PLUGIN_ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), ".."));
describe("code the plugin runs outside every sandbox (final review I2)", () => {
  /** A temp PATH: git as a plain script, codex linked into a fake node_modules package with an env-node shebang, and a node. */
  function fakePath(): { bin: string; pkg: string } {
    const root = tmpDir(); const bin = join(root, "bin"); const pkg = join(root, "lib", "node_modules", "@acme", "runner");
    mkdirSync(bin); mkdirSync(join(pkg, "bin"), { recursive: true });
    const exe = (p: string, body: string) => { writeFileSync(p, body); chmodSync(p, 0o755); };
    exe(join(bin, "git"), "#!/bin/sh\n");
    exe(join(bin, "node"), "#!/bin/sh\n");
    exe(join(pkg, "bin", "runner.js"), "#!/usr/bin/env node\nconsole.log(1)\n");
    symlinkSync("../lib/node_modules/@acme/runner/bin/runner.js", join(bin, "codex"));
    return { bin, pkg };
  }
  it("protects the plugin root, git, the runner's package and the node an env-node script runs on; skips what PATH lacks", () => {
    const { bin, pkg } = fakePath();
    const cfg = parseSlpConfig({ sandbox: { runner: ["missing-runner", "x"] } });
    const out = codeThePluginRuns(cfg, bin, "/plugin/root");
    expect(out).toEqual(["/plugin/root", join(bin, "git"), join(bin, "codex"), join(pkg, "bin", "runner.js"), pkg, join(bin, "node")]);
  });
  it("does not add node for a binary that is not an env-node script", () => {
    const { bin } = fakePath();
    expect(codeThePluginRuns(parseSlpConfig({ sandbox: { runner: ["git"], hostRunner: ["git"] } }), bin, "/p")).toEqual(["/p", join(bin, "git")]);
  });
  it("protects both the PATH entry and the real file of a symlinked node, and ignores relative PATH entries", () => {
    const { bin } = fakePath();
    const real = join(tmpDir(), "node-real"); writeFileSync(real, "#!/bin/sh\n"); chmodSync(real, 0o755);
    const nbin = join(tmpDir(), "nbin"); mkdirSync(nbin); symlinkSync(real, join(nbin, "node"));
    const out = codeThePluginRuns(parseSlpConfig({}), ["relative-dir", nbin, bin].join(":"), "/p");
    expect(out).toEqual(expect.arrayContaining([join(nbin, "node"), realpathSync(real)]));
    expect(out.every((p) => p.startsWith("/"))).toBe(true);
  });
  it("puts them in the Supervisor's and the Lead's Edit deny rules, and in the host profile as read", () => {
    const { d, repo } = deps();
    const deny = (transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d).config.providerOptions as { settings: { permissions: { deny: string[] } } }).settings.permissions.deny;
    expect(deny).toEqual(expect.arrayContaining([`Edit(/${PLUGIN_ROOT})`, `Edit(/${PLUGIN_ROOT}/**)`]));
    const repo0 = initRepo(); trustRepo(repo0);
    const toml = readFileSync(join(ensureHostRunnerHome(join(tmpDir(), "host"), [], "/wts", repo0, ["/plugin/root", "/bin/codex.js"]), "config.toml"), "utf8");
    for (const p of ["/plugin/root", "/bin/codex.js"]) expect(toml).toContain(`${JSON.stringify(p)} = "read"`);
  });
});

describe("rev 5.16 host scope", () => {
  it("gives the Supervisor the host sandbox at the repo root, deny rules, and no forced mode", () => {
    const { d, repo } = deps();
    writeFileSync(join(repo, "package.json"), "{}\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "pkg"]);
    writeFileSync(join(repo, ".env"), "K=1\n");
    mkdirSync(join(repo, "src"));
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: join(repo, "src"), modeId: "bypassPermissions" } }, d);
    expect(out.config.modeId).toBe("bypassPermissions");
    const root = d.projects.get("demo")!.repo;
    const po = out.config.providerOptions as { sandbox: Record<string, any>; settings: { permissions: { deny: string[] } } };
    expect(po.sandbox).toMatchObject({ autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false, network: { allowedDomains: ["registry.npmjs.org", "registry.yarnpkg.com"], allowLocalBinding: false, strictAllowlist: true } });
    expect(po.sandbox.filesystem.allowWrite).toContain(root);
    expect(po.sandbox.filesystem.denyWrite).toEqual(expect.arrayContaining([join(root, ".git", "hooks"), join(root, ".git", "config"), join(root, ".git", "worktrees"), join(root, ".git", "modules"), join(root, ".git", "config.worktree"), join(root, ".claude"), join(root, ".mcp.json")]));
    expect(po.sandbox.filesystem.denyRead).toEqual(expect.arrayContaining([...DENY, join(root, ".env")]));
    expect(po.settings.permissions.deny).toEqual(expect.arrayContaining([`Read(/${STATE[0]}/**)`, `Edit(/${join(root, ".git", "hooks")}/**)`, `Edit(/${join(root, ".git", "config")})`, `Edit(/${join(root, ".git", "config.worktree")})`, `Edit(/${join(root, ".git", "worktrees")}/**)`, `Edit(/${join(root, ".git", "modules")}/**)`, `Edit(/${join(root, ".claude")}/**)`, `Edit(/${join(root, ".mcp.json")})`, `Read(/${join(root, ".env")})`, "WebFetch(domain:localhost)", `Edit(//home/u/.slp-worktrees/**)`]));
    expect(po.settings.permissions.deny).not.toContain("Read(//home/u/.slp-worktrees/**)");
    // Claude Code turns Edit deny rules into sandbox denyWrite: a rule over all of .git would stop the Supervisor's own git commit/merge.
    expect(po.settings.permissions.deny.filter((r) => r.startsWith(`Edit(/${join(root, ".git")}`) && /\/\.git(\/\*\*)?\)$/.test(r))).toEqual([]);
    expect(po.sandbox.filesystem.denyWrite).toEqual(expect.arrayContaining(STATE));
    const home = homedir();
    expect(po.settings.permissions.deny).toEqual(expect.arrayContaining([`Edit(/${join(home, ".gitconfig")})`, `Edit(/${join(home, ".claude")}/**)`, `Edit(/${join(home, "Library/LaunchAgents")}/**)`]));
    expect(po.settings.permissions.deny).not.toContain(`Read(/${join(home, ".gitconfig")})`);
  });
  it("keeps forcing default for the Lead and gives it registries, caches and deny rules but no write to its worktree", () => {
    const { d, repo, identities } = deps();
    writeFileSync(join(repo, "package.json"), "{}\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "pkg"]);
    writeFileSync(join(repo, ".env"), "K=1\n"); // the human's real keys live in the main checkout, not the Lead's worktree (C1)
    const wt = worktree(repo, "feat/f");
    const { token } = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "sup" });
    d.projects.register(repo);
    const out = transformCreate({ config: { provider: "slp-lead", cwd: wt, modeId: "bypassPermissions" }, env: { SLP_TOKEN: token } }, d);
    expect(out.config.modeId).toBe("default");
    const po = out.config.providerOptions as { sandbox: Record<string, any>; settings: { permissions: { deny: string[] } } };
    expect(po.sandbox.filesystem.denyWrite).toEqual(expect.arrayContaining([realpathSync(wt), ...STATE]));
    expect(po.sandbox.network).toEqual({ allowedDomains: ["registry.npmjs.org", "registry.yarnpkg.com"], allowLocalBinding: false, strictAllowlist: true });
    const root = d.projects.get("demo")!.repo;
    expect(po.sandbox.filesystem.denyRead).toContain(join(root, ".env"));
    expect(po.settings.permissions.deny).toContain(`Edit(/${PLUGIN_ROOT}/**)`);
    expect(po.settings.permissions.deny).toEqual(expect.arrayContaining([`Read(/${root}/**/.env)`, `Edit(/${root}/**/.env)`, `Read(/${join(root, ".env")})`, `Read(/${realpathSync(wt)}/**/.env)`, `Read(/${STATE[0]}/**)`, `Edit(//home/u/.slp-worktrees/**)`]));
  });
  it("leaves the Peer-impl sandbox as before rev 5.16", () => {
    const sb = claudeSandbox({ ...ident("peer-impl") }, parseSlpConfig({}), "/w", STATE) as Record<string, any>;
    expect(sb).toEqual({ enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: { denyWrite: ["/w/.git"], denyRead: expect.any(Array) }, network: { allowedDomains: [], allowLocalBinding: false } });
  });
  it("adds mcp.allow servers for the Lead and the Supervisor only, and refuses paseo or slp", () => {
    const { d, repo } = deps();
    const cfg = parseSlpConfig({ mcp: { allow: { supervisor: { context7: { type: "http", url: "https://c7" } } } } });
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...d, config: cfg });
    expect(Object.keys(out.config.mcpServers!)).toEqual(["context7", "slp"]);
    const bad = parseSlpConfig({ mcp: { allow: { supervisor: { Paseo: { type: "http", url: "x" } } } } });
    expect(() => transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...d, config: bad })).toThrow(/mcp\.allow\.supervisor.*"Paseo"/);
  });
  it("blanks secret env vars for Supervisor and Lead, never SLP_TOKEN or the Claude login", () => {
    const env = { OPENAI_API_KEY: "k", GITHUB_TOKEN: "t", DB_PASSWORD: "p", AWS_SECRET: "s", ANTHROPIC_API_KEY: "a", CLAUDE_CODE_OAUTH_TOKEN: "c", SLP_TOKEN: "x", PATH: "/bin" };
    expect(secretEnvBlanks(env)).toEqual({ OPENAI_API_KEY: "", GITHUB_TOKEN: "", DB_PASSWORD: "", AWS_SECRET: "" });
    expect(roleEnv("supervisor", "claude", () => "/c", env)).toMatchObject({ OPENAI_API_KEY: "", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(roleEnv("peer-impl", "claude", () => "/c", env)).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(roleEnv("peer-review", "codex", () => "/c", env)).toEqual({ CODEX_HOME: "/c" });
  });
  it("blanks secret keys that arrive in the request's own env too, at create and at session open (final review M4)", () => {
    const { d, repo } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo }, env: { PROFILE_API_KEY: "k", KEEP_ME: "1" } }, d);
    expect(out.env).toMatchObject({ PROFILE_API_KEY: "", KEEP_ME: "1" });
    const token = out.env!.SLP_TOKEN!;
    const opened = sessionOpen({ agentId: "a2", workspaceId: null, provider: "slp-supervisor", cwd: repo, reason: "resume", purpose: "interactive", env: { PROFILE_SECRET: "s", SLP_TOKEN: token } }, { identities: d.identities, setup: d.setup, codexHome: d.codexHome });
    expect(opened!.env).toMatchObject({ PROFILE_SECRET: "", SLP_TOKEN: token });
  });
  it("gives a reopened Supervisor session the same blanks", () => {
    const { d, repo } = deps();
    process.env.SLP_PROBE_API_KEY = "leak";
    try {
      const out = sessionOpen({ agentId: "a1", workspaceId: null, provider: "slp-supervisor", cwd: repo, reason: "resume", purpose: "interactive", env: {} }, { identities: d.identities, setup: d.setup, codexHome: d.codexHome });
      expect(out!.env.SLP_PROBE_API_KEY).toBe("");
    } finally { delete process.env.SLP_PROBE_API_KEY; }
  });
});

describe("pluginRoot", () => {
  it("falls back to the directory install in Paseo's config when the loader gives no module URL (Paseo 0.18)", () => {
    const home = mkdtempSync(join(tmpdir(), "slp-paseo-home-"));
    const dir = mkdtempSync(join(tmpdir(), "slp-plugin-dir-"));
    writeFileSync(join(home, "config.json"), JSON.stringify({ plugins: { slp: { source: "directory", path: dir, enabled: true } } }));
    expect(pluginRoot(home, null)).toBe(realpathSync(dir));
    writeFileSync(join(home, "config.json"), JSON.stringify({ plugins: { slp: { source: "managed" } } }));
    expect(pluginRoot(home, null)).toBeNull();
    expect(pluginRoot(join(home, "missing"), null)).toBeNull();
  });
  it("uses the module URL when there is one", () => {
    expect(pluginRoot("/nonexistent", import.meta.url)).toBe(realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..")));
  });
});
