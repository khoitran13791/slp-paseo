import { normalizeModel } from "./roles";
import type { PlanTask, PremiseState } from "./store/derive";
import type { SlpEvent } from "./store/events";
import type { GapStatus, SurveyGap } from "./survey";
import { normTouch } from "./touch";

export interface PlanIssue { severity: "error" | "warning"; code: string; message: string; task?: string }

export function touchOverlaps(a: string, b: string): boolean {
  const x = normTouch(a); const y = normTouch(b);
  if (x === y) return true;
  return (x.endsWith("/") && y.startsWith(x)) || (y.endsWith("/") && x.startsWith(y));
}

export const isContract = (entry: string): boolean => entry.startsWith("contract:");

/** Shared contracts a plan touches: touch-set entries written as "contract:<name>". */
export function contractsOf(tasks: readonly PlanTask[]): string[] {
  return [...new Set(tasks.flatMap((t) => t.touchSet.filter(isContract)))];
}

/** Claim order per contract, from project.jsonl. The first feature of each list holds the contract. */
export function contractQueues(events: readonly SlpEvent[]): Map<string, string[]> {
  const queues = new Map<string, string[]>();
  for (const e of events) {
    if (e.kind !== "contract_claim" && e.kind !== "contract_release") continue;
    const contract = String(e.data.contract); const feature = String(e.data.feature);
    const list = queues.get(contract) ?? [];
    queues.set(contract, e.kind === "contract_claim" ? (list.includes(feature) ? list : [...list, feature]) : list.filter((f) => f !== feature));
  }
  return queues;
}

export const holderOf = (queues: Map<string, string[]>, contract: string): string | null => queues.get(contract)?.[0] ?? null;

const unapproved = (task: string, id: string) => `${task} relies on ${id}, which no approved spec version activated`;

export function checkPlan(tasks: PlanTask[], ctx: { premises: Map<string, PremiseState>; others: Array<{ slug: string; touchSet: string[] }>; modelsAllowed: string[]; heldBy?: Map<string, string>; accepted?: ReadonlySet<string>; feature?: string; waits?: Map<string, string[]>; repos?: { home: string; allowed: readonly string[] }; sizeEstimate?: { tasks: number; option: string; accepted?: ReadonlySet<string> }; gaps?: { survey: number; open: readonly SurveyGap[]; statuses: readonly GapStatus[] } }): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const err = (code: string, task: string, message: string) => issues.push({ severity: "error", code, task, message });
  const seen = new Set<string>();
  const verifiedBefore = new Set<string>();
  const allIds = new Set(tasks.map((t) => t.id));
  const allowed = ctx.modelsAllowed.map(normalizeModel);

  for (const t of tasks) {
    if (seen.has(t.id)) err("duplicate_task", t.id, `task id ${t.id} appears twice`);
    if (t.verify.trim() === "") err("empty_verify", t.id, `${t.id} has no verify command`);
    for (const d of t.dependsOn) {
      const premise = ctx.premises.get(d);
      if (premise) {
        if (premise.status === "proposed") err("unapproved_premise", t.id, unapproved(t.id, d));
        if (premise.status === "superseded") err("superseded_dependency", t.id, `${t.id} depends on ${d}, ${premise.supersededBy ? `superseded by ${premise.supersededBy}` : "dropped from the brainstorm record"}`);
        if (premise.kind === "hypothesis" && premise.status === "open" && !verifiedBefore.has(d)) err("unverified_hypothesis", t.id, `${t.id} depends on open hypothesis ${d}; put a task that verifies ${d} before it`);
      } else if (allIds.has(d)) {
        if (!seen.has(d)) err("forward_dependency", t.id, `${t.id} depends on ${d}, which runs later`);
      } else {
        err("unknown_dependency", t.id, `${t.id} depends on unknown id ${d}`);
      }
    }
    for (const v of t.verifies) {
      const premise = ctx.premises.get(v);
      if (premise?.kind !== "hypothesis") err("verifies_unknown", t.id, `${t.id} verifies ${v}, which is not a hypothesis`);
      else {
        if (premise.status === "proposed") err("unapproved_premise", t.id, unapproved(t.id, v));
        verifiedBefore.add(v);
      }
    }
    if (t.model && allowed.length > 0 && !allowed.includes(normalizeModel(t.model))) err("model_not_allowed", t.id, `${t.id} uses model ${t.model}, not in models.allowed (${allowed.join(", ")})`);
    if (ctx.repos && t.repo && t.repo !== ctx.repos.home && !ctx.repos.allowed.includes(t.repo)) err("repo_not_in_spec", t.id, `${t.id} works in ${t.repo}, which the latest approved spec does not list under repos; add it there (slp_spec repos) and have the spec approved first (rev 5.21)`);
    for (const c of t.touchSet.filter(isContract)) {
      const holder = ctx.heldBy?.get(c);
      if (holder && !(t.waitsOn ?? []).includes(holder)) err("contract_held", t.id, `${t.id} touches ${c}, held by feature ${holder}; add waitsOn: ["${holder}"] or leave the contract to ${holder}`);
    }
    for (const other of ctx.others) {
      const hits = t.touchSet.filter((a) => other.touchSet.some((b) => touchOverlaps(a, b)));
      if (hits.length) issues.push({ severity: "warning", code: "touch_set_overlap", task: t.id, message: `${t.id} touches ${hits.join(", ")}, also in feature ${other.slug}` });
    }
    seen.add(t.id);
  }
  // A waits on B while B (directly or through others) waits on A: neither can ship and release its contract (review Codex 2026-10-22).
  if (ctx.feature && ctx.waits) {
    const reaches = (from: string, seen = new Set<string>()): boolean => {
      if (from === ctx.feature) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return (ctx.waits!.get(from) ?? []).some((next) => reaches(next, seen));
    };
    for (const t of tasks) for (const w of t.waitsOn ?? []) if (reaches(w)) err("contract_cycle", t.id, `${t.id} waits on ${w}, which already waits on ${ctx.feature}; neither can finish. Ask the human which feature goes first.`);
  }
  // Rev 5.18 (spec §6.3): a warning, never a refusal; the threshold is the report's inference, to tune with data (spec §13).
  // Only tasks not yet accepted count, so a fix round after QA does not warn again (review 2 F4).
  const est = ctx.sizeEstimate;
  const open = est ? tasks.filter((t) => !est.accepted?.has(t.id)).length : 0;
  if (est && open > 1.5 * est.tasks) {
    issues.push({ severity: "warning", code: "size_over_estimate", message: `the plan has ${open} tasks not yet accepted, more than 1.5 × the ${est.tasks} the chosen option ${est.option} estimated. Which task moves the outcome?` });
  }
  // Rev 5.25: a warning, never a refusal. A task that shows something a person sees runs as early as its dependencies allow,
  // so the human sees a real screen long before the last task. Tasks already accepted do not count.
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const needs = (t: PlanTask, seen = new Set<string>()): Set<string> => {
    for (const d of t.dependsOn) {
      // A task it depends on, or the tasks that verify a hypothesis it depends on.
      const ids = byId.has(d) ? [d] : tasks.filter((x) => x.verifies.includes(d)).map((x) => x.id);
      for (const id of ids) if (!seen.has(id)) { seen.add(id); needs(byId.get(id)!, seen); }
    }
    return seen;
  };
  const late = tasks.flatMap((t, i) => {
    if (!t.visible || ctx.accepted?.has(t.id)) return [];
    const need = needs(t);
    // What an earlier visible task needs runs before it anyway (final review I2): with two visible tasks on separate prerequisites, one order is clean.
    for (const v of tasks.slice(0, i)) if (v.visible) for (const id of needs(v)) need.add(id);
    const before = tasks.slice(0, i).filter((x) => !x.visible && !need.has(x.id) && !ctx.accepted?.has(x.id)).map((x) => x.id);
    return before.length ? [`${t.id} could run before ${before.join(", ")}`] : [];
  });
  if (late.length) issues.push({ severity: "warning", code: "visible_late", message: `${late.join("; ")}: a task that shows something a person sees comes as early as its dependencies allow. Move it up, or say in the plan why it stays.` });
  // Rev 5.26 (spec §6.3): every gap the survey left has a status before the plan runs. A gap without one is this revision's only refusal
  // (huskit scheduling-1b4 T3: "Did not read HoursDaySheet internals", then six failed reviews in that area).
  if (ctx.gaps) {
    const by = new Map(ctx.gaps.statuses.map((s) => [s.gap, s]));
    const missing = ctx.gaps.open.filter((g) => !by.has(g.id));
    if (missing.length) {
      issues.push({ severity: "error", code: "gap_without_status", message: `survey v${ctx.gaps.survey} left ${missing.length === 1 ? "a gap" : `${missing.length} gaps`} this plan gives no status: ${missing.map((g) => `${g.id} "${g.text}"`).join("; ")}. Pass each in slp_plan gaps as {gap, status, note}: "closed" (note: what you read or ran, and the result), "carried" (hypothesis: the H# a task of this plan verifies), or "accepted" (note: why it cannot change the size or the design)` });
    }
    // A warning, never a refusal: whether a status is good enough is the Supervisor's call.
    for (const g of ctx.gaps.open) {
      const s = by.get(g.id);
      if (s?.status !== "carried") continue;
      const h = s.hypothesis ? ctx.premises.get(s.hypothesis) : undefined;
      if (h?.kind === "hypothesis" && (h.status === "confirmed" || tasks.some((t) => t.verifies.includes(h.id)))) continue;
      const why = !s.hypothesis ? "names no hypothesis" : h?.kind !== "hypothesis" ? `${s.hypothesis} is not a hypothesis of this feature` : `no task of this plan verifies ${s.hypothesis}`;
      issues.push({ severity: "warning", code: "gap_carried_unverified", message: `${g.id} is carried but ${why}: a carried gap names an H# that a task of the plan verifies` });
    }
  }
  return issues;
}
