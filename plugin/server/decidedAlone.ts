import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";

/**
 * Line A (rev 5.24): what goes to the human. Everything else is the Supervisor's to decide, and the ship package lists it under
 * "Decided without you". One wording for the Supervisor's prompt and for every tool message that states the line.
 */
export const LINE_A = 'the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship';

const one = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim();

/** Ids of the spec-level challenges the Supervisor accepted as an amendment (slp_resolve), oldest first. */
export function supervisorAccepted(events: readonly SlpEvent[]): string[] {
  return events.filter((e) => e.kind === "challenge_resolved" && e.data.decided_by === "supervisor" && e.data.outcome === "accepted").flatMap((e) => e.refs);
}

/**
 * The lines of "Decided without you": each spec-level challenge the Supervisor resolved, each spec version it approved as amended,
 * and each choice it made in the brainstorm (a brief decision with source "self") that is still in force.
 * A log from before rev 5.24 has none of the first two (its human-decided challenges carry no decided_by); its brainstorm choices list
 * like any other feature's.
 */
export function decidedAloneLines(events: readonly SlpEvent[], st: FeatureState): string[] {
  const groups = new Map<string, { ids: string[]; text: string }>();
  for (const e of events) {
    if (e.kind !== "challenge_resolved" || e.data.decided_by !== "supervisor") continue;
    const id = e.refs[0] ?? "?";
    const target = st.challenges.get(id)?.target ?? "?";
    const repl = typeof e.data.replacement === "string" ? e.data.replacement : null;
    const title = repl ? one(st.premises.get(repl)?.title) : "";
    const how = e.data.outcome !== "accepted" ? "rejected"
      : !repl ? "accepted as an amendment"
      : `accepted as an amendment, ${st.premises.get(target)?.supersededBy === repl ? `${target} replaced by ${repl}` : `new premise ${repl}`}${title ? ` (${title})` : ""}`;
    const text = `on ${one(target)}: ${how}. Why: ${one(e.data.reason)}`;
    const g = groups.get(text);
    if (g) g.ids.push(id); else groups.set(text, { ids: [id], text });
  }
  const challenges = [...groups.values()].map((g) => `- ${g.ids.join(", ")} ${g.text}`);
  const versions = events.filter((e) => e.kind === "spec_approved").map((e) => {
    const ids = (e.data.amendments as string[] | undefined) ?? [];
    // The premises that approval put in force: the human never saw them in a walkthrough.
    const inForce = ((e.data.activated as string[] | undefined) ?? []).map((id) => `${id} ${one(st.premises.get(id)?.title)}`.trim());
    return `- Spec changed without your approval: v${Number(e.data.version)}, ${one(e.data.changes)}${ids.length ? ` (challenges ${ids.join(", ")})` : ""}${inForce.length ? `; put in force: ${inForce.join("; ")}` : ""}`;
  });
  const assumed = events
    .filter((e) => e.kind === "premise" && e.data.origin === "brief" && e.data.source === "supervisor" && e.data.kind === "decision" && st.premises.get(e.id ?? "")?.status === "active")
    .map((e) => `- Assumed in the brainstorm: ${e.id} ${one(e.data.title)}`);
  return [...challenges, ...versions, ...assumed];
}
