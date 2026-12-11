import type { SlpEvent } from "./store/events";

/** Rev 5.23: a review finding outside the spec does not block. The Lead settles it with a ruling and the Supervisor answers once. */
export type Disposition = "fix" | "later" | "drop";
export interface SettleItem { finding: string; do: Disposition; why: string }
export interface OutsideFinding { file?: string; line?: number; issue?: string; command?: string }
export interface OutsideState {
  /** The outside_spec findings of the counted reviews. */
  findings: OutsideFinding[];
  /** The newest ruling that settles them, recorded after the newest counted review and listing as many items as there are findings. */
  ruling: SlpEvent | null;
  /** The Supervisor's answer to that ruling. */
  answer: "agree" | "object" | null;
  /** Items an agreed ruling marks "fix". */
  fix: number;
}

type Settle = { review?: string; findings?: SettleItem[] };
const settleOf = (e: SlpEvent): Settle | undefined => (e.kind === "ruling" ? (e.data.settle as Settle | undefined) : undefined);
const answerTo = (events: readonly SlpEvent[], ruling: string): SlpEvent | undefined => events.find((e) => e.kind === "settle" && e.data.ruling === ruling);

/** Each reviewer's latest review of `commit` for `task` that the plugin checked after the reviewer's turn (spec §5.3). */
export function countedTaskReviews(events: readonly SlpEvent[], task: string, commit: string): SlpEvent[] {
  const latest = new Map<string, SlpEvent>();
  const counted = new Map<string, SlpEvent>();
  for (const e of events) {
    if (e.data.task !== task || e.data.commit !== commit) continue;
    if (e.kind === "review") latest.set(String(e.by_agent), e);
    else if (e.kind === "ops" && e.data.type === "review_checked") {
      const r = latest.get(String(e.data.agentId));
      if (r) counted.set(String(e.data.agentId), r);
    }
  }
  return [...counted.values()];
}

export function outsideSpecState(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[]): OutsideState {
  const findings = counted.flatMap((r) => ((r.data.findings as Array<OutsideFinding & { severity?: string }> | undefined) ?? []).filter((f) => f.severity === "outside_spec"));
  const since = Math.max(0, ...counted.map((r) => r.seq));
  // A ruling settles only the findings it lists: one recorded before another reviewer's review was checked does not cover that review.
  const ruling = [...events].reverse().find((e) => e.seq > since && settleOf(e)?.review === review && settleOf(e)?.findings?.length === findings.length) ?? null;
  const reply = ruling ? answerTo(events, String(ruling.id)) : undefined;
  const answer = reply ? (reply.data.verdict as "agree" | "object") : null;
  const fix = answer === "agree" ? (settleOf(ruling!)?.findings ?? []).filter((i) => i.do === "fix").length : 0;
  return { findings, ruling, answer, fix };
}

/** Why slp_accept (a task) or slp_qa and slp_ship_package (the final review) wait, or null when nothing outside the spec is open. */
export function outsideSpecBlocker(events: readonly SlpEvent[], review: string, counted: readonly SlpEvent[], at: string): string | null {
  const s = outsideSpecState(events, review, counted);
  const n = s.findings.length;
  if (!n) return null;
  const what = `${review === "final" ? "the final review" : review} has ${n} finding${n > 1 ? "s" : ""} outside the spec on ${at.slice(0, 7)}`;
  if (!s.ruling) return `${what} that nobody settled: the Lead decides each one (fix, later or drop) in one slp_rule with settle: {review: "${review}", findings: [...]}; the Supervisor then answers with slp_settle`;
  if (s.answer === null) return `${what}; ${s.ruling.id} settles them, and the Supervisor has not answered yet (slp_settle {ruling: "${s.ruling.id}"}); the Lead can remind it with slp_send`;
  if (s.answer === "object") return `${what}; the Supervisor objected to ${s.ruling.id}. The Lead records a revised ruling (slp_rule with settle); if the two still disagree, the Supervisor asks the human and the Lead records the ruling that follows the answer`;
  if (s.fix) return `${s.ruling.id} settles ${s.fix} finding${s.fix > 1 ? "s" : ""} of ${review} as "fix": have ${s.fix > 1 ? "them" : "it"} fixed and reviewed again`;
  return null;
}

const DONE: Record<Disposition, string> = { fix: "fix now", later: "left for later", drop: "dropped" };

/** The ship package's "Found outside the spec" lines: every agreed settlement, oldest first. */
export function outsideSpecLines(events: readonly SlpEvent[]): string[] {
  return events.flatMap((r) => {
    const settle = settleOf(r);
    const reply = settle ? answerTo(events, String(r.id)) : undefined;
    if (!settle || reply?.data.verdict !== "agree") return [];
    const who = reply.data.asked_human === true ? "the human" : "Lead and Supervisor";
    return (settle.findings ?? []).map((i) => `- ${settle.review} (${r.id}, ${who}): ${DONE[i.do]}: ${i.finding}. Why: ${i.why}`);
  });
}

/** The items of agreed settlements of this review, as "- <do> (R#): <finding>" lines. */
function agreedItems(events: readonly SlpEvent[], review: string, keep: (i: SettleItem) => boolean): string[] {
  return events.flatMap((r) => {
    const settle = settleOf(r);
    if (settle?.review !== review || answerTo(events, String(r.id))?.data.verdict !== "agree") return [];
    return (settle.findings ?? []).filter(keep).map((i) => `- ${i.do} (${r.id}): ${i.finding}`);
  });
}

/** What agreed settlements of this review left unfixed on purpose, for the next reviewer's brief. */
export const settledForBrief = (events: readonly SlpEvent[], review: string): string[] => agreedItems(events, review, (i) => i.do !== "fix");

/** What agreed settlements of this review sent back to fix, so the next reviewer checks each one (rev 5.23 final review F2). */
export const agreedFixesForBrief = (events: readonly SlpEvent[], review: string): string[] => agreedItems(events, review, (i) => i.do === "fix");
