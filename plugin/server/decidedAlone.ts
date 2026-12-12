import type { FeatureState } from "./store/derive";
import type { SlpEvent } from "./store/events";
import { exampleRows, sectionOf } from "./specSections";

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

const cmds = (c: readonly string[]): string => c.map((x) => `\`${x}\``).join("; ");
const setupOf = (s: string | null | undefined): string => (s ? `\`${s}\`` : "none");

/**
 * What the latest spec version changes against the approved one in what the human approved explicitly: the verify and setup commands
 * (each repo's) and the Examples (rev 5.24 final review F3). Rev 5.25: and the "## Design" section. Read mechanically and recorded, never refused. `read` gives a spec file's
 * text, or null when it cannot be read. Empty when nothing is approved yet or nothing changed.
 */
export function changedGates(st: FeatureState, read: (path: string) => string | null): string[] {
  const spec = st.spec, was = st.approvedSpec;
  if (!spec || !was) return [];
  const out: string[] = [];
  const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
  if (st.approvedVerify && spec.verify && !same(st.approvedVerify, spec.verify)) out.push(`verify: ${cmds(st.approvedVerify)} → ${cmds(spec.verify)}`);
  if (st.approvedSetup !== (spec.setup ?? null)) out.push(`setup: ${setupOf(st.approvedSetup)} → ${setupOf(spec.setup)}`);
  const oldRepos = st.approvedRepos ?? [];
  for (const r of spec.repos ?? []) {
    const prev = oldRepos.includes(r.repo) ? st.repoVerify.get(r.repo) : undefined;
    if (!prev) { out.push(`repo ${r.repo} added: verify ${cmds(r.verify)}${r.setup ? `, setup \`${r.setup}\`` : ""}`); continue; }
    if (!same(prev.verify, r.verify)) out.push(`${r.repo} verify: ${cmds(prev.verify)} → ${cmds(r.verify)}`);
    if (prev.setup !== (r.setup ?? null)) out.push(`${r.repo} setup: ${setupOf(prev.setup)} → ${setupOf(r.setup)}`);
  }
  for (const name of oldRepos) if (!(spec.repos ?? []).some((r) => r.repo === name)) out.push(`repo ${name} removed`);
  if (st.approvedExamples && spec.examples) {
    const before = st.approvedExamples, after = spec.examples;
    const added = after.filter((id) => !before.includes(id)), removed = before.filter((id) => !after.includes(id));
    if (added.length) out.push(`examples added: ${added.join(", ")}`);
    if (removed.length) out.push(`examples removed: ${removed.join(", ")}`);
    const both = after.filter((id) => before.includes(id));
    const oldText = read(was.path), newText = read(spec.path);
    if (both.length && (oldText === null || newText === null)) out.push("examples: rows not compared, a spec file could not be read");
    else if (both.length) {
      const o = exampleRows(oldText!), n = exampleRows(newText!);
      const changed = both.filter((id) => o.get(id) !== n.get(id));
      if (changed.length) out.push(`examples changed: ${changed.join(", ")}`);
    }
  }
  // Rev 5.25: "## Design" holds the direction the human picked; a later version that changes it is printed like the gates above, never
  // refused (pre-flight review I5). Whitespace does not count. Nothing is said when a spec file cannot be read, nor when the approved
  // version had no section: a Lead on a feature from before the reload adds one, and that is not a change of what the human picked (final review M2).
  const oldDoc = read(was.path), newDoc = read(spec.path);
  const design = (doc: string) => (sectionOf(doc, "Design") ?? "").replace(/\s+/g, " ").trim();
  if (oldDoc !== null && newDoc !== null && sectionOf(oldDoc, "Design") !== null && design(oldDoc) !== design(newDoc)) out.push("design section changed");
  return out;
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
    // What it changed in the verify and setup commands or the Examples, which the human approved explicitly (final review F3).
    const gates = (e.data.changedGates as string[] | undefined) ?? [];
    return `- Spec changed without your approval: v${Number(e.data.version)}, ${one(e.data.changes)}${ids.length ? ` (challenges ${ids.join(", ")})` : ""}${inForce.length ? `; put in force: ${inForce.join("; ")}` : ""}${gates.length ? `; changes what you approved: ${gates.join("; ")}` : ""}`;
  });
  const assumed = events
    .filter((e) => e.kind === "premise" && e.data.origin === "brief" && e.data.source === "supervisor" && e.data.kind === "decision" && st.premises.get(e.id ?? "")?.status === "active")
    .map((e) => `- Assumed in the brainstorm: ${e.id} ${one(e.data.title)}`);
  return [...challenges, ...versions, ...assumed];
}
