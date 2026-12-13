import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freeSlot, schedule, scheduleText, sharedPaths, taskAncestors } from "../server/parallel";
import { checkOverlaps } from "../server/overlap";
import { headOf, startMerge } from "../server/git";
import { queueRunning, runMergeQueue } from "../server/mergeQueue";
import { finalizeReview, processReportFor } from "../server/tools/work";
import { deriveFeature } from "../server/store/derive";
import type { PlanTask } from "../server/store/derive";
import { approveSetup, sh, withLeadAndPlan } from "./helpers";

const t = (id: string, dependsOn: string[], touchSet: string[]): PlanTask => ({ id, title: id, dependsOn, verifies: [], touchSet, verify: "true" });

describe("schedule (rev 5.27)", () => {
  it("directory entries overlap files under them; equal files overlap; contracts are ignored", () => {
    expect(sharedPaths(["tests/components/"], ["tests/components/x.test.tsx", "src/a.ts"])).toEqual(["tests/components/", "tests/components/x.test.tsx"]);
    expect(sharedPaths(["src/a.ts"], ["src/a.ts"])).toEqual(["src/a.ts"]);
    expect(sharedPaths(["contract:api"], ["contract:api"])).toEqual([]);
    expect(sharedPaths(["src/a.ts"], ["src/b.ts"])).toEqual([]);
  });
  it("follows dependencies transitively and ignores premise ids", () => {
    const anc = taskAncestors([t("T1", ["D1"], []), t("T2", ["T1"], []), t("T3", ["T2"], [])]);
    expect([...anc.get("T3")!].sort()).toEqual(["T1", "T2"]);
    expect(anc.get("T1")!.size).toBe(0);
  });
  it("levels independent tasks together and lists pairs forced serial by shared paths as hubs", () => {
    const s = schedule([t("T1", [], ["a.ts"]), t("T2", [], ["b.ts"]), t("T6", [], ["i18n/copy.ts", "c.ts"]), t("T3", ["T1"], ["i18n/copy.ts"]), t("T4", ["T2"], ["d.ts"]), t("T5", ["T3", "T4"], ["e.ts"])]);
    expect(s.levels).toEqual([["T1", "T2", "T6"], ["T3", "T4"], ["T5"]]);
    expect(s.serial).toEqual([{ a: "T3", b: "T6", paths: ["i18n/copy.ts"] }]);
    expect(s.hubs).toEqual(["i18n/copy.ts"]);
    expect(scheduleText(s, 2)).toBe("Parallel schedule (up to 2 Peer-impls at once):\n- T1 ‖ T2 ‖ T6 → T3 ‖ T4 → T5\nRun one after the other (they share paths):\n- T3, T6: i18n/copy.ts\nHub paths: i18n/copy.ts. Give each to one task, or let a skeleton task create what the others fill, to run more in parallel.");
  });
  it("leaves accepted tasks out and says when nothing can run in parallel", () => {
    const s = schedule([t("T1", [], ["a.ts"]), t("T2", ["T1"], ["a.ts"])], new Set(["T1"]));
    expect(s.levels).toEqual([["T2"]]);
    expect(scheduleText(schedule([t("T1", [], ["src/"]), t("T2", [], ["src/x.ts"])]), 2)).toBe("Parallel schedule (up to 2 Peer-impls at once):\n- T1 ‖ T2\nRun one after the other (they share paths):\n- T1, T2: src/, src/x.ts\nHub paths: src/, src/x.ts. Give each to one task, or let a skeleton task create what the others fill, to run more in parallel.");
  });
});

describe("slp_plan shows the schedule (rev 5.27)", () => {
  it("returns it to the Lead and sends it to the Supervisor with the plan", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true" },
    ]);
    const res = await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: [
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
    ] });
    expect(res.text).toContain("- T1 ‖ T2");
    expect(res.text).toContain("- T1, T2: a.ts");
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("Parallel schedule (up to 2 Peer-impls at once)"))).toBe(true);
  });
});

const PAR = [
  { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts" },
  { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
  { id: "T3", title: "c", dependsOn: [], verifies: [], touchSet: ["c.ts"], verify: "true" },
  { id: "T4", title: "d", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
];
type R = Awaited<ReturnType<typeof withLeadAndPlan>>;
const spawnPeer = (r: R, task: string) => r.call(r.lead, "slp_spawn", { role: "peer-impl", task, prompt: "x" });
const peerOf = (r: R, task: string) => r.ctx.identities.active("demo").find((i) => i.role === "peer-impl" && i.task === task)!;

describe("slp_spawn runs Peers in parallel (rev 5.27)", () => {
  it("allows up to peersPerFeature, then refuses with the running tasks named", async () => {
    const r = await withLeadAndPlan(PAR);
    expect((await spawnPeer(r, "T1")).isError).toBeFalsy();
    expect((await spawnPeer(r, "T2")).isError).toBeFalsy();
    expect((await spawnPeer(r, "T3")).text).toMatch(/2 Peer-impls already run in cache \(limits\.peersPerFeature\): T1, T2/);
  });
  it("refuses a task whose touch set overlaps a running task's", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1");
    expect((await spawnPeer(r, "T4")).text).toMatch(/T4 overlaps running T1 \(a\.ts\)/);
  });
  it("refuses a task that would touch a file a running Peer already changed outside its touch set", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1");
    writeFileSync(join(peerOf(r, "T1").worktree!, "c.ts"), "x\n"); // untracked, outside T1's touch set
    expect((await spawnPeer(r, "T3")).text).toMatch(/T3 overlaps running T1 \(c\.ts\)/);
  });
  it("gives each task the smallest free slot in the repo and puts it in the Peer's env and the assign event", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    const st = deriveFeature("cache", r.events());
    expect([st.tasks.get("T1")!.slot, st.tasks.get("T2")!.slot]).toEqual([1, 2]);
    expect(r.paseo.created.at(-1)!.env).toMatchObject({ SLP_SLOT: "2" });
    expect(freeSlot([1, 3])).toBe(2);
    expect(freeSlot([])).toBe(1);
  });
  it("with peersPerFeature 1 behaves as before rev 5.27", async () => {
    const r = await withLeadAndPlan(PAR, undefined, { limits: { peersPerFeature: 1 } });
    await spawnPeer(r, "T1");
    expect((await spawnPeer(r, "T2")).text).toMatch(/1 Peer-impl already runs in cache/);
  });
  it("lets a lost Peer be taken over even when its worktree overlaps a running task, and keeps its slot", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    const lost = peerOf(r, "T1");
    writeFileSync(join(lost.worktree!, "b.ts"), "x\n"); // also in running T2's touch set
    r.ctx.identities.retire(lost.tokenHash);
    expect((await spawnPeer(r, "T1")).text).toMatch(/took over T1/);
    expect(r.paseo.created.at(-1)!.env).toMatchObject({ SLP_SLOT: "1" });
    expect(r.events().filter((e) => e.kind === "assign" && e.data.task === "T1").at(-1)!.data).toMatchObject({ takeover: true, slot: 1 });
  });
});

describe("overlap detection (rev 5.27)", () => {
  it("tells the Lead and both Peers once when a Peer changes a file another running task touches, counting untracked files", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    writeFileSync(join(peerOf(r, "T1").worktree!, "b.ts"), "x\n"); // untracked; in T2's touch set
    expect(checkOverlaps(r.ctx, "demo", "cache")).toBe(1);
    expect(checkOverlaps(r.ctx, "demo", "cache")).toBe(0); // once per pair and path
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "overlap").map((e) => e.data)).toEqual([expect.objectContaining({ tasks: ["T1", "T2"], path: "b.ts", editor: "T1" })]);
    await r.ctx.router.flush();
    const to = (id: string) => r.paseo.sent.filter((s) => s.agentId === id).map((s) => s.text).join("\n");
    expect(to(r.lead.agentId!)).toMatch(/T1 is editing b\.ts, which T2 \(running\) also touches/);
    expect(to(peerOf(r, "T1").agentId!)).toMatch(/b\.ts belongs to T2, running beside you\. Leave it unless your task needs it/);
    expect(to(peerOf(r, "T2").agentId!)).toMatch(/T1, running beside you, is editing b\.ts/);
  });
  it("does nothing with one running task", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1");
    writeFileSync(join(peerOf(r, "T1").worktree!, "b.ts"), "x\n");
    expect(checkOverlaps(r.ctx, "demo", "cache")).toBe(0);
  });
});

async function deliver(r: R, task: string, files: Record<string, string>) {
  const peer = peerOf(r, task);
  for (const [f, body] of Object.entries(files)) writeFileSync(join(peer.worktree!, f), body);
  expect((await r.call(peer, "slp_report", { status: "done", message: `${task} work`, report: "done" })).isError).toBeFalsy();
  await processReportFor(r.ctx, peer);
  return reviewPass(r, task);
}
async function reviewPass(r: R, task: string) {
  const res = await r.call(r.lead, "slp_spawn", { role: "peer-review", task, prompt: "review" });
  expect(res.isError, res.text).toBeFalsy();
  const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
  const commit = deriveFeature("cache", r.events()).tasks.get(task)!.lastCommit!;
  await r.call(rev, "slp_review", { commit, verdict: "pass", findings: [] });
  finalizeReview(r.ctx, rev);
  return { rev, commit };
}
const lastCheck = (r: R, task: string) => r.events().filter((e) => e.kind === "merge_check" && e.data.task === task).at(-1)?.data;
/** Queues a task as slp_accept does, without the background run slp_accept starts: a test then runs the queue with await runMergeQueue, at a moment it chooses. */
const queueManually = (r: R, task: string) => r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "merge_queued", by_role: "lead", by_agent: r.lead.agentId, data: { task, commit: deriveFeature("cache", r.events()).tasks.get(task)!.lastCommit, featHead: headOf(r.lead.worktree!) } });

describe("the merge queue (rev 5.27)", () => {
  it("merges a task that is not behind at once, as before", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await deliver(r, "T1", { "a.ts": "a\n" });
    expect((await r.call(r.lead, "slp_accept", { task: "T1" })).text).toMatch(/T1 accepted and merged/);
    expect(r.events().some((e) => e.kind === "merge_queued")).toBe(false);
  });
  it("queues a behind task, runs its verify and the sibling's on the merged code, then merges and accepts it", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    const res = await r.call(r.lead, "slp_accept", { task: "T2" });
    expect(res.text).toMatch(/T2 is behind feat\/cache \(merged since it started: T1\)/);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.queued).toBe(true);
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green" });
    expect(r.events().filter((e) => e.kind === "evidence" && e.data.scope === "merge_check").map((e) => e.data.command)).toEqual(["test -f b.ts", "test -f a.ts"]);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
    expect(existsSync(join(r.lead.worktree!, "a.ts")) && existsSync(join(r.lead.worktree!, "b.ts"))).toBe(true);
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === r.lead.agentId && /T2 merged into feat\/cache \([0-9a-f]{7}\) after its verify and 1 sibling verify passed on the merged code/.test(s.text))).toBe(true);
  });
  it("serializes two accepts in one turn: the second becomes behind and is never merged unchecked", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    const [a, b] = await Promise.all([r.call(r.lead, "slp_accept", { task: "T1" }), r.call(r.lead, "slp_accept", { task: "T2" })]);
    expect(a.text).toMatch(/T1 accepted and merged/);
    expect(b.text).toMatch(/T2 is behind/);
    await runMergeQueue(r.ctx, "demo", "cache");
  });
  it("frees the queued task's cap slot but keeps its SLP_SLOT, and tells running Peers what merged", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2"); // queued, not yet run
    expect((await spawnPeer(r, "T3")).isError).toBeFalsy(); // T1 accepted, T2 queued: no counted Peer
    expect(deriveFeature("cache", r.events()).tasks.get("T3")!.slot).toBe(1); // T2 keeps 2; T1's 1 is free
    await runMergeQueue(r.ctx, "demo", "cache");
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === peerOf(r, "T3").agentId && s.text.includes("T2 merged into feat/cache: b; files: b.ts"))).toBe(true);
  });
  it("runs the spec's setup in the task's worktree before the checks", async () => {
    const r = await withLeadAndPlan(PAR);
    await approveSetup(r, "true");
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" }); await r.call(r.lead, "slp_accept", { task: "T2" });
    await runMergeQueue(r.ctx, "demo", "cache");
    const setupSeq = r.events().filter((e) => e.kind === "ops" && e.data.type === "setup" && e.data.scope === "merge_check").at(-1)!.seq;
    const firstCheck = r.events().find((e) => e.kind === "evidence" && e.data.scope === "merge_check")!.seq;
    expect(setupSeq).toBeLessThan(firstCheck);
  });
  it("records a lost task and tells the Lead once when a queue step throws, instead of retrying forever", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2");
    // A broken task worktree: git no longer recognizes it, so the first git call in the step throws.
    const admin = readFileSync(join(peerOf(r, "T2").worktree!, ".git"), "utf8").replace("gitdir:", "").trim();
    rmSync(join(admin, "gitdir"));
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "lost", featHead: null });
    expect(String(lastCheck(r, "T2")!.error).length).toBeGreaterThan(0);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.queued).toBe(false);
    await r.ctx.router.flush();
    expect(r.paseo.sent.filter((s) => s.agentId === r.lead.agentId && /T2 left the merge queue: .*; accept it again after fixing the cause/.test(s.text))).toHaveLength(1);
  });
  it("keeps an untracked .env out of the queue's merge commit and still merges green", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    writeFileSync(join(peerOf(r, "T2").worktree!, ".env"), "SECRET=1\n");
    queueManually(r, "T2");
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green" });
    expect(sh(r.lead.worktree!, "git", ["ls-files"]).split("\n")).not.toContain(".env");
    expect(sh(r.lead.worktree!, "git", ["log", "--all", "--name-only", "--format="])).not.toMatch(/\.env/);
  });
  it("answers a second accept of a queued task at once, and a third after it is accepted without queueing again", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2");
    expect((await r.call(r.lead, "slp_accept", { task: "T2" })).text).toMatch(/T2 is already in the merge queue/);
    await runMergeQueue(r.ctx, "demo", "cache");
    const queuedBefore = r.events().filter((e) => e.kind === "merge_queued").length;
    expect((await r.call(r.lead, "slp_accept", { task: "T2" })).text).toMatch(/T2 is accepted; nothing to accept/);
    expect(r.events().filter((e) => e.kind === "merge_queued")).toHaveLength(queuedBefore);
  });
  it("stops a queued task that was released before the queue reached it: no merge, no notices", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2");
    await r.call(r.lead, "slp_release", { task: "T2", reason: "changed my mind" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(r.events().some((e) => e.kind === "merge" && e.data.task === "T2")).toBe(false);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.queued).toBe(false);
  });
  it("does not make slp_accept wait for a running merge check: the task joins the queue and merges after", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "sleep 1 && test -f b.ts" },
      { id: "T3", title: "c", dependsOn: [], verifies: [], touchSet: ["c.ts"], verify: "test -f c.ts" },
    ]);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    await spawnPeer(r, "T3"); await deliver(r, "T3", { "c.ts": "c\n" });
    queueManually(r, "T2");
    const run = runMergeQueue(r.ctx, "demo", "cache");
    for (let i = 0; i < 200 && !queueRunning("demo", "cache"); i++) await new Promise((x) => setTimeout(x, 10));
    expect(queueRunning("demo", "cache")).toBe(true);
    const res = await r.call(r.lead, "slp_accept", { task: "T3" });
    expect(res.text).toMatch(/T3 joined the merge queue behind a running merge check/);
    await run;
    const st = deriveFeature("cache", r.events());
    expect(st.tasks.get("T2")!.status).toBe("accepted");
    expect(st.tasks.get("T3")!.status).toBe("accepted");
  });
  it("answers \"already in the merge queue\" to an accept while the queue step's merge commit has reset evidence and review", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "sleep 1 && test -f b.ts" },
    ]);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2");
    const run = runMergeQueue(r.ctx, "demo", "cache");
    for (let i = 0; i < 300 && !r.events().some((e) => e.kind === "commit" && e.data.scope === "merge" && e.data.task === "T2"); i++) await new Promise((x) => setTimeout(x, 10));
    expect(r.events().some((e) => e.kind === "commit" && e.data.scope === "merge" && e.data.task === "T2")).toBe(true);
    const res = await r.call(r.lead, "slp_accept", { task: "T2" });
    expect(res.isError).toBeFalsy();
    expect(res.text).toMatch(/T2 is already in the merge queue/);
    await run;
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
  });
});
describe("the merge queue's failure paths (rev 5.27)", () => {
  async function behind(r: R, t1: Record<string, string>, t2: Record<string, string>) {
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", t1); await deliver(r, "T2", t2);
    await r.call(r.lead, "slp_accept", { task: "T1" });
    await r.call(r.lead, "slp_accept", { task: "T2" });
  }
  /** Like behind, but T2 is queued without the background run, for tests that change state before the queue runs. */
  async function behindQueued(r: R, t1: Record<string, string>, t2: Record<string, string>) {
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", t1); await deliver(r, "T2", t2);
    await r.call(r.lead, "slp_accept", { task: "T1" }); // fast path: starts no queue run
    queueManually(r, "T2");
  }
  it("conflict: the task goes back to its Peer with the files and the sibling summary; the resolution is a merge commit with only the resolved file", async () => {
    const r = await withLeadAndPlan(PAR);
    await behind(r, { "a.ts": "a\n", "README.md": "one\n" }, { "b.ts": "b\n", "README.md": "two\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "conflict", files: ["README.md"] });
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!).toMatchObject({ status: "assigned", mergePending: true, queued: false });
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === peerOf(r, "T2").agentId && s.text.includes("It conflicts in: README.md") && s.text.includes("- T1 a: "))).toBe(true);
    writeFileSync(join(peerOf(r, "T2").worktree!, "README.md"), "one\ntwo\n");
    await r.call(peerOf(r, "T2"), "slp_report", { status: "done", message: "resolve", report: "kept both" });
    await processReportFor(r.ctx, peerOf(r, "T2"));
    expect(r.events().filter((e) => e.kind === "commit" && e.data.task === "T2").at(-1)!.data).toMatchObject({ merge: true, files: ["README.md"] });
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T2", prompt: "review" })).isError).toBeFalsy();
    expect(String(r.paseo.created.at(-1)!.prompt)).toContain("git show --remerge-diff");
    await reviewPass(r, "T2");
    expect((await r.call(r.lead, "slp_accept", { task: "T2" })).text).toMatch(/its last merge check failed/); // mergePending: checked again
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green" });
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
  });
  it("red: a sibling's verify fails on the merged code; the merge stays committed and the Peer gets the tail", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
    ]);
    await behind(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "red", command: "test -f a.ts && ! test -f b.ts" });
    const t2 = deriveFeature("cache", r.events()).tasks.get("T2")!;
    expect(t2).toMatchObject({ status: "assigned", mergePending: true });
    expect(t2.mergeCommit).toBe(t2.lastCommit);
    expect(existsSync(join(r.lead.worktree!, "b.ts"))).toBe(false); // nothing reached the feature branch
  });
  it("a restart after the merge commit reuses it; a half merge with no conflict record is aborted and redone", async () => {
    const r = await withLeadAndPlan(PAR);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const wt = peerOf(r, "T2").worktree!;
    startMerge(wt, headOf(r.lead.worktree!)); // the plugin died after startMerge, before commitAll
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green" });
    expect(r.events().filter((e) => e.kind === "commit" && e.data.task === "T2" && e.data.scope === "merge")).toHaveLength(1);
  });
  it("never aborts a merge left for the Peer: a task back with its Peer is not queued", async () => {
    const r = await withLeadAndPlan(PAR);
    await behind(r, { "a.ts": "a\n", "README.md": "one\n" }, { "b.ts": "b\n", "README.md": "two\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    await runMergeQueue(r.ctx, "demo", "cache"); // a tick after the conflict
    expect(sh(peerOf(r, "T2").worktree!, "git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).toMatch(/^[0-9a-f]{40}$/);
  });
  it("a Peer gone while queued: the check still runs, and on red the Lead is told to spawn a takeover", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
    ]);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    r.ctx.identities.retire(peerOf(r, "T2").tokenHash);
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "red" });
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === r.lead.agentId && s.text.includes("Its Peer is gone: spawn a takeover Peer for T2"))).toBe(true);
  });
  it("a halted feature stops the queue: nothing merges", async () => {
    const r = await withLeadAndPlan(PAR);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "human_decision", by_role: "supervisor", by_agent: "sup-1", data: { decides: "change_goal", quote: "stop" } });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(r.events().some((e) => e.kind === "merge_check" && e.data.task === "T2")).toBe(false);
    expect(existsSync(join(r.lead.worktree!, "b.ts"))).toBe(false);
  });
});
