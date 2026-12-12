import { describe, expect, it } from "vitest";
import { decidedAloneLines, LINE_A, supervisorAccepted } from "../server/decidedAlone";
import { deriveFeature } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";

let seq = 0;
const ev = (kind: string, data: Record<string, unknown>, extra: Partial<SlpEvent> = {}): SlpEvent =>
  ({ seq: ++seq, ts: new Date(Date.UTC(2026, 11, 12, 0, 0, seq)).toISOString(), feature: "cache", kind, id: null, by_role: "supervisor", by_agent: "sup-1", refs: [], supersedes: null, data, ...extra }) as unknown as SlpEvent;
const premise = (id: string, title: string, source: string, origin?: string) => ev("premise", { kind: "decision", title, source, ...(origin ? { origin } : {}) }, { id });
const spec = (version: number, sha: string, premises: string[] = []) => ev("spec", { version, sha256: sha, path: "p", premises }, { by_role: "lead" });
const humanOk = (sha: string) => ev("human_decision", { decides: "approve_spec", target: sha, quote: "ok" });
const challenge = (id: string, target: string) => ev("challenge", { target, level: "spec" }, { id, by_role: "lead" });
const resolved = (id: string, outcome: string, reason: string, more: Record<string, unknown> = { decided_by: "supervisor" }) => ev("challenge_resolved", { outcome, reason, ...more }, { refs: [id] });
const lines = (events: SlpEvent[]) => decidedAloneLines(events, deriveFeature("cache", events));

describe("what the Supervisor decided without the human (rev 5.24)", () => {
  it("reads a log from before rev 5.24: a challenge the human decided is not listed, a brainstorm choice of the Supervisor's is", () => {
    const events = [premise("D1", "memory cache", "human", "brief"), premise("D2", "TTL 60 s", "supervisor", "brief"), spec(1, "s1", ["D1", "D2"]), humanOk("s1"), challenge("C1", "D1"), resolved("C1", "rejected", "ok", {})];
    expect(lines(events)).toEqual(["- Assumed in the brainstorm: D2 TTL 60 s"]);
    expect(supervisorAccepted(events)).toEqual([]);
    expect(lines([])).toEqual([]);
  });
  it("states line A in full, in one place", () => {
    expect(LINE_A).toBe('the goal; scope or cost (work beyond the spec that needs a new task or goes over the estimate; a new one-way door); a change to behaviour the human decided (a D# with source "human"); an action that cannot be undone or that leaves the machine; the first approval of the spec; ship');
  });
  it("lists each challenge the Supervisor resolved, and puts the challenges one decision closed on one line", () => {
    const events = [
      challenge("C1", "D1"), challenge("C2", "D1"), resolved("C1", "rejected", "the brief already\nsays so"), resolved("C2", "rejected", "the brief already\nsays so"),
      challenge("C3", "contract:auth-api"), resolved("C3", "accepted", "the field name matches what T2 shipped"),
    ];
    expect(lines(events)).toEqual([
      "- C1, C2 on D1: rejected. Why: the brief already says so",
      "- C3 on contract:auth-api: accepted as an amendment. Why: the field name matches what T2 shipped",
    ]);
    expect(supervisorAccepted(events)).toEqual(["C3"]);
  });
  it("says which premise an accepted amendment replaced, or which one it added", () => {
    const events = [
      premise("D1", "debounce 300 ms", "lead"), spec(1, "s1", ["D1"]), humanOk("s1"),
      challenge("C1", "D1"), premise("D2", "debounce 200 ms", "supervisor", "amendment"),
      ev("supersede", { by: "supervisor" }, { supersedes: "D1", refs: ["D2"] }), resolved("C1", "accepted", "200 ms is what the bench ran", { decided_by: "supervisor", replacement: "D2" }),
      challenge("C2", "the usage line"), premise("D3", "usage says pnpm run ping", "supervisor", "amendment"), resolved("C2", "accepted", "pnpm ping runs npm's ping", { decided_by: "supervisor", replacement: "D3" }),
    ];
    expect(lines(events)).toEqual([
      "- C1 on D1: accepted as an amendment, D1 replaced by D2 (debounce 200 ms). Why: 200 ms is what the bench ran",
      "- C2 on the usage line: accepted as an amendment, new premise D3 (usage says pnpm run ping). Why: pnpm ping runs npm's ping",
    ]);
  });
  it("lists each spec version the Supervisor approved, with its statement, the challenges it names and the premises it put in force", () => {
    const events = [
      spec(1, "s1"), humanOk("s1"), spec(2, "s2"), ev("spec_approved", { sha256: "s2", version: 2, changes: "C3 wording", amendments: ["C3", "C4"], activated: [] }),
      premise("D1", "retries use a token bucket", "lead"), ev("premise", { kind: "hypothesis", title: "p95 under 50 ms", source: "lead" }, { id: "H1" }),
      spec(3, "s3", ["D1", "H1"]), ev("spec_approved", { sha256: "s3", version: 3, changes: "the verify command gained --run", amendments: [], activated: ["D1", "H1"] }),
      spec(4, "s4"), ev("spec_approved", { sha256: "s4", version: 4, changes: "typo" }),
    ];
    expect(lines(events)).toEqual([
      "- Spec changed without your approval: v2, C3 wording (challenges C3, C4)",
      "- Spec changed without your approval: v3, the verify command gained --run; put in force: D1 retries use a token bucket; H1 p95 under 50 ms",
      "- Spec changed without your approval: v4, typo",
    ]);
  });
  it("lists a brainstorm choice of the Supervisor's only while it is in force: not the human's, not a dropped or replaced one, not the Lead's", () => {
    const events = [
      premise("D1", "Redis", "human", "brief"), premise("D2", "TTL 60 s", "supervisor", "brief"), premise("D3", "keys are lowercase", "supervisor", "brief"),
      premise("D4", "never in a spec", "supervisor", "brief"), premise("D5", "uses zod", "lead"),
      spec(1, "s1", ["D1", "D2", "D3", "D5"]), humanOk("s1"),
      premise("D6", "keys keep their case", "human"), ev("supersede", { quote: "giữ nguyên hoa thường" }, { supersedes: "D3", refs: ["D6"] }),
    ];
    expect(lines(events)).toEqual(["- Assumed in the brainstorm: D2 TTL 60 s"]);
  });
});
