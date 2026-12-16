import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bindSession, CODEX_FULL_ACCESS, ensureCodexHome, ensureRunnerHome, findSuperpowersDir, roleEnv, sessionOpen, stripCodexSandbox, transformCreate } from "../server/agentConfig";
import { parseSlpConfig } from "../server/config";
import { headOf, trustRepo } from "../server/git";
import { IdentityRegistry, type Identity } from "../server/identity";
import { ProjectRegistry } from "../server/projects";
import type { Role, RoleSetup } from "../server/roles";
import { initRepo, roleSetup, sh, tmpDir } from "./helpers";

const PLUGIN_DIR = "/home/u/.claude/plugins/cache/claude-plugins-official/superpowers/6.4.1";
const CODEX_HOME = "/home/u/.slp/codex-home";
const ISOLATION = { additionalDirectories: [] as string[], extraArgs: { "setting-sources": "", "strict-mcp-config": null, "plugin-dir": PLUGIN_DIR }, disallowedTools: ["Agent", "Task", "AskUserQuestion"] };
function deps() {
  const repo = initRepo("demo"); trustRepo(repo); sh(repo, "git", ["remote", "add", "origin", join(tmpDir(), "o.git")]);
  const config = parseSlpConfig({});
  const projects = new ProjectRegistry(join(tmpDir(), "projects.json"));
  const identities = new IdentityRegistry(join(tmpDir(), "ids.json"));
  const setup: RoleSetup = roleSetup({ supervisor: "claude", lead: "claude", "peer-impl": "claude", "peer-review": "codex", qa: "claude" });
  const slpHome = tmpDir();
  const d = { identities, config, projects, setup: () => setup, mcpUrl: () => "http://127.0.0.1:47320/mcp", promptFor: (i: { role: string }) => `PROMPT ${i.role}`, toolNames: (r: Role) => ["slp_state", `slp_${r}`], claudePluginDir: PLUGIN_DIR as string | null, codexHome: () => CODEX_HOME, projectDir: (p: string) => join(slpHome, p) };
  return { repo, config, identities, d, slpHome };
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
    const { d, repo, identities, slpHome } = deps();
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, mcpServers: { other: { type: "http", url: "u" } } } }, d);
    const token = out.env!.SLP_TOKEN!;
    expect(identities.byToken(token)).toMatchObject({ role: "supervisor", project: "demo", feature: null });
    expect(out.config.modeId).toBeUndefined();
    expect(out.config).toMatchObject({ systemPrompt: "PROMPT supervisor" });
    expect(out.config.mcpServers).toMatchObject({ other: { type: "http", url: "u" }, slp: { type: "http", url: "http://127.0.0.1:47320/mcp", headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } });
    expect(out.config.toolPolicy).toMatchObject({ preapproved: [{ kind: "mcp", server: "slp", tool: "slp_state" }, { kind: "mcp", server: "slp", tool: "slp_supervisor" }] });
    expect(out.config.providerOptions).toMatchObject({ sandbox: { enabled: false }, ...ISOLATION, additionalDirectories: [repo, join(slpHome, "demo")] });
    expect(out.env).toMatchObject({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
  });
  it("gives only the Supervisor the project's SLP state folder as an added directory, so reading QA evidence needs no popup", () => {
    const { d, repo, identities, slpHome } = deps();
    const lead = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: null });
    const wt = worktree(repo, "feat/f");
    const out = transformCreate({ config: { provider: "slp-lead", cwd: wt }, env: { SLP_TOKEN: lead.token } }, d);
    expect((out.config.providerOptions as { additionalDirectories: unknown }).additionalDirectories).toEqual([realpathSync(wt)]);
    const sup = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d);
    expect((sup.config.providerOptions as { additionalDirectories: string[] }).additionalDirectories).toContain(join(slpHome, "demo"));
  });
  it("creates a new project's SLP state folder before its first Supervisor starts: Claude drops an --add-dir that does not exist yet (Askii check 2026-12-05)", () => {
    const { d, repo, slpHome } = deps();
    expect(existsSync(join(slpHome, "demo"))).toBe(false);
    transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, d);
    expect(statSync(join(slpHome, "demo")).isDirectory()).toBe(true);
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
    expect((out.config.providerOptions as { sandbox: unknown }).sandbox).toEqual({ enabled: false });
    expect((out.config.providerOptions as { additionalDirectories: unknown }).additionalDirectories).toEqual([realpathSync(wt)]);
    expect(identities.byToken(impl.token)).toMatchObject({ worktree: realpathSync(wt), branch: "slp/f/T1-1" });
  });
  it("drops sandbox and profile keys that a Codex request brings in", () => {
    expect(stripCodexSandbox({ sandbox_mode: "danger-full-access", default_permissions: ":danger", permissions: {}, model_reasoning_effort: "high" })).toEqual({ model_reasoning_effort: "high" });
  });
});

describe("ensureCodexHome", () => {
  it("writes a Codex home with full access, approval never, no MCP and no permission profile, sharing only auth.json", () => {
    const src = tmpDir(); writeFileSync(join(src, "auth.json"), "{}");
    const dir = join(tmpDir(), "codex-home");
    ensureCodexHome(dir, src);
    const toml = readFileSync(join(dir, "config.toml"), "utf8");
    expect(toml).toContain('sandbox_mode = "danger-full-access"');
    expect(toml).toContain('approval_policy = "never"');
    expect(toml).not.toMatch(/permissions|default_permissions|mcp_servers/);
    expect(toml).toContain('project_doc_fallback_filenames = ["CLAUDE.md"]'); // rev 5.32: a repo with only CLAUDE.md still instructs a Codex role
    expect(readlinkSync(join(dir, "auth.json"))).toBe(join(src, "auth.json"));
  });
  it("leaves the human's sandbox and approval choice out of a Supervisor's Codex home", () => {
    const src = tmpDir(); writeFileSync(join(src, "auth.json"), "{}");
    const dir = join(tmpDir(), "codex-home-sup");
    ensureCodexHome(dir, src, false);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toMatch(/sandbox_mode|approval_policy/);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).toContain('project_doc_fallback_filenames = ["CLAUDE.md"]');
    expect(readlinkSync(join(dir, "auth.json"))).toBe(join(src, "auth.json"));
  });
  it("writes a runner home with the slp-verify profile (an old codex sandbox.runner config keeps working)", () => {
    const dir = ensureRunnerHome(join(tmpDir(), "runner"), ["/h/.slp"]);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).toContain('[permissions.slp-verify]\nextends = ":workspace"');
  });
  it("shares only auth.json, rewrites config.toml on every call, and fails without a Codex login", () => {
    const source = tmpDir(); writeFileSync(join(source, "auth.json"), "{}"); writeFileSync(join(source, "config.toml"), "[mcp_servers.cua_repl]\ncommand = \"x\"\n");
    const dir = join(tmpDir(), "codex-home");
    expect(ensureCodexHome(dir, source)).toBe(dir);
    expect(lstatSync(join(dir, "auth.json")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dir, "auth.json"))).toBe(join(source, "auth.json"));
    expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toMatch(/^\[(mcp_servers|projects)/m);
    writeFileSync(join(dir, "config.toml"), `[projects."/x"]\ntrust_level = "trusted"\n`); // Codex may record trust here
    ensureCodexHome(dir, source);
    expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toMatch(/trust_level/);
    expect(() => ensureCodexHome(join(tmpDir(), "h"), tmpDir())).toThrow(/log in to Codex/);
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
  it("records the workspace a Supervisor's session opens in, also on a resume without the token, so slp_checkpoint can rotate it in place (read-vi-images 2026-12-12)", () => {
    const { identities, d } = deps();
    const sup = identities.mint({ role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null });
    sessionOpen({ ...base, workspaceId: "ws-wt", agentId: "sup-9", provider: "slp-supervisor", reason: "create", env: { SLP_TOKEN: sup.token } }, d);
    expect(identities.byAgent("sup-9")?.workspaceId).toBe("ws-wt");
    const old = identities.mint({ role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null });
    identities.bind(old.token, "sup-old");
    sessionOpen({ ...base, workspaceId: "ws-old", agentId: "sup-old", provider: "slp-supervisor", reason: "resume", env: {} }, d);
    expect(identities.byAgent("sup-old")?.workspaceId).toBe("ws-old");
    const lead = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "sup-9" });
    sessionOpen({ ...base, workspaceId: "ws-lead", agentId: "lead-9", provider: "slp-lead/claude-opus-5-5", reason: "create", env: { SLP_TOKEN: lead.token } }, d);
    expect(identities.byAgent("lead-9")?.workspaceId).toBeNull(); // a Lead's workspace is recorded by createAgent, as before
  });
  it("gives each agent the env of its own provider's vendor after the human switched the role (rev 5.32)", () => {
    const { identities, d } = deps();
    // The Supervisor role now starts new agents on slp-supervisor-codex; the Claude Supervisor made before the switch is still open.
    const switched: RoleSetup = { ...d.setup(), vendor: { ...d.setup().vendor, supervisor: "codex" }, provider: { ...d.setup().provider, supervisor: "slp-supervisor-codex" }, vendorOf: { ...d.setup().vendorOf, "slp-supervisor-codex": "codex" } };
    const dx = { ...d, setup: () => switched, codexHome: (sv?: boolean) => (sv ? `${CODEX_HOME}-supervisor` : CODEX_HOME) };
    const old = identities.mint({ role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null });
    identities.bind(old.token, "sup-claude");
    expect(sessionOpen({ ...base, agentId: "sup-claude", provider: "slp-supervisor/claude-opus-5-5", reason: "resume", env: {} }, dx)?.env).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(sessionOpen({ ...base, agentId: "sup-codex", provider: "slp-supervisor-codex/gpt-6.2-sol", reason: "resume", env: {} }, dx)?.env).toEqual({ CODEX_HOME: `${CODEX_HOME}-supervisor` });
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

describe("rev 5.17 trust model at create", () => {
  const roleIn = (d: ReturnType<typeof deps>["d"], repo: string, role: Role = "lead", task: string | null = null) => {
    const m = d.identities.mint({ role, project: "demo", feature: "f", task, reviewCommit: null, parentAgentId: "p" });
    const wt = worktree(repo, `slp/f/${role}-${task ?? "x"}`);
    return transformCreate({ config: { provider: `slp-${role}`, cwd: wt }, env: { SLP_TOKEN: m.token } }, d);
  };
  it("starts every Claude role with the sandbox off and adds no deny rule, keeping the caller's settings", () => {
    const { d, repo } = deps();
    const sup = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, providerOptions: { settings: { permissions: { deny: ["Read(//x)"] } } } } }, d);
    const po = sup.config.providerOptions as Record<string, unknown>;
    expect(po.sandbox).toEqual({ enabled: false });
    expect(po.settings).toEqual({ permissions: { deny: ["Read(//x)"] } });
    expect(sup.config).not.toHaveProperty("modeId");
    const lead = roleIn(d, repo).config.providerOptions as Record<string, unknown>;
    expect(lead.sandbox).toEqual({ enabled: false });
    expect(lead.settings).toBeUndefined();
  });
  it("forces Bypass on the Lead and the Peer-impl and leaves the Supervisor's mode alone", () => {
    const { d, repo } = deps();
    expect(roleIn(d, repo).config.modeId).toBe("bypassPermissions");
    expect(roleIn(d, repo, "peer-impl", "T1").config.modeId).toBe("bypassPermissions");
    expect(transformCreate({ config: { provider: "slp-supervisor", cwd: repo, modeId: "acceptEdits" } }, d).config.modeId).toBe("acceptEdits");
  });
  it("keeps the human's mode on a Codex Supervisor and gives every other Codex role full access", () => {
    const { d, repo } = deps();
    const codexSetup: RoleSetup = roleSetup({ supervisor: "codex", lead: "codex", "peer-impl": "codex", "peer-review": "codex", qa: "claude" });
    const dx = { ...d, setup: () => codexSetup };
    const sup = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, modeId: "auto" } }, dx);
    expect(sup.config.modeId).toBe("auto");
    expect(sup.config.providerOptions).toEqual({});
    const sup2 = transformCreate({ config: { provider: "slp-supervisor", cwd: repo, providerOptions: { sandbox_mode: "read-only", approval_policy: "on-request" } } }, dx);
    expect(sup2.config.providerOptions).toEqual({ approval_policy: "on-request" });
    // The Supervisor gets its own CODEX_HOME (no full-access lines); the other roles share the full-access one.
    const seen: boolean[] = [];
    transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...dx, codexHome: (sv) => (seen.push(!!sv), CODEX_HOME) });
    expect(seen).toEqual([true]);
    expect(roleIn(dx, repo).config.modeId).toBe(CODEX_FULL_ACCESS);
  });
  it("runs an agent on its own provider's vendor and records it, whatever the role's base provider runs on (rev 5.32)", () => {
    const { d, identities, repo } = deps();
    const m = identities.mint({ role: "lead", project: "demo", feature: "f", task: null, reviewCommit: null, parentAgentId: "p" });
    const out = transformCreate({ config: { provider: "slp-lead-codex/gpt-6.2-sol", cwd: worktree(repo, "slp/f/lead-codex") }, env: { SLP_TOKEN: m.token } }, d);
    expect(out.config.modeId).toBe(CODEX_FULL_ACCESS);
    expect(out.env).toMatchObject({ CODEX_HOME });
    expect(identities.byToken(m.token)?.vendor).toBe("codex");
    const n = identities.mint({ role: "peer-impl", project: "demo", feature: "f", task: "T1", reviewCommit: null, parentAgentId: "p" });
    transformCreate({ config: { provider: "slp-peer-impl", cwd: worktree(repo, "slp/f/peer-claude") }, env: { SLP_TOKEN: n.token } }, d);
    expect(identities.byToken(n.token)?.vendor).toBe("claude");
  });
  it("runs the Codex reviewer in full access with approval never and drops sandbox keys the caller brought", () => {
    const { d, repo } = deps();
    const m = d.identities.mint({ role: "peer-review", project: "demo", feature: "f", task: "T1", reviewCommit: headOf(repo), parentAgentId: "lead" });
    const wt = worktree(repo, "slp/f/review");
    const out = transformCreate({ config: { provider: "slp-peer-review", cwd: wt, providerOptions: { sandbox_mode: "read-only", sandbox_workspace_write: { network_access: false } } }, env: { SLP_TOKEN: m.token } }, d);
    expect(out.config.modeId).toBe(CODEX_FULL_ACCESS);
    expect(out.config.providerOptions).toEqual({ approval_policy: "never" });
    expect(out.env).toMatchObject({ CODEX_HOME, SLP_TOKEN: m.token });
    expect(out.env).not.toHaveProperty("CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD");
  });
  it("refuses a reviewer or QA whose worktree is not at the commit it checks", () => {
    const { d, identities, repo } = deps();
    const stale = identities.mint({ ...peerMeta, role: "peer-review", reviewCommit: "0".repeat(40) });
    expect(() => transformCreate({ config: { provider: "slp-peer-review", cwd: worktree(repo, "slp/f/review-T1-2") }, env: { SLP_TOKEN: stale.token } }, d)).toThrow(/peer-review worktree .* is not at the commit it checks/);
    const qa = identities.mint({ ...peerMeta, role: "qa", task: null, reviewCommit: "0".repeat(40) });
    expect(() => transformCreate({ config: { provider: "slp-qa", cwd: worktree(repo, "slp/f/qa-1-0000aaaa") }, env: { SLP_TOKEN: qa.token } }, d)).toThrow(/qa worktree .* is not at the commit it checks/);
  });
  it("keeps the human's secret env vars: no blanks", () => {
    expect(roleEnv("claude", () => CODEX_HOME)).toEqual({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(roleEnv("codex", () => CODEX_HOME)).toEqual({ CODEX_HOME });
    const { d, repo } = deps();
    process.env.SLP_PROBE_API_KEY = "leak";
    try {
      const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo }, env: { PROFILE_API_KEY: "k" } }, d);
      expect(out.env).toMatchObject({ PROFILE_API_KEY: "k" });
      expect(out.env).not.toHaveProperty("SLP_PROBE_API_KEY");
    } finally { delete process.env.SLP_PROBE_API_KEY; }
  });
  it("adds mcp.allow servers for the Lead and the Supervisor only, and refuses paseo or slp", () => {
    const { d, repo } = deps();
    const cfg = parseSlpConfig({ mcp: { allow: { supervisor: { context7: { type: "http", url: "https://c7" } } } } });
    const out = transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...d, config: cfg });
    expect(Object.keys(out.config.mcpServers!)).toEqual(["context7", "slp"]);
    const bad = parseSlpConfig({ mcp: { allow: { supervisor: { Paseo: { type: "http", url: "x" } } } } });
    expect(() => transformCreate({ config: { provider: "slp-supervisor", cwd: repo } }, { ...d, config: bad })).toThrow(/mcp\.allow\.supervisor.*"Paseo"/);
  });
});
