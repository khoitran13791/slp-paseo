import type { Identity } from "./identity";
import type { Role } from "./roles";

export interface PermissionLike { id: string; name?: string; kind?: string; title?: string; description?: string; input?: Record<string, unknown>; detail?: { type?: string; command?: string } }
export type PermissionDecision = { action: "allow" } | { action: "deny"; message: string } | { action: "defer"; reason: string } | { action: "ignore" };
export interface PermissionOptions { mcpAllowed?: readonly string[] }

const SHELL = new Set(["Bash", "CodexBash", "shell", "exec_command"]);
const PASEO_CLI = /(^|[\s;&|(`/])paseo(\s|$|\))/;
/**
 * Two readings of a command, so quoting does not hide a reserved word (review Codex 2026-10-23): quotes and backslashes removed
 * ("paseo" ls, pa""seo, p\aseo), and each quoted string squashed into one word. This catches mistakes; it is no boundary (spec §13).
 */
const readings = (command: string): string[] => [
  command.replace(/["'\\]/g, ""),
  command.replace(/'([^']*)'|"([^"]*)"/g, (_m, a: string | undefined, b: string | undefined) => (a ?? b ?? "").replace(/\s+/g, "_") || "_"),
];
/** Roles nobody watches (spec §7.1 Chặn quyền), and who they ask instead. Task 9 adds `qa` (asks the Supervisor). */
const BACKGROUND: Partial<Record<Role, string>> = { "peer-impl": "the Lead", "peer-review": "the Lead", qa: "the Supervisor" };

/** Rev 5.17: only mistakes are caught here; Bypass roles rarely send a request at all. `defer` leaves it to the human in the app. */
export function decidePermission(req: PermissionLike, ident: Identity | null, opts: PermissionOptions = {}): PermissionDecision {
  if (!ident) return { action: "ignore" };
  const name = req.name ?? "";
  if (name.startsWith("mcp__paseo__")) return { action: "deny", message: "SLP: Paseo tools are off for SLP roles. Use the slp_* tools." };
  if (SHELL.has(name)) {
    const command = String(req.input?.command ?? req.detail?.command ?? "");
    if (readings(command).some((c) => PASEO_CLI.test(c))) return { action: "deny", message: `SLP: the paseo CLI belongs to the plugin (${command.slice(0, 80)}). Use the slp_* tools.` };
  }
  const server = /^mcp__(.+?)__/.exec(name)?.[1];
  if (server && server !== "slp" && (opts.mcpAllowed ?? []).includes(server) && (ident.role === "lead" || ident.role === "supervisor")) return { action: "allow" };
  const parent = BACKGROUND[ident.role];
  if (parent) return { action: "deny", message: `SLP: ${name || req.kind || "this tool"} asks for a permission, and nobody watches your tab to give it. Do not try another way: ask ${parent} with slp_ask.` };
  return { action: "defer", reason: `${req.kind ?? "tool"}: ${name}` };
}
