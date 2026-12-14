import { assertCanWrite } from "./authority";
import type { SlpConfig } from "./config";
import { FINAL } from "./finalReview";
import { extractHumanMessages, type SeenIds, type TimelineItemLike, type TimelineMarks } from "./human";
import type { Identity, IdentityRegistry } from "./identity";
import { contractQueues, holderOf } from "./planCheck";
import type { ProjectRegistry } from "./projects";
import { edgeAllowed, steerAllowed, type Address, type Router, type SendMode } from "./router";
import type { RoleSetup } from "./roles";
import type { RunFn } from "./sandbox";
import { deriveFeature, surveyPending } from "./store/derive";
import { renderDigest } from "./store/digest";
import type { NewEvent, SlpEvent } from "./store/events";
import type { StoreRegistry } from "./store/registry";
import { ToolError } from "./tools/define";
import { matchTouch } from "./touch";
import type { NudgeTracker, ResumeQueue } from "./watchdog";

export interface AgentRefLike {
  refresh(): Promise<unknown>;
  /** SDK PaseoAgentHandle.runtimeInfo (@getpaseo/client 0.12 index.d.ts:279): modeId is the agent's current mode (rev 5.16). */
  readonly runtimeInfo?: { modeId?: string | null } | null;
  readonly status: string | null;
  readonly lastUsage: { contextWindowUsedTokens?: number; contextWindowMaxTokens?: number } | null;
  /** SDK PaseoAgentHandle.pendingPermissions (@getpaseo/client 0.12 index.d.ts:274): the requests open right now. */
  readonly pendingPermissions: ReadonlyArray<{ id?: string; name?: string; kind?: string }> | null;
  timeline: { refetch(o: { direction: "tail"; limit: number }): Promise<{ epoch?: string; entries?: Array<{ item?: unknown; timestamp?: string }> }> };
  send(text: string, o?: { messageId?: string; activeTurnBehavior?: "steer" | "interrupt" }): Promise<void>;
  respondToPermission(o: { requestId: string; response: { behavior: "allow" | "deny"; message?: string } }): Promise<void>;
  archive(): Promise<unknown>;
}
export interface CreateOptions { config: Record<string, unknown>; parent?: string; title?: string; env?: Record<string, string>; prompt?: string; clientMessageId?: string }
export interface PaseoLike {
  agents: {
    ref(id: string): AgentRefLike;
    create(o: CreateOptions & { cwd: string }): Promise<{ id: string; workspaceId?: string | null }>;
  };
  workspaces: {
    ref(id: string): { agents: { create(o: CreateOptions): Promise<{ id: string; workspaceId?: string | null }> }; archive(): Promise<unknown> };
    /** SDK workspaces.create with source "directory": Paseo runs no setup for it. projectId keeps it under the repo's project; background hides it from the sidebar (T21 B-9). */
    create(o: { source: { kind: "directory"; path: string; projectId?: string }; title?: string; background?: boolean }): Promise<{ id: string; agents: { create(o: CreateOptions): Promise<{ id: string; workspaceId?: string | null }> } }>;
    /** SDK workspaces.open(input: string | { cwd }) → PaseoWorkspaceHandle with projectId (@getpaseo/client 0.12 index.d.ts:101-104, 140). */
    open(cwd: string): Promise<{ id: string; projectId: string | null }>;
  };
  projects: { list(): Promise<{ projects: Array<{ projectId: string; projectRootPath: string }> }> };
  providers: { listUsage(): Promise<unknown> };
  config: { get(): Promise<{ config: unknown }> };
}

export interface Ctx {
  config: SlpConfig;
  /** The repos SLP took on, ~/.slp/projects.json (rev 5.11). */
  projects: ProjectRegistry;
  setup(): RoleSetup;
  /** Reads ~/.paseo/config.json again through the daemon and updates setup(): profiles made after the plugin started count (T21 B-1). */
  refreshSetup(): Promise<RoleSetup>;
  identities: IdentityRegistry;
  stores: StoreRegistry;
  router: Router;
  seen: SeenIds;
  /** Per agent: the timeline epoch and newest human message time already recorded, so a reload's replay is not recorded again (T21 B-4). */
  marks: TimelineMarks;
  resumes: ResumeQueue;
  nudges: NudgeTracker;
  paseo(): PaseoLike;
  run: RunFn;
  now(): Date;
  toolCalls: Map<string, number>;
  turnStarts: Map<string, number>;
  /** humanReminded: waits on the human already reminded once (spec §6.6). closeNotified: agents whose parent heard of a close since their last turn (rev 5.22). */
  flags: { checkpointAsked: Set<string>; challengeNudged: Set<string>; humanReminded: Set<string>; closeNotified: Set<string> };
  /** Where SLP creates its own worktrees: outside ~/.paseo/worktrees, so Paseo treats them as plain directories (T9). */
  worktreeRoot: string;
  /** Permission requests left to the human, by agent (T20 records them; the watch pack, T19, shows them). */
  pendingPermissions: Map<string, { name: string; since: number }>;
  /** A notification to the human through Paseo (0.18+); open is the agent whose tab it opens. A no-op on an older Paseo. */
  notifyHuman(n: { title: string; body: string; key: string; open?: string }): void;
  log(message: string, error?: unknown): void;
}

/** The main checkout of a registered project; every git step of the plugin runs there or in its worktrees. */
export function repoOf(ctx: Ctx, project: string): string {
  const p = ctx.projects.get(project);
  if (!p) throw new ToolError(`unknown project ${project}: start a Supervisor in its repo first`);
  return p.repo;
}

export const leadAddress = (project: string, feature: string): Address => ({ role: "lead", project, feature });
export const supervisorAddress = (project: string, feature: string): Address => ({ role: "supervisor", project, feature });

/** Rewrites the stored digest (always the full view) and returns it; a Lead reader gets its own view (spec §5.4, §6.1 rev 5.18). */
export function refreshDigest(ctx: Ctx, project: string, feature: string, reader?: "lead"): string {
  const events = ctx.stores.feature(project, feature).all();
  const st = deriveFeature(feature, events);
  const ops = events.filter((e) => e.kind === "ops");
  const text = renderDigest(st, ops, ctx.now());
  ctx.stores.writeDigest(project, feature, text);
  // A survey-kickoff Lead sees no premise until its survey is in: its survey must rest on the request and the goal only.
  if (reader === "lead" && surveyPending(st, ctx.config.flags.survey) && st.leadKickoff === "survey") return renderDigest(st, ops, ctx.now(), { withholdPremises: true });
  return text;
}

export function appendAs(ctx: Ctx, ident: Identity, feature: string, e: Omit<NewEvent, "feature" | "by_role" | "by_agent">): SlpEvent {
  assertCanWrite(ident.role, e.kind);
  const ev = ctx.stores.feature(ident.project, feature).append({ ...e, feature, by_role: ident.role, by_agent: ident.agentId }, ctx.now());
  refreshDigest(ctx, ident.project, feature);
  return ev;
}

export function appendPlugin(ctx: Ctx, project: string, feature: string | null, e: Omit<NewEvent, "feature" | "by_role" | "by_agent">): SlpEvent {
  const store = feature ? ctx.stores.feature(project, feature) : ctx.stores.project(project);
  const ev = store.append({ ...e, feature, by_role: "plugin", by_agent: null }, ctx.now());
  if (feature) refreshDigest(ctx, project, feature);
  return ev;
}

export function routeFrom(ctx: Ctx, from: Identity, to: Address, text: string, mode: SendMode = "queue"): void {
  if (!edgeAllowed(from, to)) throw new ToolError(`role ${from.role} cannot message ${to.role}${to.feature ? ` of ${to.feature}` : ""}`);
  if (mode !== "queue" && !steerAllowed(from, to)) throw new ToolError(`role ${from.role} cannot ${mode} ${to.role}`);
  ctx.router.enqueue(to, `[SLP from ${from.role}${from.task ? ` ${from.task}` : ""} · ${from.feature ?? from.project}] ${text}`, { mode });
  void ctx.router.flush().catch((e) => ctx.log("router flush failed", e));
}

export function notify(ctx: Ctx, to: Address, text: string, opts: { key?: string } = {}): void {
  ctx.router.enqueue(to, `[SLP plugin] ${text}`, opts);
  void ctx.router.flush().catch((e) => ctx.log("router flush failed", e));
}

/** Contracts that a feature other than `feature` holds, with their holder. */
/** For every other running feature: the features its unfinished tasks wait on. */
export function waitsOfOthers(ctx: Ctx, project: string, feature: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const slug of ctx.stores.features(project)) {
    if (slug === feature) continue;
    const events = ctx.stores.feature(project, slug).all();
    const st = deriveFeature(slug, events);
    if (st.halted || events.some((e) => e.kind === "shipped")) continue;
    out.set(slug, [...new Set([...st.tasks.values()].filter((t) => t.status !== "accepted" && t.status !== "dropped").flatMap((t) => t.waitsOn ?? []))]);
  }
  return out;
}

export function heldByOthers(ctx: Ctx, project: string, feature: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [contract, queue] of contractQueues(ctx.stores.project(project).all())) if (queue[0] && queue[0] !== feature) out.set(contract, queue[0]);
  return out;
}

function releaseOne(ctx: Ctx, project: string, feature: string, contract: string): void {
  const before = holderOf(contractQueues(ctx.stores.project(project).all()), contract);
  appendPlugin(ctx, project, null, { kind: "contract_release", data: { contract, feature } });
  const after = holderOf(contractQueues(ctx.stores.project(project).all()), contract);
  if (after && after !== before) {
    notify(ctx, leadAddress(project, after), `${contract} is now held by your feature (${feature} released it). Tasks waiting on it can start.`);
    notify(ctx, supervisorAddress(project, after), `${contract} is now held by ${after}; ${feature} released it.`);
  }
}

/** At plan approval: queue the feature for every contract its plan touches, and leave the ones it no longer touches. */
export function claimContracts(ctx: Ctx, project: string, feature: string, contracts: string[]): void {
  const queues = contractQueues(ctx.stores.project(project).all());
  for (const [contract, queue] of queues) if (queue.includes(feature) && !contracts.includes(contract)) releaseOne(ctx, project, feature, contract);
  for (const contract of contracts) if (!(queues.get(contract) ?? []).includes(feature)) appendPlugin(ctx, project, null, { kind: "contract_claim", data: { contract, feature } });
}

/** A feature shipped or stopped: it leaves every contract queue, and the next feature in line is told. */
export function releaseContracts(ctx: Ctx, project: string, feature: string): void {
  for (const [contract, queue] of contractQueues(ctx.stores.project(project).all())) if (queue.includes(feature)) releaseOne(ctx, project, feature, contract);
}

/** Other running features whose unfinished tasks in `repo` list any of `files` in their touch sets, in every project (rev 5.21, spec §6.9). */
export function featuresTouching(ctx: Ctx, project: string, feature: string, files: string[], repo: string = project): Array<{ project: string; slug: string; files: string[] }> {
  const out: Array<{ project: string; slug: string; files: string[] }> = [];
  for (const p of ctx.projects.names()) for (const slug of ctx.stores.features(p)) {
    if (p === project && slug === feature) continue;
    const events = ctx.stores.feature(p, slug).all();
    const st = deriveFeature(slug, events);
    if (st.halted || events.some((e) => e.kind === "shipped")) continue;
    const touch = [...st.tasks.values()].filter((t) => t.status !== "accepted" && t.status !== "dropped" && (t.repo ?? p) === repo).flatMap((t) => t.touchSet);
    const hits = files.filter((f) => touch.some((entry) => matchTouch(entry, f)));
    if (hits.length) out.push({ project: p, slug, files: hits });
  }
  return out;
}

/** The human's messages to a Supervisor stay in the project store, also after it gets a feature. */
const humanStoreFeature = (ident: Identity): string | null => (ident.role === "supervisor" ? null : ident.feature);

/** Records the human's new prompts to this agent. Safe to call concurrently: seen ids are checked and added synchronously. */
export async function syncHumanMessages(ctx: Ctx, ident: Identity): Promise<void> {
  if (!ident.agentId) return;
  const page = await ctx.paseo().agents.ref(ident.agentId).timeline.refetch({ direction: "tail", limit: 30 });
  const entries = (page.entries ?? []).map((e) => ({ item: (e.item ?? e) as TimelineItemLike, timestamp: typeof e.timestamp === "string" ? e.timestamp : undefined }));
  const prior = new Set(humanMessagesFor(ctx, ident).map((e) => String(e.data.text ?? "")));
  const r = extractHumanMessages(entries, typeof page.epoch === "string" ? page.epoch : null, ctx.marks.get(ident.agentId), (id) => ctx.router.isPluginMessageId(id), ctx.seen, prior);
  ctx.marks.set(ident.agentId, r.mark);
  const store = humanStoreFeature(ident);
  if (r.replayed) appendPlugin(ctx, ident.project, store, { kind: "ops", data: { type: "human_replay_skipped", agentId: ident.agentId, count: r.replayed, summary: `skipped ${r.replayed} replayed message(s) to ${ident.role}` } });
  for (const m of r.messages) {
    // sentAt: when the human sent it; a message recorded late (a dropped turn_started) must not read as newer than what it answers (rev 5.14, H-1).
    appendPlugin(ctx, ident.project, store, { kind: "human_message", data: { agentId: ident.agentId, text: m.text, messageId: m.messageId, role: ident.role, ...(m.timestamp ? { sentAt: m.timestamp } : {}) } });
    if (ident.role === "peer-impl" || ident.role === "peer-review") {
      const who = ident.role === "peer-review" ? (ident.task === FINAL ? "the final reviewer" : ident.pre ? `the pre-reviewer of ${ident.task}` : `the reviewer of ${ident.task}`) : `Peer ${ident.task}`; // T21 B-6
      notify(ctx, leadAddress(ident.project, ident.feature!), `The human messaged ${who} directly: "${m.text.slice(0, 500)}". Decide whether it changes direction and record it (slp_rule or slp_challenge).`);
    }
    // Spec §6.1: the human may talk to the Lead directly, and the Supervisor keeps the brainstorm record, so it hears every such message.
    if (ident.role === "lead" && ident.feature) notify(ctx, supervisorAddress(ident.project, ident.feature), `The human wrote to the Lead directly: "${m.text.slice(0, 500)}". Update the brainstorm record if it settles or changes something.`);
  }
}

export function humanMessagesFor(ctx: Ctx, ident: Identity): readonly SlpEvent[] {
  const feature = humanStoreFeature(ident);
  const store = feature ? ctx.stores.feature(ident.project, feature) : ctx.stores.project(ident.project);
  return store.all().filter((e) => e.kind === "human_message" && e.data.agentId === ident.agentId);
}

/** Every role works inside one feature; a Supervisor has none until its first brief. */
export function requireFeature(ident: Identity, feature: string | undefined): string {
  if (!ident.feature) throw new ToolError("you have no feature yet: write the brief first (slp_brief)");
  if (feature && feature !== ident.feature) throw new ToolError(`you belong to feature ${ident.feature}`);
  return ident.feature;
}
