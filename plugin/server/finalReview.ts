import { outsideSpecBlocker } from "./outsideSpec";
import { sameHeads } from "./repos";
import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";

/** Rev 5.19 (spec §6.7): the task a final reviewer carries. Plan task ids are T#, so it never names a task of the plan. */
export const FINAL = "final";

/** Rev 5.36: the final review runs when the flag is on and the brief's track is not "small". */
export const finalReviewWanted = (on: boolean, st: FeatureState): boolean => on && st.track !== "small";

/** What must hold before the final review of the whole feature (and before QA, which adds its own checks). */
export function finalReviewBlockers(st: FeatureState): string[] {
  const out: string[] = [];
  if (st.halted) out.push("the feature is halted (the human changed the goal)");
  for (const [name, doc] of [["spec", st.spec], ["plan", st.plan]] as const) if (!doc || !doc.approved) out.push(doc ? `${name} v${doc.version} is not approved` : `no ${name}`);
  for (const t of st.tasks.values()) if (t.status !== "accepted" && t.status !== "dropped") out.push(`${t.id} is ${t.status}`);
  for (const c of st.challenges.values()) if (c.open) out.push(`${c.id} is open`);
  return out;
}

interface FinalReview { agentId: string; review: SlpEvent; ok: boolean; blocking: number; overruled: boolean }

/**
 * The final reviews of `head`, counted as a task's reviews are (spec §5.3): each reviewer's latest review counts once the plugin checked it
 * after the reviewer's turn; a ruling with dismiss_review ["final"] overrules the failing ones checked before it; a review that changed
 * tracked files after it counted cancels the result until another one is checked.
 */
export function finalReviewOn(events: readonly SlpEvent[], head: string, heads: Record<string, string> | null = null): { ok: boolean; fails: FinalReview[]; reviews: FinalReview[] } {
  // Rev 5.21 (spec §6.9): with several repos, only reviewers started on these heads count.
  const startHeads = new Map(events.filter((e) => e.kind === "ops" && e.data.type === "final_review_start").map((e) => [String(e.data.agentId), e.data.heads]));
  const fits = (agentId: string) => heads === null || sameHeads(startHeads.get(agentId) as Record<string, string> | undefined, heads);
  const latest = new Map<string, SlpEvent>();
  const checked = new Map<string, { review: SlpEvent; seq: number }>();
  let dismissedAt = 0;
  let invalid = false;
  for (const e of events) {
    if (e.kind === "ruling" && ((e.data.dismiss_review as string[] | undefined) ?? []).includes(FINAL)) { dismissedAt = e.seq; continue; }
    if (e.data.task !== FINAL || e.data.commit !== head) continue;
    if (e.kind === "review") { if (fits(String(e.by_agent))) latest.set(String(e.by_agent), e); }
    else if (e.kind === "ops" && e.data.type === "review_checked") {
      if (!fits(String(e.data.agentId))) continue;
      const r = latest.get(String(e.data.agentId));
      if (r) { checked.set(String(e.data.agentId), { review: r, seq: e.seq }); invalid = false; }
    } else if (e.kind === "ops" && e.data.type === "review_invalidated") invalid = true;
  }
  const reviews = [...checked].map(([agentId, c]) => {
    const ok = c.review.data.verdict === "pass" && Number(c.review.data.blocking ?? 1) === 0;
    return { agentId, review: c.review, ok, blocking: Number(c.review.data.blocking ?? 0), overruled: !ok && c.seq < dismissedAt };
  });
  const fails = reviews.filter((r) => !r.ok && !r.overruled);
  return { ok: reviews.length > 0 && fails.length === 0 && !invalid, fails, reviews };
}

/** Why slp_qa and slp_ship_package wait on the final review of `head`, or null when it is clean. */
export function finalReviewMissing(events: readonly SlpEvent[], head: string, heads: Record<string, string> | null = null): string | null {
  const s = finalReviewOn(events, head, heads);
  // Rev 5.23: a clean final review can still hold findings outside the spec that nobody settled.
  if (s.ok) return outsideSpecBlocker(events, FINAL, s.reviews.map((r) => r.review), head);
  const at = head.slice(0, 7);
  if (s.fails.length) return `no clean final review on ${at}: ${s.fails.map((f) => `reviewer ${f.agentId} still has a failing final review (${f.blocking} blocking)`).join("; ")}. The Lead fixes it with new tasks and runs the final review again, or overrules it with slp_rule dismiss_review: ["final"]`;
  return `no clean final review on ${at}: the Lead runs it with slp_spawn {role: "peer-review", final: true} once every task is accepted, and again after any later commit`;
}

/** The "## Final review" lines of the ship package: each counted review of the head, with its non-blocking findings. */
export function renderFinalReview(events: readonly SlpEvent[], head: string, heads: Record<string, string> | null = null): string {
  return finalReviewOn(events, head, heads).reviews.map((r) => {
    const findings = (r.review.data.findings as Array<{ severity: string; file: string; line?: number; issue: string }> | undefined) ?? [];
    const minor = findings.filter((f) => f.severity !== "blocking");
    return [
      `- ${String(r.review.data.verdict)}, ${r.blocking} blocking, ${minor.length} non-blocking (reviewer ${r.agentId})${r.overruled ? ", overruled by a ruling" : ""}`,
      ...minor.slice(0, 5).map((f) => `  - ${f.file}${f.line ? `:${f.line}` : ""} ${f.issue}`),
      ...(minor.length > 5 ? [`  - +${minor.length - 5} more`] : []),
    ].join("\n");
  }).join("\n");
}
