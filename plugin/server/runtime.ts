import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { ensureCodexHome, ensureRunnerHome, findSuperpowersDir, sessionOpen, transformCreate, type CreateRequest, type SessionOpenRequest } from "./agentConfig";
import { loadSlpConfig, slpHome, type SlpConfig } from "./config";
import type { Ctx, PaseoLike } from "./context";
import { onClosedSendFailed, reconcile, tick } from "./hooks";
import { SeenIds, TimelineMarks } from "./human";
import { IdentityRegistry } from "./identity";
import { PersistedSet } from "./jsonFile";
import { startMcpServer } from "./mcp/server";
import { ProjectRegistry } from "./projects";
import { promptFor } from "./prompts";
import { resolveRoleSetup, roleOfProvider, type RoleSetup } from "./roles";
import { Router } from "./router";
import { checkRunner, makeRunSandboxed } from "./sandbox";
import { deriveFeature } from "./store/derive";
import { StoreRegistry } from "./store/registry";
import { buildTools } from "./tools";
import { NudgeTracker, ResumeQueue } from "./watchdog";

export interface Runtime { ctx: Ctx; capture(paseo: unknown): Promise<void>; wake(paseo: unknown): Promise<void>; transformCreate(req: CreateRequest): Promise<CreateRequest>; openSession(req: SessionOpenRequest): Promise<SessionOpenRequest | undefined>; close(): Promise<void> }

/** Paseo 0.18 server.notifications.send input (read from the 0.18.1 daemon; not in the 0.12 SDK typings). */
// Rev 5.33: no open target. Paseo 0.21 drops a notification whose open target is the tab in front while its window shows,
// even when the human works in another app; SLP's waits are rare and must reach them.
export interface NotificationInput { title: string; body: string; key: string }

export function createRuntime(opts: { notify?: (input: NotificationInput) => Promise<unknown> } = {}): Runtime {
  const home = slpHome();
  const config: SlpConfig = loadSlpConfig();
  const projects = new ProjectRegistry(join(home, "projects.json"), (m, e) => console.error(`[slp] ${m}`, e ?? ""));
  projects.trustAll(); // rev 5.11: the repos registered by earlier Supervisors
  let paseo: PaseoLike | null = null;
  let setup: RoleSetup | null = null;
  let setupPromise: Promise<RoleSetup> | null = null;
  const worktreeRoot = process.env.SLP_WORKTREES ?? join(homedir(), ".slp-worktrees");
  const stateDirs = [home, process.env.PASEO_HOME ?? join(homedir(), ".paseo")]; // SLP worktrees live in ~/.slp-worktrees, outside both
  // An older config.json may still name codex sandbox -P slp-verify as the runner; its profile keeps the state dirs denied.
  const run = makeRunSandboxed(config.sandbox.runner[0] === "codex" ? { CODEX_HOME: ensureRunnerHome(join(home, "codex-runner"), stateDirs) } : {});
  const claudePluginDir = config.runtime.claudePluginDir ?? findSuperpowersDir(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  if (!claudePluginDir) console.error("[slp] Superpowers not found in Claude Code's plugin cache; Claude roles start without it. Set runtime.claudePluginDir in ~/.slp/config.json.");
  const identities = new IdentityRegistry(join(home, "identities.json"));
  const router = new Router({
    file: join(home, "router.json"), now: () => new Date(),
    resolve: (to) => identities.current(to.role, to.project, to.feature, to.task ?? null)?.agentId ?? null,
    status: async (agentId) => { const ref = paseo!.agents.ref(agentId); await ref.refresh().catch(() => undefined); return ref.status; },
    // activeTurnBehavior: SDK SendMessageOptions (@getpaseo/client 0.12); omitted means the daemon would interrupt, so idle-only messages pass null.
    send: (agentId, text, messageId, behavior) => paseo!.agents.ref(agentId).send(text, { messageId, ...(behavior ? { activeTurnBehavior: behavior } : {}) }),
    onError: (e) => console.error("[slp] could not write router.json; keeping the queue in memory", e),
    onClosedSendFailed: (agentId, error, texts) => onClosedSendFailed(ctx, agentId, error, texts),
  });
  const ctx: Ctx = {
    config, projects, identities, router, stores: new StoreRegistry(home), seen: new SeenIds(join(home, "seen.json"), (e) => console.error("[slp] could not write seen.json; keeping ids in memory", e)),
    resumes: new ResumeQueue(join(home, "resume.json")), nudges: new NudgeTracker(join(home, "nudges.json")),
    marks: new TimelineMarks(join(home, "timeline-marks.json"), (e) => console.error("[slp] could not write timeline-marks.json; keeping marks in memory", e)),
    setup: () => { if (!setup) throw new Error("SLP: role setup not loaded yet"); return setup; },
    paseo: () => { if (!paseo) throw new Error("SLP: no Paseo client captured yet"); return paseo; },
    run, now: () => new Date(), toolCalls: new Map(), turnStarts: new Map(), flags: { challengeNudged: new Set(), humanReminded: new Set(), closeNotified: new PersistedSet(join(home, "close-notified.json"), (e) => console.error("[slp] could not write close-notified.json; keeping it in memory", e)) }, worktreeRoot,
    pendingPermissions: new Map(), log: (message, error) => console.error(`[slp] ${message}`, error ?? ""),
    refreshSetup,
    notifyHuman: ({ title, body, key }) => {
      if (!opts.notify) return;
      // Paseo refuses a key over 128 characters; a wait key holds a 64-character hash. Paseo dedups per key for a minute.
      const input: NotificationInput = { title, body, key: createHash("sha256").update(key).digest("hex") };
      void opts.notify(input).then((r) => {
        const status = (r as { status?: string } | null)?.status;
        if (status !== "sent" && status !== "deduplicated") console.error(`[slp] notification to the human not sent (${status ?? "no status"}): ${title}`);
      }).catch((e) => console.error(`[slp] notification to the human failed: ${title}`, e));
    },
  };
  const tools = buildTools(ctx);
  // No onCall: only the report tools mark ctx.toolCalls themselves (review m1).
  const mcp = startMcpServer({ port: config.mcp.port, resolve: (t) => identities.byToken(t), tools: () => tools });
  mcp.catch((e) => console.error(`[slp] MCP server failed to listen on ${config.mcp.port}`, e));
  const timer = setInterval(() => { if (paseo) void tick(ctx).catch((e) => console.error("[slp] tick failed", e)); }, 30_000); // tick is single-flight
  timer.unref();

  let reconciled = false;
  async function refreshSetup(): Promise<RoleSetup> {
    if (!paseo) throw new Error("SLP: no Paseo client captured yet");
    const r = await paseo.config.get();
    setup = resolveRoleSetup(r.config, { crossVendorReview: config.flags.crossVendorReview, vendor: config.vendor });
    // The setup at capture failed (profiles or providers made later, T21): the restart reconcile never ran, so run it now, once.
    if (!reconciled) { reconciled = true; void reconcile(ctx).catch((e) => console.error("[slp] reconcile failed", e)); }
    return setup;
  }

  // Never awaited by hooks: non-SLP agents must not wait for, or fail on, SLP's setup (review B4).
  async function capture(p: unknown): Promise<void> {
    if (paseo) return;
    paseo = p as PaseoLike;
    setupPromise = paseo.config.get().then((r) => (setup = resolveRoleSetup(r.config, { crossVendorReview: config.flags.crossVendorReview, vendor: config.vendor })));
    setupPromise.catch((e) => console.error("[slp] role setup failed; SLP agents cannot be created until ~/.paseo/config.json is fixed", e));
    void checkRunner(config.sandbox.runner, home, run).then((problem) => { if (problem) console.error(`[slp] ${problem}. Verification will fail closed until this is fixed.`); });
    void setupPromise.then(() => { if (!reconciled) { reconciled = true; return reconcile(ctx); } }).catch((e) => console.error("[slp] reconcile failed", e));
  }

  const codexHome = (supervisor = false) => ensureCodexHome(join(home, supervisor ? "codex-home-supervisor" : "codex-home"), process.env.CODEX_HOME ?? join(homedir(), ".codex"), !supervisor);

  return {
    ctx, capture,
    async transformCreate(req) {
      if (!roleOfProvider(req.config.provider)) return req;
      // Not `await setupPromise`: once that promise rejected, a fixed config could never get through (review Codex 2026-10-23).
      await refreshSetup(); // throws the config error for an SLP agent, never for a non-SLP one
      return transformCreate(req, {
        identities, config, projects, setup: () => ctx.setup(), mcpUrl: () => `http://127.0.0.1:${config.mcp.port}/mcp`,
        promptFor: (ident) => promptFor(ident, { task: ident.feature && ident.task ? deriveFeature(ident.feature, ctx.stores.feature(ident.project, ident.feature).all()).tasks.get(ident.task) ?? null : null, survey: config.flags.survey, leadAutopilot: config.flags.leadAutopilot, repo: projects.get(ident.project)?.repo }),
        toolNames: (role) => tools.filter((t) => t.roles.includes(role) && t.preapprove !== false).map((t) => t.name),
        claudePluginDir, codexHome, projectDir: (project) => ctx.stores.projectDir(project),
      });
    },
    // The timer only ticks once a Paseo client exists; a plugin reload leaves none until the first hook (T21 row 24).
    // Wake hands one over and nothing else: ticking here too would space resumes closer than the timer does (review Codex 2026-10-23).
    async wake(p) { await capture(p); },
    // An SLP session needs its vendor: a broken setup fails the open (fail closed); other agents never wait for SLP's setup.
    async openSession(req) {
      if (roleOfProvider(req.provider)) await refreshSetup();
      return sessionOpen(req, { identities, setup: () => ctx.setup(), codexHome });
    },
    // An MCP server that never listened (port taken; logged at start) has nothing to close, and the plugin must still unload.
    async close() { clearInterval(timer); await (await mcp.catch(() => null))?.close(); },
  };
}
