import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { appendAs, appendPlugin, notify, repoOf, requireFeature, supervisorAddress, type Ctx } from "../context";
import { runSetup } from "../evidence";
import { addWorktree, deleteBranch, git, headOf, removeWorktree, trackedChanges } from "../git";
import type { Identity } from "../identity";
import type { ToolDef } from "../mcp/server";
import { qaBrief } from "../prompts";
import { failRounds, qaBases, qaBlockers, recheckList, renderQa, type QaResult } from "../qa";
import { sectionOf } from "../specSections";
import { deriveFeature } from "../store/derive";
import type { SlpEvent } from "../store/events";
import { defineTool, ToolError } from "./define";
import { createAgent, featureBase, pipelineDeps, retireAgent, worktreePath } from "./work";

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const Evidence = z.array(z.string().min(1)).default([]);
const Example = z.object({ id: z.string().regex(/^E\d+$/), verdict: z.enum(["pass", "fail", "unclear", "blocked"]), did: z.string().min(1), saw: z.string().min(1), spec: z.string().optional(), evidence: Evidence });
const Finding = z.object({ id: z.string().regex(/^F\d+$/).optional(), kind: z.enum(["fail", "unclear", "blocked", "note"]), spec: z.string().min(1).describe('The spec sentence it is about, or "outside the spec"'), did: z.string().min(1), saw: z.string().min(1), evidence: Evidence });
/**
 * The QA run an identity belongs to. The `qa` event is written before the agent exists (spec §6.8), so it names the run by the
 * branch slp_qa picks, which the identity records once it is placed.
 */
const runOf = (events: readonly SlpEvent[], ident: Identity): SlpEvent | undefined => (ident.branch ? [...events].reverse().find((e) => e.kind === "qa" && e.data.branch === ident.branch) : undefined);
const qaNudgeKey = (agentId: string): string => `qa-nudge:${agentId}`;

export function qaTools(ctx: Ctx): ToolDef[] {
  return [
    defineTool({
      name: "slp_qa", description: "After the Lead's acceptance: start QA, which runs the approved spec end to end on the real app at the feature head and sends you its result.",
      roles: ["supervisor"],
      input: z.object({ feature: SLUG.optional() }),
      async run(who, a) {
        const feature = requireFeature(who, a.feature);
        if (!ctx.config.flags.qa) return "QA is off (flags.qa is false in ~/.slp/config.json); build the ship package without it.";
        const events = ctx.stores.feature(who.project, feature).all();
        const st = deriveFeature(feature, events);
        const lead = ctx.identities.current("lead", who.project, feature);
        if (!lead?.worktree) throw new ToolError("feature has no Lead worktree");
        const running = ctx.identities.current("qa", who.project, feature);
        if (running) throw new ToolError(`QA is already running (agent ${running.agentId}); wait for its result`);
        const blockers = qaBlockers(st);
        if (blockers.length) throw new ToolError(`not ready for QA:\n${blockers.map((b) => `- ${b}`).join("\n")}`);
        const head = headOf(lead.worktree);
        const round = events.filter((e) => e.kind === "qa").length + 1;
        const evidenceDir = join(ctx.stores.featureDir(who.project, feature), "qa", String(round));
        const md = ctx.stores.readDoc(st.spec!.path);
        const prompt = qaBrief({ feature, round, commit: head, specPath: st.spec!.path, examples: sectionOf(md, "Examples") ?? "", run: sectionOf(md, "Run"), evidenceDir, recheck: recheckList(events) });
        const branch = `slp/${feature}/qa-${round}-${randomUUID().slice(0, 8)}`;
        let recorded = false;
        // Spec §6.8 order: worktree, setup, evidence folder, the qa event, then the agent. A refusal before the event leaves nothing behind.
        const beforeStart = () => {
          mkdirSync(evidenceDir, { recursive: true });
          appendAs(ctx, who, feature, { kind: "qa", data: { round, commit: head, worktree: worktreePath(ctx, who.project, branch), branch, evidenceDir } });
          recorded = true;
        };
        try {
          await createAgent(ctx, "qa", { project: who.project, feature, task: null, placement: { kind: "worktree", branch, base: head }, reviewCommit: head, parent: who.agentId, title: `[QA ${round}] ${feature}`, prompt, setup: st.approvedSetup, beforeStart });
        } catch (error) {
          if (recorded) {
            // The run is recorded but has no agent: close the round, so the next slp_qa starts the next one.
            const reason = `QA could not start: ${error instanceof Error ? error.message : String(error)}`;
            appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_invalid", round, agentId: null, reason, summary: `QA round ${round} invalid: ${reason.slice(0, 120)}` } });
            rmSync(evidenceDir, { recursive: true, force: true });
          }
          throw error;
        }
        return `QA round ${round} started on ${head.slice(0, 7)}. End your turn; the plugin sends you the result as "[SLP qa #${round} · ${feature}]".`;
      },
    }),
    defineTool({
      name: "slp_qa_result", description: "Submit the QA run once, after testing everything: a verdict for every E# row, every other point that is not a pass (F#), and what you checked from the spec.",
      roles: ["qa"],
      input: z.object({ commit: z.string(), examples: z.array(Example).min(1), findings: z.array(Finding).default([]), checked: z.array(z.string().min(1)).default([]) }),
      run(who, a) {
        if (a.commit !== who.reviewCommit) throw new ToolError(`you test commit ${who.reviewCommit}, not ${a.commit}`);
        const feature = who.feature!;
        const events = ctx.stores.feature(who.project, feature).all();
        const run = runOf(events, who);
        if (!run) throw new ToolError("no QA run is recorded for you");
        const want = deriveFeature(feature, events).approvedExamples ?? [];
        const got = a.examples.map((x) => x.id);
        const missing = want.filter((id) => !got.includes(id));
        const extra = got.filter((id) => !want.includes(id));
        const twice = [...new Set(got.filter((id, i) => got.indexOf(id) !== i))];
        if (missing.length || extra.length || twice.length) throw new ToolError(`examples must list each row of the spec's table once (${want.join(", ")})${missing.length ? `; missing ${missing.join(", ")}` : ""}${extra.length ? `; not in the table ${extra.join(", ")}` : ""}${twice.length ? `; twice ${twice.join(", ")}` : ""}`);
        let n = Math.max(0, ...a.findings.map((f) => (f.id ? Number(f.id.slice(1)) : 0)));
        const findings = a.findings.map((f) => ({ ...f, id: f.id ?? `F${++n}` }));
        const round = Number(run.data.round);
        const evidenceDir = String(run.data.evidenceDir);
        const result: QaResult = { round, commit: a.commit, examples: a.examples, findings, checked: a.checked, evidenceDir };
        // A copy for the human next to the evidence; the event is what counts, since QA can write in this folder.
        mkdirSync(evidenceDir, { recursive: true });
        writeFileSync(join(evidenceDir, "result.json"), JSON.stringify(result, null, 2));
        appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_submitted", round, agentId: who.agentId, result: result as unknown as Record<string, unknown>, summary: `QA round ${round} submitted` } });
        if (who.agentId) ctx.toolCalls.set(who.agentId, Date.now());
        return "Result recorded. End your turn now: the plugin checks your worktree, then passes the result to the Supervisor.";
      },
    }),
    defineTool({
      name: "slp_qa_base", description: "A second worktree at the code before this feature (the merge-base with the base branch), with setup run, to see whether a bug was there already. Called again, it returns the same one.",
      roles: ["qa"],
      input: z.object({}),
      async run(who) {
        const feature = who.feature!;
        const events = ctx.stores.feature(who.project, feature).all();
        const have = who.agentId ? qaBases(events, who.agentId).at(-1) : undefined;
        if (have) return `Base worktree: ${have.worktree} at ${have.commit.slice(0, 7)}.`;
        const run = runOf(events, who);
        if (!run) throw new ToolError("no QA run is recorded for you");
        const repo = repoOf(ctx, who.project);
        const commit = git(repo, ["merge-base", who.reviewCommit!, featureBase(ctx, who.project, feature)]).stdout.trim();
        const branch = `slp/${feature}/qa-base-${String(run.data.round)}-${randomUUID().slice(0, 8)}`;
        const path = worktreePath(ctx, who.project, branch);
        addWorktree(repo, path, branch, commit);
        const setup = deriveFeature(feature, events).approvedSetup;
        if (setup) {
          const problem = await runSetup(pipelineDeps(ctx, who.project, feature), feature, path, setup, { role: "qa", base: true });
          if (problem) { if (removeWorktree(repo, path)) deleteBranch(repo, branch); throw new ToolError(problem); }
        }
        appendPlugin(ctx, who.project, feature, { kind: "ops", data: { type: "qa_base", round: run.data.round, agentId: who.agentId, worktree: path, branch, commit, summary: `QA base worktree at ${commit.slice(0, 7)}` } });
        return `Base worktree: ${path} at ${commit.slice(0, 7)} (setup ${setup ? "done" : "not needed"}). Run the same steps there; do not change tracked files in it either.`;
      },
    }),
  ];
}

/**
 * Spec §6.8 "Plugin kiểm": a result counts only after a clean turn end; once per round, so a later or replayed turn changes nothing.
 * A failed turn discards the run even after a submission; a canceled one waits for the next turn. Catches its own errors.
 */
export async function afterQaTurn(ctx: Ctx, ident: Identity, calledTool: boolean, outcome: { kind: string; error?: { message: string } } = { kind: "completed" }): Promise<void> {
  if (!ident.feature || !ident.agentId) return;
  const feature = ident.feature;
  const agentId = ident.agentId;
  const events = ctx.stores.feature(ident.project, feature).all();
  const run = runOf(events, ident);
  if (!run) return;
  const round = Number(run.data.round);
  if (events.some((e) => (e.kind === "qa_result" || (e.kind === "ops" && e.data.type === "qa_invalid")) && e.data.round === round)) return;
  const sup = supervisorAddress(ident.project, feature);
  const invalid = async (reason: string) => {
    appendPlugin(ctx, ident.project, feature, { kind: "ops", data: { type: "qa_invalid", round, agentId, reason, summary: `QA round ${round} invalid: ${reason.slice(0, 120)}` } });
    ctx.router.dropKey(qaNudgeKey(agentId));
    notify(ctx, sup, `QA round ${round} of ${feature} is invalid: ${reason}. Nothing was recorded; call slp_qa again.`);
    await retireAgent(ctx, ident, repoOf(ctx, ident.project));
  };
  let counted = false;
  try {
    if (outcome.kind === "failed") { await invalid(`its turn ended with an error${outcome.error?.message ? ` (${outcome.error.message.slice(0, 300)})` : ""}`); return; }
    if (outcome.kind === "canceled") return; // the human stopped it; what it submitted counts after its next clean turn
    const bases = qaBases(events, agentId).map((b) => b.worktree);
    const dirty = [ident.worktree, ...bases].filter((w): w is string => !!w && existsSync(w)).flatMap((w) => trackedChanges(w).map((f) => (w === ident.worktree ? f : `base ${f}`)));
    if (dirty.length) { await invalid(`it changed tracked files (${dirty.slice(0, 5).join(", ")})`); return; }
    const sub = [...events].reverse().find((e) => e.kind === "ops" && e.data.type === "qa_submitted" && e.data.agentId === agentId && e.data.round === round);
    if (!sub) {
      if (calledTool) return; // a replayed turn, or one that asked the Supervisor
      if (ctx.nudges.shouldNudge(agentId, ctx.config.limits.noReportNudges)) {
        notify(ctx, { role: "qa", project: ident.project, feature }, "You ended your turn without slp_qa_result. Finish the run and submit it, or slp_ask the Supervisor what blocks you.", { key: qaNudgeKey(agentId) });
        return;
      }
      await invalid("it ended its turn without slp_qa_result after a reminder");
      return;
    }
    const result = sub.data.result as unknown as QaResult;
    counted = true;
    appendPlugin(ctx, ident.project, feature, { kind: "qa_result", data: { ...result, summary: `QA round ${round} on ${result.commit.slice(0, 7)}` } as unknown as Record<string, unknown> });
    ctx.router.dropKey(qaNudgeKey(agentId));
    const rounds = failRounds(ctx.stores.feature(ident.project, feature).all());
    const limit = ctx.config.limits.qaRounds;
    const next = rounds >= limit
      ? `\n${rounds} QA rounds in a row still fail (limits.qaRounds ${limit}): tell the human and let them choose: fix more, or ship with these points.`
      : rounds ? `\nOpen the evidence of each fail point, then send all of them to the Lead in one slp_send (round ${rounds} of ${limit} with a fail).`
      : "\nNo fail: ask the human about any unclear point, then build the ship package.";
    ctx.router.enqueue(sup, `[SLP qa #${round} · ${feature}] ${renderQa(result)}${next}`);
    void ctx.router.flush().catch((e) => ctx.log("router flush failed", e));
    await retireAgent(ctx, ident, repoOf(ctx, ident.project));
  } catch (error) {
    if (counted) { ctx.log(`QA round ${round} of ${feature} counted, but retiring ${agentId} failed`, error); return; }
    await invalid(`the plugin could not check it: ${error instanceof Error ? error.message : String(error)}`).catch((e) => ctx.log(`could not record the invalid QA run of ${agentId}`, e));
  }
}
