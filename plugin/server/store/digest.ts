import { dirname, join } from "node:path";
import { chosenDirection, uiOf, type FeatureState } from "./derive";
import type { SlpEvent } from "./events";

export function phaseOf(st: FeatureState): string {
  if (st.halted) return "halted";
  if (!st.brief) return "intake";
  if (!st.spec) return "brainstorm";
  if (!st.spec.approved) return "spec-review";
  if (!st.plan) return "planning";
  if (!st.plan.approved) return "plan-review";
  const live = [...st.tasks.values()].filter((t) => t.status !== "dropped");
  return live.length > 0 && live.every((t) => t.status === "accepted") ? "acceptance" : "executing";
}

const minutes = (ts: string, now: Date) => Math.max(0, Math.round((now.getTime() - Date.parse(ts)) / 60000));
const one = (s: unknown, n = 160): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** How a reader sees the digest; the stored digest.md is always the full view. */
export interface DigestView {
  /** Rev 5.18 (spec §6.1): a survey-kickoff Lead sees no D#/H# until its survey is in. */
  withholdPremises?: boolean;
}

export function renderDigest(st: FeatureState, ops: readonly SlpEvent[], now: Date, view: DigestView = {}): string {
  const tasks = [...st.tasks.values()];
  const accepted = tasks.filter((t) => t.status === "accepted").length;
  const phase = phaseOf(st);
  const lines: string[] = [];
  // Rev 5.10: the human reads this too (the watch pack shows in the Supervisor tab), so empty fields are left out and what waits on them comes first.
  const field = (label: string, items: string[]) => { if (items.length) lines.push(`${label}: ${items.join("; ")}`); };
  const bullets = (label: string, items: string[], max: number) => {
    if (!items.length) return;
    lines.push(`${label}:`, ...items.slice(0, max).map((i) => `- ${i}`), ...(items.length > max ? [`- … +${items.length - max} more`] : []));
  };
  lines.push(`# ${one(st.slug)} — phase: ${phase}${st.plan ? ` (plan v${st.plan.version}, ${accepted}/${tasks.length} accepted)` : ""}`);
  field("Waiting on human", st.waitingOnHuman.map((w) => one(w)));
  if (st.pushedNotShipped) lines.push(`Ship: pushed ${st.pushedNotShipped.commit.slice(0, 7)} to ${one(st.pushedNotShipped.remote)}, PR not opened yet`);
  // Rev 5.18 (spec §5.4): a rotated Supervisor reads the chosen version with slp_state {doc: "survey", version}.
  if (st.survey) lines.push(`Survey: v${st.survey.version} (latest)${st.chosen ? `, chosen v${st.chosen.survey}/${one(st.chosen.option)}` : ""}`);
  else if (st.surveySkipped !== null) lines.push("Survey: skipped");
  // Rev 5.36: the short way for a small request.
  if (st.track === "small") lines.push("Track: small (no survey, no final review, 3 tasks at most, spec within limits.specBytes.small)");
  // Rev 5.25: what a person sees of the change, where the design step stands, and the design folder (its work/ subfolder is the Lead's scratch space).
  const ui = uiOf(st);
  if (ui || st.design) {
    const pick = chosenDirection(st);
    const state = pick ? `chosen round ${pick.round} / direction ${pick.n} (${one(pick.name)})${pick.handed ? ", handed in by the human" : ""}`
      : st.designSkipped !== null ? `design step skipped (${one(st.designSkipped)})`
      : st.design ? `round ${st.design.round} is in, no direction chosen yet`
      : ui === "new" ? "no design round yet" : null;
    const folder = st.design ? dirname(st.design.dir) : ui === "new" && st.survey ? join(dirname(st.survey.path), "design") : null;
    lines.push([`UI: ${ui ?? "not stated"}`, ...(state ? [state] : []), ...(folder ? [`design folder ${folder}`] : [])].join("; "));
  }
  // Rev 5.21 (spec §6.9): a replacement Lead or Supervisor finds every extra repo's worktree and main checkout here.
  if (st.repos.size) lines.push(`Repos: ${[...st.repos.values()].map((r) => `${one(r.repo)} → ${r.worktree} (${r.branch} from ${one(r.baseBranch)}; main checkout ${r.path})`).join("; ")}`);
  field("Owners", tasks.filter((t) => t.status === "assigned" || t.status === "reported").map((t) => `${one(t.id)} → ${t.agentId} (${t.status})`));
  bullets("Open challenges", [...st.challenges.values()].filter((c) => c.open).map((c) => `${c.id} (${c.level}, ${one(c.target)}, ${minutes(c.ts, now)} min)`), 5);
  const stale = tasks.filter((t) => t.status === "stale").map((t) => one(t.id));
  const parked = tasks.filter((t) => t.status === "parked").map((t) => one(t.id));
  field("Stale", stale);
  field("Parked", parked);
  if (view.withholdPremises) lines.push("Premises are withheld until you submit slp_survey (anti-anchoring).");
  else {
    bullets("Open hypotheses", [...st.premises.values()].filter((p) => p.status === "open").map((p) => `${p.id} ${one(p.title)}`), 5);
    if (phase === "brainstorm" || phase === "spec-review") bullets("Awaiting spec approval", [...st.premises.values()].filter((p) => p.status === "proposed").map((p) => `${p.id} ${one(p.title, 120)} [${p.source ?? p.byRole}]`), 8);
  }
  const contracts = [...new Set(tasks.flatMap((t) => t.touchSet.filter((e) => e.startsWith("contract:")).map((e) => one(e))))];
  const waits = tasks.filter((t) => t.waitsOn?.length && t.status !== "accepted" && t.status !== "dropped").map((t) => `${one(t.id)} waits on ${t.waitsOn!.map((w) => one(w)).join(", ")}`);
  field("Contracts", [...contracts, ...waits]);
  if (st.lastWatch) lines.push(`Watch: #${st.lastWatch.tick} ${st.lastWatch.ts.slice(11, 16)} — ${st.lastWatch.verdicts.map((v) => `${one(v.agent)} ${one(v.verdict)}`).join("; ") || "no agents"}`);
  const recent = ops.filter((o) => !String(o.data.type).startsWith("watch_")).slice(-5).map((o) => `- ${o.ts.slice(11, 16)} ${String(o.data.type)} ${one(o.data.summary)}`.trimEnd());
  if (recent.length) lines.push("Recent ops:", ...recent);
  // Rev 5.28 (Part 4): a task whose pre-review is still running shows it.
  const preOpen = (t: { id: string; attempt: number }) => ops.some((o) => o.data.type === "prereview_start" && o.data.task === t.id && o.data.attempt === t.attempt && typeof o.data.agentId === "string" && !ops.some((c) => c.data.type === "prereview_checked" && c.data.agentId === o.data.agentId));
  const rows = tasks.map((t) => `- ${one(t.id)} ${t.status}${t.status === "reported" && t.reportStatus && t.reportStatus !== "done" ? ` (${one(t.reportStatus)})` : ""}${t.lastCommit ? ` @${t.lastCommit.slice(0, 7)}` : ""}${t.evidenceOk ? " ✓verify" : ""}${t.reviewOk ? " ✓review" : ""}${preOpen(t) ? " (pre-review)" : ""} — ${one(t.title)}`);
  // Rev 5.35 (Part 1): non-blocking findings of reviews the plugin accepted wait for the Lead's decision until the final review.
  const finalAt = Math.max(0, ...ops.filter((o) => o.data.type === "review_checked" && o.data.task === "final").map((o) => o.seq));
  const openItems = ops.filter((o) => o.data.type === "open_item" && o.seq > finalAt).length;
  if (openItems) lines.push(`Open items: ${openItems} (from passed reviews; decide before the final review)`);
  if (rows.length) {
    lines.push("Tasks:");
    const room = Math.max(3, 30 - lines.length); // never squeeze the task list out
    lines.push(...(rows.length > room ? [...rows.slice(0, room - 1), `- … +${rows.length - room + 1} more`] : rows));
  }
  return lines.join("\n") + "\n";
}
