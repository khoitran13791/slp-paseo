import type { Identity } from "../identity";
import type { TaskState } from "../store/derive";
import { leadPrompt } from "./lead";
import { peerImplPrompt } from "./peerImpl";
import { FINAL } from "../finalReview";
import { finalReviewPrompt, peerReviewPrompt, preReviewPrompt } from "./peerReview";
import { qaPrompt } from "./qa";
import { supervisorPrompt } from "./supervisor";

export { leadKickoff, surveyKickoff, type KickoffRepo } from "./lead";
export { taskBrief } from "./peerImpl";
export { finalReviewBrief, prereviewBrief, reviewBrief, type EarlierReview, type PreReview } from "./peerReview";
export { qaBrief } from "./qa";

export function promptFor(ident: Identity, info: { task?: TaskState | null; survey?: boolean; repo?: string; leadAutopilot?: boolean }): string {
  switch (ident.role) {
    case "supervisor": return supervisorPrompt(ident.project, ident.feature, { survey: info.survey, repo: info.repo });
    case "lead": return leadPrompt(ident.feature ?? "?", { survey: info.survey, autopilot: info.leadAutopilot });
    case "peer-impl": return peerImplPrompt(ident.feature ?? "?", ident.task ?? "?", ident.worktree ?? "?", info.task?.verify ?? "(see task brief)");
    case "peer-review": return ident.pre ? preReviewPrompt(ident.feature ?? "?", ident.task ?? "?", ident.reviewCommit ?? "?")
      : ident.task === FINAL ? finalReviewPrompt(ident.feature ?? "?", ident.reviewCommit ?? "?") : peerReviewPrompt(ident.feature ?? "?", ident.task ?? "?", ident.reviewCommit ?? "?");
    case "qa": return qaPrompt(ident.feature ?? "?", ident.reviewCommit ?? "?");
  }
}
