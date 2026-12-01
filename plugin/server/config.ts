import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

// zod 4: .prefault({}) parses the default through the inner schema so nested defaults apply.
export const SlpConfigSchema = z.object({
  flags: z.object({
    ask: z.boolean().default(true),
    evidenceCheck: z.boolean().default(true),
    touchSetGuard: z.boolean().default(true),
    crossVendorReview: z.boolean().default(true),
    supervisorPlanApproval: z.boolean().default(true),
    autoResume: z.boolean().default(true),
    watch: z.boolean().default(true),
  }).prefault({}),
  limits: z.object({
    resumeMaxAttempts: z.number().int().nonnegative().default(6),
    challengeAnswerMinutes: z.number().positive().default(30),
    noReportNudges: z.number().int().nonnegative().default(1),
    verifyTimeoutSeconds: z.number().int().positive().default(900),
    maxCommitFiles: z.number().int().positive().default(500),
    humanReminderMinutes: z.number().positive().default(30),
    maxWriters: z.number().int().positive().default(2),
  }).prefault({}),
  models: z.object({ allowed: z.array(z.string()).default([]) }).prefault({}),
  sandbox: z.object({
    runner: z.array(z.string()).min(1).default(["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"]),
    /** Rev 5.16: slp_host_run's wide sandbox; {worktree} is the main checkout. */
    hostRunner: z.array(z.string()).min(1).default(["codex", "sandbox", "-P", "slp-host", "-C", "{worktree}", "--"]),
    // Rev 5.14 (M-13): empty, so the Peer reaches no registry unless the human adds one. Dependencies come from setup, run offline in the runner.
    claudeAllowedDomains: z.array(z.string()).default([]),
    // Rev 5.16: company registries the Supervisor and the Lead reach on every repo, next to the ones a manifest opens (spec §8).
    registryDomains: z.array(z.string().min(1)).default([]),
    /** No SLP sandbox (Claude roles, Codex reviewer, verify runner) may read these (spec §8); rev 5.14 adds publish tokens, SSH keys, cloud and gh credentials. */
    denyRead: z.array(z.string().min(1)).default(["~/.slp", "~/.paseo", "~/.npmrc", "~/.pypirc", "~/.ssh", "~/.aws", "~/.config/gh"]),
  }).prefault({}),
  rotation: z.object({
    contextRatio: z.number().gt(0).lte(1).default(0.6),
    maxTurns: z.number().int().positive().default(200),
  }).prefault({}),
  watch: z.object({
    intervalMinutes: z.number().positive().default(15),
    packToolCalls: z.number().int().positive().max(50).default(10),
  }).prefault({}),
  mcp: z.object({
    port: z.number().int().min(0).max(65535).default(47320),
    // Rev 5.16: MCP servers the human opts in for the Lead and the Supervisor (spec §4 "MCP do anh cho phép"); Peers never get any.
    allow: z.object({
      lead: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
      supervisor: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    }).prefault({}),
  }).prefault({}),
  // openPr "auto" (rev 5.14, gate E4): a PR only when the remote is on GitHub and `gh auth status` passes; otherwise push only.
  ship: z.object({ remote: z.string().default("origin"), openPr: z.union([z.boolean(), z.literal("auto")]).default("auto") }).prefault({}),
  // null: the newest Superpowers in Claude Code's plugin cache (T16 findSuperpowersDir).
  runtime: z.object({ claudePluginDir: z.string().min(1).nullable().default(null) }).prefault({}),
});
export type SlpConfig = z.infer<typeof SlpConfigSchema>;

export const expandHome = (p: string): string => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

/** Credential files every SLP sandbox denies on top of sandbox.denyRead, so a config.json written before them gets them too (final review I3, ruling R38). */
export const CREDENTIAL_PATHS = ["~/.cargo/credentials", "~/.cargo/credentials.toml", "~/.gem/credentials", "~/.git-credentials", "~/.netrc", "~/.docker/config.json", "~/.kube", "~/.config/gcloud", "~/.azure"];
/** sandbox.denyRead plus CREDENTIAL_PATHS, home expanded. */
export const denyReadPaths = (config: SlpConfig): string[] => [...new Set([...config.sandbox.denyRead, ...CREDENTIAL_PATHS].map(expandHome))];

export function slpHome(): string {
  return process.env.SLP_HOME ?? join(homedir(), ".slp");
}

export function parseSlpConfig(raw: unknown): SlpConfig {
  const parsed = SlpConfigSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`SLP config invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** `~/.slp/config.json` is optional since rev 5.11: no file means every default. A leftover `projects` section is ignored. */
export function loadSlpConfig(file = join(slpHome(), "config.json"), log: (message: string) => void = (m) => console.error(`[slp] ${m}`)): SlpConfig {
  if (!existsSync(file)) return parseSlpConfig({});
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (raw && typeof raw === "object" && "projects" in raw) {
    // An old per-project writer cap would otherwise turn into the default without a word (final review M7).
    const old = raw.projects && typeof raw.projects === "object" ? Object.entries(raw.projects as Record<string, unknown>) : [];
    const capped = old.filter(([, p]) => p !== null && typeof p === "object" && "maxWriters" in p).map(([name]) => name);
    const cap = capped.length ? ` The maxWriters of ${capped.join(", ")} is ignored too: the writer cap is limits.maxWriters now (default 2, one value for every project); set it in ${file} to keep another cap.` : "";
    log(`projects in ${file} is no longer used (rev 5.11): SLP registers a repo when a Supervisor starts in it; base branch and verify belong to each feature.${cap}`);
  }
  return parseSlpConfig(raw);
}
