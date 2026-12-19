import type { GapStatus, SurveyGap, SurveyOptionSummary } from "../survey";
import { UI_KINDS, type UiKind } from "../survey";
import type { DesignDirection, DesignRound } from "../design";
import type { SlpEvent } from "./events";

/** `outcome`: what the human or the next task can do once the task is done (descriptive; not part of taskDef). `visible`: the task produces something a person sees (rev 5.25; descriptive, not part of taskDef). */
/** `mechanism` (rev 5.26): how the part that is easy to get subtly wrong works: the repo's pattern it reuses, with the file, or the design in a few lines (descriptive; not part of taskDef). */
export interface PlanTask { id: string; title: string; outcome?: string; mechanism?: string; visible?: boolean; dependsOn: string[]; verifies: string[]; touchSet: string[]; verify: string; model?: string; waitsOn?: string[]; repo?: string }
export interface WatchResult { tick: number; ts: string; verdicts: Array<{ agent: string; verdict: string; note?: string }> }
export type PremiseStatus = "active" | "open" | "confirmed" | "superseded" | "proposed";
export interface PremiseState { id: string; kind: "decision" | "hypothesis"; title: string; status: PremiseStatus; supersededBy: string | null; supersededAtSeq: number | null; seq: number; byRole: string; source?: "human" | "supervisor" | "lead"; fromBrief?: boolean }
export type TaskStatus = "pending" | "assigned" | "reported" | "accepted" | "parked" | "stale" | "dropped";
export interface TaskState extends PlanTask {
  status: TaskStatus; closure: string[]; agentId: string | null; worktree: string | null; branch: string | null; base: string | null;
  attempt: number; lastCommit: string | null; evidenceOk: boolean; reviewOk: boolean; reopened: boolean; acceptedAtSeq: number | null;
  /** Reviewers whose checked review of `lastCommit` still fails and no ruling dismissed (rev 5.14, H-3). */
  reviewFails: Array<{ agentId: string; blocking: number }>;
  /** Status of the latest report; a new assign makes the task "assigned", and the next report overwrites this. */
  reportStatus?: "done" | "done_with_concerns" | "blocked";
  /** Rev 5.27: the SLP_SLOT this task holds from spawn until accepted, released or dropped (null before rev 5.27). */
  slot: number | null;
  /** Rev 5.27: in the merge queue (merge_queued, no merge_check, release or assign since). */
  queued: boolean;
  /** Rev 5.27: the latest commit of this task that merged the feature branch in (plugin merge, or the Peer's conflict resolution). */
  mergeCommit: string | null;
  /** Rev 5.27: the last merge check failed (conflict or red); the next accept checks again even if the task is not behind. */
  mergePending: boolean;
}
export interface ChallengeState { id: string; target: string; level: "plan" | "spec"; byRole: string; byAgent: string | null; open: boolean; seq: number; ts: string; outcome: "accepted" | "rejected" | null }
export interface DocState { version: number; sha256: string; path: string; seq: number; ts: string; approved: boolean; verify?: string[]; setup?: string; examples?: string[]; request?: string; goal?: string; repos?: SpecRepo[] }
/** Rev 5.21 (spec §6.9): an extra repo of a spec version, with its full-suite verify and its setup. */
export interface SpecRepo { repo: string; verify: string[]; setup?: string }
/** Rev 5.21 (spec §6.9): an extra repo that joined the feature, and the Lead's worktree on feat/<slug> in it. */
export interface RepoJoin { repo: string; path: string; worktree: string; branch: string; baseBranch: string; local: boolean; warning: string | null; seq: number }
/** A survey version as its event records it (spec §5.2 rev 5.18). */
export interface SurveyState { version: number; sha256: string; path: string; seq: number; options: SurveyOptionSummary[]; recommend: { option: string; reason: string } | null; onlyOption?: string;
  /** Rev 5.25: what a person sees of the change; null for a survey recorded before rev 5.25. */
  ui: UiKind | null;
  /** Rev 5.26: the gaps numbered G1, G2…; null when the survey event carries none (recorded before rev 5.26, or sent without concerns), so a plan is asked for no status. */
  gaps: SurveyGap[] | null }
export interface FeatureState {
  slug: string; brief: DocState | null; spec: DocState | null; plan: DocState | null;
  /** The latest survey: the survey event with the highest version (spec §5.3 rev 5.18). */
  survey: SurveyState | null;
  /** Every survey version, so the option chosen from an older one is still found (spec §5.3 rev 5.18). */
  surveys: Map<number, SurveyState>;
  /** Why the survey was skipped (latest brief with survey_skipped); null once any survey exists (spec §5.3 rev 5.18). */
  surveySkipped: string | null;
  /** The option the human chose: chosen of the latest brief that has it (spec §5.3 rev 5.18). */
  chosen: { survey: number; option: string } | null;
  /** Rev 5.26 (spec §6.3): the gap statuses of the latest plan and the survey version they answer; null when that plan carries none. */
  planGaps: { survey: number; statuses: GapStatus[] } | null;
  premises: Map<string, PremiseState>; tasks: Map<string, TaskState>; challenges: Map<string, ChallengeState>;
  halted: boolean; waitingOnHuman: string[]; lastWatch: WatchResult | null;
  /** The full-suite commands of the latest approved spec (spec §5.3 rev 5.11). */
  approvedVerify: string[] | null;
  /** E# ids of the latest approved spec (spec §6.2 rev 5.17). */
  approvedExamples: string[] | null;
  /** The dependency setup command of the latest approved spec, or null (spec §6.2 rev 5.13). */
  approvedSetup: string | null;
  /** The base branch the feature's first Lead started from (spec §7.4 rev 5.11). */
  baseBranch: string | null;
  /** Why that base may be stale: the fetch failed when the first Lead started (rev 5.14, gate E6). */
  baseWarning: string | null;
  /** The latest ship package's commit was pushed but the feature is not shipped yet: the PR step failed (rev 5.14, H-4). */
  pushedNotShipped: { commit: string; remote: string; branch: string; ts: string } | null;
  /** How the feature's first Lead was started (spec §5.2 rev 5.18); an assign without kickoff reads "consult"; null before any Lead. */
  leadKickoff: "survey" | "consult" | null;
  /** Rev 5.21 (spec §6.9): the extra repos that joined, by name, in join order; empty for a one-repo feature. */
  repos: Map<string, RepoJoin>;
  /** Rev 5.21: verify and setup of each extra repo, from the latest approved spec that listed it. */
  repoVerify: Map<string, { verify: string[]; setup: string | null }>;
  /** Rev 5.21: the extra repos the latest approved spec lists, in its order; null before any approved spec. */
  approvedRepos: string[] | null;
  /** Rev 5.24: the latest approved spec version, its file, and who approved it: the human, or the Supervisor for a version that only carries its amendments. Null before any approval. */
  approvedSpec: { version: number; by: "human" | "supervisor"; path: string } | null;
  /** Rev 5.25: every design round by its number; a design the human handed in is a round with handed: true. */
  designs: Map<number, DesignRound>;
  /** Rev 5.25: the latest design round, or null. */
  design: DesignRound | null;
  /** Rev 5.25: the direction the human chose: design of the latest brief that has it. */
  designChosen: { round: number; direction: number } | null;
  /** Rev 5.25: why the human skipped the design step (latest brief with design_skipped), like surveySkipped; null when not skipped. */
  designSkipped: string | null;
  /** Rev 5.36: the brief's track (latest brief that names one); "small" skips the survey and the final review, caps the plan at 3 tasks and the spec at limits.specBytes.small. */
  track: "small" | "normal";
}

const TASK_KINDS = new Set(["assign", "report", "commit", "evidence", "review", "release", "ops", "merge_queued", "merge_check"]);

/** What a task promises; accepted work goes stale when a later plan changes it, and evidence counts only for the definition it ran under. */
export const taskDef = (t: PlanTask) => ({ verify: t.verify, touchSet: [...t.touchSet].sort(), dependsOn: [...t.dependsOn].sort(), verifies: [...t.verifies].sort(), ...(t.repo ? { repo: t.repo } : {}) });
/** Rev 5.35 (Part 2): evidence that ran under a smaller touch set still counts once a ruling widened it; any other change of the definition voids it. */
export function defCovers(ran: ReturnType<typeof taskDef>, now: ReturnType<typeof taskDef>): boolean {
  const { touchSet: a, ...restA } = ran; const { touchSet: b, ...restB } = now;
  return JSON.stringify(restA) === JSON.stringify(restB) && (a ?? []).every((p) => b.includes(p));
}

/**
 * Green evidence: exit 0, no timeout, the run left the commit's tracked files and HEAD as they were, and (with `def`) it ran under that
 * task definition, so a plan that changes the verify command makes old evidence red (review Codex 2026-10-22, rounds 1 and 2).
 */
export const evidencePassed = (d: Record<string, unknown>, def?: ReturnType<typeof taskDef>): boolean =>
  d.exitCode === 0 && d.timedOut !== true && !(Array.isArray(d.dirty) && d.dirty.length > 0) && (def === undefined || d.def === undefined || JSON.stringify(d.def) === JSON.stringify(def));
const str = (v: unknown): string | null => (v == null ? null : String(v));
/** The one command the full suite runs as: slp_ship_package runs it, and the ship gate checks the evidence ran it. */
export const fullSuiteCommand = (verify: readonly string[]): string => verify.join(" && ");

/** The chosen option in the survey version chosen names, not in the latest survey (spec §5.3 rev 5.18); null when none is chosen. */
export function chosenOption(st: FeatureState): SurveyOptionSummary | null {
  if (!st.chosen) return null;
  return st.surveys.get(st.chosen.survey)?.options.find((o) => o.id === st.chosen!.option) ?? null;
}

/**
 * The latest spec version waits for an approval, or null. supervisorMay (rev 5.24): an earlier version was approved, so the Supervisor
 * approves this one itself when it only carries its amendments, and the human is not asked at once.
 */
export function specWait(st: FeatureState): { what: string; supervisorMay: boolean } | null {
  if (!st.spec || st.spec.approved) return null;
  const supervisorMay = st.approvedSpec !== null;
  return { what: `approve spec v${st.spec.version}${supervisorMay ? " (the Supervisor approves it instead when it only carries its amendments)" : ""}`, supervisorMay };
}

/** Why slp_plan, slp_spawn and slp_accept wait on the spec, or null when its latest version is approved (rev 5.24 names who approves it). */
export function specBlocker(st: FeatureState): string | null {
  if (!st.spec) return "the spec is not approved yet: there is no spec";
  if (st.spec.approved) return null;
  return `the spec is not approved yet: v${st.spec.version} waits for ${st.approvedSpec ? "the Supervisor (slp_approve_spec, when it only carries its amendments) or for the human" : "the human"}`;
}

/** A survey is still expected: flag on, none recorded, not skipped, no spec yet (spec §5.3, §6.1, §7.2). */
export function surveyPending(st: FeatureState, on: boolean): boolean {
  return on && !st.survey && st.surveySkipped === null && !st.spec;
}

/** The survey a spec and a plan answer to: the version of the chosen option, else the latest (rev 5.26, spec §5.3); null when the feature has none. */
export function planSurvey(st: FeatureState): SurveyState | null {
  return (st.chosen ? st.surveys.get(st.chosen.survey) : st.survey) ?? null;
}

/** Rev 5.25: the ui of the survey the human chose from, else of the latest survey; null when no survey states it (recorded before rev 5.25, or skipped). */
export function uiOf(st: FeatureState): UiKind | null {
  return planSurvey(st)?.ui ?? null;
}

/** Rev 5.25: the direction the human chose, with its round's folder; null when none is chosen or its round is not in the log. */
export function chosenDirection(st: FeatureState): (DesignDirection & { round: number; handed: boolean; dir: string }) | null {
  if (!st.designChosen) return null;
  const r = st.designs.get(st.designChosen.round);
  const d = r?.directions.find((x) => x.n === st.designChosen!.direction);
  return r && d ? { ...d, round: r.round, handed: r.handed, dir: r.dir } : null;
}

export function deriveFeature(slug: string, events: readonly SlpEvent[]): FeatureState {
  const st: FeatureState = { slug, brief: null, spec: null, plan: null, survey: null, surveys: new Map(), surveySkipped: null, track: "normal", chosen: null, planGaps: null, premises: new Map(), tasks: new Map(), challenges: new Map(), halted: false, waitingOnHuman: [], lastWatch: null, approvedVerify: null, approvedExamples: null, approvedSetup: null, baseBranch: null, baseWarning: null, pushedNotShipped: null, leadKickoff: null, repos: new Map(), repoVerify: new Map(), approvedRepos: null, approvedSpec: null, designs: new Map(), design: null, designChosen: null, designSkipped: null };
  let planTasks: PlanTask[] = [];
  const touchAdds = new Map<string, string[]>(); // rev 5.35 (Part 2): task → paths added by rulings since the latest plan event
  const specPremises = new Map<string, string[]>(); // spec sha256 → Lead premises that version relies on
  const dropped = new Set<string>();
  /** The latest spec version is approved: by the human's quoted word, or by the Supervisor's spec_approved (rev 5.24). */
  const approveSpec = (sha: string, by: "human" | "supervisor") => {
    if (!st.spec || st.spec.sha256 !== sha) return;
    st.spec.approved = true;
    st.approvedSpec = { version: st.spec.version, by, path: st.spec.path };
    st.approvedVerify = st.spec.verify ?? null;
    st.approvedSetup = st.spec.setup ?? null;
    st.approvedExamples = st.spec.examples ?? null;
    st.approvedRepos = (st.spec.repos ?? []).map((r) => r.repo);
    for (const r of st.spec.repos ?? []) st.repoVerify.set(r.repo, { verify: r.verify, setup: r.setup ?? null });
    // Only the premises this spec version lists; a premise proposed with an abandoned version stays proposed (review Codex 2026-10-22).
    const listed = specPremises.get(sha) ?? [];
    for (const p of st.premises.values()) if (p.status === "proposed" && listed.includes(p.id)) p.status = p.kind === "hypothesis" ? "open" : "active";
  };

  for (const e of events) {
    switch (e.kind) {
      case "brief": case "spec": case "plan":
        st[e.kind] = { version: Number(e.data.version), sha256: String(e.data.sha256), path: String(e.data.path), seq: e.seq, ts: e.ts, approved: false, ...(e.kind === "spec" && Array.isArray(e.data.verify) ? { verify: e.data.verify as string[] } : {}), ...(e.kind === "spec" && typeof e.data.setup === "string" ? { setup: e.data.setup } : {}), ...(e.kind === "spec" && Array.isArray(e.data.examples) ? { examples: e.data.examples as string[] } : {}), ...(e.kind === "spec" && Array.isArray(e.data.repos) ? { repos: e.data.repos as SpecRepo[] } : {}) };
        if (e.kind === "plan") {
          planTasks = (e.data.tasks as PlanTask[] | undefined) ?? [];
          touchAdds.clear();
          const g = e.data.gaps as { survey?: unknown; statuses?: unknown } | undefined;
          st.planGaps = g && Array.isArray(g.statuses) ? { survey: Number(g.survey), statuses: g.statuses as GapStatus[] } : null;
        }
        if (e.kind === "spec") specPremises.set(String(e.data.sha256), (e.data.premises as string[] | undefined) ?? []);
        // Rev 5.10: a brief lists every premise the record still holds; a pending one it created that a newer brief leaves out is dropped (spec §5.3).
        if (e.kind === "brief" && Array.isArray(e.data.premises)) {
          const listed = e.data.premises as string[];
          for (const p of st.premises.values()) if (p.status === "proposed" && p.fromBrief && !listed.includes(p.id)) Object.assign(p, { status: "superseded", supersededAtSeq: e.seq });
        }
        if (e.kind === "brief") {
          if (typeof e.data.request === "string") st.brief!.request = e.data.request;
          if (typeof e.data.goal === "string") st.brief!.goal = e.data.goal;
          if (typeof e.data.survey_skipped === "string") st.surveySkipped = e.data.survey_skipped;
          const c = e.data.chosen as { survey?: unknown; option?: unknown } | undefined;
          if (c && typeof c.option === "string") st.chosen = { survey: Number(c.survey), option: c.option };
          const pick = e.data.design as { round?: unknown; direction?: unknown } | undefined;
          if (pick && Number.isInteger(pick.round) && Number.isInteger(pick.direction)) st.designChosen = { round: Number(pick.round), direction: Number(pick.direction) };
          if (typeof e.data.design_skipped === "string") st.designSkipped = e.data.design_skipped;
          if (e.data.track === "small" || e.data.track === "normal") st.track = e.data.track;
        }
        break;
      case "design": {
        const r: DesignRound = { round: Number(e.data.round), dir: String(e.data.dir), handed: e.data.handed === true, directions: (e.data.directions as DesignDirection[] | undefined) ?? [], seq: e.seq };
        st.designs.set(r.round, r);
        if (!st.design || r.round > st.design.round) st.design = r;
        break;
      }
      case "survey": {
        const s: SurveyState = { version: Number(e.data.version), sha256: String(e.data.sha256), path: String(e.data.path), seq: e.seq, options: (e.data.options as SurveyOptionSummary[] | undefined) ?? [], recommend: (e.data.recommend as SurveyState["recommend"] | undefined) ?? null, ui: (UI_KINDS as readonly unknown[]).includes(e.data.ui) ? (e.data.ui as UiKind) : null, ...(typeof e.data.onlyOption === "string" ? { onlyOption: e.data.onlyOption } : {}), gaps: Array.isArray(e.data.gaps) ? (e.data.gaps as SurveyGap[]) : null };
        st.surveys.set(s.version, s);
        if (!st.survey || s.version > st.survey.version) st.survey = s;
        break;
      }
      case "premise": {
        const kind = e.data.kind === "hypothesis" ? "hypothesis" : "decision";
        // Every premise waits for an approved spec that lists it (spec §5.2). With no brief gate this is the human's only look at a premise (review Codex 2026-10-23).
        const source = e.data.source === "human" || e.data.source === "supervisor" || e.data.source === "lead" ? e.data.source : undefined;
        // Before rev 5.10 brief premises carried no origin: a Supervisor premise without a spec came from a brief.
        const fromBrief = e.data.origin === "brief" || (e.data.origin === undefined && e.by_role === "supervisor" && e.data.spec === undefined);
        st.premises.set(e.id!, { id: e.id!, kind, title: String(e.data.title ?? ""), status: "proposed", supersededBy: null, supersededAtSeq: null, seq: e.seq, byRole: e.by_role, source, fromBrief });
        break;
      }
      case "human_decision":
        if (e.data.decides === "approve_spec") approveSpec(String(e.data.target), "human");
        if (e.data.decides === "change_goal") st.halted = true;
        break;
      case "spec_approved":
        approveSpec(String(e.data.sha256), "supervisor");
        break;
      case "plan_approved":
        if (st.plan && st.plan.sha256 === e.data.sha256) st.plan.approved = true;
        break;
      case "supersede": {
        const old = e.supersedes ? st.premises.get(e.supersedes) : undefined;
        if (old) Object.assign(old, { status: "superseded", supersededBy: e.refs[0] ?? null, supersededAtSeq: e.seq });
        // The replacement is in force at once: the human chose it with a quote (slp_human_decision), or the Supervisor accepted it as an amendment (slp_resolve, rev 5.24).
        const repl = st.premises.get(e.refs[0] ?? "");
        if (repl?.status === "proposed") repl.status = repl.kind === "hypothesis" ? "open" : "active";
        break;
      }
      case "confirms": {
        const h = st.premises.get(e.refs[0] ?? "");
        if (h?.kind === "hypothesis" && h.status === "open") h.status = "confirmed";
        break;
      }
      case "challenge":
        st.challenges.set(e.id!, { id: e.id!, target: String(e.data.target), level: e.data.level === "spec" ? "spec" : "plan", byRole: e.by_role, byAgent: e.by_agent, open: true, seq: e.seq, ts: e.ts, outcome: null });
        break;
      case "challenge_resolved": {
        const c = st.challenges.get(e.refs[0] ?? "");
        if (c) { c.open = false; c.outcome = e.data.outcome === "accepted" ? "accepted" : "rejected"; }
        break;
      }
      case "ruling":
        for (const t of (e.data.drop as string[] | undefined) ?? []) dropped.add(t);
        for (const t of (e.data.touch as Array<{ task: string; add: string[] }> | undefined) ?? []) touchAdds.set(t.task, [...new Set([...(touchAdds.get(t.task) ?? []), ...t.add])]);
        break;
      case "watch_result":
        st.lastWatch = { tick: Number(e.data.tick), ts: e.ts, verdicts: (e.data.verdicts as WatchResult["verdicts"] | undefined) ?? [] };
        break;
      case "repo_join": {
        const name = String(e.data.repo);
        if (!st.repos.has(name)) st.repos.set(name, { repo: name, path: String(e.data.path), worktree: String(e.data.worktree), branch: String(e.data.branch), baseBranch: String(e.data.baseBranch), local: e.data.local === true, warning: typeof e.data.warning === "string" ? e.data.warning : null, seq: e.seq });
        break;
      }
      case "assign":
        // The feature's base branch, recorded by its first Lead (rev 5.11); a later Lead keeps it.
        if (e.data.role === "lead" && typeof e.data.baseBranch === "string" && st.baseBranch === null) {
          st.baseBranch = e.data.baseBranch;
          st.baseWarning = typeof e.data.baseWarning === "string" ? e.data.baseWarning : null;
        }
        if (e.data.role === "lead" && st.leadKickoff === null) st.leadKickoff = e.data.kickoff === "survey" ? "survey" : "consult";
        break;
    }
  }

  if (st.track === "small" && !st.survey && st.surveySkipped === null) st.surveySkipped = "small track"; // rev 5.36
  if (st.survey) st.surveySkipped = null; // skipped only while no survey exists (spec §5.3)
  // Rev 5.35 (Part 2): a ruling's touch paths belong to the plan version it was recorded on; the next plan event clears them.
  planTasks = planTasks.map((pt) => touchAdds.has(pt.id) ? { ...pt, touchSet: [...new Set([...pt.touchSet, ...touchAdds.get(pt.id)!])] } : pt);
  const byId = new Map(planTasks.map((t) => [t.id, t]));
  const closureOf = (id: string, seen = new Set<string>()): string[] => {
    const t = byId.get(id);
    if (!t || seen.has(id)) return [];
    seen.add(id);
    const out = new Set<string>();
    for (const d of t.dependsOn) { out.add(d); for (const x of closureOf(d, seen)) out.add(x); }
    return [...out];
  };
  const openSpecTargets = new Set([...st.challenges.values()].filter((c) => c.open && c.level === "spec").map((c) => c.target));

  for (const pt of planTasks) {
    const ts: TaskState = { ...pt, status: "pending", closure: closureOf(pt.id), agentId: null, worktree: null, branch: null, base: null, attempt: 0, lastCommit: null, evidenceOk: false, reviewOk: false, reviewFails: [], reopened: false, acceptedAtSeq: null, slot: null, queued: false, mergeCommit: null, mergePending: false };
    let wasAccepted = false;
    let acceptedDef: string | null = null;
    const reviews = new Map<string, { commit: string; ok: boolean; blocking: number }>(); // by reviewer; counted only after the turn-end check
    // Rev 5.14 (H-3): each reviewer's latest checked review of the current commit counts, not only the last one to arrive.
    const checked = new Map<string, { ok: boolean; blocking: number; seq: number }>();
    let dismissedAt = 0; // a ruling dismisses the failing reviews checked before it
    const settle = () => {
      ts.reviewFails = [...checked].filter(([, c]) => !c.ok && c.seq > dismissedAt).map(([agentId, c]) => ({ agentId, blocking: c.blocking }));
      ts.reviewOk = checked.size > 0 && ts.reviewFails.length === 0;
    };
    for (const e of events) {
      if (e.kind === "ruling" && ts.lastCommit && ((e.data.dismiss_review as string[] | undefined) ?? []).includes(pt.id)) { dismissedAt = e.seq; if (checked.size) settle(); continue; }
      if (!TASK_KINDS.has(e.kind) || e.data.task !== pt.id) continue;
      if (e.kind === "assign") {
        if (e.data.takeover === true) { ts.agentId = str(e.data.agentId); if (typeof e.data.slot === "number") ts.slot = e.data.slot; continue; } // a new Peer owns it; the delivery (commit, evidence, review) stays
        if (wasAccepted) ts.reopened = true;
        Object.assign(ts, { status: "assigned", agentId: str(e.data.agentId), worktree: str(e.data.worktree), branch: str(e.data.branch), base: str(e.data.base), attempt: Number(e.data.attempt ?? ts.attempt + 1), lastCommit: null, evidenceOk: false, reviewOk: false, reviewFails: [], acceptedAtSeq: null, slot: typeof e.data.slot === "number" ? e.data.slot : null, queued: false, mergeCommit: null, mergePending: false });
        checked.clear(); dismissedAt = 0;
      } else if (e.kind === "report") {
        if (ts.status === "assigned" || ts.status === "reported") { ts.status = "reported"; ts.reportStatus = e.data.status as TaskState["reportStatus"]; }
      } else if (e.kind === "commit") {
        if (e.data.scope !== "challenge") { ts.lastCommit = str(e.data.hash); ts.evidenceOk = false; ts.reviewOk = false; ts.reviewFails = []; reviews.clear(); checked.clear(); dismissedAt = 0;
          if (e.data.scope === "merge" || e.data.merge === true) ts.mergeCommit = str(e.data.hash);
        }
      } else if (e.kind === "evidence") {
        // Latest evidence for this commit under this definition, the same rule as evidenceOkFor: evidence from another definition is skipped, not counted as red.
        if (e.data.scope === "task" && e.data.commit === ts.lastCommit && (e.data.def === undefined || defCovers(e.data.def as ReturnType<typeof taskDef>, taskDef(pt)))) ts.evidenceOk = evidencePassed(e.data);
      } else if (e.kind === "review") {
        if (e.data.commit === ts.lastCommit) { reviews.set(String(e.by_agent), { commit: String(e.data.commit), ok: e.data.verdict === "pass" && Number(e.data.blocking ?? 1) === 0, blocking: Number(e.data.blocking ?? 0) }); ts.reviewOk = false; }
      } else if (e.kind === "ops") {
        if (e.data.type === "review_checked" && e.data.commit === ts.lastCommit) {
          const r = reviews.get(String(e.data.agentId));
          if (r?.commit === ts.lastCommit) checked.set(String(e.data.agentId), { ok: r.ok, blocking: r.blocking, seq: e.seq });
          settle();
        }
        if (e.data.type === "review_invalidated" && e.data.commit === ts.lastCommit) ts.reviewOk = false;
      } else if (e.kind === "merge_queued") {
        ts.queued = true;
      } else if (e.kind === "merge_check") {
        ts.queued = false;
        if (e.data.outcome === "conflict" || e.data.outcome === "red") { ts.mergePending = true; if (ts.status === "reported") ts.status = "assigned"; }
        else if (e.data.outcome === "green") ts.mergePending = false;
      } else if (e.kind === "release") {
        ts.queued = false;
        if (e.data.outcome === "accepted") { ts.status = "accepted"; ts.acceptedAtSeq = e.seq; wasAccepted = true; acceptedDef = e.data.def ? JSON.stringify(e.data.def) : null; }
        else { ts.status = "pending"; ts.agentId = null; }
      }
    }
    const supersededAfterAccept = ts.closure.some((d) => {
      const p = st.premises.get(d);
      return p?.status === "superseded" && (p.supersededAtSeq ?? 0) > (ts.acceptedAtSeq ?? 0);
    });
    const changedSinceAccept = acceptedDef !== null && acceptedDef !== JSON.stringify(taskDef(pt));
    if (dropped.has(pt.id)) ts.status = "dropped";
    else if (ts.status === "accepted" && (supersededAfterAccept || changedSinceAccept)) ts.status = "stale";
    else if (ts.status !== "accepted" && (openSpecTargets.has(pt.id) || ts.closure.some((d) => openSpecTargets.has(d)) || ts.touchSet.some((e) => openSpecTargets.has(e)))) ts.status = "parked";
    st.tasks.set(pt.id, ts);
  }
  // Accepted work built on a task that went stale, or was accepted again later, is stale too (spec §6.5). Plan order puts dependencies first.
  for (const ts of st.tasks.values()) {
    if (ts.status !== "accepted") continue;
    const moved = ts.dependsOn.some((d) => { const dep = st.tasks.get(d); return dep !== undefined && (dep.status === "stale" || (dep.status === "accepted" && (dep.acceptedAtSeq ?? 0) > (ts.acceptedAtSeq ?? 0))); });
    if (moved) ts.status = "stale";
  }

  // Rev 5.24: a version after an approved one may be the Supervisor's to approve; the line says so, because the human reads the digest too.
  if (st.spec && !st.spec.approved) st.waitingOnHuman.push(specWait(st)!.what);
  for (const c of st.challenges.values()) if (c.open && c.byRole === "supervisor") st.waitingOnHuman.push(`decide ${c.id} on ${c.target}`);
  const lastPkg = [...events].reverse().find((e) => e.kind === "ship_package");
  if (lastPkg && !events.some((e) => e.kind === "shipped" && e.seq > lastPkg.seq)) {
    // Pushed already: the human approved; what is missing is the PR, not their word (rev 5.14, H-4).
    const pushed = [...events].reverse().find((e) => e.kind === "pushed" && e.seq > lastPkg.seq);
    // Several repos (rev 5.21): "pushed, no PR yet" holds only once every repo that is to be pushed has been; after a partial push the retry still pushes.
    const extras = Array.isArray(lastPkg.data.repos) ? (lastPkg.data.repos as Array<{ repo: string; changed?: boolean; push?: boolean }>) : null;
    const pushedRepos = new Set(events.filter((e) => e.kind === "pushed" && e.seq > lastPkg.seq).map((e) => String(e.data.repo ?? "")));
    const homePending = (lastPkg.data.plan as { push?: boolean } | undefined)?.push === true && ![...pushedRepos].some((r) => !extras?.some((x) => x.repo === r));
    const partial = extras !== null && (homePending || extras.some((x) => x.changed && x.push && !pushedRepos.has(x.repo)));
    if (pushed && !partial) st.pushedNotShipped = { commit: String(pushed.data.commit), remote: String(pushed.data.remote), branch: String(pushed.data.branch), ts: pushed.ts };
    // A partial push already went out on the human's approval: the retry needs no new word from them.
    else if (!pushed) st.waitingOnHuman.push(`approve ship ${String(lastPkg.data.commit).slice(0, 7)}`);
  }
  return st;
}

export function acceptanceBlockers(st: FeatureState, events: readonly SlpEvent[], head: string): string[] {
  const out: string[] = [];
  if (st.halted) out.push("the feature is halted (the human changed the goal)");
  // The tasks come from the latest plan; an unapproved one must not drop tasks from this gate (review Codex 2026-10-22, round 6).
  for (const [name, doc] of [["spec", st.spec], ["plan", st.plan]] as const) if (!doc || !doc.approved) out.push(doc ? `${name} v${doc.version} is not approved` : `no ${name}`);
  for (const t of st.tasks.values()) if (t.status !== "accepted" && t.status !== "dropped") out.push(`${t.id} is ${t.status}`);
  for (const c of st.challenges.values()) if (c.open) out.push(`${c.id} is open`);
  const ev = [...events].reverse().find((e) => e.kind === "evidence" && e.data.scope === "feature" && e.data.commit === head);
  if (!ev || !evidencePassed(ev.data)) out.push(`no green full-suite evidence on ${head.slice(0, 7)}`);
  // It must be the latest approved spec's verify (spec §5.3): a spec approved after the ship package can change it (final review M5).
  else if (st.approvedVerify?.length && ev.data.command !== fullSuiteCommand(st.approvedVerify)) out.push(`the full suite on ${head.slice(0, 7)} ran \`${String(ev.data.command)}\`, not the latest approved spec's verify \`${fullSuiteCommand(st.approvedVerify)}\`; build a new ship package`);
  return out;
}
