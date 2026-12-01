import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { denyReadPaths, expandHome, type SlpConfig } from "./config";
import { currentBranch, gitCommonDir, headOf, hooksPathOf, protectedPathsIn, secretFilesIn, trackedFiles } from "./git";
import type { Identity, IdentityRegistry } from "./identity";
import type { ProjectRegistry } from "./projects";
import { detectRegistries } from "./registries";
import { ROLE_PROVIDER, roleOfProvider, type Role, type RoleSetup, type Vendor } from "./roles";

interface McpToolRef { kind: "mcp"; server: string; tool: string }
export interface CreateRequest {
  config: { provider: string; cwd: string; modeId?: string; systemPrompt?: string; providerOptions?: unknown; toolPolicy?: { preapproved: McpToolRef[] }; mcpServers?: Record<string, unknown>; [k: string]: unknown };
  env?: Record<string, string>;
}
export interface AgentConfigDeps {
  identities: IdentityRegistry; config: SlpConfig; projects: ProjectRegistry; setup(): RoleSetup; mcpUrl(): string;
  promptFor(ident: Identity): string; toolNames(role: Role): string[]; stateDirs: string[];
  /** Superpowers, loaded back with --plugin-dir; null runs Claude roles without it. */
  claudePluginDir: string | null;
  /** CODEX_HOME for Codex roles; may create it (ensureCodexHome). */
  codexHome(): string;
  /** Where Paseo puts SLP worktrees; Supervisor and Lead may not edit there. */
  worktreeRoot: string;
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * What a Claude Supervisor or Lead may reach beyond its cwd (spec §4 rev 5.16). `root`: the repo root (Supervisor) or the worktree (Lead).
 * `secretRoots`: `root` and the registered repo's main checkout, where the human's real .env lives (final review C1).
 */
export interface HostScope { root: string; secretRoots: string[]; domains: string[]; caches: string[]; secretFiles: string[]; protectedPaths: string[]; worktreeRoot: string; runsCode: string[] }

/** The old slp-host runner, kept only until Task 3/5 delete its users (hostRun, codeThePluginRuns). */
export const LEGACY_HOST_RUNNER = ["codex", "sandbox", "-P", "slp-host", "-C", "{worktree}", "--"];

export function hostScope(root: string, config: SlpConfig, worktreeRoot: string, repo: string = root): HostScope {
  const files = trackedFiles(root);
  const reach = detectRegistries(files, []);
  const secretRoots = [...new Set([root, repo])];
  return { root, secretRoots, ...reach, secretFiles: [...new Set(secretRoots.flatMap(secretFilesIn))], protectedPaths: protectedPathsIn(root, files, hooksPathOf(root)), worktreeRoot, runsCode: codeThePluginRuns(config) };
}

/**
 * The plugin package's real path (it is loaded in place, R1). Paseo 0.18 evaluates the plugin without a module URL
 * (import.meta.url is undefined, checked live), so the fallback is the directory install Paseo records in its config.
 * A managed install lives under ~/.paseo, which every role is denied already. null when neither is found.
 */
export function pluginRoot(paseoHome = process.env.PASEO_HOME ?? join(homedir(), ".paseo"), moduleUrl: string | null = import.meta.url ?? null): string | null {
  if (moduleUrl) { try { return realpathSync(join(dirname(fileURLToPath(moduleUrl)), "..")); } catch { /* fall back */ } }
  try {
    const entry = (JSON.parse(readFileSync(join(paseoHome, "config.json"), "utf8")) as { plugins?: Record<string, { source?: string; path?: string }> }).plugins?.slp;
    return entry?.source === "directory" && entry.path ? realpathSync(entry.path) : null;
  } catch { return null; }
}
/** `cmd` as spawn finds it: a name with a slash as it is, otherwise the first executable file on PATH. */
function onPath(cmd: string, pathEnv: string): string | null {
  for (const c of cmd.includes("/") ? [cmd] : pathEnv.split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, cmd))) {
    try { const st = statSync(c); if (st.isFile() && st.mode & 0o111) return c; } catch { /* next */ }
  }
  return null;
}
function envNodeScript(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(128);
    return /^#!\s*\/usr\/bin\/env\s+(-S\s+)?node(\s|$)/.test(buf.subarray(0, readSync(fd, buf, 0, 128, 0)).toString("utf8"));
  } catch { return false; } finally { if (fd !== null) closeSync(fd); }
}
/**
 * Code the plugin runs outside every sandbox (final review I2, ruling R40): its own package, and git, the verify runner and the host
 * runner as PATH resolves them (where PATH finds them and their real path), the npm package a resolved script lives in, and the node
 * an env-node script runs on. Resolved once per create or host run; a binary PATH lacks is skipped.
 */
export function codeThePluginRuns(config: SlpConfig, pathEnv = process.env.PATH ?? "", root: string | null = pluginRoot()): string[] {
  const out = new Set<string>(root ? [root] : []);
  for (const cmd of new Set(["git", ...(config.sandbox.runner[0] ? [config.sandbox.runner[0]] : []), LEGACY_HOST_RUNNER[0]!])) { // LEGACY_HOST_RUNNER: removed in Task 3/5
    const found = onPath(cmd, pathEnv);
    if (!found) continue;
    let real: string;
    try { real = realpathSync(found); } catch { continue; }
    out.add(found); out.add(real);
    const pkg = /^(.*?\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(real)?.[1];
    if (pkg) out.add(pkg);
    if (envNodeScript(real)) { const node = onPath("node", pathEnv); if (node) { out.add(node); try { out.add(realpathSync(node)); } catch { /* skipped */ } } }
  }
  return [...out];
}

export function claudeSandbox(ident: Identity, config: SlpConfig, cwd: string, stateDirs: string[], scope?: HostScope): Record<string, unknown> {
  const hardDeny = [...new Set([...stateDirs, ...denyReadPaths(config)])];
  const base = { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false };
  // strictAllowlist: an unlisted host is refused, not asked about (Bypass and Auto would approve the ask; spike 2026-12).
  if (scope && ident.role === "supervisor") {
    // autoAllowBashIfSandboxed false: every Bash call reaches the plugin, which decides by mode (H6).
    return { ...base, autoAllowBashIfSandboxed: false,
      filesystem: { allowWrite: [scope.root, ...scope.caches], denyWrite: [...new Set([...hardDeny, ...GIT_RUNS_CODE.map((p) => join(scope.root, p)), ...scope.protectedPaths])], denyRead: [...new Set([...hardDeny, ...scope.secretFiles])] },
      network: { allowedDomains: scope.domains, allowLocalBinding: false, strictAllowlist: true } };
  }
  if (scope && ident.role === "lead") {
    return { ...base, autoAllowBashIfSandboxed: true,
      filesystem: { allowWrite: scope.caches, denyWrite: [...new Set([cwd, ...hardDeny])], denyRead: [...new Set([...hardDeny, ...scope.secretFiles])] },
      network: { allowedDomains: scope.domains, allowLocalBinding: false, strictAllowlist: true } };
  }
  const impl = ident.role === "peer-impl";
  return { ...base, autoAllowBashIfSandboxed: true,
    filesystem: { denyWrite: [impl ? join(cwd, ".git") : cwd], denyRead: hardDeny },
    network: { allowedDomains: [], allowLocalBinding: false } };
}

/** Parts of a main checkout's .git that run code or reach SLP worktrees (hooks, config, worktree admin dirs, submodules); the rest stays writable for the Supervisor's own git. */
const GIT_RUNS_CODE = [".git/hooks", ".git/config", ".git/worktrees", ".git/modules", ".git/config.worktree"];
const SECRET_GLOBS = [".env", ".env.local", ".env.*.local", ".env.development", ".env.production", ".env.staging", ".env.test", ".envrc", ".netrc", ".pgpass", "*.pem", "*.key", "*.p12", "*.pfx", "*.jks", "id_rsa*", "id_ed25519*", "id_ecdsa*", "credentials.json"];
/** Files and folders under the home directory that run code later outside every sandbox (shell startup, git config, agent settings, login items): never editable. */
const HOME_RUNS_CODE = {
  files: [".gitconfig", ".claude.json", ".zshrc", ".zshenv", ".zprofile", ".zlogin", ".bashrc", ".bash_profile", ".profile"],
  dirs: [".config/git", ".claude", ".codex", ".config/fish", "Library/LaunchAgents", ".config/autostart"],
};
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"];
/**
 * Claude Code permission rules ("//" starts an absolute path). They hold where the plugin sees no request (Bypass), and Read, Write,
 * Edit and WebFetch do not run in the OS sandbox (spec §4 rev 5.16, H8). Only Read and Edit rules: Edit also blocks the Write tool.
 * SLP worktrees: no edits; reading them stays as before.
 */
export function claudeDenyRules(scope: HostScope, hardDeny: readonly string[]): string[] {
  const a = (p: string) => `/${p}`;
  return [...new Set([
    // A path may be a file (~/.npmrc) or a folder (~/.ssh): deny both spellings.
    ...hardDeny.flatMap((d) => [`Read(${a(d)})`, `Read(${a(d)}/**)`, `Edit(${a(d)})`, `Edit(${a(d)}/**)`]),
    `Edit(${a(scope.worktreeRoot)}/**)`,
    ...scope.secretFiles.flatMap((f) => [`Read(${a(f)})`, `Edit(${a(f)})`]),
    ...scope.secretRoots.flatMap((r) => SECRET_GLOBS.flatMap((g) => [`Read(${a(r)}/**/${g})`, `Edit(${a(r)}/**/${g})`])),
    // Claude Code also puts Edit deny rules into the sandbox's denyWrite, so `.git/**` would stop the Supervisor's own git
    // commit/merge in the main checkout (spec §4: allowed by mode). Only the parts of .git that run code or reach SLP worktrees.
    ...[".git/hooks", ".git/worktrees", ".git/modules"].flatMap((d) => [`Edit(${a(join(scope.root, d))})`, `Edit(${a(join(scope.root, d))}/**)`]),
    `Edit(${a(join(scope.root, ".git", "config"))})`, `Edit(${a(join(scope.root, ".git", "config.worktree"))})`,
    ...[...scope.protectedPaths, ...scope.runsCode].flatMap((p) => [`Edit(${a(p)})`, `Edit(${a(p)}/**)`]),
    ...HOME_RUNS_CODE.files.map((f) => `Edit(${a(join(homedir(), f))})`),
    ...HOME_RUNS_CODE.dirs.flatMap((d) => [`Edit(${a(join(homedir(), d))})`, `Edit(${a(join(homedir(), d))}/**)`]),
    ...LOOPBACK_HOSTS.map((h) => `WebFetch(domain:${h})`),
  ])];
}

const SECRET_ENV = /(_KEY|_TOKEN|_SECRET|_PASSWORD)$/i;
const KEEP_ENV = /^(ANTHROPIC_|CLAUDE_)|^SLP_TOKEN$/;
/** Keys exported in the human's shell reach every agent's env, and the sandbox cannot hide env (spec §4 rev 5.16, H4). */
export function secretEnvBlanks(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.keys(env).filter((k) => SECRET_ENV.test(k) && !KEEP_ENV.test(k)).map((k) => [k, ""]));
}

/**
 * Claude roles start without the operator's or the repo's settings. Paseo loads user, project and local settings, so hooks
 * in a checkout's .claude/settings.json would run outside the sandbox, and .mcp.json servers, the operator's MCP servers,
 * plugins and claude.ai connectors would load. The SDK appends extraArgs after its own flags, so "--setting-sources="
 * (empty) overrides Paseo's list. CLAUDE.md comes back through --add-dir plus CLAUDE_ISOLATION_ENV; Superpowers through --plugin-dir.
 */
export function claudeIsolation(cwd: string, pluginDir: string | null, extraArgs: unknown): { additionalDirectories: string[]; extraArgs: Record<string, string | null> } {
  return {
    additionalDirectories: [cwd],
    extraArgs: { ...(asRecord(extraArgs) as Record<string, string | null>), "setting-sources": "", "strict-mcp-config": null, ...(pluginDir ? { "plugin-dir": pluginDir } : {}) },
  };
}
export const CLAUDE_ISOLATION_ENV = { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" } as const;
/** One command chain: SLP roles get help only through slp_spawn, never through Claude Code's own subagents. No question cards either:
 * Paseo turns AskUserQuestion into a permission whose answer is no user message, so SLP would not record it as the human's words (rev 5.10 G1). */
export const CLAUDE_DISALLOWED_TOOLS = ["Agent", "Task", "AskUserQuestion"];

/** A role's process env. Paseo saves agent config but not env overrides, so this runs at create and at every session open (spec §7.1 rev 5.10). */
export function roleEnv(role: Role, vendor: Vendor, codexHome: () => string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (vendor !== "claude") return { CODEX_HOME: codexHome() };
  return { ...(role === "supervisor" || role === "lead" ? secretEnvBlanks(env) : {}), ...CLAUDE_ISOLATION_ENV };
}

const CODEX_CONFIG = "# Written by the SLP plugin before each Codex role starts. No MCP servers and no trusted projects:\n# the agent gets only what Paseo passes for its session.\n";

/** A CODEX_HOME that shares only auth.json with the operator's Codex home (their MCP servers include computer use). */
/** A Codex permission profile on top of :workspace that denies reading each path (checked with codex sandbox -P, 2026-10-23). */
export function codexDenyProfile(name: string, denyRead: string[]): string {
  return [`[permissions.${name}]`, `extends = ":workspace"`, "", `[permissions.${name}.filesystem]`, ...denyRead.map((p) => `${JSON.stringify(p)} = "deny"`), ""].join("\n");
}

export function ensureCodexHome(dir: string, sourceHome: string, denyRead: string[]): string {
  const auth = join(sourceHome, "auth.json");
  if (!existsSync(auth)) throw new Error(`SLP: ${auth} not found; log in to Codex before starting a Codex role.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Rewritten on every start: this also drops the trust entry Codex or Paseo adds while the reviewer runs (T21).
  writeFileSync(join(dir, "config.toml"), `${CODEX_CONFIG}default_permissions = "slp-review"\n\n${codexDenyProfile("slp-review", denyRead)}`);
  const link = join(dir, "auth.json");
  let target: string | null = null;
  try { target = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : ""; } catch { target = null; }
  if (target !== auth) { rmSync(link, { force: true }); symlinkSync(auth, link); }
  return dir;
}

export function ensureRunnerHome(dir: string, denyRead: string[]): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "config.toml"), `# Written by the SLP plugin for its verify runner (codex sandbox -P slp-verify).\ndefault_permissions = "slp-verify"\n\n${codexDenyProfile("slp-verify", denyRead)}`);
  return dir;
}

/** Known limit (spike H2): Node 22 built-in fetch ignores the proxy env vars, so it has no network in this sandbox. */
/** The wide sandbox for slp_host_run (spec §4 rev 5.16, H2): every domain but loopback, writes under $HOME, and no ~/.slp, ~/.paseo, ~/.ssh, ~/.config/gh. Peer worktrees stay read-only (R28). */
export function ensureHostRunnerHome(dir: string, denyRead: string[], worktreeRoot: string, repo: string, runsCode: readonly string[] = []): string {
  const deny = [...new Set([...denyRead, ...["~/.slp", "~/.paseo", "~/.ssh", "~/.config/gh"].map(expandHome)])];
  const q = JSON.stringify;
  // Files that run code later outside every sandbox stay read-only inside the home-wide "write" (R29). "deny" below still beats "read".
  const reads = [...new Set([
    worktreeRoot,
    ...HOME_RUNS_CODE.files.map((f) => join(homedir(), f)), ...HOME_RUNS_CODE.dirs.map((d) => join(homedir(), d)),
    ...[...GIT_RUNS_CODE, ".git/info"].map((p) => join(repo, p)),
    ...protectedPathsIn(repo, trackedFiles(repo), hooksPathOf(repo)),
    ...runsCode,
  ])].filter((p) => !deny.includes(p));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "config.toml"), [
    "# Written by the SLP plugin for slp_host_run.", 'default_permissions = "slp-host"', "",
    "[features]", "network_proxy = true", "",
    "[permissions.slp-host]", 'extends = ":workspace"', "",
    "[permissions.slp-host.filesystem]", `${q(homedir())} = "write"`, ...reads.map((p) => `${q(p)} = "read"`), ...deny.map((p) => `${q(p)} = "deny"`), "",
    "[permissions.slp-host.network]", "enabled = true", 'mode = "full"', "allow_local_binding = false", "",
    "[permissions.slp-host.network.domains]", '"*" = "allow"', "",
  ].join("\n"));
  return dir;
}

/** Keys that would pick a legacy sandbox or another permission profile than the CODEX_HOME default (review Codex 2026-10-23). */
const CODEX_SANDBOX_KEYS = ["sandbox_mode", "sandbox", "default_permissions", "permissions", "profile"];
export const stripCodexSandbox = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => !CODEX_SANDBOX_KEYS.includes(k)));

/** Newest Superpowers in Claude Code's plugin cache, or null. */
export function findSuperpowersDir(claudeHome: string): string | null {
  const root = join(claudeHome, "plugins", "cache", "claude-plugins-official", "superpowers");
  let versions: string[];
  try { versions = readdirSync(root).filter((v) => /^\d+(\.\d+)*$/.test(v)); } catch { return null; }
  const parts = (v: string) => v.split(".").map(Number);
  versions.sort((a, b) => {
    const x = parts(a), y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const diff = (x[i] ?? 0) - (y[i] ?? 0); if (diff) return diff; }
    return 0;
  });
  const newest = versions.at(-1);
  return newest ? join(root, newest) : null;
}

/** Lead and Peers must run in a worktree Paseo created for them, never in the main checkout. `cwd` must already be a realpath. */
function recordPlacement(ident: Identity, cwd: string, identities: IdentityRegistry): void {
  if (ident.role === "supervisor") return;
  if (gitCommonDir(cwd) === join(cwd, ".git")) throw new Error(`SLP: Paseo did not create a worktree for ${ident.role} (cwd is the main checkout ${cwd}).`);
  if (ident.role === "peer-review" && headOf(cwd) !== ident.reviewCommit) throw new Error(`SLP: reviewer worktree ${cwd} is not at the review commit ${ident.reviewCommit}.`);
  const branch = currentBranch(cwd);
  identities.place(ident.tokenHash, { worktree: cwd, workspaceId: ident.workspaceId, branch });
  Object.assign(ident, { worktree: cwd, branch });
}

export function transformCreate(req: CreateRequest, deps: AgentConfigDeps): CreateRequest {
  const role = roleOfProvider(req.config.provider);
  if (!role) return req;
  let token = req.env?.SLP_TOKEN;
  let ident = token ? deps.identities.byToken(token) : null;
  if (!ident && role !== "supervisor") throw new Error(`SLP: ${ROLE_PROVIDER[role]} agents can only be created through slp_spawn.`);
  // Canonicalize once: cwd may be a symlink alias (or /tmp for /private/tmp), and every decision and sandbox path below uses the real path.
  const cwd = realpathSync(req.config.cwd);
  if (!ident) {
    // Rev 5.11: the Supervisor's folder decides the project; its repo is registered on first use, with checks that say how to fix it.
    const found = deps.projects.register(cwd);
    // One Supervisor per idea: it has no feature until its first slp_brief (spec §7.4).
    const minted = deps.identities.mint({ role, project: found.name, feature: null, task: null, reviewCommit: null, parentAgentId: null });
    ident = minted; token = minted.token;
  }
  if (ident.role !== role) throw new Error(`SLP: token role ${ident.role} does not match provider ${req.config.provider}`);
  if (req.config.thinkingOptionId === "ultracode") throw new Error("SLP: thinking \"ultracode\" starts Claude Code's own multi-agent workflow, outside slp_spawn and the writer cap; pick xhigh in the role's agent profile.");
  recordPlacement(ident, cwd, deps.identities);
  const vendor = deps.setup().vendor[role];
  const base = asRecord(req.config.providerOptions);
  const hostRole = vendor === "claude" && (role === "supervisor" || role === "lead");
  // A Supervisor may start in a subfolder (spec §7.4); its host sandbox and rules use the repo root. A failing git call here fails create (closed).
  const repo = deps.projects.get(ident.project)?.repo ?? cwd;
  const scopeRoot = role === "supervisor" ? repo : cwd;
  const scope = hostRole ? hostScope(scopeRoot, deps.config, deps.worktreeRoot, repo) : undefined;
  const hardDeny = [...new Set([...deps.stateDirs, ...denyReadPaths(deps.config)])];
  const settings = asRecord(base.settings);
  const perms = asRecord(settings.permissions);
  const allowed = hostRole ? deps.config.mcp.allow[role as "supervisor" | "lead"] : {};
  const reserved = Object.keys(allowed).find((n) => ["paseo", "slp"].includes(n.toLowerCase()));
  if (reserved) throw new Error(`SLP: mcp.allow.${role} in ~/.slp/config.json defines "${reserved}"; that name belongs to Paseo or SLP. Remove it.`);
  const providerOptions = vendor === "claude"
    ? {
        ...base, sandbox: claudeSandbox(ident, deps.config, cwd, deps.stateDirs, scope), ...claudeIsolation(cwd, deps.claudePluginDir, base.extraArgs),
        ...(scope ? { settings: { ...settings, permissions: { ...perms, deny: [...new Set([...(Array.isArray(perms.deny) ? (perms.deny as string[]) : []), ...claudeDenyRules(scope, hardDeny)])] } } } : {}),
        disallowedTools: [...new Set([...(Array.isArray(base.disallowedTools) ? (base.disallowedTools as string[]) : []), ...CLAUDE_DISALLOWED_TOOLS])],
      }
    : { ...stripCodexSandbox(base), approval_policy: "on-request", sandbox_workspace_write: { network_access: false } };
  // Blanks over the request's env too: a Paseo provider or profile env may carry a key (final review M4).
  const runtimeEnv = roleEnv(role, vendor, deps.codexHome, { ...process.env, ...req.env });
  const preapproved: McpToolRef[] = deps.toolNames(role).map((tool) => ({ kind: "mcp", server: "slp", tool }));
  return {
    ...req,
    env: { ...req.env, ...runtimeEnv, SLP_TOKEN: token! },
    config: {
      ...req.config,
      // Codex: no modeId and no sandbox_mode, so Paseo sends no legacy sandbox at thread or turn start and the CODEX_HOME
      // default_permissions profile (deny ~/.slp, ~/.paseo) decides (paseo 0.12 codex-app-server-agent.ts; spike 2026-10-23).
      ...(vendor === "codex" ? { modeId: undefined } : role === "supervisor" ? {} : { modeId: "default" }),
      systemPrompt: deps.promptFor(ident),
      providerOptions,
      toolPolicy: { preapproved: [...(req.config.toolPolicy?.preapproved ?? []), ...preapproved] },
      mcpServers: { ...req.config.mcpServers, ...allowed, slp: { type: "http", url: deps.mcpUrl(), headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true } },
    },
  };
}

export function bindSession(req: { agentId: string; env: Record<string, string> }, identities: IdentityRegistry): void {
  const token = req.env?.SLP_TOKEN;
  if (token && identities.byToken(token)) identities.bind(token, req.agentId);
}

/** `before agent.session_open` request (plugin SDK 0.12 PluginSessionOpenRequest); the hook may change only env. */
export interface SessionOpenRequest { agentId: string; workspaceId: string | null; provider: string; cwd: string; reason: "create" | "resume" | "refresh" | "import"; purpose: "interactive" | "history"; env: Record<string, string> }

/** Binds the session's token, then gives an SLP role its env back: a reload opens the session without it (smoke rerun F6: the Codex reviewer resumed from ~/.codex and was lost). */
export function sessionOpen(req: SessionOpenRequest, deps: { identities: IdentityRegistry; setup: () => RoleSetup; codexHome: () => string }): SessionOpenRequest | undefined {
  bindSession(req, deps.identities);
  const role = roleOfProvider(req.provider);
  if (!role) return undefined;
  return { ...req, env: { ...req.env, ...roleEnv(role, deps.setup().vendor[role], deps.codexHome, { ...process.env, ...req.env }) } };
}
