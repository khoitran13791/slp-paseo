import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function tmpDir(prefix = "slp-"): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}
export function sh(cwd: string, cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
}
export function initRepo(name?: string): string {
  const dir = name ? join(tmpDir("slp-repo-"), name) : tmpDir("slp-repo-");
  if (name) mkdirSync(dir);
  sh(dir, "git", ["init", "-q", "-b", "main"]);
  sh(dir, "git", ["config", "user.name", "SLP Test"]);
  sh(dir, "git", ["config", "user.email", "slp@test.local"]);
  writeFileSync(join(dir, "README.md"), "# t\n");
  sh(dir, "git", ["add", "."]);
  sh(dir, "git", ["commit", "-qm", "init"]);
  return dir;
}
/** Test-only runner: runs the command inside {worktree} WITHOUT any sandbox. */
export const FAKE_RUNNER = ["sh", "-c", 'cd "$0" && exec "$@"', "{worktree}"];

import { join as pjoin } from "node:path";
import { bindSession, transformCreate, type CreateRequest } from "../server/agentConfig";
import { parseSlpConfig, type SlpConfig } from "../server/config";
import type { AgentRefLike, CreateOptions, Ctx, PaseoLike } from "../server/context";
import { onClosedSendFailed } from "../server/hooks";
import { SeenIds, TimelineMarks } from "../server/human";
import { ProjectRegistry } from "../server/projects";
import { IdentityRegistry, type Identity, type IdentityMeta } from "../server/identity";
import { Router } from "../server/router";
import { ROLE_PROVIDER, ROLES, type RoleSetup } from "../server/roles";
import { runSandboxed } from "../server/sandbox";
import { StoreRegistry } from "../server/store/registry";
import { NudgeTracker, ResumeQueue } from "../server/watchdog";
import { deriveFeature } from "../server/store/derive";
import { buildTools } from "../server/tools";
import { expect } from "vitest";
import { PersistedSet } from "../server/jsonFile";

/**
 * Mimics the parts of Paseo 0.12 the plugin relies on:
 * - `workspaces.create({ source: { kind: "directory" } })` makes a workspace for an existing directory, and its agents run there;
 * - a child with `parent` and no workspace runs in the parent's cwd (create-agent/intent.ts resolvePlacement);
 * - `beforeCreate` plays the `before agent.create` hook, `onSessionOpen` plays `before agent.session_open`.
 */
export class FakePaseo implements PaseoLike {
  sent: Array<{ agentId: string; text: string; messageId?: string; behavior?: string }> = [];
  /** Agents the daemon no longer knows: refresh() resolves to null. */
  gone = new Set<string>();
  /** The snapshot's saved session (SDK AgentSnapshotPayload.persistence); null unless set. A closed agent with one can be reopened (rev 5.14). */
  persistenceOf = new Map<string, unknown>();
  /** refresh() rejects: the daemon could not be asked. */
  failRefresh = new Set<string>();
  failSend = new Set<string>();
  /** Fail the next N workspaces.create / workspace agents.create calls. */
  failWorkspaceCreate = 0;
  failWorkspaceAgentCreate = 0;
  created: Array<Record<string, unknown> & { id: string; cwd: string; workspaceId: string }> = [];
  responses: Array<{ agentId: string; requestId: string; behavior: string; message?: string }> = [];
  archived: string[] = [];
  archivedWorkspaces: string[] = [];
  createdWorkspaces: Array<{ id: string; source: { kind: string; path: string; projectId?: string }; title?: string; background?: boolean }> = [];
  projectsList: Array<{ projectId: string; projectRootPath: string }> = [];
  projects = { list: async () => ({ projects: this.projectsList }) };
  openedWorkspaces: string[] = [];
  openFails = false;
  beforeCreate: ((req: CreateRequest) => CreateRequest) | null = null;
  onSessionOpen: ((agentId: string, env: Record<string, string>) => void) | null = null;
  private cwdOfAgent = new Map<string, string>();
  private cwdOfWorkspace = new Map<string, string>();
  statuses = new Map<string, string>();
  timelines = new Map<string, unknown[]>();
  /** Agents whose timeline was fetched; on Paseo a fetch loads, and so reopens, a closed agent. */
  timelineFetches: string[] = [];
  epochs = new Map<string, string>();
  /** The agent's current Paseo mode (SDK runtimeInfo.modeId); absent reads as null (rev 5.16). */
  modeOf = new Map<string, string>();
  pendingOf = new Map<string, Array<{ id?: string; name?: string; kind?: string }>>();
  usageOf = new Map<string, { contextWindowUsedTokens: number; contextWindowMaxTokens: number }>();
  usage: unknown = [];
  daemonConfig: unknown = {};
  agents = {
    ref: (id: string): AgentRefLike => {
      const self = this;
      return {
        refresh: async () => {
          if (self.failRefresh.has(id)) throw new Error("daemon unreachable");
          return self.gone.has(id) ? null : { agent: { id, status: self.statuses.get(id) ?? "idle", persistence: self.persistenceOf.get(id) ?? null, archivedAt: null } };
        },
        get runtimeInfo() { return { modeId: self.modeOf.get(id) ?? null }; },
        get status() { return self.statuses.get(id) ?? "idle"; },
        get lastUsage() { return self.usageOf.get(id) ?? null; },
        get pendingPermissions() { return self.pendingOf.get(id) ?? null; },
        timeline: { refetch: async () => (self.timelineFetches.push(id), { epoch: self.epochs.get(id) ?? "e1", entries: (self.timelines.get(id) ?? []).map((item) => ({ item, timestamp: (item as { timestamp?: string }).timestamp })) }) },
        send: async (text, o) => { if (self.failSend.has(id)) throw new Error("send failed"); self.sent.push({ agentId: id, text, messageId: o?.messageId, behavior: o?.activeTurnBehavior }); },
        respondToPermission: async (o) => { self.responses.push({ agentId: id, requestId: o.requestId, behavior: o.response.behavior, message: o.response.message }); },
        archive: async () => { self.archived.push(id); return {}; },
      };
    },
    create: async (o: CreateOptions & { cwd: string }) => this.register(o, o.parent ? this.cwdOfAgent.get(o.parent) ?? o.cwd : o.cwd, null),
  };
  workspaces = {
    ref: (wsId: string) => ({
      agents: { create: async (o: CreateOptions) => {
        if (this.failWorkspaceAgentCreate > 0) { this.failWorkspaceAgentCreate--; throw new Error("agent create failed"); }
        // @getpaseo/client WorkspaceRef.agents.create throws this, before asking the daemon, for a workspace with no directory (archived).
        if (this.archivedWorkspaces.includes(wsId)) throw new Error(`Workspace ${wsId} has no available directory`);
        return this.register(o, this.cwdOfWorkspace.get(wsId)!, wsId);
      } },
      archive: async () => { this.archivedWorkspaces.push(wsId); return {}; },
    }),
    create: async (o: { source: { kind: "directory"; path: string; projectId?: string }; title?: string; background?: boolean }) => {
      if (this.failWorkspaceCreate > 0) { this.failWorkspaceCreate--; throw new Error("workspace create failed"); }
      const id = `ws-dir-${this.createdWorkspaces.length + 1}`;
      this.createdWorkspaces.push({ id, ...o });
      this.cwdOfWorkspace.set(id, o.source.path);
      return { id, agents: { create: async (a: CreateOptions) => this.register(a, o.source.path, id) } };
    },
    open: async (cwd: string) => {
      if (this.openFails) throw new Error("open failed");
      this.openedWorkspaces.push(cwd);
      return { id: `ws-open-${this.openedWorkspaces.length}`, projectId: "prj-opened" };
    },
  };
  providers = { listUsage: async () => this.usage };
  config = { get: async () => ({ config: this.daemonConfig }) };

  private register(o: CreateOptions, cwd: string, workspaceId: string | null): { id: string; workspaceId: string } {
    const id = `agent-${this.created.length + 1}`;
    const req: CreateRequest = { config: { ...o.config, provider: String(o.config.provider), cwd }, env: o.env };
    const out = this.beforeCreate ? this.beforeCreate(req) : req;
    const ws = workspaceId ?? `ws-${id}`;
    this.cwdOfAgent.set(id, cwd); this.cwdOfWorkspace.set(ws, cwd);
    this.created.push({ ...o, cwd, env: out.env, finalConfig: out.config, id, workspaceId: ws });
    this.onSessionOpen?.(id, out.env ?? {});
    return { id, workspaceId: ws };
  }
}

/** A RoleSetup where each role runs on its base provider (slp-<role>) with the given vendor. */
export function roleSetup(vendor: RoleSetup["vendor"], profile: RoleSetup["profile"] = {}, missing: RoleSetup["missing"] = []): RoleSetup {
  return { vendor, profile, missing, provider: { ...ROLE_PROVIDER }, vendorOf: Object.fromEntries(ROLES.map((r) => [ROLE_PROVIDER[r], vendor[r]])) };
}

export const TEST_SETUP: RoleSetup = roleSetup(
  { supervisor: "claude", lead: "claude", "peer-impl": "claude", "peer-review": "codex", qa: "claude" },
  { supervisor: { model: "claude-opus-5-5" }, lead: { model: "claude-opus-5-5" }, "peer-impl": { model: "claude-sonnet-5" }, "peer-review": { model: "gpt-6-astra" }, qa: { model: "claude-opus-5-5" } },
);

export function makeCtx(over: Record<string, unknown> = {}): { ctx: Ctx; paseo: FakePaseo; repo: string; home: string; config: SlpConfig; origin: string } {
  const repo = initRepo("demo"); // the folder name is the project name (rev 5.11)
  const home = tmpDir("slp-home-");
  // The final review gate (rev 5.19), the pre-review (rev 5.28) and the Lead autopilot (rev 5.35) are off unless a test turns them on.
  const config = parseSlpConfig({ sandbox: { runner: FAKE_RUNNER }, ...over, flags: { finalReview: false, preReview: false, leadAutopilot: false, ...(over.flags as Record<string, unknown> | undefined) } });
  // Since rev 5.11 every project has a remote: features start from it and ship pushes to it.
  const origin = pjoin(home, "origin.git"); sh(home, "git", ["init", "-q", "--bare", origin]);
  sh(repo, "git", ["remote", "add", config.ship.remote, origin]); sh(repo, "git", ["push", "-q", config.ship.remote, "main"]);
  const projects = new ProjectRegistry(pjoin(home, "projects.json"));
  projects.register(repo); // trusts the repo
  const paseo = new FakePaseo();
  paseo.projectsList = [{ projectId: "prj-demo", projectRootPath: repo }];
  const identities = new IdentityRegistry(pjoin(home, "identities.json"));
  const router = new Router({ file: pjoin(home, "router.json"), now: () => new Date(), resolve: (to) => identities.current(to.role, to.project, to.feature, to.task ?? null)?.agentId ?? null, status: async (a) => paseo.agents.ref(a).status, send: (a, t, m, b) => paseo.agents.ref(a).send(t, { messageId: m, ...(b ? { activeTurnBehavior: b } : {}) }), onClosedSendFailed: (a, e, t) => onClosedSendFailed(ctx, a, e, t) });
  const ctx: Ctx = {
    config, projects, setup: () => TEST_SETUP, refreshSetup: async () => TEST_SETUP, identities, stores: new StoreRegistry(home), router,
    seen: new SeenIds(pjoin(home, "seen.json")), marks: new TimelineMarks(pjoin(home, "timeline-marks.json")), resumes: new ResumeQueue(pjoin(home, "resume.json")), nudges: new NudgeTracker(pjoin(home, "nudges.json")),
    paseo: () => paseo, run: runSandboxed, now: () => new Date(), toolCalls: new Map(), turnStarts: new Map(), flags: { challengeNudged: new Set(), humanReminded: new Set(), closeNotified: new PersistedSet(pjoin(home, "close-notified.json")) }, worktreeRoot: tmpDir("slp-wts-"),
    pendingPermissions: new Map(), log: () => undefined, notifyHuman: () => undefined,
  };
  paseo.beforeCreate = (req) => transformCreate(req, { identities, config, projects, setup: () => TEST_SETUP, mcpUrl: () => "http://127.0.0.1:1/mcp", promptFor: (i) => `PROMPT ${i.role}`, toolNames: () => [], claudePluginDir: null, codexHome: () => pjoin(home, "codex-home"), projectDir: (n) => pjoin(home, n) });
  paseo.onSessionOpen = (agentId, env) => bindSession({ agentId, env }, identities);
  return { ctx, paseo, repo, home, config, origin };
}

export function bound(ctx: Ctx, meta: IdentityMeta & { worktree?: string | null }, agentId: string): Identity {
  const id = ctx.identities.mint(meta);
  if (meta.worktree) ctx.identities.place(id.tokenHash, { worktree: meta.worktree, workspaceId: null, branch: null });
  return ctx.identities.bind(id.token, agentId);
}

/** A prompt the human types to an agent; it shows up in that agent's timeline. */
export function humanSays(paseo: FakePaseo, agentId: string): (text: string) => Promise<void> {
  return async (text) => {
    await new Promise((r) => setTimeout(r, 5)); // the human answers after the item under approval
    paseo.timelines.set(agentId, [...(paseo.timelines.get(agentId) ?? []), { type: "user_message", text, messageId: `h-${agentId}-${Date.now()}-${Math.random()}` }]);
  };
}

/** slp_spec arguments with the "## Verify" section and verify field rev 5.11 requires; "true" is the test runner's no-op suite. */
/** The smallest "## Examples" table slp_spec accepts (rev 5.17). */
export const EXAMPLES = "## Examples\n| id | do | see |\n|---|---|---|\n| E1 | run it | it works |\n";
export const specArgs = (markdown: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ markdown: `${markdown}\n${EXAMPLES}## Verify\n\`true\` (baseline: no tests)\n`, verify: ["true"], ...extra });

/** A Supervisor of project "demo" that wrote the brief of feature "cache"; `call` runs a tool as an identity, as the MCP server does. */
export async function ready(over: Record<string, unknown> = {}) {
  const w = makeCtx(over);
  const sup = bound(w.ctx, { role: "supervisor", project: "demo", feature: null, task: null, reviewCommit: null, parentAgentId: null }, "sup-1");
  const tools = buildTools(w.ctx);
  const call = async (who: Identity, name: string, args: unknown) => {
    const t = tools.find((x) => x.name === name)!;
    if (!t.roles.includes(who.role)) return { text: `not available to ${who.role}`, isError: true };
    try { return await t.handler(who, args); } catch (e) { return { text: (e as Error).message, isError: true }; }
  };
  const human = humanSays(w.paseo, "sup-1");
  await call(sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief", premises: [] });
  return { ...w, sup, call, human, events: () => w.ctx.stores.feature("demo", "cache").all() };
}

export const TASKS = [{ id: "T1", title: "add src", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "test -f src.ts" }, { id: "T2", title: "more", dependsOn: ["T1"], verifies: [], touchSet: [], verify: "true" }];
/** Rev 5.28 (Part 1): what a blocking finding needs besides spec. Tests about other rules spread it into their blocking findings. */
export const REAL = { trigger: "normal", repro: "test -f src.ts", rule: "every save writes src.ts" } as const;

export async function withLeadAndPlan(tasks: Array<Record<string, unknown>> = TASKS, before?: (r: Awaited<ReturnType<typeof ready>>) => void, over: Record<string, unknown> = {}) {
  const r = await ready(over);
  before?.(r);
  const spawned = await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" });
  expect(spawned.isError).toBeFalsy();
  const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!; // bound by the fake session_open hook
  await r.call(lead, "slp_spec", specArgs("# Spec\n## Decisions added by the Lead\nNone."));
  await r.human("spec ok");
  await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" });
  await r.call(lead, "slp_plan", { markdown: "# Plan", tasks });
  await r.call(r.sup, "slp_approve_plan", { feature: "cache", sha256: deriveFeature("cache", r.events()).plan!.sha256 });
  return { ...r, lead };
}

/** Spec v2 with a setup command in its ## Verify section, approved by the human (rev 5.13). */
export async function approveSetup(r: Awaited<ReturnType<typeof withLeadAndPlan>>, setup: string): Promise<void> {
  const md = `# Spec v2\n## Decisions added by the Lead\nNone.\n${EXAMPLES}## Verify\n\`true\`\n\`${setup}\``;
  expect((await r.call(r.lead, "slp_spec", { markdown: md, verify: ["true"], setup })).isError).toBeFalsy();
  await r.human("duyệt v2");
  expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt v2" })).isError).toBeFalsy();
}

/** Drops T1 and T2 by a Lead ruling, so no task blocks acceptance, QA or ship. */
export const dropAll = (r: Awaited<ReturnType<typeof withLeadAndPlan>>) => r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "ruling", by_role: "lead", by_agent: r.lead.agentId, idPrefix: "R", data: { decision: "skip", reason: "r", cost_if_wrong: "c", drop: ["T1", "T2"] } });

/** slp_survey arguments (rev 5.18): O1 a generic reader serving two siblings, O2 the smallest (4 tasks), O2 recommended. */
export const surveyArgs = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  capability: "read a file from a connector",
  searched: [{ command: "grep -rn 'implements Connector' src", result: "src/connectors/onedrive.ts:12: export class OneDrive implements Connector" }],
  siblings: [{ what: "Google Drive", where: "src/connectors/gdrive.ts" }, { what: "Slack", where: "src/connectors/slack.ts" }],
  reuse: [{ what: "Connector interface", where: "src/connectors/types.ts" }],
  options: [
    { name: "generic file reader", how: "One readFile on the Connector interface.", smallest: false, serves: ["Google Drive", "Slack"], reuses: ["Connector interface"], affected: [{ what: "OneDrive connector", where: "src/connectors/onedrive.ts", change: "implements readFile" }], oneWayDoors: [{ what: "readFile on Connector", kind: "contract", note: "every connector must implement it" }], rollback: "revert the commit", size: { tasks: 6, newArtifacts: 1 } },
    { name: "OneDrive only", how: "A readFile tool beside the OneDrive connector.", smallest: true, rollback: "remove the tool", size: { tasks: 4, newArtifacts: 0 } },
  ],
  recommend: { option: "O2", reason: "smallest; the seam can come with the second connector" },
  ui: "none",
  uiBasis: "a tool for agents: no person sees a change",
  ...over,
});

/** A file that passes the picture check (rev 5.25): the PNG signature and a few bytes. */
export const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
export function pictureAt(dir: string, name: string): string {
  const path = join(dir, name);
  writeFileSync(path, PNG_BYTES);
  return path;
}
