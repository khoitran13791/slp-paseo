import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { appendAs, claimContracts, heldByOthers, humanMessagesFor, leadAddress, notify, refreshDigest, releaseContracts, repoOf, requireFeature, routeFrom, supervisorAddress, syncHumanMessages, waitsOfOthers, type Ctx } from "../context";
import { FINAL, finalReviewOn } from "../finalReview";
import { DesignInput, designCheck, designFlags, designProblem, renderDesign, storeDesign, type DesignDirection, type DesignRound } from "../design";
import { changedFiles, headOf } from "../git";
import type { Identity } from "../identity";
import type { ToolDef } from "../mcp/server";
import { checkPlan, contractsOf, isContract } from "../planCheck";
import { applySections, mergeTasks, planMarkdownOf } from "../planPatch";
import { schedule, scheduleText, sharedPaths, taskAncestors } from "../parallel";
import { findHumanQuote, messageUsed, versionsIn } from "../quote";
import { concernsNote, gapStatusLines, gapSummaries, GapStatus, mergeGapStatuses, optionSummaries, renderSurvey, SurveyInput, surveyProblem, uiNote } from "../survey";
import { exampleIds, sectionOf, subsectionOf } from "../specSections";
import { edgeAllowed, type Address } from "../router";
import type { Role } from "../roles";
import type { SlpEvent } from "../store/events";
import { chosenDirection, chosenOption, deriveFeature, planSurvey, specBlocker, surveyPending, taskDef, uiOf, type ChallengeState, type FeatureState, type PlanTask, type PremiseState, type SurveyState } from "../store/derive";
import { changedGates, LINE_A, supervisorAccepted } from "../decidedAlone";
import { defineTool, ToolError } from "./define";
import { checkRepo, headsOf, joinRepo } from "./repoWork";
import { qualify } from "../touch";
import { countedTaskReviews, outsideSpecState, type OutsideFinding, type SettleItem } from "../outsideSpec";

const haltedMessage = (feature: string): string => `feature ${feature} is halted: the human changed the goal; start a new feature`;
const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const Premise = z.object({ kind: z.enum(["decision", "hypothesis"]), title: z.string().min(1), verify_by: z.string().min(1).optional(), source: z.enum(["human", "self"]).optional() });
/** slp_brief premises carry the id the last slp_brief result gave them (spec §5.2 rev 5.10). */
const BriefPremise = Premise.extend({ id: z.string().optional() });
/** Only the Supervisor, who asks the human, can say the human chose a premise; a Lead's premise is its own (smoke G1 H2). */
const SpecPremise = Premise.omit({ source: true });
const normTitle = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The markdown with a fenced code block it leaves open closed, so a line appended after it is not inside the block (review 2 F6). */
function closeOpenFence(markdown: string): string {
  let open: string | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (open === null) { const m = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line); open = m ? (m[1] ?? m[2]!) : null; continue; } // a backtick run with a backtick after it is inline code, not a fence
    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
    if (close && close[0] === open[0] && close.length >= open.length) open = null;
  }
  return open === null ? markdown : `${markdown}\n${open}`;
}

/** Rev 5.18 (spec §7.2): an input check of slp_brief's chosen, like dismiss_review's in rev 5.14; not a gate. */
function chosenProblem(surveys: ReadonlyMap<number, SurveyState>, chosen: { survey: number; option: string }): string | null {
  const valid = [...surveys.values()].map((s) => `v${s.version} (${s.options.map((o) => o.id).join(", ")})`).join("; ") || "none yet";
  const s = surveys.get(chosen.survey);
  if (!s) return `chosen: there is no survey v${chosen.survey}; survey versions: ${valid}`;
  if (!s.options.some((o) => o.id === chosen.option)) return `chosen: ${chosen.option} is not an option of survey v${chosen.survey}; survey versions: ${valid}`;
  return null;
}

/**
 * The spec's "## Verify" section must show every full-suite command slp_spec records (spec §6.2 rev 5.11), each as a line of its own
 * (a leading "$ " is fine) or a whole `code` span, so the command the human approves is the one ship runs (final review I1).
 * Rev 5.21 (spec §6.9): with `sub`, inside that repo's "### <sub>" subsection.
 */
function verifySectionProblem(markdown: string, verify: readonly string[], what = "these verify commands are", sub?: string): string | null {
  const whole = sectionOf(markdown, "Verify");
  if (whole === null) return 'the spec needs a "## Verify" section: the command(s) that run the whole test suite, and the result of running them once before the spec (rev 5.11)';
  const section = sub === undefined ? whole : subsectionOf(whole, sub);
  if (section === null) return `the "## Verify" section needs a "### ${sub}" subsection with ${sub}'s command(s) and baseline (rev 5.21: one subsection per repo, the home repo included)`;
  const lines = section.split("\n").map((l) => l.trim().replace(/^\$\s+/, ""));
  const spans = [...section.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!.trim());
  const absent = verify.filter((c) => !lines.includes(c) && !spans.includes(c));
  return absent.length ? `${what} not in the "## Verify" section${sub === undefined ? "" : `'s "### ${sub}" subsection`}: ${absent.join("; ")} (write each as a line of its own or a \`code\` span)` : null;
}

/** A brief lists every premise the record holds: a resent one keeps its id, matched by id, else by kind and title (the Supervisor's labels can drift, smoke rerun F1). */
function matchBriefPremises(known: readonly PremiseState[], input: readonly z.infer<typeof BriefPremise>[]): { kept: string[]; fresh: z.infer<typeof Premise>[] } {
  const live = known.filter((p) => p.status !== "superseded");
  const same = (p: { kind: string; title: string }, q: { kind: string; title: string }) => p.kind === q.kind && normTitle(p.title) === normTitle(q.title);
  const kept: string[] = [];
  const fresh: z.infer<typeof Premise>[] = [];
  for (const q of input) {
    const hit = live.find((p) => p.id === q.id && same(p, q)) ?? live.find((p) => same(p, q));
    if (hit) { if (!kept.includes(hit.id)) kept.push(hit.id); continue; }
    if (fresh.some((f) => same(f, q))) continue; // the same new premise twice in one call
    fresh.push({ kind: q.kind, title: q.title, ...(q.verify_by ? { verify_by: q.verify_by } : {}), ...(q.source ? { source: q.source } : {}) });
  }
  return { kept, fresh };
}
const Task = z.object({ id: z.string().regex(/^T\d+[a-z]?$/), title: z.string().min(1), outcome: z.string().min(1).optional(), mechanism: z.string().min(1).optional(), visible: z.boolean().optional(), dependsOn: z.array(z.string()).default([]), verifies: z.array(z.string()).default([]), touchSet: z.array(z.string()).default([]), verify: z.string(), model: z.string().optional(), waitsOn: z.array(SLUG).default([]), repo: SLUG.optional() });

function addPremises(ctx: Ctx, who: Identity, feature: string, premises: z.infer<typeof Premise>[], spec?: string, origin?: "brief" | "amendment"): string[] {
  for (const p of premises) if (p.kind === "hypothesis" && !p.verify_by) throw new ToolError(`hypothesis "${p.title}" needs verify_by: a measurement that can fail`);
  // source: who chose it, stored with spec §5.2's values ("self" becomes the caller's role). The spec review shows the self-chosen ones apart (spec §6.1).
  return premises.map((p) => appendAs(ctx, who, feature, { kind: "premise", idPrefix: p.kind === "decision" ? "D" : "H", data: { ...p, source: p.source === "human" ? "human" : who.role === "lead" ? "lead" : "supervisor", spec, ...(origin ? { origin } : {}) } }).id!);
}

/** Running features' unfinished touch sets as seen from `project`: every project's features, entries qualified by repo (rev 5.21, spec §6.9). */
function otherFeatures(ctx: Ctx, project: string, feature: string) {
  return ctx.projects.names().flatMap((p) => ctx.stores.features(p).filter((f) => !(p === project && f === feature)).map((slug) => ({
    slug: p === project ? slug : `${p}/${slug}`,
    touchSet: [...deriveFeature(slug, ctx.stores.feature(p, slug).all()).tasks.values()].filter((t) => t.status !== "accepted" && t.status !== "dropped").flatMap((t) => t.touchSet.filter((e) => p === project || !e.startsWith("contract:")).map((e) => qualify(e, t.repo ?? p, project))),
  })));
}
/** Rev 5.35 (Part 2): why a ruling may not widen a task's touch set; null when it may. The answer names the plan patch as the way. */
export function touchRefusal(st: FeatureState, taskId: string, add: readonly string[], others: ReadonlyArray<{ slug: string; touchSet: string[] }>, home: string, pending: ReadonlyMap<string, readonly string[]> = new Map()): string | null {
  const t = st.tasks.get(taskId);
  if (!t) return `touch: ${taskId} is not a task of plan v${st.plan?.version ?? "?"}`;
  if (t.status === "accepted" || t.status === "dropped") return `touch: ${taskId} is ${t.status}; change it in a plan patch`;
  const contracts = add.filter(isContract);
  if (contracts.length) return `touch: ${contracts.join(", ")} is a shared contract; add it in a plan patch, which the Supervisor approves`;
  // Paths are compared qualified by repo, the way otherFeatures and checkPlan see them (final review I3).
  const q = (paths: readonly string[], repo: string | undefined) => paths.map((e) => qualify(e, repo ?? home, home));
  const mine = q(add, t.repo);
  for (const o of others) { const hit = sharedPaths(mine, o.touchSet); if (hit.length) return `touch: ${hit.join(", ")} is in feature ${o.slug}'s touch set; use a plan patch`; }
  const anc = taskAncestors([...st.tasks.values()]);
  for (const u of st.tasks.values()) {
    if (u.id === taskId || u.status === "accepted" || u.status === "dropped" || anc.get(taskId)?.has(u.id) || anc.get(u.id)?.has(taskId)) continue;
    // Paths given earlier in the same ruling count as held (final review I3).
    const hit = sharedPaths(mine, q([...u.touchSet, ...(pending.get(u.id) ?? [])], u.repo));
    if (hit.length) return `touch: ${u.id} may run alongside ${taskId} and holds ${hit.join(", ")}; give the path to one task in a plan patch`;
  }
  return null;
}
/** The plan's tasks with touch entries qualified the same way, for checkPlan only; the plan keeps the Lead's entries. */
const qualified = (tasks: readonly PlanTask[], home: string): PlanTask[] => tasks.map((t) => ({ ...t, touchSet: t.touchSet.map((e) => qualify(e, t.repo ?? home, home)) }));

/** Who answers an item raised by `role`: resolving and answering go down the tree, never up. */
const parentRoleOf = (role: Role): Role | null => (role === "peer-impl" || role === "peer-review" ? "lead" : role === "lead" || role === "qa" ? "supervisor" : null);

function parentAddress(ident: Identity): Address | null {
  if (ident.role === "peer-impl" || ident.role === "peer-review") return leadAddress(ident.project, ident.feature!);
  if (ident.role === "lead") return supervisorAddress(ident.project, ident.feature!);
  if (ident.role === "qa") return supervisorAddress(ident.project, ident.feature!);
  return null;
}

/** Rev 5.25: an input check of slp_brief's design, like chosenProblem; not a gate. */
function designPickProblem(designs: ReadonlyMap<number, DesignRound>, pick: { round: number; direction: number }): string | null {
  const valid = [...designs.values()].map((r) => `round ${r.round} (directions ${r.directions.map((d) => d.n).join(", ")})`).join("; ") || "none yet";
  const r = designs.get(pick.round);
  if (!r) return `design: there is no design round ${pick.round}; design rounds: ${valid}`;
  if (!r.directions.some((d) => d.n === pick.direction)) return `design: round ${pick.round} has no direction ${pick.direction}; design rounds: ${valid}`;
  return null;
}

/** Rev 5.25: the last sentence of slp_brief's result about the design step, with a leading space; "" when nothing is to be said. */
function designNext(st: FeatureState): string {
  if (st.approvedSpec) return ""; // Ruling 9: after the first approval the design question is settled (final review M1)
  const pick = chosenDirection(st);
  if (pick) return ` Design: round ${pick.round}, direction ${pick.n} (${pick.name}); its pictures are in ${pick.dir}.`;
  if (st.designSkipped !== null) return ` Design: skipped (${st.designSkipped}).`;
  if (uiOf(st) === "new" && st.chosen) return ' Design: the chosen survey says ui "new" and no direction is chosen yet. Ask the Lead for the design round now (slp_send: 2–3 directions for the chosen option; it answers with slp_design), unless the human handed in a design: record that one with slp_design {handed: true}.';
  return "";
}

const BRIEF_NEXT_OLD = 'Keep brainstorming with the human; for a hard question, or once the record is complete, call the Lead in with slp_spawn {role: "lead"}.';
/** The last sentence of slp_brief's result (spec §7.2 rev 5.18), by the survey and by the Lead; only a feature with no Lead is told to call one. */
function briefNext(ctx: Ctx, project: string, st: FeatureState): string {
  const pending = surveyPending(st, ctx.config.flags.survey);
  if (ctx.identities.current("lead", project, st.slug)) {
    return pending && st.leadKickoff === "survey"
      ? "Keep brainstorming with the human: the survey is underway; send any material clarification to the Lead with slp_send."
      : "Keep brainstorming with the human; send any material clarification to the Lead with slp_send.";
  }
  if (!pending) return BRIEF_NEXT_OLD;
  if (ctx.identities.last("lead", project, st.slug)) return 'Keep brainstorming with the human; the Lead stopped: call it in again with slp_spawn {role: "lead"}, and the new Lead takes over from the recorded state.';
  if (st.brief?.request && st.brief.goal) return 'Call the Lead in now with slp_spawn {role: "lead"}: the plugin sends it the survey kickoff, only the request and the goal of this brief, so your prompt does not reach it.';
  return BRIEF_NEXT_OLD;
}

/** What the Supervisor reads when a design round arrives (rev 5.25): flagged files, the check, the one question, how to record the pick, then the lines to show. */
function designRequest(feature: string, r: { round: number; dir: string; directions: readonly DesignDirection[] }, markdown: string, flags: readonly string[]): string {
  return [
    `Design round ${r.round} for ${feature}: ${r.directions.length} direction${r.directions.length === 1 ? "" : "s"}, stored in ${r.dir} (round.md there holds the lines below).`,
    ...(flags.length ? ["Open these files before you show the round; one that is not a picture of the direction goes back to the Lead:", ...flags] : []),
    "Check it before the human sees it: the directions really differ, and the pictures show the main screens of the chosen option. A weak round goes back to the Lead with slp_send; do not ask the human about it.",
    "Then show the human every picture and ask one question: which direction. Copy the picture lines below as they are (the Paseo chat shows a local picture written as a markdown image; the plain path under it is for when it does not), put each summary in the human's language, and ask nothing else in that message.",
    `When the human picks, record it with slp_brief {design: {round: ${r.round}, direction: <number>}} and, in the same call, a decision D# with source "human" that names the direction and the folder ${r.dir}, quoting the human. If they want a direction changed, ask the Lead for a new round; the pick then names that round.`,
    "",
    markdown,
  ].join("\n");
}

/**
 * What `git status` still shows in the Lead's worktrees after a round (rev 5.25). A safety net: the prompt says to write nothing there,
 * because an untracked file where a merged commit adds one makes the merge in the Lead's worktree fail (pre-flight review I3).
 * A worktree that cannot be read is skipped.
 */
function prototypeLeft(ctx: Ctx, who: Identity, st: FeatureState): string[] {
  const places = [{ label: "", path: who.worktree }, ...[...st.repos.values()].map((j) => ({ label: `${j.repo}:`, path: j.worktree as string | null }))];
  return places.flatMap((p) => {
    if (!p.path || !existsSync(p.path)) return [];
    try { return changedFiles(p.path).map((f) => `${p.label}${f}`); } catch (error) { ctx.log(`could not read ${p.path} after slp_design`, error); return []; }
  });
}

/** What the Supervisor reads before it answers a settling ruling (rev 5.23). */
function settleRequest(id: string, a: { reason: string; cost_if_wrong: string; settle: { review: string; findings: SettleItem[] } }, open: OutsideFinding[]): string {
  return [
    `${id} settles the findings outside the spec of ${a.settle.review === FINAL ? "the final review" : a.settle.review}.`,
    "The Lead's decision for each:",
    ...a.settle.findings.map((i) => `- ${i.do}: ${i.finding}. Why: ${i.why}`),
    `Reason: ${a.reason}`,
    `Cost if wrong: ${a.cost_if_wrong}`,
    "The findings as the reviewer wrote them:",
    ...open.map((f) => `- ${f.file ?? "?"}${f.line ? `:${f.line}` : ""} ${f.issue ?? ""}`),
    `Answer once: slp_settle {ruling: "${id}", verdict: "agree" | "object", note}. Judge from the human's side: the brief, what the human decided, the budget.`,
    "Ask the human first, in one question, when the fix changes something the human decided, adds a task or goes over the estimate, or when the ruling leaves lost data or a security hole unfixed; then pass their exact words as quote.",
  ].join("\n");
}

/**
 * The human decided premise `id`: it was recorded with source "human", the human put it in force by supersede (slp_human_decision
 * records the quote on that event), or the human told the Supervisor to keep it. Line A gives a change to any of these to the human.
 */
function humanDecided(events: readonly SlpEvent[], st: FeatureState, id: string): boolean {
  return st.premises.get(id)?.source === "human" || events.some((e) =>
    (e.kind === "supersede" && e.refs[0] === id && e.data.quote !== undefined) || (e.kind === "human_decision" && e.data.decides === "keep" && e.data.target === id));
}

/**
 * Rev 5.24: the Supervisor closes a spec-level challenge of the Lead or a Peer, together with every other open one of theirs on the same
 * target (as slp_human_decision does). A challenge the Supervisor raised is its question to the human, so it stays open: only the human's
 * answer closes it. decided_by marks the event for the ship package's "Decided without you".
 */
function resolveSpecLevel(ctx: Ctx, who: Identity, feature: string, events: readonly SlpEvent[], st: FeatureState, c: ChallengeState, a: { outcome: "accepted" | "rejected"; reason: string; replacement?: z.infer<typeof SpecPremise> }): string {
  const old = st.premises.get(c.target);
  const replacement = a.outcome === "accepted" ? a.replacement : undefined;
  // Line A: a change to what the human decided is the human's. Checked before anything is written.
  if (replacement && humanDecided(events, st, c.target)) throw new ToolError(`${c.target} is a decision the human made: replacing it is theirs. Raise your own slp_challenge on ${c.target}, so that the wait on the human shows and is reminded, ask them, and record slp_human_decision {decides: "supersede"}; or accept the amendment without replacement when ${c.target} itself stands`);
  const open = [...st.challenges.values()].filter((x) => x.open && x.level === "spec" && x.target === c.target);
  const same = open.filter((x) => x.byRole !== "supervisor");
  const askedIds = open.filter((x) => x.byRole === "supervisor").map((x) => x.id);
  const asked = askedIds.join(", ");
  let newId: string | undefined;
  let note = "";
  // The Supervisor's own question to the human on this target is open: their answer decides the replacement, so none is written now.
  if (replacement && askedIds.length) note = ` Replacement held: ${asked} wait${askedIds.length > 1 ? "" : "s"} on the human about ${c.target}; their answer decides it.`;
  else if (replacement) {
    [newId] = addPremises(ctx, who, feature, [replacement], undefined, "amendment");
    if (old && old.status !== "superseded") {
      appendAs(ctx, who, feature, { kind: "supersede", supersedes: c.target, refs: [newId!], data: { by: "supervisor", reason: a.reason } });
      note = ` ${c.target} is replaced by ${newId} (${replacement.title}); accepted tasks that depend on ${c.target} are stale.`;
    } else note = ` New premise ${newId} (${replacement.title}), in force once an approved spec version names it.`;
  } else if (a.replacement) note = " Replacement ignored: a rejected challenge changes no premise.";
  for (const x of same) appendAs(ctx, who, feature, { kind: "challenge_resolved", refs: [x.id], data: { outcome: a.outcome, reason: a.reason, decided_by: "supervisor", ...(newId ? { replacement: newId } : {}) } });
  const ids = same.map((x) => x.id).join(", ");
  const waits = asked ? `${asked} on ${c.target} still waits for the human's answer, so tasks parked on ${c.target} stay parked.` : null;
  routeFrom(ctx, who, leadAddress(who.project, feature), a.outcome === "accepted"
    ? `${ids} accepted by the Supervisor as an amendment: ${a.reason}.${note} ${asked ? `Do not put a change to ${c.target} in a spec version before the human answers ${asked}.` : "Write the next spec version with it (slp_spec); the Supervisor approves a version that only carries its amendments, so do not wait for the human."} ${waits ?? `Tasks parked on ${c.target} are free again; tell the Peer that raised it.`}`
    : `${ids} rejected by the Supervisor: ${a.reason}. ${waits ?? `${c.target} stands; tasks parked on it are free again. Tell the Peer that raised it.`}`);
  return `${ids} ${a.outcome}.${note}${a.outcome === "accepted" ? ` When the Lead's next spec version only carries your amendments, approve it with slp_approve_spec {version, changes, amendments: [${same.map((x) => `"${x.id}"`).join(", ")}]}.` : ""}${asked ? ` ${asked} stays open: it is your question to the human, and only their answer closes it.` : ""} The ship package lists this under "Decided without you".`;
}

/** Rev 5.36: the most tasks a small-track plan may have. */
export const SMALL_MAX_TASKS = 3;

export function decisionTools(ctx: Ctx): ToolDef[] {
  const markCall = (who: Identity) => { if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now()); };
  return [
    defineTool({
      name: "slp_state", description: "Read your feature's digest (and optionally a document: brief, spec, plan or survey; version picks a survey version, default the latest). A Supervisor may also read another feature (feature) or every feature (all: true), read-only.",
      roles: ["supervisor", "lead", "peer-impl", "peer-review", "qa"],
      input: z.object({ feature: SLUG.optional(), doc: z.enum(["brief", "spec", "plan", "survey"]).optional(), version: z.number().int().positive().optional(), all: z.boolean().optional() }),
      run(who, a) {
        if (who.role === "supervisor" && (a.all || (!who.feature && !a.feature))) {
          const features = ctx.stores.features(who.project);
          return features.length ? features.map((f) => refreshDigest(ctx, who.project, f)).join("\n") : "No features yet.";
        }
        const feature = who.role === "supervisor" && a.feature ? a.feature : requireFeature(who, a.feature);
        if (feature !== who.feature && !ctx.stores.features(who.project).includes(feature)) throw new ToolError(`unknown feature ${feature}`);
        const digest = refreshDigest(ctx, who.project, feature, who.role === "lead" ? "lead" : undefined);
        if (!a.doc) return a.version !== undefined ? `${digest}\n---\nversion is read with doc: "survey"; this is the digest only.` : digest;
        const st = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (a.doc === "survey" && a.version !== undefined) {
          const s = st.surveys.get(a.version);
          return s ? `${digest}\n---\n${ctx.stores.readDoc(s.path)}` : `${digest}\n---\nNo survey v${a.version}. Survey versions: ${[...st.surveys.keys()].map((v) => `v${v}`).join(", ") || "none yet"}.`;
        }
        const doc = st[a.doc];
        const note = a.version !== undefined ? `(version is read for the survey only; this is the latest ${a.doc})\n` : "";
        return doc ? `${digest}\n---\n${note}${ctx.stores.readDoc(doc.path)}` : `${digest}\n---\nNo ${a.doc} yet.`;
      },
    }),
    defineTool({
      name: "slp_brief", description: "Save a new brief version. List every premise D#/H# the record still holds, each with the id the last slp_brief result gave it; a premise you leave out is dropped. Your first brief names a new feature slug and binds you to that feature. Rev 5.18: request (the human's request, verbatim) and goal start the Lead's survey; survey_skipped: \"<reason citing repo paths>\" skips it; chosen: {survey, option: \"O#\"} records the option the human picked. Rev 5.21: repos: main checkout paths of other repos this feature must change or read; each joins the feature and the Lead gets a worktree in it. Rev 5.25: design: {round, direction} records the design direction the human picked, or the design they handed in; design_skipped: \"<the human's words>\" records that the human skipped the design step.",
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), title: z.string().min(1), markdown: z.string().min(1), premises: z.array(BriefPremise).default([]),
        request: z.string().min(1).optional(), goal: z.string().min(1).optional(), survey_skipped: z.string().min(1).optional(),
        chosen: z.object({ survey: z.number().int().positive(), option: z.string().min(1) }).optional(),
        design: z.object({ round: z.number().int().positive(), direction: z.number().int().positive() }).optional(), design_skipped: z.string().min(1).optional(),
        repos: z.array(z.string().min(1)).default([]),
        // Rev 5.36: "small" for a small, local request: no survey, no final review, 3 tasks and limits.specBytes.small at most. Kept until a brief names another.
        track: z.enum(["small", "normal"]).optional() }),
      async run(who, a) {
        await syncHumanMessages(ctx, who); // a reply the human already sent belongs before this version
        if (who.feature && a.feature && a.feature !== who.feature) throw new ToolError(`you belong to feature ${who.feature}; another idea needs its own Supervisor`);
        const feature = who.feature ?? a.feature;
        if (!feature) throw new ToolError("name the feature: a new slug for this idea");
        if (!who.feature && ctx.stores.features(who.project).includes(feature)) throw new ToolError(`feature ${feature} already exists; pick a new slug`);
        const before = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (a.chosen) { const problem = chosenProblem(before.surveys, a.chosen); if (problem) throw new ToolError(problem); } // before anything is written
        if (a.design) { const problem = designPickProblem(before.designs, a.design); if (problem) throw new ToolError(problem); } // before anything is written
        const known = [...before.premises.values()];
        const { kept, fresh } = matchBriefPremises(known, a.premises);
        // Only a new hypothesis needs verify_by: a kept one already has it, and a resend by id may leave it out (final review 2026-10-24).
        for (const p of fresh) if (p.kind === "hypothesis" && !p.verify_by) throw new ToolError(`hypothesis "${p.title}" needs verify_by: a measurement that can fail`);
        // Rev 5.21 (spec §6.9): check every repo before anything is written; a refused repo leaves no brief and no feature behind.
        const checked = a.repos.map((input) => checkRepo(ctx, who.project, feature, input));
        if (!who.feature) {
          ctx.identities.setFeature(who.tokenHash, feature);
          who.feature = feature;
        }
        const skipped = a.survey_skipped?.replace(/\s+/g, (m) => (/[\r\n]/.test(m) ? " " : m)); // one line: it cannot start a heading of its own (review 2 F6)
        const designSkip = a.design_skipped?.replace(/\s+/g, (m) => (/[\r\n]/.test(m) ? " " : m)); // one line, like survey_skipped (rev 5.25)
        const doc = ctx.stores.writeDoc(who.project, feature, "brief", skipped ? `${closeOpenFence(a.markdown.trimEnd())}\n\nsurvey: skipped — ${skipped}\n` : a.markdown);
        const ids = addPremises(ctx, who, feature, fresh, undefined, "brief");
        const listed = [...kept, ...ids];
        const dropped = known.filter((p) => p.status === "proposed" && p.fromBrief && !listed.includes(p.id)).map((p) => p.id);
        appendAs(ctx, who, feature, { kind: "brief", data: { ...doc, title: a.title, premises: listed, ...(a.request ? { request: a.request } : {}), ...(a.goal ? { goal: a.goal } : {}), ...(skipped ? { survey_skipped: skipped } : {}), ...(a.chosen ? { chosen: a.chosen } : {}), ...(a.design ? { design: a.design } : {}), ...(designSkip ? { design_skipped: designSkip } : {}), ...(a.track ? { track: a.track } : {}), ...(checked.length ? { repos: [...new Set(checked.map((c) => c.name).filter((n) => n !== who.project))] } : {}) } });
        const joined = checked.map((c) => joinRepo(ctx, who.project, feature, c.input).join).filter((j): j is NonNullable<typeof j> => j !== null);
        const repoLine = joined.length ? ` Repos: ${[...new Map(joined.map((j) => [j.repo, j])).values()].map((j) => `${j.repo} → ${j.worktree}`).join("; ")}.` : "";
        const after = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        const titles = new Map<string, string>([...known.map((p) => [p.id, p.title] as const), ...fresh.map((p, i) => [ids[i]!, p.title] as const)]);
        const shown = listed.map((id) => `${id} ${titles.get(id) ?? ""}`.trimEnd()).join("; ") || "none";
        return `Saved brief v${doc.version} (${doc.sha256.slice(0, 12)}) at ${doc.path}. Premises in this version: ${shown}.${dropped.length ? ` Dropped: ${dropped.join(", ")}.` : ""} Use these ids in the record, and pass every premise you keep, with its id, in your next slp_brief.${repoLine} This is the brainstorm record: there is no approval step. ${briefNext(ctx, who.project, after)}${designNext(after)}`;
      },
    }),
    defineTool({
      name: "slp_human_decision", description: "Record the human's decision, quoting their exact words. The plugin checks the quote against messages the human actually sent.",
      roles: ["supervisor", "lead"],
      input: z.object({ feature: SLUG.optional(), decides: z.enum(["approve_spec", "supersede", "keep", "change_goal"]), target: z.string().optional(), quote: z.string(), replacement: Premise.optional(), reason: z.string().optional() }),
      async run(who, a) {
        await syncHumanMessages(ctx, who); // the approval usually arrives in the turn that calls this tool
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        let after: string; let target = a.target ?? "";
        if (a.decides === "approve_spec") {
          if (!st.spec) throw new ToolError("no spec to approve");
          after = st.spec.ts; target = st.spec.sha256;
        } else {
          if (!target && a.decides !== "change_goal") throw new ToolError("target is required");
          const asked = [...events].reverse().find((e) => e.kind === "challenge" && (a.decides === "change_goal" || e.data.target === target));
          if (!asked) throw new ToolError(`no challenge about ${target || "the goal"} was raised; the human decides premises only on a raised question`);
          after = asked.ts;
        }
        // Refuse before anything is written: a refused decision must leave no human_decision behind (grasp-clone smoke).
        // A spec-level challenge may name text rather than a premise ("the usage line of D6"); accepting it adds the replacement as a new premise.
        const challenged = [...st.challenges.values()].filter((c) => c.open && c.level === "spec" && c.target === target);
        if (a.decides === "supersede") {
          if (!a.replacement) throw new ToolError("supersede needs a replacement premise");
          const old = st.premises.get(target);
          if (old ? old.status === "superseded" : !challenged.length) throw new ToolError(`${target} is not an active premise or the target of an open spec-level challenge`);
        }
        const approval = a.decides === "approve_spec";
        const q = findHumanQuote(humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, after, affirm: approval, extraWords: [feature], ...(approval ? { version: st.spec!.version } : {}) });
        if (!q.ok) throw new ToolError(`quote rejected: ${q.reason}`);
        if (messageUsed(events, q.messageId, a.decides, target)) throw new ToolError("quote rejected: that message already backs another decision; ask the human about this item separately");
        appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: a.decides, target, quote: a.quote, reason: a.reason, messageSeq: q.seq, messageId: q.messageId } });
        // The human may decide in the Lead's tab; the Supervisor must not wait for a gate that is already passed (T21).
        if (who.role === "lead") notify(ctx, supervisorAddress(who.project, feature), `The human decided in the Lead's tab: ${a.decides}${target ? ` ${target.slice(0, 12)}` : ""} (quote: "${a.quote}"). It is recorded; do not ask them again.`);
        const resolve = (outcome: "accepted" | "rejected") => {
          for (const c of st.challenges.values()) if (c.open && (a.decides === "change_goal" || c.target === target)) appendAs(ctx, who, feature, { kind: "challenge_resolved", refs: [c.id], data: { outcome, reason: a.reason ?? a.quote } });
        };
        if (a.decides === "supersede" && !st.premises.has(target)) {
          const [newId] = addPremises(ctx, who, feature, [a.replacement!]);
          resolve("accepted");
          const ids = challenged.map((c) => c.id).join(", ");
          if (who.role === "supervisor") notify(ctx, leadAddress(who.project, feature), `Human decision: ${ids} accepted; new premise ${newId} (${a.replacement!.title}). Update spec/plan.`);
          return `${ids} accepted; new premise ${newId}.`;
        }
        if (a.decides === "supersede") {
          const [newId] = addPremises(ctx, who, feature, [a.replacement!]);
          appendAs(ctx, who, feature, { kind: "supersede", supersedes: target, refs: [newId!], data: { quote: a.quote } });
          resolve("accepted");
          if (who.role === "supervisor") notify(ctx, leadAddress(who.project, feature), `Human decision: ${target} superseded by ${newId} (${a.replacement!.title}). Update spec/plan; stale tasks must be redone.`);
          return `${target} superseded by ${newId}.`;
        }
        if (a.decides === "keep") { resolve("rejected"); if (who.role === "supervisor") notify(ctx, leadAddress(who.project, feature), `Human decision: keep ${target}. Reason: ${a.reason ?? a.quote}. Unpark dependent tasks.`); return `Kept ${target}.`; }
        if (a.decides === "change_goal") {
          resolve("rejected");
          // Halted: work tools refuse (T18) and Peer reports are no longer committed (T20), so the contracts are safe to hand on (review Codex 2026-10-22).
          for (const i of ctx.identities.active(who.project).filter((x) => x.feature === feature && (x.role === "peer-impl" || x.role === "peer-review"))) {
            ctx.router.enqueue({ role: i.role, project: who.project, feature, task: i.task }, "[SLP plugin] The human changed the goal; this feature is halted. Stop now and end your turn; do not report.", { mode: "interrupt" });
          }
          releaseContracts(ctx, who.project, feature);
          if (who.role === "supervisor") notify(ctx, leadAddress(who.project, feature), "Human decision: the goal changes. The feature is halted: Peers were told to stop, and spawn, accept, merge and ship are refused. Wait.");
          void ctx.router.flush().catch((e) => ctx.log("router flush failed", e));
          return "Feature halted; brainstorm the new goal with the human.";
        }
        if (a.decides === "approve_spec" && who.role === "supervisor") notify(ctx, leadAddress(who.project, feature), `The human approved spec v${st.spec!.version}. Write the plan (slp_plan).`);
        if (a.decides === "approve_spec") {
          // Rev 5.14 (H-1): name the version, so a human who read an older one hears it now.
          const v = st.spec!.version;
          const text = String(humanMessagesFor(ctx, who).find((e) => e.seq === q.seq)?.data.text ?? "");
          const bare = v > 1 && versionsIn(text, [feature]).length === 0 ? ` The human named no version; if the human read an earlier version, tell them v${v} is what they approved.` : "";
          return `Recorded approve_spec for spec v${v} (${target.slice(0, 12)}).${bare}`;
        }
        return `Recorded ${a.decides} for ${target.slice(0, 12)}.`;
      },
    }),
    defineTool({
      name: "slp_spec", description: 'Save a new spec version (contracts only) with any new premises, and verify: the command(s) that run the repo\'s whole test suite, also written in its "## Verify" section (each as a line of its own or a `code` span) with their baseline result. setup (optional): one command that installs the repo\'s dependencies; also written in "## Verify". A "## Examples" table (E1, E2…) is required; "## Run" (how to start the app) is optional. Rev 5.21: repos: [{repo, verify, setup?}] for every other repo the feature changes (a name, or a main checkout path); then "## Verify" has a "### <repo>" subsection per repo, the home repo included, and "## Run" says how to run them together.',
      roles: ["lead"],
      input: z.object({ markdown: z.string().min(1), premises: z.array(SpecPremise).default([]), verify: z.array(z.string().trim().min(1)).min(1), setup: z.string().trim().min(1).optional(), repos: z.array(z.object({ repo: z.string().min(1), verify: z.array(z.string().trim().min(1)).min(1), setup: z.string().trim().min(1).optional() })).default([]) }),
      async run(who, a) {
        const feature = who.feature!;
        // Rev 5.14 (H-1): a message the human already sent belongs before this version, so an earlier "ok" cannot approve it. A failed
        // sync is logged, not refused: the approval check compares the time each message was sent.
        for (const i of [ctx.identities.current("supervisor", who.project, feature), who]) {
          if (i) await syncHumanMessages(ctx, i).catch((error) => ctx.log(`could not read the ${i.role}'s timeline before spec`, error));
        }
        const before = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (before.halted) throw new ToolError(haltedMessage(feature));
        const last = before.approvedSpec; // rev 5.24: a version after an approved one may be the Supervisor's to approve
        // Rev 5.36: specs grew to 83 KB (p7) and turned every detail into a line a reviewer could block on.
        const bytes = Buffer.byteLength(a.markdown, "utf8"); const budget = ctx.config.limits.specBytes[before.track];
        if (bytes > budget) throw new ToolError(`the spec is ${bytes} bytes; the ${before.track} track allows ${budget} (limits.specBytes, rev 5.36). A spec holds the current contract only: what the user gets, the contracts, Examples, Verify and decisions in force. Cut history, rationale, superseded text and repeats (the events keep them)${before.track === "small" ? ', or ask the Supervisor to move the feature to the normal track (slp_brief track: "normal")' : ""}.`);
        if (!/^##\s+Decisions added by the Lead\b/m.test(a.markdown)) throw new ToolError('the spec needs a "## Decisions added by the Lead" section listing every decision that is not in the brainstorm record (write "None." if there are none)');
        // Rev 5.21 (spec §6.9): check the extra repos before anything is written.
        const regs = a.repos.map((r) => checkRepo(ctx, who.project, feature, r.repo));
        const names = regs.map((g) => g.name);
        if (names.includes(who.project)) throw new ToolError(`repos lists the home repo ${who.project}; its verify and setup are slp_spec's own verify and setup`);
        const twice = names.find((n, i) => names.indexOf(n) !== i);
        if (twice) throw new ToolError(`repos names ${twice} twice`);
        const sub = names.length ? who.project : undefined;
        const verifyProblem = verifySectionProblem(a.markdown, a.verify, undefined, sub) ?? (a.setup ? verifySectionProblem(a.markdown, [a.setup], "the setup command is", sub) : null)
          ?? a.repos.map((r, i) => verifySectionProblem(a.markdown, r.verify, `${names[i]}'s verify command(s) are`, names[i]) ?? (r.setup ? verifySectionProblem(a.markdown, [r.setup], `${names[i]}'s setup command is`, names[i]) : null)).find((p) => p !== null) ?? null;
        if (verifyProblem) throw new ToolError(verifyProblem);
        if (names.length && ctx.config.flags.qa && sectionOf(a.markdown, "Run") === null) throw new ToolError(`a spec with more than one repo needs a "## Run" section: how to run ${[who.project, ...names].join(" and ")} together, so QA can run the feature end to end (rev 5.21)`);
        const examples = exampleIds(a.markdown);
        if (!examples.length) throw new ToolError('the spec needs a "## Examples" section: a table with one row per example, ids E1, E2… in the first column, then what the user does and what they see, concrete enough to check; normal, edge and error cases (rev 5.17). Before ship a QA agent runs every row on the real app.');
        // Rev 5.25: lines for the Supervisor's spec check, only while no version is approved: after the human's first approval the
        // design question is settled, and a later version is rev 5.24's to approve (pre-flight review I4). The spec is saved either way.
        // The note goes before the walkthrough, so "send it back first" comes before "ask them to approve" (final review M4).
        const designLines = last === null ? designCheck(before, a.markdown) : [];
        const designNote = designLines.length ? `\nDesign check (rev 5.25): ${designLines.join("; ")}. Send this spec back to the Lead first (slp_send); do not approve it and do not ask the human to approve it. If the human said to skip the design step, record it with slp_brief design_skipped: "<their words>" and a decision D# with source "human"; this check is silent after that.` : "";
        const designResult = designLines.length ? ` Design check: ${designLines.join("; ")}. The Supervisor sends this version back instead of having it approved: fix what is yours in a new version; for a missing direction, wait for the design round.` : "";
        const walkDesign = sectionOf(a.markdown, "Design") !== null ? 'its "## Design" section, after the Examples, ' : "";
        const doc = ctx.stores.writeDoc(who.project, feature, "spec", a.markdown);
        for (const g of regs) joinRepo(ctx, who.project, feature, g.input);
        const ids = addPremises(ctx, who, feature, a.premises, doc.sha256);
        const carried = [...before.premises.values()].filter((p) => p.status === "proposed" && new RegExp(`\\b${p.id}\\b`).test(a.markdown)).map((p) => p.id);
        appendAs(ctx, who, feature, { kind: "spec", data: { ...doc, premises: [...carried, ...ids], verify: a.verify, examples, ...(a.setup ? { setup: a.setup } : {}), ...(names.length ? { repos: a.repos.map((r, i) => ({ repo: names[i]!, verify: r.verify, ...(r.setup ? { setup: r.setup } : {}) })) } : {}) } });
        const repoNote = names.length ? ` Repos: ${a.repos.map((r, i) => `${names[i]} — verify ${r.verify.map((c) => `\`${c}\``).join("; ")}${r.setup ? `, setup \`${r.setup}\`` : ""}`).join("; ")} (ship order: ${[who.project, ...names].join(", ")}).${sectionOf(a.markdown, "Repos") === null ? ' Warning: the spec has no "## Repos" section; ask the Lead for one (one line per repo: name, main checkout, role; the merge order if it matters).' : ""}` : "";
        routeFrom(ctx, who, supervisorAddress(who.project, feature), `Spec v${doc.version} for ${feature} is ready at ${doc.path}${ids.length ? ` (new premises ${ids.join(", ")}, active once this version is approved)` : ""}. The verify command(s) it recorded, which ship runs: ${a.verify.map((c) => `\`${c}\``).join("; ")}.${a.setup ? ` The setup command, which the plugin runs in every new Peer, reviewer and QA worktree and before the ship verify: \`${a.setup}\`.` : ""}${repoNote}${designNote ? `${designNote}\n` : " "}${last === null
          ? `Check it against the brainstorm record, walk the human through it in their language (what it does, its \"## Examples\" table (${examples.join(", ")}), translated as it is, not a table of your own: QA runs exactly these rows, ${walkDesign}the Lead's added decisions, the verify command and its baseline, what makes it fail when no test runs, the setup command (if any), the path), then ask them to approve the spec.`
          : `Check it against the brainstorm record and against spec v${last.version}, the last approved version (${last.path}). If every change is an amendment on your side (wording, a technical detail, a correction to match what was run or what was accepted) and nothing in it touches the human's side (${LINE_A}), approve it yourself now with slp_approve_spec {version, changes, amendments}: plan, spawns and accepts wait for it. Otherwise walk the human through what changed, in their language (the changed \"## Examples\" rows as they are (${examples.join(", ")}), the Lead's added decisions, the verify and setup commands if they changed, the path), and ask them to approve it.`}${before.baseWarning ? `\nBase warning: ${before.baseWarning} Tell the human.` : ""}`);
        return last === null
          ? `Saved spec v${doc.version} (examples ${examples.join(", ")}). Wait for the human's approval before planning.${designResult}`
          : `Saved spec v${doc.version} (examples ${examples.join(", ")}). The Supervisor approves it itself when it only carries its amendments, otherwise the human does; the plan, spawns and accepts wait for that approval.`;
      },
    }),
    defineTool({
      name: "slp_approve_spec", description: `Approve the latest spec version yourself (rev 5.24), when every change in it is an amendment on your side: wording, a technical detail, a correction to match what was run or what was accepted. version: the version you checked. changes: one line saying what changed against the last approved version. amendments: the ids of the challenges you accepted (slp_resolve) that this version carries. The human approves the first version, and any version with a change from their side, through slp_human_decision. Their side: ${LINE_A}. The ship package prints your statement and the premises your approval puts in force.`,
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), version: z.number().int().positive(), changes: z.string().trim().min(1), amendments: z.array(z.string().trim().min(1)).default([]) }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        if (st.halted) throw new ToolError(haltedMessage(feature));
        if (!st.spec) throw new ToolError("no spec to approve");
        // The version you checked, as slp_approve_plan takes the sha: a newer version may have arrived since (rev 5.14, H-1, was this hazard at the human's gate).
        if (a.version !== st.spec.version) throw new ToolError(`you named spec v${a.version}, but the latest is v${st.spec.version}: check that version, then approve it or take it to the human`);
        if (st.spec.approved) return `Spec v${st.spec.version} is already approved; nothing to do.`;
        // The gate this tool keeps (line A): the first approval of the spec is the human's.
        if (!st.approvedSpec) throw new ToolError(`spec v${st.spec.version} is the first version to be approved, and that approval is the human's: walk them through it and record their answer with slp_human_decision {decides: "approve_spec"}. You approve only a later version whose changes are all your amendments`);
        // Not a refusal: an id that is not a challenge you accepted is left out of the record, and the result says so.
        const accepted = new Set(supervisorAccepted(events));
        const named = [...new Set(a.amendments)];
        const known = named.filter((id) => accepted.has(id));
        const unknown = named.filter((id) => !accepted.has(id));
        const v = st.spec.version;
        // The premises this approval puts in force: the human sees no walkthrough of this version, so the ship package names them.
        const sha = st.spec.sha256;
        const listed = ([...events].reverse().find((e) => e.kind === "spec" && e.data.sha256 === sha)?.data.premises as string[] | undefined) ?? [];
        const activated = listed.filter((id) => st.premises.get(id)?.status === "proposed");
        // Not a refusal: what this version changes in the verify and setup commands or the Examples, which the human approved explicitly,
        // is recorded and printed in the ship package (rev 5.24 final review F3).
        const gates = changedGates(st, (path) => { try { return ctx.stores.readDoc(path); } catch { return null; } });
        appendAs(ctx, who, feature, { kind: "spec_approved", data: { sha256: sha, version: v, changes: a.changes, amendments: known, activated, ...(gates.length ? { changedGates: gates } : {}) } });
        routeFrom(ctx, who, leadAddress(who.project, feature), `The Supervisor approved spec v${v} as amended: ${a.changes}. Carry on; write a new plan version only if the amendment changes a task.`);
        return `Approved spec v${v} (${st.spec.sha256.slice(0, 12)}) as amended${known.length ? ` (challenges ${known.join(", ")})` : ""}.${activated.length ? ` It puts ${activated.join(", ")} in force.` : ""} The ship package lists it under "Decided without you".${gates.length ? ` It changes what the human approved: ${gates.join("; ")}. The human sees this in the ship package, under "Decided without you".` : ""}${unknown.length ? ` Left out of amendments: ${unknown.join(", ")} (not a spec-level challenge you accepted with slp_resolve; a contract of the spec is also written C#: name it in changes instead).` : ""}`;
      },
    }),
    defineTool({
      name: "slp_design", description: 'Rev 5.25, before the spec of a feature whose survey says ui "new": submit a design round of 2–3 directions, each with a name, a summary and pictures (PNG, JPEG, GIF or WebP files: screenshots of a throwaway prototype or of static HTML, made in the design folder\'s work/ subfolder, never in your worktree; absolute paths). The plugin copies the pictures to the feature\'s design/<round>/ folder and sends them to the Supervisor, who shows the human and asks one question: which direction. handed: true records a design the human handed in instead (one direction; its files may be of any type, or an http(s) link), and no round is made. A Supervisor\'s call is always recorded as handed in.',
      roles: ["lead", "supervisor"],
      input: DesignInput.extend({ feature: SLUG.optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const st = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (st.halted) throw new ToolError(haltedMessage(feature)); // before anything is written
        // A Supervisor makes no directions: what it records is a design the human handed in.
        const input = { directions: a.directions, handed: a.handed || who.role === "supervisor" };
        const problem = designProblem(input, who.worktree);
        if (problem) throw new ToolError(problem); // nothing is written
        // Read from the sources just checked readable, before anything is written (final review I3); stored anyway, the Supervisor opens them first (pre-flight review I2).
        const flags = designFlags(input, who.worktree);
        const saved = storeDesign(ctx.stores.featureDir(who.project, feature), input, who.worktree);
        const markdown = renderDesign(feature, { ...saved, handed: input.handed });
        writeFileSync(join(saved.dir, "round.md"), markdown, { mode: 0o600 });
        appendAs(ctx, who, feature, { kind: "design", data: { round: saved.round, dir: saved.dir, handed: input.handed, directions: saved.directions } });
        if (input.handed) {
          const record = `slp_brief {design: {round: ${saved.round}, direction: ${saved.directions.length === 1 ? "1" : "<number>"}}} and, in the same call, a decision D# with source "human" that names it and quotes the human`;
          if (who.role === "lead") routeFrom(ctx, who, supervisorAddress(who.project, feature), `The Lead recorded a design the human handed in as round ${saved.round} (${saved.dir}; round.md lists its files). No design round is needed. Record it as the chosen design: ${record}.`);
          else if (ctx.identities.current("lead", who.project, feature)) routeFrom(ctx, who, leadAddress(who.project, feature), `The human handed in a design: round ${saved.round} in ${saved.dir} (round.md lists its files). Make no design round; the spec's "## Design" follows this design.`);
          return `Recorded the design the human handed in as round ${saved.round} (${saved.dir}). ${who.role === "lead" ? "The Supervisor records it as the chosen design." : `Now record it as the chosen design: ${record}.`} No design round is needed.`;
        }
        routeFrom(ctx, who, supervisorAddress(who.project, feature), designRequest(feature, saved, markdown, flags));
        const pictures = saved.directions.reduce((n, d) => n + d.pictures.length, 0);
        const left = prototypeLeft(ctx, who, st);
        const leftNote = left.length ? ` Your worktree still holds what git does not know or sees changed: ${left.slice(0, 10).join(", ")}${left.length > 10 ? ` and ${left.length - 10} more` : ""}. Remove these before any task is accepted: a leftover file can block a merge into your worktree, and a changed tracked file stops it. Make the next prototype in the design folder's work/ subfolder.` : "";
        const flagNote = flags.length ? `\nFlagged for the Supervisor:\n${flags.join("\n")}` : "";
        return `Saved design round ${saved.round} (${saved.directions.length} direction${saved.directions.length === 1 ? "" : "s"}, ${pictures} picture${pictures === 1 ? "" : "s"}) in ${saved.dir}. The Supervisor shows them to the human and asks which direction; end your turn.${leftNote}${flagNote}`;
      },
    }),
    defineTool({
      name: "slp_survey", description: "Submit your survey of the repo before a direction is chosen (rev 5.18): fixed fields; 2–3 options, numbered O1, O2… by position, at least one the smallest that works (or one option with onlyOption); recommend names one O#. Each call is a new survey version. The plugin records it and sends it to the Supervisor; it never runs the commands in searched. Rev 5.25: ui (\"none\", \"existing\" or \"new\") says what a person sees of the change, and uiBasis is its evidence in one line. Give both. concerns (rev 5.26): always send it, one line for each of security, scale, operations and data; the plugin then numbers your gaps G1, G2…, and the plan gives each one a status.",
      roles: ["lead"],
      input: SurveyInput,
      run(who, a) {
        const feature = who.feature!;
        if (deriveFeature(feature, ctx.stores.feature(who.project, feature).all()).halted) throw new ToolError(haltedMessage(feature)); // before anything is written
        const problem = surveyProblem(a);
        if (problem) throw new ToolError(problem); // nothing is written (spec §7.2)
        const roots = [who.worktree, repoOf(ctx, who.project)].filter((r): r is string => !!r); // worktree first; never an empty root
        const markdown = renderSurvey(feature, a, roots);
        const doc = ctx.stores.writeDoc(who.project, feature, "survey", markdown);
        const options = optionSummaries(a);
        // Rev 5.26: the gaps go on the event with their ids, so slp_plan can ask for a status of each. null without a concerns field (pre-flight review I2).
        const gaps = gapSummaries(a);
        appendAs(ctx, who, feature, { kind: "survey", data: { ...doc, capability: a.capability, ...(a.ui ? { ui: a.ui } : {}), ...(a.uiBasis ? { uiBasis: a.uiBasis } : {}), options, recommend: a.recommend, ...(a.options.length === 1 && a.onlyOption ? { onlyOption: a.onlyOption } : {}), ...(gaps ? { gaps } : {}) } });
        routeFrom(ctx, who, supervisorAddress(who.project, feature), `Survey v${doc.version} for ${feature} is at ${doc.path}. Check its evidence before you build the table: at least one search by capability, shared interface, registry or call site, not by vendor name; siblings with paths; options that really differ; a smallest option that says what it does. A weak survey goes back to the Lead with slp_send; do not ask the human about it. Then build one table from it for the human (a column per O#, always the smallest one), state the Lead's recommendation, fold the unknowns into the one "which option" question, and record the pick with slp_brief {chosen: {survey: ${doc.version}, option: "O#"}} plus a decision D# with source "human" quoting the human.${uiNote(a.ui)}${concernsNote(a)}\n\n${markdown}`);
        return `Saved survey v${doc.version} (${options.map((o) => `${o.id} ${o.name}${o.smallest ? " [smallest]" : ""}`).join("; ")}). The Supervisor checks it and builds the table for the human; end your turn.`;
      },
    }),
    defineTool({
      name: "slp_plan", description: "Save a new plan version: markdown plus structured tasks. Rejected if structural checks fail. Warns (size_over_estimate) when it has more than 1.5 × the tasks the chosen survey option estimated, counting only tasks not yet accepted. Rev 5.25: visible: true marks a task that produces something a person sees; the plugin warns (visible_late) when one runs after tasks it does not need. gaps (rev 5.26): one status for every gap G# of the survey: closed, carried (with hypothesis: the H# a task verifies) or accepted; a gap without a status is refused; a later plan version keeps the statuses of the last one. Rev 5.35: or a patch: base (the latest version), changes (required), tasks (new or changed, in full), drop, sections ([{heading, markdown|null}]); the plugin builds the full plan.",
      roles: ["lead"],
      input: z.object({
        markdown: z.string().min(1).optional(), tasks: z.array(Task).default([]), gaps: z.array(GapStatus).default([]),
        base: z.number().int().nonnegative().optional(), changes: z.string().min(1).optional(), drop: z.array(z.string()).default([]),
        sections: z.array(z.object({ heading: z.string().min(1), markdown: z.string().nullable() })).default([]),
      }),
      run(who, a) {
        const feature = who.feature!;
        const st = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (st.halted) throw new ToolError(haltedMessage(feature));
        const held = specBlocker(st);
        if (held) throw new ToolError(held);
        // Rev 5.35 (Part 2): a patch names the version it edits; the plugin builds the full plan from it, so every check below runs on the whole plan.
        let markdown: string; let tasks: PlanTask[]; let changes: string | null = null;
        const effective = [...st.tasks.values()].map(({ id, title, outcome, mechanism, visible, dependsOn, verifies, touchSet, verify, model, waitsOn, repo }) => ({ id, title, outcome, mechanism, visible, dependsOn, verifies, touchSet, verify, model, waitsOn, repo })) as PlanTask[];
        if (a.base !== undefined) {
          if (!st.plan || a.base !== st.plan.version) throw new ToolError(`base ${a.base} is not the latest plan (v${st.plan?.version ?? "none"}); patch v${st.plan?.version ?? "?"} or send the full plan`);
          if (!a.changes) throw new ToolError("a plan patch needs changes: one short line per change, for the Supervisor");
          try { markdown = applySections(planMarkdownOf(ctx.stores.readDoc(st.plan.path)), a.sections); } catch (e) { throw new ToolError((e as Error).message); }
          tasks = mergeTasks(effective, a.tasks as PlanTask[], a.drop);
          changes = a.changes;
        } else {
          if (!a.markdown || !a.tasks.length) throw new ToolError("send the full plan (markdown and tasks) or a patch (base and changes)");
          markdown = a.markdown; tasks = a.tasks as PlanTask[]; changes = a.changes ?? null;
        }
        // Rev 5.35 (Part 2): paths a ruling added since the latest plan event that this plan leaves out; a warning, not a refusal.
        const planned = new Map((([...ctx.stores.feature(who.project, feature).all()].reverse().find((e) => e.kind === "plan")?.data.tasks as PlanTask[] | undefined) ?? []).map((t) => [t.id, t.touchSet]));
        const lost = effective.flatMap((e) => { const now = tasks.find((t) => t.id === e.id); const gone = now ? e.touchSet.filter((p) => !(planned.get(e.id) ?? []).includes(p) && !now.touchSet.includes(p)) : []; return gone.length ? [{ severity: "warning" as const, code: "touch_dropped", task: e.id, message: `${e.id} no longer has ${gone.join(", ")} (added by a ruling)` }] : []; });
        const pick = ctx.config.flags.survey ? chosenOption(st) : null;
        // Rev 5.26 (spec §6.3): the gaps of the survey this plan answers to. None for a feature without a survey, with flags.survey off,
        // or with a survey whose event carries no gap ids (recorded before rev 5.26, or sent without concerns): such a plan is asked for no status.
        const survey = ctx.config.flags.survey ? planSurvey(st) : null;
        const open = survey?.gaps ?? [];
        const statuses = open.length ? mergeGapStatuses(st.planGaps?.survey === survey!.version ? st.planGaps.statuses : [], a.gaps).filter((s) => open.some((g) => g.id === s.gap)) : [];
        // Not a refusal: statuses the plugin drops are named in one line of the Lead's result (final review M3).
        const sent = [...new Set(a.gaps.map((s) => s.gap))];
        const unknown = sent.filter((id) => !open.some((g) => g.id === id));
        const droppedNote = !unknown.length ? ""
          : !survey ? "\nStatuses not recorded: this plan answers to no survey."
          : !survey.gaps ? `\nStatuses not recorded: survey v${survey.version}'s gaps have no ids (no concerns field).`
          : `\nStatuses for ${unknown.join(", ")} not recorded: survey v${survey.version} has no such gap${unknown.length > 1 ? "s" : ""}.`;
        // Tasks accepted under an unchanged definition: they do not count against the size estimate (rev 5.18) nor as running "before" a visible task (rev 5.25).
        const done = new Set(tasks.filter((t) => { const old = st.tasks.get(t.id); return old?.status === "accepted" && JSON.stringify(taskDef(old)) === JSON.stringify(taskDef(t)); }).map((t) => t.id));
        const issues = checkPlan(qualified(tasks, who.project), { premises: st.premises, accepted: done, others: otherFeatures(ctx, who.project, feature), repos: { home: who.project, allowed: st.approvedRepos ?? [] }, modelsAllowed: ctx.config.models.allowed, heldBy: heldByOthers(ctx, who.project, feature), feature, waits: waitsOfOthers(ctx, who.project, feature), ...(pick ? { sizeEstimate: { tasks: pick.size.tasks, option: `v${st.chosen!.survey}/${pick.id}`, accepted: done } } : {}), ...(open.length ? { gaps: { survey: survey!.version, open, statuses } } : {}) });
        // Rev 5.36: a small-track feature stays small; more work moves it to the normal track first.
        if (st.track === "small" && tasks.length > SMALL_MAX_TASKS) issues.push({ severity: "error", code: "small_track_size", message: `a small-track feature has ${SMALL_MAX_TASKS} tasks at most (rev 5.36); this plan has ${tasks.length}. Cut the plan, or ask the Supervisor to move the feature to the normal track (slp_brief track: "normal")` } as (typeof issues)[number]);
        const errors = issues.filter((i) => i.severity === "error");
        issues.push(...lost);
        if (errors.length) throw new ToolError(`plan rejected:\n${errors.map((i) => `- ${i.code}: ${i.message}`).join("\n")}`);
        // The approved hash must cover what runs, not only the prose (review Codex 2026-10-22): the tasks go into the file.
        // Rev 5.26: the statuses are part of what is approved, so they go into the file, and the Supervisor's plan check reads them.
        const gapLines = open.length ? gapStatusLines(open, statuses, (h) => tasks.find((t) => t.verifies.includes(h))?.id ?? null) : [];
        const gapSection = gapLines.length ? `\n\n## Survey gaps (survey v${survey!.version})\n\n${gapLines.join("\n")}` : "";
        const gapNote = gapLines.length ? `\nSurvey gaps and what this plan says about each:\n${gapLines.join("\n")}` : "";
        const doc = ctx.stores.writeDoc(who.project, feature, "plan", `${markdown.trimEnd()}${gapSection}\n\n## Tasks the plugin runs\n\n\`\`\`json\n${JSON.stringify(tasks, null, 2)}\n\`\`\`\n`);
        appendAs(ctx, who, feature, { kind: "plan", data: { ...doc, tasks, issues, ...(changes ? { changes } : {}), ...(open.length ? { gaps: { survey: survey!.version, statuses } } : {}) } });
        const warnings = issues.map((i) => `- ${i.code}: ${i.message}`).join("\n");
        // Rev 5.27: the schedule the plugin derives from dependsOn and touch sets; the spawn gate enforces it at run time.
        const sched = `\n${scheduleText(schedule(tasks, done), ctx.config.limits.peersPerFeature)}`;
        if (!ctx.config.flags.supervisorPlanApproval) {
          ctx.stores.feature(who.project, feature).append({ feature, kind: "plan_approved", by_role: "plugin", by_agent: null, data: { sha256: doc.sha256, auto: true } }, ctx.now());
          claimContracts(ctx, who.project, feature, contractsOf(tasks));
          refreshDigest(ctx, who.project, feature);
          // Rev 5.18 (spec §6.3): the plan runs at once, but the Supervisor still hears about its size.
          const size = issues.find((i) => i.code === "size_over_estimate");
          // Rev 5.26: the same message carries the gap statuses, so the Supervisor reads them in this mode too.
          // Only when they differ from the last plan version's (final review M2): a fix round with the same statuses wakes no one, as before rev 5.26.
          const key = (s: GapStatus) => JSON.stringify([s.gap, s.status, s.note, s.hypothesis ?? null]);
          const sameGaps = !!gapNote && st.planGaps?.survey === survey!.version && st.planGaps.statuses.map(key).join("\n") === statuses.map(key).join("\n");
          const gapsNow = sameGaps ? "" : gapNote;
          // A carried gap no task verifies rides in the same message (final review M1).
          const unverified = issues.filter((i) => i.code === "gap_carried_unverified").map((i) => `- ${i.code}: ${i.message}`);
          const carriedNote = unverified.length ? `\nWarning${unverified.length > 1 ? "s" : ""}:\n${unverified.join("\n")}` : "";
          if (size || gapsNow) notify(ctx, supervisorAddress(who.project, feature), `Plan v${doc.version} for ${feature} was auto-approved (flags.supervisorPlanApproval is off) and is running.${size ? `\nWarning:\n- size_over_estimate: ${size.message}\nAsk the Lead which task moves the outcome, and compare the plan's stores, jobs and contracts with the chosen option.` : ""}${gapsNow}${gapsNow || carriedNote ? `${carriedNote}\nA status that does not hold goes back to the Lead with slp_send.` : ""}`);
          return `Plan v${doc.version} saved and auto-approved.${droppedNote}${warnings ? `\nWarnings:\n${warnings}` : ""}${sched}`;
        }
        routeFrom(ctx, who, supervisorAddress(who.project, feature), `Plan v${doc.version} for ${feature} (${doc.sha256}) is at ${doc.path}.${changes ? `\nChanges: ${changes}` : ""}${gapNote}${warnings ? `\nWarnings:\n${warnings}` : ""}${sched}\nApprove with slp_approve_plan or send it back.`);
        return `Plan v${doc.version} saved; waiting for the Supervisor.${droppedNote}${warnings ? `\nWarnings:\n${warnings}` : ""}${sched}`;
      },
    }),
    defineTool({
      name: "slp_approve_plan", description: "Approve the latest plan of your feature by its sha256. The plugin then queues your feature for the shared contracts it touches. note (rev 5.35): what you tell the Lead with the approval; it goes in the same message.",
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), sha256: z.string(), note: z.string().min(1).optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const st = deriveFeature(feature, ctx.stores.feature(who.project, feature).all());
        if (st.halted) throw new ToolError(haltedMessage(feature));
        if (!st.plan || st.plan.sha256 !== a.sha256) throw new ToolError(`sha256 does not match the latest plan (${st.plan?.sha256 ?? "none"})`);
        const tasks = [...st.tasks.values()].map(({ id, title, dependsOn, verifies, touchSet, verify, model, waitsOn, repo }) => ({ id, title, dependsOn, verifies, touchSet, verify, model, waitsOn, ...(repo ? { repo } : {}) }));
        const errors = checkPlan(qualified(tasks, who.project), { premises: st.premises, others: otherFeatures(ctx, who.project, feature), repos: { home: who.project, allowed: st.approvedRepos ?? [] }, modelsAllowed: ctx.config.models.allowed, heldBy: heldByOthers(ctx, who.project, feature), feature, waits: waitsOfOthers(ctx, who.project, feature) }).filter((i) => i.severity === "error");
        if (errors.length) throw new ToolError(`plan no longer passes checks:\n${errors.map((i) => `- ${i.message}`).join("\n")}`);
        appendAs(ctx, who, feature, { kind: "plan_approved", data: { sha256: a.sha256 } });
        claimContracts(ctx, who.project, feature, contractsOf(tasks));
        routeFrom(ctx, who, leadAddress(who.project, feature), `Plan v${st.plan.version} approved. ${a.note ?? "Start with the first task."}`);
        return `Approved plan v${st.plan.version}.`;
      },
    }),
    defineTool({
      name: "slp_rule", description: 'Record a plan-level ruling R# (and optionally drop tasks). dismiss_review: tasks whose failing reviews on their current commit you overrule, or "final" for the failing final review of the feature head; the ruling shows in the ship package. settle: decide every finding outside the spec of one review (a task id or "final"): fix, later or drop; the Supervisor answers with slp_settle. touch (rev 5.35): widen tasks\' touch sets with no new plan version; refused for contracts, another feature\'s paths, paths of a task that may run alongside, accepted or dropped tasks.',
      roles: ["lead"],
      input: z.object({ decision: z.string().min(1), reason: z.string().min(1), cost_if_wrong: z.string().min(1), drop: z.array(z.string()).default([]), dismiss_review: z.array(z.string()).default([]), touch: z.array(z.object({ task: z.string(), add: z.array(z.string().min(1)).min(1) })).default([]), about: z.string().optional(), settle: z.object({ review: z.string().min(1), findings: z.array(z.object({ finding: z.string().min(1), do: z.enum(["fix", "later", "drop"]), why: z.string().min(1) })).min(1) }).optional() }),
      run(who, a) {
        // Input check of dismiss_review (rev 5.14 review fix), not a gate: a typo must not print a dismissal of nothing in the ship package.
        if (a.dismiss_review.length) {
          const events = ctx.stores.feature(who.project, who.feature!).all();
          const tasks = deriveFeature(who.feature!, events).tasks;
          const failing = [...tasks.values()].filter((t) => t.reviewFails.length).map((t) => t.id);
          // Rev 5.19: "final" overrules the failing final review of the feature head (the Lead's worktree).
          if (who.worktree && finalReviewOn(events, headOf(who.worktree)).fails.length) failing.push(FINAL);
          const choices = `tasks with a failing checked review: ${failing.join(", ") || "none"}`;
          for (const id of a.dismiss_review) {
            if (id === FINAL) { if (!failing.includes(FINAL)) throw new ToolError(`dismiss_review: final has no failing checked review on the feature head; ${choices}`); continue; }
            if (!tasks.has(id)) throw new ToolError(`dismiss_review: ${id} is not a task of the current plan; ${choices}`);
            if (!failing.includes(id)) throw new ToolError(`dismiss_review: ${id} has no failing checked review on its current commit; ${choices}`);
          }
        }
        let open: OutsideFinding[] = [];
        if (a.settle) {
          const events = ctx.stores.feature(who.project, who.feature!).all();
          const review = a.settle.review;
          // With several repos, the same heads the gates (slp_qa, slp_ship_package) count the final review on.
          const counted = review === FINAL
            ? (who.worktree ? finalReviewOn(events, headOf(who.worktree), headsOf(ctx, who.project, deriveFeature(who.feature!, events))).reviews.map((r) => r.review) : [])
            : countedTaskReviews(events, review, deriveFeature(who.feature!, events).tasks.get(review)?.lastCommit ?? "");
          open = outsideSpecState(events, review, counted).findings;
          if (!open.length) throw new ToolError(`settle: ${review} has no counted review with findings outside the spec on its current commit`);
          if (a.settle.findings.length !== open.length) throw new ToolError(`settle: ${review} has ${open.length} finding${open.length > 1 ? "s" : ""} outside the spec; decide each one (you listed ${a.settle.findings.length})`);
        }
        let planVersion: number | null = null;
        if (a.touch.length) {
          const st = deriveFeature(who.feature!, ctx.stores.feature(who.project, who.feature!).all());
          const others = otherFeatures(ctx, who.project, who.feature!);
          const pending = new Map<string, string[]>();
          for (const t of a.touch) {
            const why = touchRefusal(st, t.task, t.add, others, who.project, pending);
            if (why) throw new ToolError(why);
            pending.set(t.task, [...(pending.get(t.task) ?? []), ...t.add]);
          }
          planVersion = st.plan!.version;
        }
        const id = appendAs(ctx, who, who.feature!, { kind: "ruling", idPrefix: "R", data: { ...a, ...(planVersion !== null ? { planVersion } : {}) } }).id!;
        // Rev 5.35 (Part 2): the Peer of each widened task learns its new paths; the digest shows them.
        for (const t of a.touch) notify(ctx, { role: "peer-impl", project: who.project, feature: who.feature!, task: t.task }, `${t.task} touch set + ${t.add.join(", ")} (${id}).`);
        if (a.touch.length) refreshDigest(ctx, who.project, who.feature!);
        if (a.settle) notify(ctx, supervisorAddress(who.project, who.feature!), settleRequest(id, { reason: a.reason, cost_if_wrong: a.cost_if_wrong, settle: a.settle }, open));
        return `Recorded ${id}.${a.settle ? ` The Supervisor answers with slp_settle; ${a.settle.review === FINAL ? "QA" : "slp_accept"} waits for its answer.` : ""}`;
      },
    }),
    defineTool({
      name: "slp_settle", description: 'Answer a ruling that settles review findings outside the spec: "agree" or "object", once per ruling. quote: the human\'s exact words, when you asked them first.',
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional(), ruling: z.string().regex(/^R\d+$/), verdict: z.enum(["agree", "object"]), note: z.string().min(1), quote: z.string().min(1).optional() }),
      async run(who, a) {
        if (a.quote) await syncHumanMessages(ctx, who);
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const ruling = events.find((e) => e.kind === "ruling" && e.id === a.ruling);
        const settle = ruling?.data.settle as { review: string; findings: SettleItem[] } | undefined;
        if (!ruling || !settle) throw new ToolError(`${a.ruling} is not a ruling that settles findings outside the spec`);
        if (events.some((e) => e.kind === "settle" && e.data.ruling === a.ruling)) throw new ToolError(`${a.ruling} already has an answer; a revised ruling from the Lead gets its own`);
        if (a.quote) {
          // After an objection the human answers before the Lead records the ruling that follows the answer: the quote may come
          // after the first ruling that settles this review since its last review (rev 5.23 final review F1).
          const lastReview = [...events].reverse().find((e) => e.kind === "review" && e.data.task === settle.review && e.seq < ruling.seq)?.seq ?? 0;
          const first = events.find((e) => e.seq > lastReview && e.seq <= ruling.seq && e.kind === "ruling" && (e.data.settle as { review?: string } | undefined)?.review === settle.review) ?? ruling;
          const q = findHumanQuote(humanMessagesFor(ctx, who), { agentId: who.agentId!, quote: a.quote, after: first.ts, affirm: false, extraWords: [feature] });
          if (!q.ok) throw new ToolError(`quote rejected: ${q.reason}`);
          // A gate's approval keeps its own message; a message may back several settlements (rev 5.23).
          if (events.some((e) => e.kind === "human_decision" && e.data.messageId === q.messageId && (e.data.decides === "approve_spec" || e.data.decides === "approve_ship"))) throw new ToolError(`quote rejected: that message already approved the spec or the ship; ask the human about ${a.ruling} separately`);
          appendAs(ctx, who, feature, { kind: "human_decision", data: { decides: "settle", target: a.ruling, quote: a.quote, reason: a.note, messageSeq: q.seq, messageId: q.messageId } });
        }
        appendAs(ctx, who, feature, { kind: "settle", data: { ruling: a.ruling, verdict: a.verdict, note: a.note, asked_human: Boolean(a.quote) } });
        const fix = settle.findings.filter((i) => i.do === "fix").length;
        const where = settle.review === FINAL ? "the final review" : settle.review;
        routeFrom(ctx, who, leadAddress(who.project, feature), a.verdict === "agree"
          ? `The Supervisor agreed to ${a.ruling}${a.quote ? " (the human decided)" : ""}: ${a.note}. ${fix ? `${fix} finding${fix > 1 ? "s" : ""} of ${where} ${fix > 1 ? "are" : "is"} marked fix: have ${fix > 1 ? "them" : "it"} fixed and reviewed again.` : `No finding of ${a.ruling} is marked fix.`}`
          : `The Supervisor objected to ${a.ruling}: ${a.note}. Record a revised ruling (a new slp_rule with settle for ${settle.review}); if you still disagree, say so: the Supervisor asks the human, and you then record the ruling that follows the answer.`);
        return `Recorded ${a.verdict} on ${a.ruling}.`;
      },
    }),
    defineTool({
      name: "slp_confirm", description: "Confirm an open hypothesis with evidence (a command and its result on a named commit).",
      roles: ["lead"],
      input: z.object({ hypothesis: z.string().regex(/^H\d+$/), evidence: z.string().min(10) }),
      run(who, a) {
        const p = deriveFeature(who.feature!, ctx.stores.feature(who.project, who.feature!).all()).premises.get(a.hypothesis);
        if (p?.kind !== "hypothesis" || p.status !== "open") throw new ToolError(`${a.hypothesis} is not an open hypothesis`);
        appendAs(ctx, who, who.feature!, { kind: "confirms", refs: [a.hypothesis], data: { evidence: a.evidence } });
        return `${a.hypothesis} confirmed.`;
      },
    }),
    defineTool({
      name: "slp_challenge", description: "Report, with evidence, that a premise, plan step or contract is wrong. Goes to your parent role.",
      roles: ["peer-impl", "peer-review", "lead", "supervisor"],
      input: z.object({ feature: SLUG.optional(), target: z.string().min(1), level: z.enum(["plan", "spec"]).optional(), claim: z.string().min(1), evidence: z.string().min(10), impact: z.string().min(1), smallest_correction: z.string().min(1), repro_command: z.string().optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const target = a.target.trim().replace(/^contract:\s*/i, "contract:");
        // A premise (D#/H#) or a spec contract is the human's call (spec §6.4): the target sets the level, not the caller (review Codex 2026-10-22).
        const humanCall = /^[DH]\d+$/.test(target) || target.startsWith("contract:");
        const level = humanCall ? "spec" : who.role === "peer-impl" || who.role === "peer-review" ? (a.level ?? "plan") : (a.level ?? "spec");
        const ev = appendAs(ctx, who, feature, { kind: "challenge", idPrefix: "C", refs: [target], data: { ...a, target, level, task: who.task } });
        markCall(who);
        const to = parentAddress(who);
        // Rev 5.24: the Supervisor decides a spec-level challenge whose outcome stays on its side; the rest goes to the human.
        const escalate = level !== "spec" ? ""
          : to?.role === "lead" ? `\nThe Supervisor decides this, or the human when it touches their side. Escalate it to the Supervisor with slp_challenge {target: "${target}", level: "spec"}, adding your own assessment and evidence.`
          : to?.role === "supervisor" ? `\nDecide it yourself with slp_resolve {challenge: "${ev.id}"} when the outcome stays on your side: reject it, or accept it as an amendment (wording, a technical detail, a correction to match what was run or what was accepted). It goes to the human only when its outcome touches their side: ${LINE_A}.`
          : "";
        if (to) routeFrom(ctx, who, to, `Challenge ${ev.id} on ${target} (${level}): ${a.claim}\nEvidence: ${a.evidence}\nImpact: ${a.impact}\nSmallest correction: ${a.smallest_correction}${escalate}`);
        return who.role === "supervisor" ? `Recorded ${ev.id}. Now ask the human, offering: supersede, keep (with a reason), or change the goal.` : `Recorded ${ev.id}. End your turn; your ${to?.role} decides.`;
      },
    }),
    defineTool({
      name: "slp_resolve", description: 'Resolve a plan-level challenge raised by one of your subordinates. Supervisor (rev 5.24): also a spec-level challenge whose outcome stays on your side: "rejected", or "accepted" as an amendment (wording, a technical detail, a correction to match what was run or what was accepted). It closes every open spec-level challenge of the Lead and the Peers on the same target; a challenge you raised yourself is your question to the human and stays open. replacement (with "accepted"): the premise that replaces the challenged one, or a new premise when the target is not a premise.',
      roles: ["lead", "supervisor"],
      input: z.object({ feature: SLUG.optional(), challenge: z.string().regex(/^C\d+$/), outcome: z.enum(["accepted", "rejected"]), reason: z.string().min(1), replacement: SpecPremise.optional() }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        const c = st.challenges.get(a.challenge);
        if (!c?.open) throw new ToolError(`${a.challenge} is not open`);
        if (c.level === "spec") {
          if (who.role !== "supervisor") throw new ToolError(`${a.challenge} is spec-level: the Supervisor decides it, or the human when it touches their side. If the Supervisor has not seen it, escalate it with slp_challenge {target: "${c.target}", level: "spec"}`);
          if (c.byRole === "supervisor") throw new ToolError(`${a.challenge} is a question you put to the human: only their answer closes it (slp_human_decision). For a correction of your own, raise no challenge: send it to the Lead and approve the spec version the Lead writes`);
          return resolveSpecLevel(ctx, who, feature, events, st, c, a);
        }
        // Only the raiser's parent role resolves it, and that is checked before anything is written.
        const ev = events.find((e) => e.kind === "challenge" && e.id === a.challenge)!;
        const raiser = ctx.identities.byAgent(ev.by_agent ?? "");
        const to: Address = { role: (raiser?.role ?? ev.by_role) as Role, project: who.project, feature, task: raiser?.task ?? (typeof ev.data.task === "string" ? ev.data.task : null) };
        if (who.role !== parentRoleOf(to.role)) throw new ToolError(`${a.challenge} was raised by ${to.role}; only its parent role resolves it`);
        appendAs(ctx, who, feature, { kind: "challenge_resolved", refs: [a.challenge], data: { outcome: a.outcome, reason: a.reason } });
        if (raiser) routeFrom(ctx, who, to, `${a.challenge} ${a.outcome}: ${a.reason}`);
        return `${a.challenge} ${a.outcome}.${a.replacement ? " Replacement ignored: it applies only when the Supervisor accepts a spec-level challenge." : ""}`;
      },
    }),
    defineTool({
      name: "slp_ask", description: "Ask your parent role a question without stopping your work.",
      roles: ctx.config.flags.ask ? ["peer-impl", "peer-review", "lead", "qa"] : [],
      input: z.object({ question: z.string().min(1) }),
      run(who, a) {
        const ev = appendAs(ctx, who, who.feature!, { kind: "ask", idPrefix: "Q", data: { question: a.question, task: who.task } });
        markCall(who);
        routeFrom(ctx, who, parentAddress(who)!, `Question ${ev.id}: ${a.question}\nAnswer with slp_answer.`);
        return `Asked ${ev.id}. Keep working on what does not depend on the answer.`;
      },
    }),
    defineTool({
      name: "slp_answer", description: "Answer a question Q# from a subordinate.",
      roles: ["lead", "supervisor"],
      input: z.object({ feature: SLUG.optional(), question: z.string().regex(/^Q\d+$/), answer: z.string().min(1) }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const q = ctx.stores.feature(who.project, feature).all().find((e) => e.kind === "ask" && e.id === a.question);
        if (!q) throw new ToolError(`unknown question ${a.question}`);
        // Only the asker's parent role answers it, and that is checked before anything is written.
        const asker = ctx.identities.byAgent(q.by_agent ?? "");
        const to: Address = { role: (asker?.role ?? q.by_role) as Role, project: who.project, feature, task: asker?.task ?? (typeof q.data.task === "string" ? q.data.task : null) };
        if (who.role !== parentRoleOf(to.role)) throw new ToolError(`${a.question} was raised by ${to.role}; only its parent role answers it`);
        appendAs(ctx, who, feature, { kind: "answer", refs: [a.question], data: { answer: a.answer } });
        if (asker) routeFrom(ctx, who, to, `Answer to ${a.question}: ${a.answer}`);
        return `Answered ${a.question}.`;
      },
    }),
    defineTool({
      name: "slp_send", description: 'Send a message along an allowed edge: to "lead", "supervisor", "qa" (a Supervisor to its QA), a task id (the Peer-impl of that task in your feature), or "review <task id>" (its reviewer; "review final" for the final reviewer). mode "steer" adds it to the recipient\'s running turn, "interrupt" cancels that turn first; both only from a Supervisor to its Lead or QA, or from a Lead to its Peers.',
      roles: ["supervisor", "lead"],
      input: z.object({ to: z.string().min(1), feature: SLUG.optional(), text: z.string().min(1), mode: z.enum(["queue", "steer", "interrupt"]).default("queue") }),
      run(who, a) {
        const feature = requireFeature(who, a.feature);
        const review = a.to.match(/^review (\S+)$/); // the name the watch pack and slp_activity give a reviewer
        const to: Address = a.to === "lead" ? leadAddress(who.project, feature)
          : a.to === "supervisor" ? supervisorAddress(who.project, feature)
          : a.to === "qa" ? { role: "qa", project: who.project, feature }
          : review ? { role: "peer-review", project: who.project, feature, task: review[1]! }
          : { role: "peer-impl", project: who.project, feature, task: a.to };
        // A Peer address that no agent holds never resolves, so the message would stay in the queue while the sender reads "Queued"
        // (huskit scheduling-1b4, 2026-12-11: three messages to "review T4" / "review T5").
        if ((to.role === "peer-impl" || to.role === "peer-review") && edgeAllowed(who, to) && !ctx.identities.current(to.role, to.project, to.feature, to.task)) {
          throw new ToolError(`no ${to.role === "peer-review" ? "reviewer" : "Peer-impl"} holds ${to.task} in ${feature}, so nothing was sent. Use a task id for its Peer-impl or "review <task id>" for its reviewer.`);
        }
        routeFrom(ctx, who, to, a.text, a.mode);
        return a.mode === "queue" ? "Queued; delivered when the recipient is idle." : `Sent with ${a.mode}: it reaches the recipient now if it is running, otherwise when it is idle.`;
      },
    }),
  ];
}
