import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";

export type Verdict = "pass" | "fail" | "unclear" | "blocked";
export interface QaExample { id: string; verdict: Verdict; did: string; saw: string; spec?: string; evidence: string[] }
export interface QaFinding { id: string; kind: "fail" | "unclear" | "blocked" | "note"; spec: string; did: string; saw: string; evidence: string[] }
export interface QaResult { round: number; commit: string; examples: QaExample[]; findings: QaFinding[]; checked: string[]; evidenceDir: string }

const asResult = (e: SlpEvent): QaResult => e.data as unknown as QaResult;

/**
 * What must hold before QA runs (spec §6.8 "Khi nào"); the messages match acceptanceBlockers. A task that is not accepted or dropped
 * covers the stale and parked ones: derive gives them those statuses.
 */
export function qaBlockers(st: FeatureState): string[] {
  const out: string[] = [];
  if (st.halted) out.push("the feature is halted (the human changed the goal)");
  for (const [name, doc] of [["spec", st.spec], ["plan", st.plan]] as const) if (!doc || !doc.approved) out.push(doc ? `${name} v${doc.version} is not approved` : `no ${name}`);
  for (const t of st.tasks.values()) if (t.status !== "accepted" && t.status !== "dropped") out.push(`${t.id} is ${t.status}`);
  for (const c of st.challenges.values()) if (c.open) out.push(`${c.id} is open`);
  if (st.spec?.approved && !st.approvedExamples?.length) out.push(`spec v${st.spec.version} has no "## Examples" rows; ask the Lead for a new spec version with them`);
  return out;
}

export const latestQaResult = (events: readonly SlpEvent[], commit?: string): SlpEvent | undefined =>
  [...events].reverse().find((e) => e.kind === "qa_result" && (commit === undefined || e.data.commit === commit));

/** The fail points of the latest result, for the next round to run first (spec §6.8). */
export function recheckList(events: readonly SlpEvent[]): string[] {
  const last = latestQaResult(events);
  if (!last) return [];
  const d = asResult(last);
  return [...d.examples.filter((x) => x.verdict === "fail").map((x) => `${x.id}: ${x.saw}`), ...d.findings.filter((f) => f.kind === "fail").map((f) => `${f.id} (${f.spec}): ${f.saw}`)];
}

/** Rounds in a row, newest first, that still have a fail. A round whose only non-pass points are blocked does not count (spec §6.8). */
export function failRounds(events: readonly SlpEvent[]): number {
  let n = 0;
  for (const e of [...events].reverse()) {
    if (e.kind !== "qa_result") continue;
    const d = asResult(e);
    const has = (k: string) => d.examples.some((x) => x.verdict === k) || d.findings.some((f) => f.kind === k);
    if (has("fail")) n++;
    else if (!has("blocked")) break;
  }
  return n;
}

/** The base worktrees (slp_qa_base) one QA agent was given, oldest first. */
export function qaBases(events: readonly SlpEvent[], agentId: string): Array<{ worktree: string; branch: string; commit: string }> {
  return events.filter((e) => e.kind === "ops" && e.data.type === "qa_base" && e.data.agentId === agentId)
    .map((e) => ({ worktree: String(e.data.worktree), branch: String(e.data.branch), commit: String(e.data.commit) }));
}

const ORDER = ["fail", "unclear", "blocked", "note"] as const;
/** Spec §6.8 "Gói ship": fail and unclear first, then blocked, then notes; then every example and what QA checked. */
export function renderQa(d: QaResult): string {
  const points = [
    ...d.examples.filter((x) => x.verdict !== "pass").map((x) => ({ id: x.id, kind: x.verdict, spec: x.spec ?? "example row", saw: x.saw, evidence: x.evidence })),
    ...d.findings.map((f) => ({ id: f.id, kind: f.kind, spec: f.spec, saw: f.saw, evidence: f.evidence })),
  ];
  const lines = ORDER.flatMap((k) => points.filter((p) => p.kind === k).map((p) => `- ${p.id} [${p.kind}] ${p.spec}: ${p.saw}${p.evidence.length ? ` (evidence: ${p.evidence.join(", ")})` : ""}`));
  return `QA round ${d.round} on ${d.commit.slice(0, 7)} (evidence in ${d.evidenceDir})\n${lines.join("\n") || "- every point passed"}\n\nExamples:\n${d.examples.map((x) => `- ${x.id} ${x.verdict}: ${x.did}`).join("\n")}\n\nChecked from the spec:\n${d.checked.map((c) => `- ${c}`).join("\n") || "- none listed"}`;
}
