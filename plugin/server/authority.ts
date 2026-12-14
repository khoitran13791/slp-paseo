import type { Actor, EventKind } from "./store/events";

const WRITERS: Record<EventKind, readonly Actor[]> = {
  brief: ["supervisor"],
  premise: ["supervisor", "lead"],
  human_decision: ["supervisor", "lead"],
  supersede: ["supervisor", "lead"],
  spec: ["lead"],
  spec_approved: ["supervisor"], // rev 5.24: the Supervisor approves a spec version that only carries its amendments
  plan: ["lead"],
  plan_approved: ["supervisor", "plugin"],
  assign: ["supervisor", "lead"],
  release: ["lead", "plugin"], // rev 5.27: the merge queue accepts a task after its merge check
  report: ["peer-impl"],
  commit: ["plugin"],
  merge: ["plugin"],
  evidence: ["plugin"],
  review: ["peer-review"],
  prereview: ["peer-review"], // rev 5.28 (Part 4)
  challenge: ["peer-impl", "peer-review", "lead", "supervisor"],
  challenge_resolved: ["lead", "supervisor"],
  ask: ["peer-impl", "peer-review", "lead", "qa"],
  answer: ["lead", "supervisor"],
  ruling: ["lead"],
  settle: ["supervisor"], // rev 5.23: the Supervisor's answer to a ruling that settles findings outside the spec
  confirms: ["lead"],
  human_message: ["plugin"],
  ops: ["plugin"],
  ship_package: ["supervisor"],
  host_commit: ["plugin"],
  host_run: ["plugin"], // rev 5.17: no longer written; old logs still hold it
  pushed: ["plugin"],
  shipped: ["plugin"],
  checkpoint: ["supervisor", "lead"],
  feature_record: ["supervisor"],
  watch_result: ["supervisor"],
  contract_claim: ["plugin"],
  contract_release: ["plugin"],
  qa: ["supervisor"],
  qa_result: ["plugin"],
  survey: ["lead"],
  design: ["lead", "supervisor"], // rev 5.25: the Lead's design round; the Supervisor only for a design the human handed in
  repo_join: ["plugin"],
  merge_queued: ["lead"],
  merge_check: ["plugin"],
};

export class AuthorityError extends Error {}

export function canWrite(actor: Actor, kind: EventKind): boolean {
  return WRITERS[kind].includes(actor);
}

export function assertCanWrite(actor: Actor, kind: EventKind): void {
  if (!canWrite(actor, kind)) throw new AuthorityError(`role ${actor} may not write ${kind}`);
}
