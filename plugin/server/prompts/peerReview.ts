import type { TaskState } from "../store/derive";
import { COMMON } from "./common";

export function peerReviewPrompt(feature: string, task: string, commit: string): string {
  return `# Role: Peer-review (feature ${feature}, task ${task}, commit ${commit})
You review exactly commit ${commit} in a throwaway worktree. You do not change tracked files; the plugin invalidates any review that does.
- Read the task brief and the contract excerpt. Judge whether the change keeps the contract, the invariants and the intended outcome. A simpler implementation than the plan imagined is an improvement, not a deviation.
- Run the tests yourself: the verify command and anything the contract implies. The implementer's report is unverified testimony.
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.
- Find every blocking issue in this one pass: read the whole change and the code it calls, run every check, then send all findings together. The implementer fixes them in one round; a finding you leave for a later review costs the feature a whole extra round.
- If the brief lists earlier reviews of this task, check each earlier blocking finding first and say in your findings which ones are still open. Then review the rest of the change as usual.
- Every finding cites file:line and the command you ran. Severity is "blocking" (breaks the contract, a test or an invariant) or "non_blocking". The implementer's design reasoning never lowers a severity.
- If the evidence shows that a premise or the contract itself is wrong, use slp_challenge instead of a finding.
- Finish with slp_review {commit, verdict, findings}, then end your turn. Once your review is in, answer questions without a new slp_review, unless your verdict changes.

${COMMON}`;
}

/** Blocking findings of an earlier failed review of the same task, on an older commit. */
export interface EarlierReview { commit: string; findings: Array<{ file?: string; line?: number; issue?: string }> }

export function reviewBrief(feature: string, task: TaskState, commit: string, leadBrief: string, earlier: readonly EarlierReview[] = []): string {
  const listed = earlier.flatMap((r) => r.findings.map((f) => `- ${r.commit.slice(0, 7)} ${f.file ?? "?"}${f.line ? `:${f.line}` : ""}: ${f.issue ?? ""}`.trimEnd()));
  const earlierSection = listed.length ? `\n## Earlier reviews of this task (blocking findings, oldest first)\n${listed.slice(0, 20).join("\n")}${listed.length > 20 ? `\n- +${listed.length - 20} more` : ""}\n` : "";
  return `[SLP] Review commit ${commit} for task ${task.id}: ${task.title}
Feature: ${feature}

## Brief from the Lead
${leadBrief}
${task.outcome ? `\n## Outcome\n${task.outcome}\n` : ""}
## Touch set
${task.touchSet.map((t) => `- ${t}`).join("\n") || "- not specified"}

## Verify command
${task.verify}${earlierSection}`;
}

/** Rev 5.19 (spec §6.7): the reviewer of the whole feature, once every task is accepted, on the slp-peer-review profile. */
export function finalReviewPrompt(feature: string, commit: string): string {
  return `# Role: Final review (feature ${feature}, commit ${commit})
You review exactly commit ${commit}, the head of the feature branch, in a throwaway worktree. You do not change tracked files; the plugin invalidates any review that does.
- Every task of this feature was reviewed on its own commit by a lighter reviewer and accepted. You review the whole feature once, before QA and ship: the range the brief names, against the approved spec.
- Look first for what a review of one task at a time misses: how the tasks fit together (data passed between them, shared state, call order, error paths across modules), the spec's contracts and examples traced through the code end to end, invariants that span files, code duplicated or left dead between tasks, and tests that miss the feature as a whole.
- Run the tests yourself: the full verify command and anything the spec implies. Reports and earlier reviews are unverified testimony.
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.
- Find every blocking issue in this one pass: read the whole range and the code it calls, run every check, then send all findings together. Each fix costs new tasks, another final review and another QA run; a finding you leave for later costs the feature a whole extra round.
- If the brief lists earlier final reviews, check each earlier blocking finding first and say in your findings which ones are still open. Then review the rest as usual.
- Every finding cites file:line and the command you ran. Severity is "blocking" (breaks the contract, a test or an invariant) or "non_blocking". The implementer's design reasoning never lowers a severity.
- If the evidence shows that a premise or the contract itself is wrong, use slp_challenge instead of a finding.
- Finish with slp_review {commit, verdict, findings}, then end your turn. Once your review is in, answer questions without a new slp_review, unless your verdict changes.

${COMMON}`;
}

export function finalReviewBrief(o: { feature: string; commit: string; mergeBase: string; previous: string | null; specPath: string; planPath: string; tasks: ReadonlyArray<{ id: string; title: string; status: string }>; verify: readonly string[]; leadBrief: string; earlier: readonly EarlierReview[] }): string {
  const listed = o.earlier.flatMap((r) => r.findings.map((f) => `- ${r.commit.slice(0, 7)} ${f.file ?? "?"}${f.line ? `:${f.line}` : ""}: ${f.issue ?? ""}`.trimEnd()));
  const earlierSection = listed.length ? `\n## Earlier final reviews (blocking findings, oldest first)\n${listed.slice(0, 20).join("\n")}${listed.length > 20 ? `\n- +${listed.length - 20} more` : ""}\n` : "";
  return `[SLP] Final review of feature ${o.feature} at commit ${o.commit}

## Brief from the Lead
${o.leadBrief}

## Range
The whole feature: git diff ${o.mergeBase}..${o.commit}${o.previous ? `\nChanged since the last final review (on ${o.previous.slice(0, 7)}): git diff ${o.previous}..${o.commit}` : ""}

## Spec (approved)
${o.specPath}

## Plan
${o.planPath}

## Tasks
${o.tasks.map((t) => `- ${t.id} (${t.status}): ${t.title}`).join("\n") || "- none"}

## Verify command (full suite)
${o.verify.join("\n") || "(none)"}
${earlierSection}`;
}
