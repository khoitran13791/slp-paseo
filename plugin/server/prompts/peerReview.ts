import type { TaskState } from "../store/derive";
import { COMMON } from "./common";

export function peerReviewPrompt(feature: string, task: string, commit: string): string {
  return `# Role: Peer-review (feature ${feature}, task ${task}, commit ${commit})
You review exactly commit ${commit} in a throwaway worktree. You do not change tracked files; the plugin invalidates any review that does.
- Read the task brief and the contract excerpt. Judge whether the change keeps the contract, the invariants and the intended outcome. A simpler implementation than the plan imagined is an improvement, not a deviation.
- Run the tests yourself: the verify command and anything the contract implies. The implementer's report is unverified testimony.
- Rev 5.29: list every existing test the change edits, skips or deletes, and every mock it adds to one. Each needs a reason: a spec line that changes that behaviour, named in the Peer's report. Also look for code outside the task changed only so that a test passes. Without a reason, it is a finding; when it hides a broken spec line, it is blocking with repro: the old test run against this commit (git show <base>:<test file> into a scratch file).
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.
- Find every blocking issue in this one pass: read the whole change and the code it calls, run every check, then send all findings together. The implementer fixes them in one round; a finding you leave for a later review costs the feature a whole extra round.
- If the brief lists earlier reviews of this task, check each earlier blocking finding first: run its repro, run the tests the fix adds for its rule, and look at its instances; say in your findings which ones are still open. From the second review of a task the brief has a "## Scope" section: keep to it.
- Every finding cites file:line and the command you ran, and its issue starts with its level, for example "[high] ...":
  - critical: data lost or corrupted, a security hole, a crash, or the main flow broken.
  - high: a user gets a wrong result, or the verify command, a test or a contract fails.
  - medium or low: everything else, including a case a real user almost never meets (an input at the far edge of what the UI or API allows, such as year 10000, a 10-second span or one exact window width) unless the spec or its Examples name it. Such a rare case is at most medium, unless it loses data or opens a security hole.
- Severity says whether the spec covers the finding (rev 5.23):
  - "blocking": the code breaks a line of the spec, and a real user or caller can meet it. The plugin refuses a blocking finding without spec, trigger, repro or rule (rev 5.28):
    - spec: that line: a contract (C3), an Example (E18), a decision (D11), "verify" for the verify command, or the line of the spec that keeps old behaviour. A variant the spec does not describe is not that line.
    - trigger: "normal" (a user or caller meets it in ordinary use), "uncommon" (real but infrequent: a dependency fails, a retry, a slow network, a second tab) or "contrived" (input the UI or API does not produce in normal use, an exact timing window, a second process in a narrow window, an environment set up wrong on purpose, access an attacker would not have; seen in our runs: year 10000, a block from 23:59:30 to 23:59:59, one exact window width). An uncommon finding blocks only with loss: which stored data is lost or corrupted, and how (rev 5.36; a stale screen, a wrong message or a request that must be retried is not a loss). A contrived finding blocks only with exploit: who attacks, with what access a real attacker has, and what is lost. Otherwise file it by level: "outside_spec" if you rate it critical or high, "non_blocking" if medium or low.
    - repro: a command that shows the problem on this exact commit, such as a failing test or a script that prints the wrong value. Save any file it needs outside your worktree (for example under "$TMPDIR") and pass its absolute path in repro_files: the plugin copies it for the Peer.
    - rule: one sentence naming the rule the code breaks, for example "every path that accepts image bytes checks the header for each format". Then search the diff and the code it calls for every place that breaks the same rule, and list them in instances as file:line.
  - "outside_spec": you rate it critical or high and cannot name a spec line. It does not fail the review: the Lead and the Supervisor decide whether to fix it now, later, or not at all.
  - "non_blocking": medium and low. The Lead decides them.
- The verdict is "fail" only when a finding is blocking, and "pass" otherwise. The implementer's design reasoning never lowers a level.
- The command runner refuses commands that contain rm -f or rm -rf (seen in real runs). Put scratch files in a directory from mktemp -d and leave it there; do not clean up with rm.
- If the evidence shows that a premise or the contract itself is wrong, use slp_challenge instead of a finding.
- Finish with slp_review {commit, verdict, findings}, then end your turn. Once your review is in, answer questions without a new slp_review, unless your verdict changes.

${COMMON}`;
}

/** Rev 5.28 (Part 3): from the second review of a task, the reviewer checks the earlier findings, the fix, and serious problems elsewhere. Rev 5.20 had 3. */
export const SCOPED_AFTER_FAILS = 1;

/** Rev 5.23: what the Lead and the Supervisor agreed to fix, so the next reviewer checks each one. */
const agreedFixesSection = (lines: readonly string[]): string => lines.length ? `\n## Agreed to fix\nThe Lead and the Supervisor agreed these are fixed in this commit. Check each one; one that is not fixed is a finding.\n${lines.join("\n")}\n` : "";

/** Blocking findings of an earlier failed review of the same task, on an older commit. */
/** A blocking finding of an earlier failed review. Rev 5.28: with the evidence it was filed with; older ones have none. */
export interface EarlierFinding { file?: string; line?: number; issue?: string; spec?: string; trigger?: string; repro?: string; repro_files?: string[]; rule?: string; instances?: string[] }
/** Blocking findings of an earlier failed review of the same task, on an older commit. */
export interface EarlierReview { commit: string; findings: EarlierFinding[] }

/** Rev 5.28 (Part 3): one entry per earlier finding, with what a re-review checks it by. */
export function earlierLines(r: EarlierReview): string[] {
  return r.findings.map((f) => [
    `- ${r.commit.slice(0, 7)} ${f.file ?? "?"}${f.line ? `:${f.line}` : ""}: ${f.issue ?? ""}`.trimEnd(),
    ...(f.rule ? [`  rule: ${f.rule}`] : []),
    ...(f.repro ? [`  repro: ${f.repro}${f.repro_files?.length ? ` (files: ${f.repro_files.join(", ")})` : ""}`] : []),
    ...(f.instances?.length ? [`  instances: ${f.instances.join(", ")}`] : []),
  ].join("\n"));
}

/** Rev 5.30: a pre-review's findings, as sent to the Peer; the reviewer gets the text, not just the count the Lead hears. */
export interface PreReview { commit: string; findings: Array<{ file?: string; line?: number; issue?: string; command?: string; trigger?: string }> }
const prereviewSection = (pres: readonly PreReview[]): string => {
  const lines = pres.flatMap((p) => p.findings.map((f) => `- ${p.commit.slice(0, 7)} ${f.file ?? "?"}${f.line ? `:${f.line}` : ""}: ${f.issue ?? ""} (ran: ${f.command ?? "?"}; ${f.trigger ?? "?"})`));
  return lines.length ? `\n## Pre-review findings\nA fresh-context pre-review sent these to the Peer before its report; they block nothing on their own. The Peer's report says, per finding, what it fixed (with its test) or why it left it. Check the fixes; one that is wrong, or one left without a good reason that breaks a spec line, is a finding by the usual rules.\n${lines.join("\n")}\n` : "";
};

export function reviewBrief(feature: string, task: TaskState, commit: string, leadBrief: string, earlier: readonly EarlierReview[] = [], settled: readonly string[] = [], agreedFixes: readonly string[] = [], mergeCommit: string | null = null, prereviews: readonly PreReview[] = []): string {
  const listed = earlier.flatMap(earlierLines);
  const earlierSection = listed.length ? `\n## Earlier reviews of this task (blocking findings, oldest first)\n${listed.slice(0, 20).join("\n")}${listed.length > 20 ? `\n- +${listed.length - 20} more` : ""}\n` : "";
  // Rev 5.23: what the Lead and the Supervisor agreed to leave, so a later review does not open it again.
  const settledSection = settled.length ? `\n## Settled outside the spec\nThe Lead and the Supervisor agreed to leave these. Report one of these again only if this diff changes it.\n${settled.join("\n")}\n` : "";
  // Rev 5.20: from the fourth review of a task, the reviewer checks what is still open and what the last fix changed, not the whole change again.
  const last = earlier.at(-1)?.commit;
  // Rev 5.28 (Part 3): fresh full re-reviews were the noisiest variant in the research, and findings missed earlier in unchanged code were 14% of later rounds.
  const fails = earlier.length;
  // Rev 5.28 (Part 3): after a merge, item 2 points at the merge scope below: git diff last..commit would include the merged-in code.
  const fixItem = mergeCommit ? `The fix: what the Peer changed in and after the merge, as the "## Scope (after a merge)" section below says. Code the merge brought in is not this task's work.` : `The fix: git diff ${last}..${commit}. Read all of it; a new finding there follows the usual rules.`;
  const scopeSection = fails >= SCOPED_AFTER_FAILS && last ? `\n## Scope (review ${fails + 1} of this task)\nThis task failed ${fails} review${fails === 1 ? "" : "s"}. This review covers three things:\n1. Each earlier blocking finding above: run its repro and the tests the fix adds for its rule, and look at its instances. One still open is a finding again; start its issue with "still open (<commit> <file:line>)".\n2. ${fixItem}\n3. Code this fix did not change: a finding there blocks only with trigger "normal" or "uncommon" and only for lost or corrupted data, a security hole, a crash or the main flow broken. Anything else there is "outside_spec" or "non_blocking".\n${fails >= 2 ? `Hard limit (review 3 on): a finding blocks only when it is still open or critical. File every other new finding as "non_blocking" and keep its level in the issue ("[high] ..."): it becomes an open item the Lead and the Supervisor decide before the final review. The plugin refuses any other blocking finding (rev 5.36).\n` : ""}` : "";
  // Rev 5.27 (spec Part 3): after a merge (the queue's, or a merge_base task's), the reviewer checks what the Peer did: the resolution and any fix after it.
  const mergeSection = mergeCommit ? `\n## Scope (after a merge)\nA branch was merged into this task (the feature branch by the merge queue, or the base branch for a merge_base task). Review only what the Peer changed in and after that merge: the conflict resolution (git show --remerge-diff ${mergeCommit})${mergeCommit !== commit ? ` and the commits after the merge (git diff ${mergeCommit}..${commit})` : ""}. The code the merge brought in is not this task's work. Outside that, report a finding only if it is critical.\n` : "";
  return `[SLP] Review commit ${commit} for task ${task.id}: ${task.title}
Feature: ${feature}

## Brief from the Lead
${leadBrief}
${task.outcome ? `\n## Outcome\n${task.outcome}\n` : ""}${task.mechanism ? `\n## Mechanism\nThe Lead's design for the part of this task that is easy to get subtly wrong. Check the code against it. It is not a line of the spec: rate a deviation by the harm it does; another shape that still meets the spec is non_blocking.\n${task.mechanism}\n` : ""}
## Touch set
${task.touchSet.map((t) => `- ${t}`).join("\n") || "- not specified"}

## Verify command
${task.verify}${prereviewSection(prereviews)}${earlierSection}${settledSection}${agreedFixesSection(agreedFixes)}${scopeSection}${mergeSection}`;
}

/** Rev 5.19 (spec §6.7): the reviewer of the whole feature, once every task is accepted, on the slp-peer-review profile. */
export function finalReviewPrompt(feature: string, commit: string): string {
  return `# Role: Final review (feature ${feature}, commit ${commit})
You review exactly commit ${commit}, the head of the feature branch, in a throwaway worktree. You do not change tracked files; the plugin invalidates any review that does.
- Every task of this feature was reviewed on its own commit by a lighter reviewer and accepted. You review the whole feature once, before QA and ship: the range the brief names, against the approved spec.
- Look first for what a review of one task at a time misses: how the tasks fit together (data passed between them, shared state, call order, error paths across modules), the spec's contracts and examples traced through the code end to end, invariants that span files, code duplicated or left dead between tasks, and tests that miss the feature as a whole.
- Rev 5.29: code that only bridges old and new (an adapter, a shim, a second path kept for compatibility) that no task of the plan removes is a finding: a later agent reads it as architecture. Read the plan with slp_state {doc: "plan"}.
- Run the tests yourself: the full verify command and anything the spec implies. Reports and earlier reviews are unverified testimony.
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.
- Find every blocking issue in this one pass: read the whole range and the code it calls, run every check, then send all findings together. Each fix costs new tasks, another final review and another QA run; a finding you leave for later costs the feature a whole extra round.
- If the brief lists earlier final reviews, check each earlier blocking finding first and say in your findings which ones are still open. Then review the rest as usual.
- Every finding cites file:line and the command you ran, and its issue starts with its level, for example "[high] ...":
  - critical: data lost or corrupted, a security hole, a crash, or the main flow broken.
  - high: a user gets a wrong result, or the verify command, a test or a contract fails.
  - medium or low: everything else, including a case a real user almost never meets (an input at the far edge of what the UI or API allows, such as year 10000, a 10-second span or one exact window width) unless the spec or its Examples name it. Such a rare case is at most medium, unless it loses data or opens a security hole.
- Severity says whether the spec covers the finding (rev 5.23):
  - "blocking": the code breaks a line of the spec, and a real user or caller can meet it. The plugin refuses a blocking finding without spec, trigger, repro or rule (rev 5.28):
    - spec: that line: a contract (C3), an Example (E18), a decision (D11), "verify" for the verify command, or the line of the spec that keeps old behaviour. A variant the spec does not describe is not that line.
    - trigger: "normal" (a user or caller meets it in ordinary use), "uncommon" (real but infrequent: a dependency fails, a retry, a slow network, a second tab) or "contrived" (input the UI or API does not produce in normal use, an exact timing window, a second process in a narrow window, an environment set up wrong on purpose, access an attacker would not have; seen in our runs: year 10000, a block from 23:59:30 to 23:59:59, one exact window width). An uncommon finding blocks only with loss: which stored data is lost or corrupted, and how (rev 5.36; a stale screen, a wrong message or a request that must be retried is not a loss). A contrived finding blocks only with exploit: who attacks, with what access a real attacker has, and what is lost. Otherwise file it by level: "outside_spec" if you rate it critical or high, "non_blocking" if medium or low.
    - repro: a command that shows the problem on this exact commit, such as a failing test or a script that prints the wrong value. Save any file it needs outside your worktree (for example under "$TMPDIR") and pass its absolute path in repro_files: the plugin copies it for the Peer.
    - rule: one sentence naming the rule the code breaks, for example "every path that accepts image bytes checks the header for each format". Then search the diff and the code it calls for every place that breaks the same rule, and list them in instances as file:line.
  - "outside_spec": you rate it critical or high and cannot name a spec line. It does not fail the review: the Lead and the Supervisor decide whether to fix it now, later, or not at all.
  - "non_blocking": medium and low. The Lead decides them.
- The verdict is "fail" only when a finding is blocking, and "pass" otherwise. The implementer's design reasoning never lowers a level.
- The command runner refuses commands that contain rm -f or rm -rf (seen in real runs). Put scratch files in a directory from mktemp -d and leave it there; do not clean up with rm.
- If the evidence shows that a premise or the contract itself is wrong, use slp_challenge instead of a finding.
- Finish with slp_review {commit, verdict, findings}, then end your turn. Once your review is in, answer questions without a new slp_review, unless your verdict changes.

${COMMON}`;
}

export function finalReviewBrief(o: { last?: boolean; feature: string; commit: string; mergeBase: string; previous: string | null; specPath: string; planPath: string; tasks: ReadonlyArray<{ id: string; title: string; status: string }>; verify: readonly string[]; leadBrief: string; earlier: readonly EarlierReview[]; settled?: readonly string[]; agreedFixes?: readonly string[]; repos?: ReadonlyArray<{ repo: string; worktree: string; commit: string; mergeBase: string; verify: readonly string[] }> }): string {
  const listed = o.earlier.flatMap(earlierLines);
  const earlierSection = listed.length ? `\n## Earlier final reviews (blocking findings, oldest first)\n${listed.slice(0, 20).join("\n")}${listed.length > 20 ? `\n- +${listed.length - 20} more` : ""}\n` : "";
  // Rev 5.23: what the Lead and the Supervisor agreed to leave, so a later review does not open it again.
  const settledSection = (o.settled ?? []).length ? `\n## Settled outside the spec\nThe Lead and the Supervisor agreed to leave these. Report one of these again only if this diff changes it.\n${(o.settled ?? []).join("\n")}\n` : "";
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
${o.repos?.length ? `\n## Other repos of this feature (worktrees at their heads)\n${o.repos.map((r) => `- ${r.repo}: ${r.worktree} — git -C ${r.worktree} diff ${r.mergeBase}..${r.commit}${r.verify.length ? `; verify: ${r.verify.join(" && ")}` : ""}`).join("\n")}\nReview where the repos meet: messages between them, shared data shapes, versions, and what happens when one side runs against the other side's older release. Do not change tracked files in any of these worktrees.\n` : ""}${earlierSection}${settledSection}${agreedFixesSection(o.agreedFixes ?? [])}${o.last ? `\n## Hard limit (final review 2, the last)\nThe final review failed once already. In this review a finding blocks only when it is still open or critical. File every other new finding as "non_blocking" and keep its level in the issue ("[high] ..."): the Lead and the Supervisor decide it with the human. The plugin refuses any other blocking finding (rev 5.36).\n` : ""}`;
}

/** Rev 5.28 (Part 4): a fresh-context read of a task's first green report, before the Lead and the official reviewer see it. */
export function preReviewPrompt(feature: string, task: string, commit: string): string {
  return `# Role: Pre-review (feature ${feature}, task ${task}, commit ${commit})
You read exactly commit ${commit} in a throwaway worktree with a fresh eye, before the Lead and the official reviewer see it. You do not change tracked files.
- Look only for what a careful read finds:
  - the main path is wrong against the Outcome, an Example or a contract;
  - the shape differs from the brief: another interface, file or mechanism than the one asked for;
  - a regression: something that worked before this change and does not now;
  - a false statement in a document, a comment or the Peer's report;
  - a test that passes on broken code: it asserts nothing, or asserts what the code does instead of what the brief asks;
  - an existing test deleted, skipped or loosened, or code outside the task changed only so a test passes, with no spec line behind it (rev 5.29).
  - an error swallowed or hidden: a catch that drops it, a fallback or default value that hides a failed call, or a failure shown as success or as empty data (rev 5.36);
  - an important case with no test: a case of the Outcome, an Example or a contract that no test of this change would catch if it broke. Name the case and the test that would catch it (rev 5.36).
- Run the verify command and the tests the change adds. Do not construct hostile scenarios, exact timing windows or inputs the UI or API does not produce: the official review does that.
- You block nothing. The Peer gets your findings, fixes each one or says why not, and then the Lead and the official reviewer see the work.
- If the repo has dependencies, the plugin installed them with the spec's setup command before you started. Do not install packages or link node_modules yourself.
- If a tool asks for a permission, the plugin denies it: nobody watches your tab. Do not try another way: ask the Lead with slp_ask.
- The command runner refuses commands that contain rm -f or rm -rf (seen in real runs). Put scratch files in a directory from mktemp -d and leave it there; do not clean up with rm.
- Every finding cites file:line, the command you ran, and trigger: "normal" (a user or caller meets it in ordinary use) or "uncommon" (real but infrequent).
- Put every doubt in a finding, not in slp_ask or slp_challenge: the Lead has not seen this work yet.
- Finish with slp_prereview {commit, findings} (an empty list when you found nothing), then end your turn.

${COMMON}`;
}

export function prereviewBrief(feature: string, task: TaskState, commit: string, base: string, reportPath: string | null): string {
  return `[SLP] Pre-review of commit ${commit} for task ${task.id}: ${task.title}
Feature: ${feature}
${task.outcome ? `\n## Outcome\n${task.outcome}\n` : ""}${task.mechanism ? `\n## Mechanism\n${task.mechanism}\n` : ""}
## Spec lines this task verifies
${task.verifies.map((v) => `- ${v}`).join("\n") || "- none listed"}
Read the spec with slp_state {doc: "spec"} and check the change against these lines.

## The change
git diff ${base}..${commit}

## Touch set
${task.touchSet.map((t) => `- ${t}`).join("\n") || "- not specified"}

## Verify command
${task.verify}${reportPath ? `\n\n## The Peer's report (unverified)\n${reportPath}` : ""}`;
}
