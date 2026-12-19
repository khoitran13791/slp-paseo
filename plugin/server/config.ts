import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ROLES, type Role } from "./roles";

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
    qa: z.boolean().default(true),
    survey: z.boolean().default(true), // rev 5.18 (spec §8): the Lead's survey before the direction is chosen
    finalReview: z.boolean().default(true), // rev 5.19 (spec §6.7): one review of the whole feature on the reviewer profile, before QA and ship
    preReview: z.boolean().default(true), // rev 5.28 (Part 4): a fresh-context pre-review of a task's first green report, before the Lead sees it
    leadAutopilot: z.boolean().default(true), // rev 5.35 (spec §6.13 Part 1): the plugin spawns task reviews, accepts clean passes and sends early fails to the Peer
  }).prefault({}),
  limits: z.object({
    resumeMaxAttempts: z.number().int().nonnegative().default(6),
    challengeAnswerMinutes: z.number().positive().default(30),
    noReportNudges: z.number().int().nonnegative().default(1),
    verifyTimeoutSeconds: z.number().int().positive().default(900),
    maxCommitFiles: z.number().int().positive().default(500),
    humanReminderMinutes: z.number().positive().default(30),
    maxWriters: z.number().int().positive().default(2),
    // Rev 5.27: Peer-impls running at once in one feature; 1 restores the one-at-a-time rule.
    peersPerFeature: z.number().int().positive().default(2),
    qaRounds: z.number().int().positive().default(2),
    // Rev 5.36: the largest spec, in bytes, per brief track. Specs of real runs: 25–83 KB; a 3-task feature had 32 KB.
    specBytes: z.object({ small: z.number().int().positive().default(12000), normal: z.number().int().positive().default(50000) }).prefault({}),
    // Askii check 2026-12-05: slp_ship_package waits this long for the full suites, then answers "still running" (a tool call ends after about 60 s).
    shipWaitSeconds: z.number().positive().default(40),
  }).prefault({}),
  models: z.object({ allowed: z.array(z.string()).default([]) }).prefault({}),
  // Rev 5.19 (spec §8): a lighter model or thinking for each task's reviewer; null keeps the slp-peer-review profile's. The final review uses the profile.
  review: z.object({
    task: z.object({ model: z.string().min(1).nullable().default(null), thinkingOptionId: z.string().min(1).nullable().default(null) }).prefault({}),
    // Rev 5.28 (Part 4): the pre-reviewer runs on the slp-peer-review role; each null field falls back to review.task's.
    pre: z.object({ model: z.string().min(1).nullable().default(null), thinkingOptionId: z.string().min(1).nullable().default(null) }).prefault({}),
  }).prefault({}),
  sandbox: z.object({
    // Rev 5.17 (spec §8): [] runs `sh -c <command>` in the worktree, with network, localhost and the plugin's env. A runner argv
    // from an older config.json (codex sandbox -P slp-verify …) still works: the command is appended after it.
    runner: z.array(z.string()).default([]),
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
  // Rev 5.32: the vendor NEW agents of a role run on; null keeps the role's base provider (slp-<role>). A vendor picks slp-<role>
  // or slp-<role>-<vendor>, whichever extends it. Running agents keep their own vendor. Read at plugin start: reload after a change.
  vendor: z.object(Object.fromEntries(ROLES.map((r) => [r, z.enum(["claude", "codex"]).nullable().default(null)])) as Record<Role, z.ZodDefault<z.ZodNullable<z.ZodEnum<{ claude: "claude"; codex: "codex" }>>>>).prefault({}),
  // null: the newest Superpowers in Claude Code's plugin cache (T16 findSuperpowersDir).
  runtime: z.object({ claudePluginDir: z.string().min(1).nullable().default(null) }).prefault({}),
});
export type SlpConfig = z.infer<typeof SlpConfigSchema>;

export const expandHome = (p: string): string => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

/** Keys rev 5.17 removed (spec §8): zod drops them; the human hears it once. */
const REMOVED_SANDBOX_KEYS = ["hostRunner", "claudeAllowedDomains", "registryDomains", "denyRead"];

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
  const sandboxKeys = raw && typeof raw.sandbox === "object" && raw.sandbox !== null ? Object.keys(raw.sandbox as Record<string, unknown>) : [];
  const gone = REMOVED_SANDBOX_KEYS.filter((k) => sandboxKeys.includes(k));
  if (gone.length) log(`${gone.map((k) => `sandbox.${k}`).join(", ")} in ${file} ${gone.length > 1 ? "are" : "is"} no longer used (rev 5.17: SLP runs no sandbox and keeps no deny or domain lists); the plugin ignores ${gone.length > 1 ? "them" : "it"}. Remove ${gone.length > 1 ? "them" : "it"} to silence this.`);
  return parseSlpConfig(raw);
}
