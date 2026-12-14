import { appendPlugin, leadAddress, notify, type Ctx } from "./context";
import type { Identity } from "./identity";
import type { Address } from "./router";
import { deriveFeature } from "./store/derive";
import type { SlpEvent } from "./store/events";
import { identRepo, retireAgent, spawnPrereview } from "./tools/work";

interface PreFinding { file: string; line?: number; issue: string; command: string; trigger: string }

const opsOf = (events: readonly SlpEvent[], type: string) => events.filter((e) => e.kind === "ops" && e.data.type === type);
export const prereviewNudgeKey = (agentId: string): string => `nudge:${agentId}`;

/**
 * Rev 5.28 (Part 4): on a task attempt's first green report with status done or done_with_concerns, start a pre-reviewer and hold
 * the Lead's commit notice in the prereview_start event. True when the notice is held; false when the caller tells the Lead now
 * (flag off, a merge report, already pre-reviewed this attempt, or the pre-reviewer could not start: recorded, so no retry).
 */
export async function holdForPrereview(ctx: Ctx, peer: Identity, commit: string, report: SlpEvent | undefined, notice: string): Promise<boolean> {
  if (!ctx.config.flags.preReview || !report) return false;
  if (report.data.status !== "done" && report.data.status !== "done_with_concerns") return false;
  const feature = peer.feature!;
  const events = ctx.stores.feature(peer.project, feature).all();
  const task = deriveFeature(feature, events).tasks.get(peer.task!);
  if (!task || task.mergeCommit) return false; // after a merge the official review is scoped to the resolution (rev 5.27)
  if (opsOf(events, "prereview_start").some((e) => e.data.task === task.id && e.data.attempt === task.attempt)) return false;
  const reportPath = typeof report.data.reportPath === "string" ? report.data.reportPath : null;
  try {
    const agentId = await spawnPrereview(ctx, peer, commit, reportPath);
    appendPlugin(ctx, peer.project, feature, { kind: "ops", data: { type: "prereview_start", task: task.id, attempt: task.attempt, agentId, commit, notice, summary: `${task.id}: pre-review of ${commit.slice(0, 7)} started` } });
    return true;
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    ctx.log(`the pre-review of ${task.id} could not start; the Lead is told as usual`, error);
    appendPlugin(ctx, peer.project, feature, { kind: "ops", data: { type: "prereview_start", task: task.id, attempt: task.attempt, agentId: null, commit, error: message, summary: `${task.id}: pre-review could not start: ${message.slice(0, 120)}` } });
    return false;
  }
}

/**
 * End a pre-review once: record it, send findings to the Peer (the Lead hears nothing until the Peer reports again), or send the
 * held notice to the Lead when there are none or the pre-review was skipped, then retire the pre-reviewer. A notice of an older
 * commit is not sent: the Peer's newer report already reached the Lead. Everything up to the retire runs synchronously, so a
 * caller that cannot await (retireLost, failedAfterTurn) still gets its notice out.
 */
export async function endPrereview(ctx: Ctx, pre: Identity, answer: SlpEvent | null, skipped: string | null): Promise<void> {
  const feature = pre.feature!;
  const events = ctx.stores.feature(pre.project, feature).all();
  if (opsOf(events, "prereview_checked").some((e) => e.data.agentId === pre.agentId)) return;
  const start = opsOf(events, "prereview_start").find((e) => e.data.agentId === pre.agentId);
  const findings = (answer?.data.findings as PreFinding[] | undefined) ?? [];
  const c7 = String(pre.reviewCommit ?? "").slice(0, 7);
  appendPlugin(ctx, pre.project, feature, { kind: "ops", data: { type: "prereview_checked", task: pre.task, attempt: start?.data.attempt ?? null, agentId: pre.agentId, commit: pre.reviewCommit, findings: findings.length, ...(skipped ? { skipped } : {}), summary: `${pre.task}: pre-review of ${c7}: ${skipped ? `skipped (${skipped})` : `${findings.length} finding(s)`}` } });
  const task = deriveFeature(feature, ctx.stores.feature(pre.project, feature).all()).tasks.get(pre.task!);
  if (task && findings.length && (task.status === "reported" || task.status === "assigned")) {
    const lines = findings.map((f) => `- ${f.file}${f.line ? `:${f.line}` : ""} ${f.issue} (ran: ${f.command}; ${f.trigger})`).join("\n");
    const peer: Address = { role: "peer-impl", project: pre.project, feature, task: pre.task };
    notify(ctx, peer, `A fresh-context pre-review of ${c7} found ${findings.length} problem${findings.length === 1 ? "" : "s"} before the Lead sees your work:\n${lines}\nFix each one the way you fix review findings, or say in your report why you leave it. Then slp_report again; your report lists, per finding, what you fixed (with its test) or why you left it.`);
  } else if (task && !findings.length && task.lastCommit === pre.reviewCommit && task.status === "reported") {
    const notice = typeof start?.data.notice === "string" ? start.data.notice : `${pre.task} committed ${c7}.`;
    notify(ctx, leadAddress(pre.project, feature), `${notice}\nPre-review: ${skipped ? `skipped (${skipped})` : "no findings"}.`);
  }
  await retireAgent(ctx, pre, identRepo(ctx, pre)).catch((error) => ctx.log(`could not retire pre-reviewer ${pre.agentId}`, error));
}

/** After a pre-reviewer's turn: invalid if it changed tracked files, ended on its answer, nudged once if it gave none, then given up. */
export async function afterPrereviewTurn(ctx: Ctx, pre: Identity, calledTool: boolean, changedTracked: boolean): Promise<void> {
  if (changedTracked) { await endPrereview(ctx, pre, null, "it changed tracked files"); return; }
  const events = ctx.stores.feature(pre.project, pre.feature!).all();
  const answer = [...events].reverse().find((e) => e.kind === "prereview" && e.by_agent === pre.agentId && e.data.commit === pre.reviewCommit) ?? null;
  if (answer) { ctx.router.dropKey(prereviewNudgeKey(pre.agentId!)); await endPrereview(ctx, pre, answer, null); return; }
  if (calledTool) return;
  if (ctx.nudges.shouldNudge(pre.agentId!, ctx.config.limits.noReportNudges)) {
    notify(ctx, { role: pre.role, project: pre.project, feature: pre.feature, task: pre.task }, "You ended your turn without slp_prereview. Finish with slp_prereview {commit, findings}.", { key: prereviewNudgeKey(pre.agentId!) });
    return;
  }
  await endPrereview(ctx, pre, null, "it ended its turns without slp_prereview");
}

/** The line a later commit notice of the same attempt carries, once a pre-review sent findings to the Peer. */
export function prereviewNote(events: readonly SlpEvent[], task: string, attempt: number): string {
  const checked = opsOf(events, "prereview_checked").filter((e) => e.data.task === task && e.data.attempt === attempt && Number(e.data.findings) > 0).at(-1);
  if (!checked) return "";
  const n = Number(checked.data.findings);
  return `\nPre-review of ${String(checked.data.commit).slice(0, 7)} found ${n} problem${n === 1 ? "" : "s"} and sent ${n === 1 ? "it" : "them"} to the Peer; its report says what it fixed and what it left, with reasons.`;
}
