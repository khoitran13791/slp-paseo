import { existsSync, readFileSync } from "node:fs";
import { appendPlugin, featuresTouching, leadAddress, notify, supervisorAddress, syncHumanMessages, type Ctx } from "./context";
import { afterPrereviewTurn, answerOf, endStalePrereviews, endPrereview, holdForPrereview, prereviewNote } from "./prereview";
import { OwnCommitsError, processChallengeEvidence, verifyFailReason } from "./evidence";
import { changedFiles, trackedChanges } from "./git";
import type { TimelineItemLike } from "./human";
import { checkHostCommits } from "./hostCommits";
import type { Identity } from "./identity";
import { agentWorktrees } from "./repos";
import { queueRunning, runMergeQueue } from "./mergeQueue";
import { checkOverlaps, overlapThrottle, OVERLAP_EVERY_MS } from "./overlap";
import { decidePermission, type PermissionLike } from "./permissions";
import type { Address } from "./router";
import { deriveFeature } from "./store/derive";
import { afterQaTurn } from "./tools/qa";
import { finalizeReview, pipelineDeps, identRepo, processReportFor, retireAgent } from "./tools/work";
import { humanWaits, supervisorWaits, watchTick } from "./watch";
import { isLimitTurn, resumeAt, usageWindowsFrom } from "./watchdog";

/** The human's prompt is already in the timeline when the turn starts; record it before any tool checks a quote. */
export async function onTurnStarted(ctx: Ctx, agentId: string): Promise<void> {
  ctx.turnStarts.set(agentId, Date.now());
  ctx.resumes.done(agentId); // the agent is working again: a pending resume would only interrupt it (attempts are kept)
  const ident = ctx.identities.byAgent(agentId);
  if (ident) await syncHumanMessages(ctx, ident);
}

async function scheduleResume(ctx: Ctx, ident: Identity): Promise<void> {
  if (!ctx.config.flags.autoResume || !ident.agentId) return;
  const vendor = ctx.setup().vendor[ident.role];
  const attempt = ctx.resumes.attemptOf(ident.agentId) + 1;
  if (attempt > ctx.config.limits.resumeMaxAttempts) {
    ctx.resumes.done(ident.agentId);
    if (ident.feature && ident.role !== "supervisor") notify(ctx, supervisorAddress(ident.project, ident.feature), `${ident.role}${ident.task ? ` ${ident.task}` : ""} (${ident.feature ?? ident.project}) is still blocked by the ${vendor} usage limit after ${attempt - 1} resumes.`);
    return;
  }
  const windows = usageWindowsFrom(await ctx.paseo().providers.listUsage().catch(() => []));
  const at = resumeAt(windows, vendor, ctx.now(), attempt);
  ctx.resumes.schedule({ agentId: ident.agentId, vendor, at: at.toISOString(), attempt });
  appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type: "limit_hit", agentId: ident.agentId, vendor, resumeAt: at.toISOString(), attempt, summary: `${vendor} limit; resume ${at.toISOString().slice(11, 16)} (${attempt}/${ctx.config.limits.resumeMaxAttempts})` } });
}

/** Where the router finds this agent. Plugin messages to an SLP agent go through the router, which waits for `idle`; a direct send would interrupt a running turn. */
const addressOf = (i: Identity): Address => ({ role: i.role, project: i.project, feature: i.feature, task: i.task });

/** Best effort and last: a sibling feature's unreadable log must not stop the Lead's notice or the Peer's "Verify failed". */
function alertTouchingSupervisors(ctx: Ctx, ident: Identity, commit: string): void {
  try {
    const feature = ident.feature!;
    const commitEv = [...ctx.stores.feature(ident.project, feature).all()].reverse().find((e) => e.kind === "commit" && e.data.hash === commit);
    const repo = ident.repo ?? ident.project;
    for (const other of featuresTouching(ctx, ident.project, feature, (commitEv?.data.files as string[] | undefined) ?? [], repo)) {
      if (ctx.identities.current("supervisor", other.project, other.slug)) notify(ctx, supervisorAddress(other.project, other.slug), `${feature} ${ident.task} committed files in your touch set${other.project !== ident.project ? ` (repo ${repo})` : ""}: ${other.files.join(", ")}. Check with your Lead whether the plans collide.`);
    }
  } catch (error) { ctx.log("touch-set alert failed", error); }
}

const REPORT_EXCERPT = 3000;

/** What the Peer said in its latest report, so the Lead sees concerns and blockers, not only a commit hash. */
function peerSaid(ctx: Ctx, ident: Identity): string {
  const report = [...ctx.stores.feature(ident.project, ident.feature!).all()].reverse().find((e) => e.kind === "report" && e.by_agent === ident.agentId);
  if (!report) return "";
  const path = typeof report.data.reportPath === "string" ? report.data.reportPath : null;
  const text = path && existsSync(path) ? readFileSync(path, "utf8").trim() : "";
  const body = text.length > REPORT_EXCERPT ? `${text.slice(0, REPORT_EXCERPT)}\n… (truncated)` : text;
  return `\nPeer status: ${String(report.data.status)} — ${String(report.data.message ?? "")}${body ? `\nReport:\n${body}` : ""}`;
}

async function afterPeerImplTurn(ctx: Ctx, ident: Identity, calledTool: boolean): Promise<void> {
  if (deriveFeature(ident.feature!, ctx.stores.feature(ident.project, ident.feature!).all()).halted) return; // nothing lands after the human changed the goal
  const out = await processReportFor(ctx, ident);
  const feature = ident.feature!;
  const said = out ? peerSaid(ctx, ident) : "";
  const events = ctx.stores.feature(ident.project, feature).all();
  const challenge = [...events].reverse().find((e) => e.kind === "challenge" && e.by_agent === ident.agentId && !events.some((x) => x.data.challengeSeq === e.seq));
  if (challenge) {
    const task = deriveFeature(feature, events).tasks.get(ident.task!);
    if (task) {
      const ev = await processChallengeEvidence(pipelineDeps(ctx, ident.project, feature, task.slot), task, challenge);
      if (ev) notify(ctx, leadAddress(ident.project, feature), `Evidence for ${challenge.id}: ${ev.commit ? `commit ${ev.commit.slice(0, 7)}, ` : ""}repro exit ${ev.exitCode ?? "n/a"}.`);
    }
  }
  // One notice per report and result: a report seen again on a later turn (the human talked to the Peer, a reconcile replay) is not news (T21 B-5).
  const report = out ? [...events].reverse().find((e) => e.kind === "report" && e.by_agent === ident.agentId) : undefined;
  const result = !out ? null : out.outcome === "committed" ? (out.runnerError ? "runner" : out.evidenceOk === null ? "skipped" : out.evidenceOk ? "ok" : "fail") : out.outcome;
  if (out && events.some((e) => e.kind === "ops" && e.data.type === "report_notified" && e.data.reportSeq === (report?.seq ?? null) && e.data.result === result)) {
    // Checked before nudges.reset, so repeated dirty turns still reach noReportNudges and escalate.
    // Files the plugin left out on purpose (sensitive, protected) are not new work.
    const leftOut = new Set(out.outcome === "committed" ? [...out.flags.excludedSensitive, ...out.flags.excludedProtected] : []);
    // Rev 5.28 (Part 4): a Peer that answers pre-review findings with text only never reaches the Lead; nudge it, then escalate.
    const attempt = deriveFeature(feature, events).tasks.get(ident.task!)?.attempt;
    const answeredWithText = events.some((e) => e.kind === "ops" && e.data.type === "prereview_checked" && e.data.task === ident.task && e.data.attempt === attempt && Number(e.data.findings) > 0 && e.seq > (report?.seq ?? 0));
    if (!calledTool && ((ident.worktree && changedFiles(ident.worktree).some((f) => !leftOut.has(f))) || answeredWithText)) await nudgeOrEscalate(ctx, ident);
    return;
  }
  const told = () => {
    if (!ctx.router.durable) { ctx.log(`router queue not on disk; ${ident.task}'s notice will be sent again`); return; }
    appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "report_notified", task: ident.task, reportSeq: report?.seq ?? null, result, commit: out?.outcome === "committed" ? out.commit : null, summary: `${ident.task}: report ${report?.seq ?? "?"} notified (${result})` } });
  };
  if (out?.outcome === "committed") {
    ctx.nudges.reset(ident.agentId!);
    ctx.router.dropKey(nudgeKey(ident.agentId!));
    const flags = out.flags.outsideTouchSet.length ? ` Outside touch set: ${out.flags.outsideTouchSet.join(", ")}.` : "";
    const excluded = out.flags.excludedSensitive.length ? ` Excluded sensitive files: ${out.flags.excludedSensitive.join(", ")}.` : "";
    const protectedFiles = out.flags.excludedProtected.length ? ` Not committed (git hooks, paseo.json or agent settings; a human must change these): ${out.flags.excludedProtected.join(", ")}.` : "";
    if (out.runnerError) {
      notify(ctx, supervisorAddress(ident.project, feature), `The sandbox runner is broken, so ${feature} ${ident.task} @${out.commit.slice(0, 7)} cannot be verified: ${out.runnerError}. Fix sandbox.runner in ~/.slp/config.json; the plugin re-verifies on the Peer's next turn or on restart.`);
      notify(ctx, leadAddress(ident.project, feature), `${ident.task} committed ${out.commit.slice(0, 7)}; verification waits on the sandbox runner (the Supervisor has been told).${flags}${excluded}${protectedFiles}${said}`);
      told();
      alertTouchingSupervisors(ctx, ident, out.commit);
      try { checkOverlaps(ctx, ident.project, feature); } catch (error) { ctx.log("overlap check failed", error); }
      return;
    }
    // Rev 5.14 (M-18): the task's own evidence (a challenge's repro may run on the same commit), and the real reason it is red.
    const ev = out.evidenceOk === false ? [...ctx.stores.feature(ident.project, feature).all()].reverse().find((e) => e.kind === "evidence" && e.data.scope === "task" && e.data.task === ident.task && e.data.commit === out.commit) : undefined;
    const reason = ev ? verifyFailReason(ev.data, ctx.config.limits.verifyTimeoutSeconds) : "no evidence found";
    const notice = `${ident.task} committed ${out.commit.slice(0, 7)}, ${out.evidenceOk === null ? "verify skipped" : out.evidenceOk ? "verify exit 0 ✓" : `verify failed (${reason}) ✗`}.${flags}${excluded}${protectedFiles}${said}`;
    // Rev 5.28 (Part 4): a first green report goes to a pre-reviewer; the Lead hears of it when the pre-review ends.
    const held = out.evidenceOk !== false && await holdForPrereview(ctx, ident, out.commit, report, notice);
    if (!held) {
      const st = deriveFeature(feature, ctx.stores.feature(ident.project, feature).all()).tasks.get(ident.task!);
      notify(ctx, leadAddress(ident.project, feature), `${notice}${st ? prereviewNote(ctx.stores.feature(ident.project, feature).all(), st.id, st.attempt) : ""}`);
    }
    if (out.evidenceOk === false) notify(ctx, addressOf(ident), `Verify failed on ${out.commit.slice(0, 7)} (${reason}):\n${String(ev?.data.stderrTail ?? "").slice(-1500)}\nFix it and slp_report again.`);
    told();
    alertTouchingSupervisors(ctx, ident, out.commit);
    try { checkOverlaps(ctx, ident.project, feature); } catch (error) { ctx.log("overlap check failed", error); }
    return;
  }
  if (out?.outcome === "blocked") {
    ctx.nudges.reset(ident.agentId!);
    notify(ctx, leadAddress(ident.project, feature), `${ident.task} is blocked; the Peer changed no files.${said}\nAnswer with slp_send {to: "${ident.task}"}, or slp_release the task.`);
    told();
    return;
  }
  if (out?.outcome === "rejected") {
    notify(ctx, addressOf(ident), `Your report was not committed: ${out.reason}. Fix it and slp_report again.`);
    told();
    return;
  }
  if (!calledTool) await nudgeOrEscalate(ctx, ident);
}

/**
 * Rev 5.14 (M-8): the commit + verify after a Peer's turn (or the check of a reviewer's) threw: a leftover index.lock, commit signing that
 * needs a pinentry, no user.email, a full disk. Record it and tell the Lead and that agent, once per report (or reviewed commit) and error.
 */
function failedAfterTurn(ctx: Ctx, ident: Identity, error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  ctx.log(`after the turn of ${ident.role} ${ident.agentId}: ${message}`, error);
  if (!ident.feature) return;
  // Rev 5.28 (Part 4): a pre-review that cannot be checked is skipped, so the Lead still hears of the task.
  if (ident.pre) { void endPrereview(ctx, ident, answerOf(ctx, ident), "the plugin could not check it").catch((e) => ctx.log("could not end the pre-review", e)); return; }
  try {
    const events = ctx.stores.feature(ident.project, ident.feature).all();
    const review = ident.role === "peer-review";
    const type = review ? "review_failed" : "report_failed";
    const reportSeq = review ? null : [...events].reverse().find((e) => e.kind === "report" && e.by_agent === ident.agentId)?.seq ?? null;
    if (events.some((e) => e.kind === "ops" && e.data.type === type && e.data.agentId === ident.agentId && e.data.reportSeq === reportSeq && e.data.error === message)) return;
    appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type, task: ident.task, agentId: ident.agentId, reportSeq, ...(review ? { commit: ident.reviewCommit } : {}), error: message, summary: `${ident.task}: ${review ? "review check" : "commit/verify"} failed: ${message.slice(0, 120)}` } });
    if (review) {
      notify(ctx, leadAddress(ident.project, ident.feature), `The plugin could not check the review of ${ident.task} after the reviewer's turn: ${message}. The review is not counted yet. If this repeats, spawn a new reviewer, or tell the Supervisor if it is this machine.`);
      notify(ctx, addressOf(ident), `The plugin could not check your review after your turn: ${message}. The Lead has been told; end your turn.`);
    } else if (error instanceof OwnCommitsError) {
      // The Peer's own git moved the branch (a filtered file in its commits, too many files, a reset): editing files cannot fix it (final review 2026-12-01).
      notify(ctx, leadAddress(ident.project, ident.feature), `${ident.task}: the plugin could not take the Peer's report after its turn: ${message} The task stays reported with no new commit. slp_release the task, then slp_spawn a new Peer for it.`);
      notify(ctx, addressOf(ident), `The plugin could not take your report: ${message} Do not run git; the Lead has been told and will release the task. End your turn.`);
    } else {
      notify(ctx, leadAddress(ident.project, ident.feature), `${ident.task}: the plugin could not commit or verify the Peer's report after its turn: ${message}. The task stays reported with no new commit. If the cause is this machine (a leftover .git/index.lock, commit signing, a missing user.email, a full disk), tell the Supervisor; otherwise have the Peer fix it, or slp_release the task.`);
      notify(ctx, addressOf(ident), `The plugin could not commit or verify your report: ${message}. Do not run git yourself; the Lead has been told. If the cause is in your worktree, fix it and slp_report again; otherwise end your turn.`);
    }
  } catch (inner) { ctx.log(`could not record the failure after the turn of ${ident.agentId}`, inner); }
}

/** The key of an agent's "you ended your turn without reporting" nudge: dropped once its report or review counts (rev 5.15, smoke S4). */
export const nudgeKey = (agentId: string): string => `nudge:${agentId}`;

async function nudgeOrEscalate(ctx: Ctx, ident: Identity): Promise<void> {
  if (ctx.nudges.shouldNudge(ident.agentId!, ctx.config.limits.noReportNudges)) {
    // Each role's own report tool (rev 5.10 F4): a reviewer has slp_review, not slp_report.
    const finish = ident.role === "peer-review" ? "slp_review" : "slp_report";
    notify(ctx, addressOf(ident), `You ended your turn without ${finish}, slp_challenge or slp_ask. Finish with one of them.`, { key: nudgeKey(ident.agentId!) });
  } else {
    notify(ctx, leadAddress(ident.project, ident.feature!), `${ident.role} ${ident.task} stopped without reporting.`);
  }
}

async function afterReviewTurn(ctx: Ctx, ident: Identity, calledTool: boolean): Promise<void> {
  const extra = ident.feature && ident.agentId ? agentWorktrees(ctx.stores.feature(ident.project, ident.feature).all(), ident.agentId) : [];
  const changed = (ident.worktree && trackedChanges(ident.worktree).length > 0) || extra.some((x) => existsSync(x.worktree) && trackedChanges(x.worktree).length > 0);
  if (ident.pre) { await afterPrereviewTurn(ctx, ident, calledTool, !!changed); return; } // Rev 5.28 (Part 4)
  if (changed) {
    appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type: "review_invalidated", task: ident.task, commit: ident.reviewCommit, summary: `review of ${ident.task} changed tracked files` } });
    await retireAgent(ctx, ident, identRepo(ctx, ident));
    notify(ctx, leadAddress(ident.project, ident.feature!), `The reviewer of ${ident.task} changed tracked files; its review is invalid and it was stopped. Spawn a new reviewer.`);
    return;
  }
  if (finalizeReview(ctx, ident)) ctx.router.dropKey(nudgeKey(ident.agentId!)); // the review counts, and reaches the Lead, only now
  // A reviewer reviews one commit; once its review counted, a later turn (a question from the human or the Lead) needs no tool (T21 B-7).
  const counted = ctx.stores.feature(ident.project, ident.feature!).all().some((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.agentId === ident.agentId);
  if (!calledTool && !counted) await nudgeOrEscalate(ctx, ident);
}

async function maybeAskForCheckpoint(ctx: Ctx, ident: Identity): Promise<void> {
  const ref = ctx.paseo().agents.ref(ident.agentId!);
  await ref.refresh().catch(() => undefined);
  const u = ref.lastUsage;
  if (!u?.contextWindowMaxTokens || !u.contextWindowUsedTokens) return;
  const ratio = u.contextWindowUsedTokens / u.contextWindowMaxTokens;
  const { contextRatio, contextTokens } = ctx.config.rotation;
  if ((ratio < contextRatio && u.contextWindowUsedTokens < contextTokens) || ctx.flags.checkpointAsked.has(ident.tokenHash)) return;
  ctx.flags.checkpointAsked.add(ident.tokenHash);
  notify(ctx, addressOf(ident), `Your context is at ${Math.round(u.contextWindowUsedTokens / 1000)}K tokens (${Math.round(ratio * 100)}%). Call slp_checkpoint now, then end your turn.`);
}

/** `replay`: reconcile, after a restart, replays a turn end for an idle agent; the in-memory tool-call marks are gone, so it must not read as "ended without reporting". */
type TurnEnded = { agent: { id: string }; outcome: { kind: string; error?: { message: string } }; replay?: boolean };
const chains = new WeakMap<Ctx, Map<string, Promise<void>>>();

/** Runs one agent's turn-end handling at a time, so a real turn_ended and reconcile never process the same report together. */
export function onTurnEnded(ctx: Ctx, ev: TurnEnded): Promise<void> {
  const byAgent = chains.get(ctx) ?? new Map<string, Promise<void>>();
  chains.set(ctx, byAgent);
  const next = (byAgent.get(ev.agent.id) ?? Promise.resolve()).then(() => turnEnded(ctx, ev));
  byAgent.set(ev.agent.id, next.catch(() => undefined));
  return next;
}

async function turnEnded(ctx: Ctx, ev: TurnEnded): Promise<void> {
  if (ev.replay !== true) ctx.flags.closeNotified.delete(ev.agent.id); // rev 5.22: it ran a turn, so its next close is news again
  const ident = ctx.identities.byAgent(ev.agent.id);
  if (!ident) return;
  await syncHumanMessages(ctx, ident).catch(() => undefined);
  const page = await ctx.paseo().agents.ref(ev.agent.id).timeline.refetch({ direction: "tail", limit: 30 }).catch(() => ({ entries: [] }));
  const items = (page.entries ?? []).map((e) => (e.item ?? e) as TimelineItemLike);
  const lastText = [...items].reverse().find((i) => i.type === "assistant_message")?.text ?? null;
  if (isLimitTurn(ev.outcome, lastText)) { await scheduleResume(ctx, ident); return; }
  if (ev.outcome.kind === "failed") recordFailedTurn(ctx, ident, ev.outcome.error?.message ?? "");
  ctx.resumes.clear(ev.agent.id);
  ctx.pendingPermissions.delete(ev.agent.id);
  const lastCall = ctx.toolCalls.get(ev.agent.id);
  // Only report tools mark a call (m1); a turn the human canceled, or one replayed by reconcile, is not "stopped without reporting".
  const calledTool = (lastCall !== undefined && lastCall >= (ctx.turnStarts.get(ev.agent.id) ?? 0)) || ev.outcome.kind === "canceled" || ev.replay === true;
  try {
    if (ident.role === "peer-impl") await afterPeerImplTurn(ctx, ident, calledTool);
    if (ident.role === "peer-review") await afterReviewTurn(ctx, ident, calledTool);
    if (ident.role === "qa") await afterQaTurn(ctx, ident, calledTool, ev.outcome);
  } catch (error) { failedAfterTurn(ctx, ident, error); }
  if (ident.role === "supervisor") { try { checkHostCommits(ctx, ident); } catch (error) { ctx.log(`host commit check of ${ident.agentId} failed`, error); } }
  if (ident.role === "supervisor" || ident.role === "lead") await maybeAskForCheckpoint(ctx, ident);
  await ctx.router.flush();
}

/**
 * Rev 5.15 (smoke S1): a turn that failed (the runtime crashed, e.g. a killed Codex app-server) leaves the agent in `error`. The router
 * now delivers to it, and that message restarts it. Record the failure; a Peer gets the usual nudge, a Lead's failure reaches the Supervisor.
 */
function recordFailedTurn(ctx: Ctx, ident: Identity, message: string): void {
  if (!ident.feature) return;
  const error = message.slice(0, 500);
  const who = `${ident.role}${ident.task ? ` ${ident.task}` : ""}`;
  try {
    appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type: "turn_failed", agentId: ident.agentId, role: ident.role, task: ident.task, error, summary: `${who}: turn failed${error ? `: ${error.slice(0, 120)}` : ""}` } });
  } catch (e) { ctx.log(`could not record the failed turn of ${ident.agentId}`, e); }
  if (ident.role === "lead") notify(ctx, supervisorAddress(ident.project, ident.feature), `The lead of ${ident.feature} stopped with an error${error ? ` (${error})` : ""}. Your next message to it restarts it; if that fails, the plugin retires it and tells you.`);
}

/** `defer` means the plugin does not decide: the request stays pending in the app for the human. */
export async function onPermissionRequested(ctx: Ctx, agentId: string, request: PermissionLike): Promise<void> {
  const ident = ctx.identities.byAgent(agentId);
  const mcpAllowed = ident && (ident.role === "lead" || ident.role === "supervisor") ? Object.keys(ctx.config.mcp.allow[ident.role]) : [];
  const decision = decidePermission(request, ident, { mcpAllowed });
  if (decision.action === "defer" && ident) ctx.pendingPermissions.set(agentId, { name: request.name ?? request.kind ?? "permission", since: ctx.now().getTime() });
  if (decision.action === "ignore" || decision.action === "defer" || !ident) return;
  const ref = ctx.paseo().agents.ref(agentId);
  if (decision.action === "allow") { await ref.respondToPermission({ requestId: request.id, response: { behavior: "allow" } }); return; }
  await ref.respondToPermission({ requestId: request.id, response: { behavior: "deny", message: decision.message } });
}

export function onPermissionResolved(ctx: Ctx, agentId: string): void {
  ctx.pendingPermissions.delete(agentId);
}

export function onAgentArchived(ctx: Ctx, agentId: string): void {
  const ident = ctx.identities.byAgent(agentId);
  // Rev 5.28 (Part 4): an archived pre-reviewer will never answer; the Lead still hears of the task.
  if (ident?.pre && ident.feature) void endPrereview(ctx, ident, answerOf(ctx, ident), "the pre-reviewer was archived").catch((e) => ctx.log("could not end the pre-review", e));
  if (ident) ctx.identities.retire(ident.tokenHash);
}

/** An agent that closed or that the daemon no longer knows: retire it (it stops counting as a writer) and tell its parent role. */
function retireLost(ctx: Ctx, ident: Identity): void {
  ctx.identities.retire(ident.tokenHash);
  ctx.pendingPermissions.delete(ident.agentId ?? "");
  if (ident.agentId) ctx.resumes.clear(ident.agentId);
  if (!ident.feature) return;
  if (ident.pre) { void endPrereview(ctx, ident, answerOf(ctx, ident), "the pre-reviewer is gone").catch((e) => ctx.log("could not end the pre-review", e)); return; } // Rev 5.28 (Part 4)
  if (ident.role === "peer-impl" || ident.role === "peer-review") notify(ctx, leadAddress(ident.project, ident.feature), `${ident.role} ${ident.task} is gone (closed or lost by the daemon). Its worktree and branch are kept; spawn a new Peer to continue.`);
  if (ident.role === "lead") notify(ctx, supervisorAddress(ident.project, ident.feature), `The lead of ${ident.feature} is gone (closed or lost by the daemon). Start a new one with slp_spawn {role: "lead"}; it resumes in the same worktree.`);
  if (ident.role === "qa") notify(ctx, supervisorAddress(ident.project, ident.feature), `QA of ${ident.feature} is gone (closed or lost by the daemon) before it submitted. Call slp_qa again.`);
}

/**
 * Rev 5.14 (M-26): Paseo 0.14+ closes an idle agent's runtime after an hour and reopens it on the next prompt. From refresh()
 * (@getpaseo/client 0.12 PaseoAgentHandle.refresh → { agent: AgentSnapshotPayload } | null): null is an agent the daemon no longer
 * knows; status "closed" with a saved session (`persistence`) and not archived can be reopened; "closed" without one is gone.
 * undefined: the daemon could not be asked. Not live-tested: the machine runs Paseo 0.12.0.
 */
type Presence = "live" | "resumable" | "gone" | "unknown";
function presenceOf(snapshot: unknown, status: string | null): Presence {
  if (snapshot === undefined) return "unknown";
  if (snapshot === null) return "gone";
  const agent = (snapshot as { agent?: { status?: string; persistence?: unknown; archivedAt?: string | null } }).agent;
  if ((agent?.status ?? status) !== "closed") return "live";
  return agent?.persistence && !agent.archivedAt ? "resumable" : "gone";
}

/** Keeps an agent whose runtime closed with a saved session: the router still delivers to it, and that message reopens it. */
export async function onAgentClosed(ctx: Ctx, agentId: string): Promise<void> {
  const ident = ctx.identities.byAgent(agentId);
  if (!ident) return;
  const ref = ctx.paseo().agents.ref(agentId);
  const presence = presenceOf(await ref.refresh().catch(() => undefined), ref.status);
  if (presence === "live") return; // reopened already
  const resumable = presence === "gone" ? false : presence === "resumable" ? true : null;
  const what = resumable ? "runtime released; the next message reopens it" : resumable === false ? "gone" : "the daemon could not be asked; kept";
  // Rev 5.22: the parent already heard of a close and the agent ran no turn since, so this close is not news. Each notice woke a
  // Lead or Supervisor after its cache had expired (79 of 126 notices measured were such repeats).
  const repeat = presence === "resumable" && ctx.flags.closeNotified.has(agentId);
  // A reviewer whose review already counted has nothing left to deliver: this is the idle release of a finished agent. The notice woke the
  // Lead and read like the running reviewer of the same task dying (huskit scheduling-1b4, 2026-12-11: 11 such notices, 3 false alarms).
  const finished = presence === "resumable" && ident.role === "peer-review" && !!ident.feature
    && ctx.stores.feature(ident.project, ident.feature).all().some((e) => e.kind === "ops" && e.data.type === "review_checked" && e.data.agentId === agentId);
  const quiet = repeat || finished;
  appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type: "agent_closed", agentId, role: ident.role, task: ident.task, resumable, ...(quiet ? { notified: false } : {}), summary: `${ident.role}${ident.task ? ` ${ident.task}` : ""} closed: ${what}` } });
  if (presence === "gone") { retireLost(ctx, ident); return; }
  // Rev 5.15 (smoke S2): unknown is what quitting Paseo gives every agent at once. The reconcile after the restart checks each one, so a
  // notice now would only cost each Supervisor a turn.
  if (presence === "unknown") return;
  // Kept: the parent hears it, because on Paseo 0.12 a crashed agent can look the same, and a human may have closed it to stop it.
  if (!ident.feature || quiet) return;
  if (ident.pre) return; // Rev 5.28 (Part 4): the Lead never heard of it; endStalePrereviews covers a pre-reviewer that does not come back
  if (ident.role === "peer-impl" || ident.role === "peer-review") { notify(ctx, leadAddress(ident.project, ident.feature), `The runtime of ${ident.role} ${ident.task} closed (its session is saved). The next message should reopen it; if a message to it fails, the plugin retires it and tells you. If it does not answer, slp_release ${ident.task} and spawn a new Peer.`); ctx.flags.closeNotified.add(agentId); }
  if (ident.role === "lead") { notify(ctx, supervisorAddress(ident.project, ident.feature), `The runtime of the lead of ${ident.feature} closed (its session is saved). The next message should reopen it; if a message to it fails, the plugin retires it and tells you, and you start a new Lead with slp_spawn {role: "lead"}.`); ctx.flags.closeNotified.add(agentId); }
}

/** The router could not deliver to an agent whose status is `closed` or `error`: its runtime did not restart, so it is gone (rev 5.14 review fix, rev 5.15). */
export function onClosedSendFailed(ctx: Ctx, agentId: string, error: unknown): void {
  const ident = ctx.identities.byAgent(agentId);
  if (!ident) return;
  try {
    appendPlugin(ctx, ident.project, ident.feature, { kind: "ops", data: { type: "agent_closed", agentId, role: ident.role, task: ident.task, resumable: false, error: String(error).slice(0, 500), summary: `${ident.role}${ident.task ? ` ${ident.task}` : ""} closed or crashed and did not restart on a message` } });
  } catch (e) { ctx.log(`could not record that ${agentId} did not reopen`, e); }
  retireLost(ctx, ident);
}

const ticking = new WeakSet<Ctx>();

/** Single-flight: an SDK call can outlast the 30 s timer, and two ticks at once would send the same resume twice (review Codex 2026-10-22, round 3). */
export async function tick(ctx: Ctx): Promise<void> {
  if (ticking.has(ctx)) return;
  ticking.add(ctx);
  try { await tickOnce(ctx); } finally { ticking.delete(ctx); }
}

async function tickOnce(ctx: Ctx): Promise<void> {
  const resume = (agentId: string) => ctx.paseo().agents.ref(agentId).send("[SLP plugin] The usage limit has reset. Continue the work you were doing.", { messageId: ctx.router.issue() });
  // One resume per 30 s tick, oldest first: that is the stagger, and nothing lives only in a timer. A failed send moves to the back
  // of the line for a minute instead of blocking the others (review Codex 2026-10-22, round 2).
  const [job] = [...ctx.resumes.due(ctx.now())].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (job) {
    const ref = ctx.paseo().agents.ref(job.agentId);
    await ref.refresh().catch(() => undefined);
    // Running means someone already resumed it; sending now would interrupt that turn (the SDK default) (review Codex 2026-10-22, round 6).
    if (ref.status === "running") ctx.resumes.done(job.agentId, job);
    else try { await resume(job.agentId); ctx.resumes.done(job.agentId, job); } // a newer job scheduled meanwhile survives
    catch (error) {
      ctx.resumes.postpone(job, new Date(ctx.now().getTime() + 60_000).toISOString());
      ctx.log(`resume of ${job.agentId} failed; retrying in a minute`, error);
    }
  }
  for (const project of ctx.projects.names()) {
    for (const feature of ctx.stores.features(project)) {
      // One feature's unreadable log must not stop the other features' nudges, the watch tick or the router flush.
      try {
        // Rev 5.15 (smoke S5): no agent of the feature is left (abandoned, or every agent gone). Nobody can act on a reminder, and the
        // queue would keep its messages forever; a Supervisor that takes the feature over reads its state instead.
        if (!ctx.identities.active(project).some((i) => i.feature === feature && i.agentId)) {
          const dropped = ctx.router.drop((to) => to.project === project && to.feature === feature);
          if (dropped) appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "messages_dropped", count: dropped, summary: `${dropped} message(s) dropped: no agent of ${feature} is left` } });
          continue;
        }
        // Rev 5.28 (Part 4): a pre-review that never ended must not hold the Lead's notice for ever.
        try { await endStalePrereviews(ctx, project, feature); } catch (error) { ctx.log("pre-review net failed", error); }
        const st = deriveFeature(feature, ctx.stores.feature(project, feature).all());
        // Rev 5.27 (spec Part 2): overlaps between running Peers, at most every 2 minutes per feature.
        const okey = `${project}/${feature}`;
        // Its own catch: a git error there must not skip the queue resume and the reminders below.
        if (ctx.now().getTime() - (overlapThrottle.get(okey) ?? 0) >= OVERLAP_EVERY_MS) { overlapThrottle.set(okey, ctx.now().getTime()); try { checkOverlaps(ctx, project, feature); } catch (error) { ctx.log("overlap check failed", error); } }
        // Rev 5.27: a queue left by a restart, or a task queued while the lock was busy, runs again; never awaited (a check can take minutes).
        if ([...st.tasks.values()].some((t) => t.queued) && !queueRunning(project, feature)) void runMergeQueue(ctx, project, feature).catch((e) => ctx.log("merge queue failed", e));
        for (const c of st.challenges.values()) {
          if (!c.open || c.byRole === "supervisor") continue;
          const age = (ctx.now().getTime() - Date.parse(c.ts)) / 60_000;
          const limit = ctx.config.limits.challengeAnswerMinutes;
          const key = `${project}/${feature}/${c.id}`; // C1 exists in every feature (review Codex 2026-10-22)
          // Rev 5.24: a spec-level challenge is the Supervisor's to decide (or the human's); the Lead can only pass it on. Same timing, true words.
          const spec = c.level === "spec";
          const min = Math.round(age);
          if (age > 2 * limit && !ctx.flags.challengeNudged.has(`${key}:sup`)) {
            ctx.flags.challengeNudged.add(`${key}:sup`);
            notify(ctx, supervisorAddress(project, feature), spec
              ? `${feature}: spec-level challenge ${c.id} on ${c.target} has waited ${min} min. Decide it with slp_resolve when its outcome stays on your side, or take it to the human.`
              : `${feature}: challenge ${c.id} on ${c.target} has waited ${min} min without an answer from the Lead.`);
          } else if (age > limit && !ctx.flags.challengeNudged.has(`${key}:lead`)) {
            ctx.flags.challengeNudged.add(`${key}:lead`);
            notify(ctx, leadAddress(project, feature), spec
              ? `${c.id} on ${c.target} is spec-level and has waited ${min} min. You cannot resolve it: if the Supervisor has not seen it, escalate it with slp_challenge {target: "${c.target}", level: "spec"}; otherwise remind the Supervisor (slp_send to "supervisor"). Keep running the tasks that do not depend on it.`
              : `${c.id} has waited ${min} min. Resolve it (slp_resolve / slp_rule) or escalate it.`);
          }
        }
        const sup = ctx.identities.current("supervisor", project, feature);
        if (sup) {
          // Paseo notifies a finished turn only once until the human reads the tab, and the plugin's own messages keep the
          // Supervisor's turns coming, so a wait on the human gets its own notification at once and again with the reminder.
          const title = `SLP ${feature}: waiting on you`;
          const open = (w: { agentId?: string }) => w.agentId ?? sup.agentId ?? undefined;
          for (const w of humanWaits(ctx, project, feature, ctx.now(), 0)) {
            // Rev 5.24: a spec version after an approved one is first the Supervisor's to approve; the human is not pinged for it at once.
            if (w.supervisorMay) continue;
            // Already past the reminder (a plugin restart): the reminder below sends the one notification.
            if (ctx.flags.humanReminded.has(`now:${w.key}`) || w.minutes >= ctx.config.limits.humanReminderMinutes) continue;
            ctx.flags.humanReminded.add(`now:${w.key}`);
            ctx.notifyHuman({ title, body: w.what, key: w.key, open: open(w) });
          }
          for (const w of humanWaits(ctx, project, feature, ctx.now())) {
            if (ctx.flags.humanReminded.has(w.key)) continue;
            ctx.flags.humanReminded.add(w.key);
            // The notice may sit in the queue while the Supervisor works; it checks the state before it asks (review Codex 2026-10-23).
            notify(ctx, supervisorAddress(project, feature), w.supervisorMay
              ? `${feature}: the latest spec version has waited ${w.minutes} min for an approval, and the plan, spawns and accepts wait with it. Check slp_state first. If it only carries your amendments, approve it now with slp_approve_spec; if it carries a change from the human's side, remind them in one line in your tab.`
              : `${feature}: "${w.what}" has waited on the human for ${w.minutes} min. Check slp_state first; if it still waits, remind them in one line in your tab, otherwise ignore this.`);
            ctx.notifyHuman({ title, body: `Still waiting after ${w.minutes} min: ${w.what}`, key: `${w.key}:reminder`, open: open(w) });
          }
          for (const w of supervisorWaits(ctx, project, feature, ctx.now())) {
            if (ctx.flags.humanReminded.has(w.key)) continue;
            ctx.flags.humanReminded.add(w.key);
            notify(ctx, supervisorAddress(project, feature), `${feature}: ${w.what}. It has waited ${w.minutes} min.`);
          }
        }
      } catch (error) { ctx.log(`challenge scan of ${project}/${feature} failed`, error); }
    }
  }
  await watchTick(ctx).catch((error) => ctx.log("watch tick failed", error));
  await ctx.router.flush();
}

export async function reconcile(ctx: Ctx): Promise<void> {
  for (const project of ctx.projects.names()) {
    // Opening a store is what logs a cut-off last line (store/registry.ts); after a restart nothing else opens a feature without agents.
    for (const feature of ctx.stores.features(project)) {
      try { ctx.stores.feature(project, feature); } catch (error) { ctx.log(`could not open the log of ${project}/${feature}`, error); }
    }
    for (const ident of ctx.identities.active(project)) {
      if (!ident.agentId) continue;
      // One agent's failure (a missing worktree, an untrusted git dir) must not stop the others or the other projects.
      try {
        const ref = ctx.paseo().agents.ref(ident.agentId);
        const presence = presenceOf(await ref.refresh().catch(() => undefined), ref.status); // unknown: could not ask; keep the agent
        if (presence === "gone") { retireLost(ctx, ident); continue; }
        // pendingPermissions lives in memory: after a plugin reload, a popup already open would never be reminded (T21 row 24).
        // Its age restarts at the reload; the snapshot carries no request time.
        const open = ref.pendingPermissions?.[0];
        if (open && !ctx.pendingPermissions.has(ident.agentId)) ctx.pendingPermissions.set(ident.agentId, { name: String(open.name ?? open.kind ?? "permission"), since: ctx.now().getTime() });
        // An agent waiting for a usage-limit resume has nothing new to process; replaying its old limit reply would burn a resume attempt (review Codex 2026-10-22, round 2).
        const waiting = ctx.resumes.jobs().some((j) => j.agentId === ident.agentId);
        if ((ref.status === "idle" || presence === "resumable") && (ident.role === "peer-impl" || ident.role === "qa") && !waiting) await onTurnEnded(ctx, { agent: { id: ident.agentId }, outcome: { kind: "completed" }, replay: true });
      } catch (error) { ctx.log(`reconcile of ${ident.role} ${ident.agentId} failed`, error); }
    }
    appendPlugin(ctx, project, null, { kind: "ops", data: { type: "reconcile", queued: ctx.router.pending().length, resumes: ctx.resumes.jobs().length } });
  }
  await ctx.router.flush();
}
