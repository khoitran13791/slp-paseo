import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SlpConfig } from "./config";
import { currentBranch, gitCommonDir, headOf } from "./git";
import type { Identity, IdentityRegistry } from "./identity";
import type { ProjectRegistry } from "./projects";
import { ROLE_PROVIDER, roleOfProvider, vendorOfProvider, type Role, type RoleSetup, type Vendor } from "./roles";

interface McpToolRef { kind: "mcp"; server: string; tool: string }
export interface CreateRequest {
  config: { provider: string; cwd: string; modeId?: string; systemPrompt?: string; providerOptions?: unknown; toolPolicy?: { preapproved: McpToolRef[] }; mcpServers?: Record<string, unknown>; [k: string]: unknown };
  env?: Record<string, string>;
}
export interface AgentConfigDeps {
  identities: IdentityRegistry; config: SlpConfig; projects: ProjectRegistry; setup(): RoleSetup; mcpUrl(): string;
  /** The project's SLP state folder (~/.slp/<project>): the Supervisor reads QA evidence and reports there. */
  projectDir(project: string): string;
  promptFor(ident: Identity): string; toolNames(role: Role): string[];
  /** Superpowers, loaded back with --plugin-dir; null runs Claude roles without it. */
  claudePluginDir: string | null;
  /** CODEX_HOME for Codex roles; may create it (ensureCodexHome). */
  /** `supervisor`: the Supervisor's own home, without the full-access lines (it keeps the human's mode). */
  codexHome(supervisor?: boolean): string;
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * Claude roles start without the operator's or the repo's settings. Paseo loads user, project and local settings, so hooks
 * in a checkout's .claude/settings.json would run outside the sandbox, and .mcp.json servers, the operator's MCP servers,
 * plugins and claude.ai connectors would load. The SDK appends extraArgs after its own flags, so "--setting-sources="
 * (empty) overrides Paseo's list. CLAUDE.md comes back through --add-dir plus CLAUDE_ISOLATION_ENV; Superpowers through --plugin-dir.
 * `extraDirs` (rev 5.17 follow-up): more --add-dir folders so reads there raise no popup; with CLAUDE_ISOLATION_ENV Claude also looks for a CLAUDE.md in each (the plugin writes none).
 */
export function claudeIsolation(cwd: string, pluginDir: string | null, extraArgs: unknown, extraDirs: string[] = []): { additionalDirectories: string[]; extraArgs: Record<string, string | null> } {
  return {
    additionalDirectories: [cwd, ...extraDirs],
    extraArgs: { ...(asRecord(extraArgs) as Record<string, string | null>), "setting-sources": "", "strict-mcp-config": null, ...(pluginDir ? { "plugin-dir": pluginDir } : {}) },
  };
}
export const CLAUDE_ISOLATION_ENV = { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" } as const;
/** One command chain: SLP roles get help only through slp_spawn, never through Claude Code's own subagents. No question cards either:
 * Paseo turns AskUserQuestion into a permission whose answer is no user message, so SLP would not record it as the human's words (rev 5.10 G1). */
export const CLAUDE_DISALLOWED_TOOLS = ["Agent", "Task", "AskUserQuestion"];

/** Rev 5.17 (Task 1): the Paseo mode that runs Codex with no sandbox and no approvals. */
export const CODEX_FULL_ACCESS = "full-access";

/** A role's process env. Paseo saves agent config but not env overrides, so this runs at create and at every session open (spec §7.1 rev 5.10). Rev 5.17 blanks no keys. */
export function roleEnv(vendor: Vendor, codexHome: (supervisor?: boolean) => string, role?: Role): Record<string, string> {
  return vendor === "claude" ? { ...CLAUDE_ISOLATION_ENV } : { CODEX_HOME: codexHome(role === "supervisor") };
}

// Rev 5.32: Codex reads only AGENTS.md by itself; a folder without one gives its CLAUDE.md, as a Claude role gets it.
const CODEX_CONFIG = "# Written by the SLP plugin before each Codex role starts. No MCP servers and no trusted projects:\n# the agent gets only what Paseo passes for its session.\nproject_doc_fallback_filenames = [\"CLAUDE.md\"]\n";

/** A Codex permission profile on top of :workspace that denies reading each path (checked with codex sandbox -P, 2026-10-23). */
export function codexDenyProfile(name: string, denyRead: string[]): string {
  return [`[permissions.${name}]`, `extends = ":workspace"`, "", `[permissions.${name}.filesystem]`, ...denyRead.map((p) => `${JSON.stringify(p)} = "deny"`), ""].join("\n");
}

/** A CODEX_HOME that shares only auth.json with the operator's Codex home (their MCP servers include computer use). */
export function ensureCodexHome(dir: string, sourceHome: string, fullAccess = true): string {
  const auth = join(sourceHome, "auth.json");
  if (!existsSync(auth)) throw new Error(`SLP: ${auth} not found; log in to Codex before starting a Codex role.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Rewritten on every start: this also drops the trust entry Codex or Paseo adds while the reviewer runs (T21). Rev 5.17: full access.
  writeFileSync(join(dir, "config.toml"), `${CODEX_CONFIG}${fullAccess ? 'sandbox_mode = "danger-full-access"\napproval_policy = "never"\n' : ""}`);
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

/** Keys that would pick a legacy sandbox or another permission profile than the CODEX_HOME default (review Codex 2026-10-23). */
const CODEX_SANDBOX_KEYS = ["sandbox_mode", "sandbox", "sandbox_workspace_write", "default_permissions", "permissions", "profile"];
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
  if ((ident.role === "peer-review" || ident.role === "qa") && headOf(cwd) !== ident.reviewCommit) throw new Error(`SLP: ${ident.role} worktree ${cwd} is not at the commit it checks (${ident.reviewCommit}).`);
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
  // Rev 5.32: the agent's own provider says its vendor, not the role's current choice; kept for limit resumes.
  const vendor = vendorOfProvider(deps.setup(), req.config.provider)!;
  deps.identities.setVendor(ident.tokenHash, vendor);
  const base = asRecord(req.config.providerOptions);
  const allowed = vendor === "claude" && (role === "supervisor" || role === "lead") ? deps.config.mcp.allow[role] : {};
  const reserved = Object.keys(allowed).find((n) => ["paseo", "slp"].includes(n.toLowerCase()));
  if (reserved) throw new Error(`SLP: mcp.allow.${role} in ~/.slp/config.json defines "${reserved}"; that name belongs to Paseo or SLP. Remove it.`);
  // Rev 5.17 (spec §4): no sandbox, no SLP deny rules; background roles never ask, the Supervisor asks as its mode says.
  // Claude drops an --add-dir that does not exist when it starts, for the whole session; a new project's folder is otherwise made by its first event, after that (Askii check 2026-12-05).
  const stateDirs = role === "supervisor" ? [deps.projectDir(ident.project)] : [];
  for (const dir of stateDirs) mkdirSync(dir, { recursive: true });
  const providerOptions = vendor === "claude"
    ? {
        ...base, sandbox: { enabled: false }, ...claudeIsolation(cwd, deps.claudePluginDir, base.extraArgs, stateDirs),
        disallowedTools: [...new Set([...(Array.isArray(base.disallowedTools) ? (base.disallowedTools as string[]) : []), ...CLAUDE_DISALLOWED_TOOLS])],
      }
    : { ...stripCodexSandbox(base), ...(role === "supervisor" ? {} : { approval_policy: "never" }) };
  const preapproved: McpToolRef[] = deps.toolNames(role).map((tool) => ({ kind: "mcp", server: "slp", tool }));
  return {
    ...req,
    env: { ...req.env, ...roleEnv(vendor, deps.codexHome, role), SLP_TOKEN: token! },
    config: {
      ...req.config,
      // Rev 5.17: the Supervisor keeps the human's mode for both vendors; every other role runs without prompts.
      ...(role === "supervisor" ? {} : { modeId: vendor === "codex" ? CODEX_FULL_ACCESS : "bypassPermissions" }),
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
export function sessionOpen(req: SessionOpenRequest, deps: { identities: IdentityRegistry; setup: () => RoleSetup; codexHome: (supervisor?: boolean) => string }): SessionOpenRequest | undefined {
  bindSession(req, deps.identities);
  const role = roleOfProvider(req.provider);
  if (!role) return undefined;
  // The Supervisor's workspace, so slp_checkpoint rotates it in place (read-vi-images 2026-12-12); createAgent records the other roles'.
  const sup = role === "supervisor" && req.workspaceId ? deps.identities.byAgent(req.agentId) : null;
  if (sup && sup.workspaceId !== req.workspaceId) deps.identities.place(sup.tokenHash, { worktree: sup.worktree, workspaceId: req.workspaceId, branch: sup.branch });
  // Rev 5.32: the vendor of this agent's provider; a Claude agent stays Claude after the human switched its role to Codex.
  return { ...req, env: { ...req.env, ...roleEnv(vendorOfProvider(deps.setup(), req.provider)!, deps.codexHome, role) } };
}
