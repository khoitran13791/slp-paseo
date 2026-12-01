import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isProtectedPath, isSensitivePath } from "./git";
import type { Identity } from "./identity";

export interface PermissionLike { id: string; name?: string; kind?: string; title?: string; description?: string; input?: Record<string, unknown>; detail?: { type?: string; command?: string } }
export type PermissionDecision = { action: "allow" } | { action: "deny"; message: string } | { action: "defer"; reason: string } | { action: "ignore" };
export interface PermissionOptions { deniedRoots: string[]; readRoots?: string[]; vendor?: "claude" | "codex"; realpath?: (p: string) => string; modeId?: string | null; hostRoot?: string; mcpAllowed?: readonly string[] }
const LOOPBACK = /^(localhost|.+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1?|::ffff:127\.\d+\.\d+\.\d+|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4})$/;
const isLoopback = (host: string): boolean => LOOPBACK.test(host.toLowerCase().replace(/\.$/, "").replace(/[\[\]]/g, ""));

const SHELL = new Set(["Bash", "CodexBash", "shell", "exec_command"]);
const WRITE = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READ = new Set(["Read", "Grep", "Glob", "LS"]);
const RESERVED = [
  /(^|[\s;&|(`/])paseo(\s|$|\))/,
  /\bgit(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+(push|commit|merge|rebase|worktree|reset\s+--hard)\b/,
  /dangerouslyDisableSandbox/,
];
/**
 * Two readings of a command, so quoting does not hide a reserved word (review Codex 2026-10-23): quotes and backslashes removed
 * ("paseo" ls, pa""seo, p\aseo), and each quoted string squashed into one word (git -C '/repo with spaces' commit). Nested quotes,
 * variables and eval still get through; this guard catches mistakes, and the sandbox is the boundary (spec §4).
 */
export const readings = (command: string): string[] => [
  command.replace(/["'\\]/g, ""),
  command.replace(/'([^']*)'|"([^"]*)"/g, (_m, a: string | undefined, b: string | undefined) => (a ?? b ?? "").replace(/\s+/g, "_") || "_"),
];

/** The Supervisor's own reserved set: commit and merge are host chores now; reset --hard asks instead (spec §7.1 rev 5.16). */
const SUPERVISOR_RESERVED = [
  /(^|[\s;&|(`/])paseo(\s|$|\))/,
  /\bgit(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+(push|worktree)\b/,
  /dangerouslyDisableSandbox/,
];
const ALWAYS_ASK = [
  /\bgit(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+(reset\s+--hard|clean\b|branch\s+(-D\b|--delete\s+--force)|checkout\s+(--(\s|$)|\.\s*$|-f\b)|restore\b|stash\s+(drop|clear)\b)/,
  // Plumbing that writes the index or refs without touching the files the sandbox guards (final review I5).
  /\bgit(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+(update-index|read-tree|commit-tree|update-ref)\b|\bgit\b[^;&|\n]*\shash-object\b[^;&|\n]*\s-w\b|\bgit\b[^;&|\n]*\sapply\b[^;&|\n]*\s--cached\b/,
  /\brm\s+(-[a-zA-Z]*[rR][a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*[rR]|-[rR]\s+-f|-f\s+-[rR]|--recursive\b)/,
  /\b(npm|pnpm|yarn|cargo|poetry|uv)\s+publish\b|\bgem\s+push\b|\btwine\s+upload\b/,
];
export const alwaysAsks = (command: string): boolean => readings(command).some((c) => ALWAYS_ASK.some((re) => re.test(c)));

const READ_ONLY_HEADS = /^(cd|ls|cat|head|tail|wc|grep|rg|find|pwd|echo|which|stat|file|du|df|tree|jq|sort|uniq|cut|tr|awk|diff|basename|dirname|true|test|\[|sed|node\s+(-v|--version)|git(\s+-C\s+\S+)?\s+(status|log|diff|show|rev-parse|ls-files|describe|blame|shortlog|merge-base|remote(\s+-v)?$|branch(\s+(-a|-r|-v|-vv|--list|--show-current))*\s*$|tag(\s+(-l|--list))?\s*$))(\s|$)/;
const WRITES = /[>`]|\$\(|<\(|\btee\b|-delete\b|-exec\b|-execdir\b|-ok\b|-okdir\b|-fprint|-fls\b|--output\b|--hostname-bin\b/;
/** sed -n with a print-range script only (w, e and s///w write or run). */
const SED_PRINT = /^sed\s+-n\s+(['"]?)(\$|\d+)(,(\$|\d+))?p\1(\s|$)/;
const strip = (s: string): string => s.replace(/["'\\]/g, "");
/** Shell words with quotes removed after splitting: a quoted string and its unquoted neighbours form one word, an empty quoted word becomes "_". After `scan` only a space or tab can separate words. */
function splitWords(seg: string): string[] {
  const words: string[] = [];
  let w = "";
  let inWord = false;
  let q: string | null = null;
  const end = () => { if (inWord) words.push(w === "" ? "_" : w); w = ""; inWord = false; };
  for (const ch of seg) {
    if (q) { if (ch === q) q = null; else w += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; inWord = true; continue; }
    if (ch === " " || ch === "\t") { end(); continue; }
    inWord = true; w += ch;
  }
  end();
  return words;
}
/**
 * Per-head option allowlists (rev 5.16 fix round 2, ruling R25): a head that can write or run code through an option is read-only
 * only with the options listed here. `raw` is the segment as typed, `tokens` the quote-stripped words after the head.
 */
function headOk(head: string, raw: string, tokens: string[], text: string): boolean {
  switch (head) {
    case "sort": {
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i]!;
        if (t === "-" || !t.startsWith("-")) continue;
        if (/^-[rnufhVbs]+$/.test(t) || /^-[kt].+/.test(t)) continue;
        if (t === "-k" || t === "-t") { i++; continue; }
        return false;
      }
      return true;
    }
    case "uniq": return tokens.every((t) => /^-[cdui]+$/.test(t));
    case "tree": {
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i]!;
        if (!t.startsWith("-")) continue;
        if (["-a", "-d", "-f", "-C", "--noreport", "--dirsfirst"].includes(t)) continue;
        if (t === "-L" || t === "-I") { i++; continue; }
        return false;
      }
      return true;
    }
    case "sed": {
      if (!SED_PRINT.test(raw) || !SED_PRINT.test(["sed", ...tokens].join(" "))) return false;
      return !tokens.slice(2).some((t) => t.startsWith("-"));
    }
    case "awk": {
      let i = 0;
      for (; i < tokens.length && tokens[i]!.startsWith("-"); i++) {
        const t = tokens[i]!;
        if (t === "-F" || t === "-v") { i++; continue; }
        if (/^-F./.test(t)) continue;
        return false;
      }
      return !/\||system|getline|>|@/.test(text);
    }
    case "git": return !tokens.some((t) => /^--out(p(u(t)?)?)?(=|$)/.test(t));
    case "rg": return !tokens.some((t) => /^--pre(-glob)?(=|$)/.test(t));
    case "file": return !tokens.some((t) => /^-[a-zA-Z]*C|^--co/.test(t));
    default: return true;
  }
}
/** Heads with a writing or code-running option: an unquoted glob (or zsh extendedglob's word-initial `^`) could expand to a file named like one (`-o`, `--pre=x`, `-delete`). */
const GLOB_RISK = new Set(["sort", "tree", "sed", "awk", "git", "rg", "file", "find"]);
const segmentOk = (seg: string): boolean => {
  if (!READ_ONLY_HEADS.test(seg)) return false;
  const stripped = strip(seg);
  if (WRITES.test(seg) || WRITES.test(stripped)) return false;
  const [head, ...tokens] = splitWords(seg);
  if (head === undefined) return false;
  if (GLOB_RISK.has(head) && /[*?[]|(^|[ \t])\^/.test(seg.replace(/'[^']*'|"[^"]*"/g, ""))) return false;
  return headOk(head, seg, tokens, stripped);
};
/** Characters allowed outside quotes (ruling R26). `$ { } \ # ( ) < > !`, backtick and any control or Unicode whitespace are not. */
const PLAIN = /^[A-Za-z0-9_./:=,+%@~*?^[\]\- \t]$/;
/** `2>&1`, `>/dev/null`, `2>/dev/null` as whole unquoted words; the digit must not be glued to the word before (`sort -k1>/dev/null` is `-k1`). */
const NULL_REDIRECT = /(?:2>&1|[12]?>[ \t]*\/dev\/null)(?=[ \t\n|;&]|$)/y;
/**
 * One pass over the command (ruling R26): unquoted text holds only PLAIN characters and the separators | ; & newline, single quotes
 * hold anything, double quotes hold no $, backtick or backslash; unbalanced quotes fail. Returns the segments between separators, or null.
 */
function scan(command: string): string[] | null {
  const segs: string[] = [];
  let seg = "";
  let q: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (q) {
      if (q === '"' && (ch === "$" || ch === "`" || ch === "\\")) return null;
      if (ch === q) q = null;
      seg += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { q = ch; seg += ch; continue; }
    if (i === 0 || command[i - 1] === " " || command[i - 1] === "\t") {
      NULL_REDIRECT.lastIndex = i;
      const m = NULL_REDIRECT.exec(command);
      if (m) { i += m[0].length - 1; continue; }
    }
    if (ch === "|" || ch === ";" || ch === "&" || ch === "\n") { segs.push(seg.trim()); seg = ""; continue; }
    if (!PLAIN.test(ch)) return null;
    seg += ch;
  }
  if (q) return null;
  segs.push(seg.trim());
  return segs.filter(Boolean);
}
/** Always Ask runs these without a popup: every segment starts with a reading command and nothing writes or substitutes. */
export function isReadOnlyCommand(command: string): boolean {
  try {
    const segs = scan(command);
    return segs !== null && segs.every(segmentOk);
  } catch { return false; }
}

const KNOWN_MODES = new Set(["plan", "default", "acceptEdits", "auto", "bypassPermissions"]);
/** Unknown or unreadable modes read as Always Ask (Review Focus 2). */
const modeOf = (m: string | null | undefined): string => (m && KNOWN_MODES.has(m) ? m : "default");
const BACKGROUND = new Set(["peer-impl", "peer-review"]);

const UNRESOLVABLE = "\0unresolvable:";

function resolveExisting(p: string, realpath: (p: string) => string): string {
  let cur = resolve(p);
  const rest: string[] = [];
  for (;;) {
    try { return join(realpath(cur), ...rest.reverse()); } catch { /* walk up */ }
    // The entry exists but does not resolve (dangling symlink, loop, unreadable): it is not absent, so never walk past it.
    try { lstatSync(cur); return UNRESOLVABLE + resolve(p); } catch { /* does not exist: walk up */ }
    const parent = dirname(cur);
    if (parent === cur) return resolve(p);
    rest.push(basename(cur));
    cur = parent;
  }
}
const inside = (p: string, root: string) => p === root || p.startsWith(root + sep);

export function decidePermission(req: PermissionLike, ident: Identity | null, opts: PermissionOptions = { deniedRoots: [] }): PermissionDecision {
  const d = decideCore(req, ident, opts);
  // Rev 5.16: nobody watches a background tab, so a popup there stalls the task; deny with the way forward instead.
  if (d.action === "defer" && ident && BACKGROUND.has(ident.role)) return { action: "deny", message: `SLP: not allowed for your role (${d.reason}). The plugin does not wait for the human here: ask the Lead with slp_ask.` };
  return d;
}

/** Plan mode runs nothing that writes (spec §4); the agent says so instead of leaving a popup (final review M1). */
const PLAN_REFUSAL = "SLP: you are in Plan mode, which runs only read-only commands and edits nothing. If this should run, ask the human to switch the mode.";

function decideSupervisor(req: PermissionLike, name: string, opts: PermissionOptions, realpath: (p: string) => string, fold: (s: string) => string): PermissionDecision | null {
  const mode = modeOf(opts.modeId);
  if (name === "mcp__slp__slp_host_run") return { action: "defer", reason: `host: ${String(req.input?.command ?? "").slice(0, 200)}` };
  if (SHELL.has(name) && opts.vendor === "claude") {
    const command = String(req.input?.command ?? req.detail?.command ?? "");
    if (req.input?.dangerouslyDisableSandbox === true) return { action: "deny", message: "SLP: running outside the sandbox is not allowed. Use slp_host_run for a command that needs more." };
    if (readings(command).some((c) => SUPERVISOR_RESERVED.some((re) => re.test(c)))) return { action: "deny", message: `SLP: ${command.slice(0, 80)} is not yours to run: push and PR go through slp_ship, worktrees and paseo belong to the plugin.` };
    if (mode === "bypassPermissions") return { action: "allow" };
    if (mode === "plan") return isReadOnlyCommand(command) ? { action: "allow" } : { action: "deny", message: PLAN_REFUSAL };
    if (mode === "default") return isReadOnlyCommand(command) ? { action: "allow" } : { action: "defer", reason: `shell: ${command.slice(0, 200)}` };
    return alwaysAsks(command) ? { action: "defer", reason: `shell (always asks): ${command.slice(0, 200)}` } : { action: "allow" };
  }
  if (WRITE.has(name) && opts.hostRoot) {
    const targets = ["file_path", "notebook_path", "path"].map((k) => req.input?.[k]).filter((v): v is string => typeof v === "string" && v !== "");
    if (!targets.length) return { action: "deny", message: "SLP: this edit names no file path." };
    const root = resolveExisting(opts.hostRoot, realpath);
    for (const t of targets) {
      if (t.split(/[\\/]+/).includes("..")) return { action: "deny", message: `SLP: ${t} is outside the repo.` };
      const abs = resolveExisting(t, realpath);
      if (!inside(fold(abs), fold(root))) return { action: "deny", message: `SLP: ${t} is outside the repo; use slp_host_run if the human wants it.` };
      const rel = fold(abs).slice(fold(root).length + 1).split(sep).join("/"); // folded: a case-changed path must not slip past the .git check
      const r = rel;
      if (r === ".git" || r.startsWith(".git/")) return { action: "deny", message: "SLP: .git belongs to git and the plugin." };
      if (isProtectedPath(rel, null)) return { action: "deny", message: "SLP: git hooks, paseo.json and agent settings run outside the sandbox; only the human edits them." };
      if (isSensitivePath(rel)) return { action: "deny", message: "SLP: secret files are off limits." };
    }
    if (mode === "plan") return { action: "deny", message: PLAN_REFUSAL };
    return mode === "default" ? { action: "defer", reason: `${name}: ${targets.join(", ")}` } : { action: "allow" };
  }
  return null;
}

function decideCore(req: PermissionLike, ident: Identity | null, opts: PermissionOptions): PermissionDecision {
  if (!ident) return { action: "ignore" };
  const realpath = opts.realpath ?? realpathSync;
  const name = req.name ?? "";
  const expand = (p: string) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : isAbsolute(p) ? p : resolve(ident.worktree ?? process.cwd(), p));
  const fold = (s: string) => s.toUpperCase().toLowerCase();
  for (const key of ["file_path", "path", "notebook_path"]) {
    const v = req.input?.[key];
    if (typeof v !== "string" || !v) continue;
    const target = fold(resolveExisting(expand(v), realpath));
    if (opts.deniedRoots.some((root) => inside(target, fold(resolveExisting(root, realpath))))) return { action: "deny", message: "SLP: plugin and Paseo state are off limits. Use slp_state." };
  }
  if (name.startsWith("mcp__paseo__")) return { action: "deny", message: "SLP: Paseo tools are off for SLP roles. Use the slp_* tools." };
  if (name === "WebFetch" && typeof req.input?.url === "string") {
    let host = "";
    try { host = new URL(req.input.url).hostname; } catch { /* not a URL */ }
    if (isLoopback(host)) return { action: "deny", message: "SLP: local network services are off limits." };
  }
  const mcpServer = /^mcp__(.+?)__/.exec(name)?.[1];
  if (mcpServer && mcpServer !== "slp" && (opts.mcpAllowed ?? []).includes(mcpServer) && (ident.role === "lead" || ident.role === "supervisor")) return { action: "allow" };
  if (ident.role === "lead" && (name === "WebFetch" || name === "WebSearch")) return { action: "allow" };
  if (ident.role === "supervisor") {
    const d = decideSupervisor(req, name, opts, realpath, fold);
    if (d) return d;
  }
  if (SHELL.has(name)) {
    const command = String(req.input?.command ?? req.detail?.command ?? "");
    if (req.input?.dangerouslyDisableSandbox === true) return { action: "deny", message: "SLP: running outside the sandbox is not allowed." };
    if (readings(command).some((c) => RESERVED.some((re) => re.test(c)))) return { action: "deny", message: `SLP: this command is reserved for the plugin (${command.slice(0, 80)}). Use the slp_* tools.` };
    // Codex asks for approval only to escalate out of its sandbox; Claude's sandbox (allowUnsandboxedCommands: false) holds whatever is approved (T21 B-8).
    if (opts.vendor === "codex") return { action: "deny", message: "SLP: this asks to run outside the Codex sandbox. Stay inside it; the sandbox blocks network and writes outside your worktree." };
    if (opts.vendor === "claude") return { action: "allow" };
    return { action: "defer", reason: `shell: ${command.slice(0, 200)}` };
  }
  if (READ.has(name)) {
    // Read is not sandboxed: allow it only inside the project's repo and SLP worktrees, after resolving symlinks.
    const roots = (opts.readRoots ?? []).map((r) => fold(resolveExisting(r, realpath)));
    const targets = ["file_path", "path", "notebook_path"].map((k) => req.input?.[k]).filter((v): v is string => typeof v === "string" && v !== "");
    const insideRoots = (t: string) => roots.some((r) => inside(fold(resolveExisting(expand(t), realpath)), r));
    // Glob's pattern can name its own root ("/home/u/.paseo/**", "../x"); only a relative pattern without ".." stays under `path` (review Codex 2026-10-23).
    const pattern = name === "Glob" && typeof req.input?.pattern === "string" ? req.input.pattern : "";
    if (pattern && (isAbsolute(pattern) || pattern.startsWith("~") || pattern.split(/[\\/]+/).includes(".."))) return { action: "defer", reason: `Glob: pattern ${pattern.slice(0, 80)} reaches outside` };
    // Every role (final review C1): the repo's .env and keys stay unread, also through a symlink with a harmless name. Templates pass.
    if (targets.some((t) => isSensitivePath(t) || isSensitivePath(resolveExisting(expand(t), realpath)))) return { action: "deny", message: "SLP: secret files are off limits." };
    if (roots.length && targets.every(insideRoots)) return { action: "allow" };
    return { action: "defer", reason: `${name}: outside the project` };
  }
  if (WRITE.has(name)) {
    if (ident.role !== "peer-impl" || !ident.worktree) return { action: "deny", message: `SLP: role ${ident.role} does not edit files.` };
    // A tool may carry several path keys (NotebookEdit: file_path and notebook_path); every one must pass.
    const targets = ["file_path", "notebook_path", "path"].map((k) => req.input?.[k]).filter((v): v is string => typeof v === "string" && v !== "");
    if (!targets.length) return { action: "deny", message: "SLP: this edit names no file path." };
    const wt = resolveExisting(ident.worktree, realpath);
    for (const target of targets) {
      if (target.split(/[\\/]+/).includes("..")) return { action: "deny", message: `SLP: ${target} is outside your worktree.` };
      const abs = resolveExisting(target, realpath);
      const rel = relative(wt, abs).split(sep).join("/");
      const folded = rel.toUpperCase().toLowerCase();
      if (folded === ".git" || folded.startsWith(".git/")) return { action: "deny", message: "SLP: the worktree's .git link is managed by the plugin." };
      if (isProtectedPath(rel, null)) return { action: "deny", message: "SLP: paseo.json, git hooks and agent settings (.claude/, .codex/, .mcp.json) run outside the sandbox; only a human edits them." };
      if (!inside(abs, wt)) return { action: "deny", message: `SLP: ${target} is outside your worktree.` };
    }
    return { action: "allow" };
  }
  return { action: "defer", reason: `${req.kind ?? "tool"}: ${name}` };
}
