import { appendPlugin, leadAddress, notify, refreshDigest, type Ctx } from "./context";
import type { Identity } from "./identity";
import type { SlpEvent } from "./store/events";
import { deriveFeature } from "./store/derive";
import { acceptTask, failedReviewCount, RETHINK_AFTER_FAILS, spawnTaskReview } from "./tools/work";

/** Rev 5.35 (Part 1): the plugin takes the routine steps after a commit and a review; the Lead wakes for judgment only. */
export const autopilotOn = (ctx: Ctx): boolean => ctx.config.flags.leadAutopilot;

const leadOf = (ctx: Ctx, project: string, feature: string): Identity | null => ctx.identities.current("lead", project, feature) ?? null;

/** The latest report of the task's current Peer: its status decides what the plugin may do alone. */
function peerReport(ctx: Ctx, project: string, feature: string, taskId: string): SlpEvent | undefined {
  const events = ctx.stores.feature(project, feature).all();
  const agent = deriveFeature(feature, events).tasks.get(taskId)?.agentId;
  return [...events].reverse().find((e) => e.kind === "report" && e.data.task === taskId && e.by_agent === agent);
}

/**
 * Rev 5.35 (Part 1): after a green commit (or a pre-review that found nothing), the plugin starts the task's reviewer, as the Lead did
 * with slp_spawn. A done_with_concerns report's concern goes to the reviewer. On any error the Lead gets the notice it would have got.
 * Returns false when the plugin leaves the step to the Lead (no Lead, a blocked report); the caller then notifies as before.
 */
export async function autoReview(ctx: Ctx, project: string, feature: string, taskId: string, notice: string): Promise<boolean> {
  const lead = leadOf(ctx, project, feature);
  const report = peerReport(ctx, project, feature, taskId);
  if (!lead || (report && report.data.status === "blocked")) return false;
  const note = report?.data.status === "done_with_concerns"
    ? `The Peer reported done_with_concerns: ${String(report.data.message ?? "")}. Check that concern as part of the review.`
    : `Review ${taskId}.`;
  try {
    await spawnTaskReview(ctx, lead, feature, taskId, note);
    const commit = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(taskId)?.lastCommit ?? null;
    appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "auto_review", task: taskId, commit, summary: `${taskId}: reviewer started by the plugin` } });
  } catch (error) {
    notify(ctx, leadAddress(project, feature), `${notice}\nThe plugin could not start the reviewer: ${error instanceof Error ? error.message : String(error)}. Spawn it with slp_spawn.`);
  }
  return true;
}

const FILTER = "Fix the rule of each finding, not only the cases named. Check each finding against the spec, the D# and the rulings first: if one contradicts them, slp_challenge it instead of fixing it. Then slp_report.";

/**
 * Rev 5.35 (Part 1): a clean pass with a done report is accepted by the plugin (non-blocking findings become open items);
 * a first or second fail with nothing outside the spec goes straight to the Peer. Everything else, and any refusal, reaches the Lead.
 */
export async function routeReview(ctx: Ctx, rev: Identity, review: SlpEvent, notice: string): Promise<boolean> {
  const project = rev.project; const feature = rev.feature!; const taskId = rev.task!;
  const findings = (review.data.findings as Array<{ severity: string }> | undefined) ?? [];
  const blocking = Number(review.data.blocking ?? 0);
  const outside = findings.filter((f) => f.severity === "outside_spec").length;
  const commit = String(review.data.commit);
  if (outside) return false;
  if (review.data.verdict === "pass" && blocking === 0) {
    if (peerReport(ctx, project, feature, taskId)?.data.status !== "done") return false;
    const lead = leadOf(ctx, project, feature);
    if (!lead) return false;
    let answer: string;
    try {
      answer = await acceptTask(ctx, lead, taskId);
    } catch (error) {
      notify(ctx, leadAddress(project, feature), `${notice}\nThe plugin could not accept ${taskId}: ${error instanceof Error ? error.message : String(error)}`);
      return true;
    }
    appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "auto_accept", task: taskId, commit, summary: `${taskId}: accepted by the plugin after a clean review (${answer.split("\n")[0]})` } });
    for (const f of findings) appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "open_item", task: taskId, commit, finding: f, summary: `${taskId}: open item from its review` } });
    await afterAccepted(ctx, project, feature);
    refreshDigest(ctx, project, feature);
    return true;
  }
  const fails = failedReviewCount(ctx.stores.feature(project, feature).all(), taskId);
  if (fails >= RETHINK_AFTER_FAILS) return false;
  const task = deriveFeature(feature, ctx.stores.feature(project, feature).all()).tasks.get(taskId);
  if (!task?.agentId || !ctx.identities.byAgent(task.agentId)) return false;
  notify(ctx, { role: "peer-impl", project, feature, task: taskId }, `${notice}\n${FILTER}`);
  appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "fail_forwarded", task: taskId, commit, fails, summary: `${taskId}: failed review ${fails} sent to its Peer` } });
  return true;
}

/** Defined in Task 7 (ready tasks and the final review); a no-op until then. */
export async function afterAccepted(_ctx: Ctx, _project: string, _feature: string): Promise<void> {}
