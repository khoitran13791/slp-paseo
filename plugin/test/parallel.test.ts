import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changedSinceBase, freeSlot, schedule, scheduleText, sharedPaths, taskAncestors, touchedFiles } from "../server/parallel";
import { checkOverlaps, overlapThrottle } from "../server/overlap";
import { commitAll, headOf, startMerge, trustRepo } from "../server/git";
import { onTurnEnded, tick } from "../server/hooks";
import { queueRunning, runMergeQueue, withFeatureLock } from "../server/mergeQueue";
import { finalizeReview, processReportFor } from "../server/tools/work";
import { deriveFeature } from "../server/store/derive";
import type { PlanTask } from "../server/store/derive";
import { approveSetup, initRepo, sh, withLeadAndPlan } from "./helpers";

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
  await finalizeReview(r.ctx, rev);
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
async function until(cond: () => boolean, tries = 400) {
  for (let i = 0; i < tries && !cond(); i++) await new Promise((x) => setTimeout(x, 10));
  expect(cond()).toBe(true);
}
const mergeCommits = (r: R, task: string) => r.events().filter((e) => e.kind === "commit" && e.data.scope === "merge" && e.data.task === task);
async function said(r: R, agentId: string) {
  await r.ctx.router.flush();
  return r.paseo.sent.filter((s) => s.agentId === agentId).map((s) => s.text.replace(/^\[SLP [^\]]*\] /, ""));
}
/** T2's own verify sleeps, so a test can act while its merge check runs. */
const SLOW = [
  { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts" },
  { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "sleep 1 && test -f b.ts" },
];

describe("the merge queue's failure paths (rev 5.27)", () => {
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

describe("final review fixes (rev 5.27)", () => {
  // C1: a check result applies only to the commit that was checked.
  it("C1: refuses slp_report from a queued task's Peer while its merge check runs", async () => {
    const r = await withLeadAndPlan(SLOW);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const run = runMergeQueue(r.ctx, "demo", "cache");
    await until(() => mergeCommits(r, "T2").length > 0);
    const res = await r.call(peerOf(r, "T2"), "slp_report", { status: "done", message: "more", report: "more" });
    expect(res.isError).toBe(true);
    expect(res.text).toBe("T2 is in the merge queue; wait until the plugin says it merged or sent it back.");
    await run;
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
  });
  it("C1: a commit recorded while the merge check runs is not merged: stopped, and the Lead is told once", async () => {
    const r = await withLeadAndPlan(SLOW);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const run = runMergeQueue(r.ctx, "demo", "cache");
    await until(() => mergeCommits(r, "T2").length > 0);
    const checked = String(mergeCommits(r, "T2")[0]!.data.hash);
    // What processReport appends for a report taken during the check.
    r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "commit", by_role: "plugin", by_agent: null, data: { task: "T2", hash: "f".repeat(40), base: deriveFeature("cache", r.events()).tasks.get("T2")!.base, files: ["b.ts"] } });
    await run;
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "stopped", commit: checked });
    expect(r.events().some((e) => e.kind === "merge" && e.data.task === "T2")).toBe(false);
    expect(existsSync(join(r.lead.worktree!, "b.ts"))).toBe(false);
    expect((await said(r, r.lead.agentId!)).filter((x) => x === "T2 changed while its merge check ran; review its new commit and accept it again.")).toHaveLength(1);
  });
  it("C1: slp_accept merges only the commit its gates checked", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await deliver(r, "T1", { "a.ts": "a\n" });
    let open!: () => void;
    const held = withFeatureLock("demo", "cache", () => new Promise<void>((res) => { open = res; }));
    const accept = r.call(r.lead, "slp_accept", { task: "T1" });
    try {
      await new Promise((x) => setTimeout(x, 50)); // the gates outside the lock ran; the call waits for the lock
      const wt = peerOf(r, "T1").worktree!;
      writeFileSync(join(wt, "a.ts"), "unreviewed\n");
      sh(wt, "git", ["commit", "-qam", "unreviewed"]);
      r.ctx.stores.feature("demo", "cache").append({ feature: "cache", kind: "commit", by_role: "plugin", by_agent: null, data: { task: "T1", hash: headOf(wt), base: deriveFeature("cache", r.events()).tasks.get("T1")!.base, files: ["a.ts"] } });
    } finally { open(); await held; } // the lock map is shared by every test of feature demo/cache
    const res = await accept;
    expect(res.text).toBe("T1 changed while you accepted it; accept it again.");
    expect(r.events().some((e) => e.kind === "merge" && e.data.task === "T1")).toBe(false);
  });
  it("C1: refuses a takeover of a queued task; after the queue sends it back the takeover works", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
    ]);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    r.ctx.identities.retire(peerOf(r, "T2").tokenHash);
    const res = await spawnPeer(r, "T2");
    expect(res.isError).toBe(true);
    expect(res.text).toBe("T2 is in the merge queue; the plugin tells you if it needs a Peer.");
    await runMergeQueue(r.ctx, "demo", "cache"); // red: back to its Peer, which is gone
    expect((await spawnPeer(r, "T2")).text).toMatch(/took over T2/);
  });
  it("C1: sends a queued task's Peer no merge or overlap notices; the Lead still hears of the overlap", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    queueManually(r, "T2");
    await spawnPeer(r, "T3");
    const t3 = peerOf(r, "T3").worktree!;
    writeFileSync(join(t3, "b.ts"), "x\n"); // in queued T2's touch set
    expect(checkOverlaps(r.ctx, "demo", "cache")).toBe(1);
    rmSync(join(t3, "b.ts"));
    await deliver(r, "T3", { "c.ts": "c\n" });
    expect((await r.call(r.lead, "slp_accept", { task: "T3" })).text).toMatch(/T3 accepted and merged/);
    const toT2 = await said(r, peerOf(r, "T2").agentId!);
    expect(toT2.filter((x) => x.includes("T3 merged into") || x.includes("running beside you") || x.includes("belongs to"))).toEqual([]);
    expect((await said(r, r.lead.agentId!)).some((x) => /is editing b\.ts/.test(x))).toBe(true);
  });

  // I1: files merged into a worktree are not that task's edits.
  it("I1: after a queue merge, the files merged in are not the task's edits and do not block a spawn", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
      { id: "T4", title: "d", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
    ]);
    await behind(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "red" }); // merged and committed, back with its Peer
    const t2 = deriveFeature("cache", r.events()).tasks.get("T2")!;
    writeFileSync(join(t2.worktree!, "fix.ts"), "x\n"); // the Peer's new, untracked work still counts
    expect(touchedFiles(t2)).toEqual(["b.ts", "fix.ts"]);
    const res = await spawnPeer(r, "T4");
    expect(res.isError, res.text).toBeFalsy();
  });
  it("I1: during a merge left for the Peer, only the conflicted files and the Peer's own count", async () => {
    const r = await withLeadAndPlan(PAR);
    await behind(r, { "a.ts": "a\n", "README.md": "one\n" }, { "b.ts": "b\n", "README.md": "two\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "conflict" });
    expect(touchedFiles(deriveFeature("cache", r.events()).tasks.get("T2")!)).toEqual(["README.md", "b.ts"]);
  });
  it("I1: a merge_base worktree counts neither the base branch's files nor the feature branch's", () => {
    const repo = initRepo(); trustRepo(repo);
    sh(repo, "git", ["checkout", "-qb", "feat"]);
    writeFileSync(join(repo, "f.ts"), "f\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "feat work"]);
    const base = headOf(repo); // the task starts here
    sh(repo, "git", ["checkout", "-q", "main"]);
    writeFileSync(join(repo, "m.ts"), "m\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "main work"]);
    sh(repo, "git", ["checkout", "-q", "feat"]);
    writeFileSync(join(repo, "t.ts"), "t\n"); sh(repo, "git", ["add", "."]); sh(repo, "git", ["commit", "-qm", "task work"]);
    startMerge(repo, "main");
    expect(changedSinceBase(repo, base)).toEqual(["t.ts"]); // MERGE_HEAD
    const merge = commitAll(repo, { message: "merge main", trailers: {}, exclude: [] });
    expect(changedSinceBase(repo, base, merge)).toEqual(["t.ts"]); // the recorded merge commit
  });

  // I2: feat must not move outside the lock during a check.
  it("I2: slp_merge_main waits for a running merge into the feature branch", async () => {
    const r = await withLeadAndPlan(PAR);
    let open!: () => void;
    const held = withFeatureLock("demo", "cache", () => new Promise<void>((res) => { open = res; }));
    const merging = r.call(r.lead, "slp_merge_main", {});
    let early: boolean;
    try {
      await new Promise((x) => setTimeout(x, 50));
      early = r.events().some((e) => e.kind === "merge" && !e.data.task);
    } finally { open(); await held; } // the lock map is shared by every test of feature demo/cache
    expect(early).toBe(false);
    expect((await merging).text).toMatch(/^Merged /);
    expect(r.events().some((e) => e.kind === "merge" && !e.data.task)).toBe(true);
  });
  const commitInLead = (r: R, name: string) => {
    writeFileSync(join(r.lead.worktree!, name), `${name}\n`);
    sh(r.lead.worktree!, "git", ["add", name]);
    sh(r.lead.worktree!, "git", ["commit", "-qm", `lead ${name}`]);
  };
  it("I2: the feature branch moved during the check: the task is checked again on the new head, then merges", async () => {
    const r = await withLeadAndPlan(SLOW);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const run = runMergeQueue(r.ctx, "demo", "cache");
    await until(() => mergeCommits(r, "T2").length > 0);
    commitInLead(r, "x.txt");
    const moved = headOf(r.lead.worktree!);
    await run;
    expect(mergeCommits(r, "T2")).toHaveLength(2);
    expect(r.events().filter((e) => e.kind === "merge_check" && e.data.task === "T2").map((e) => e.data)).toEqual([expect.objectContaining({ outcome: "green", featHead: moved })]);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
    expect(existsSync(join(r.lead.worktree!, "x.txt")) && existsSync(join(r.lead.worktree!, "b.ts"))).toBe(true);
    expect((await said(r, r.lead.agentId!)).some((x) => x.includes("plugin bug"))).toBe(false);
  });
  it("I2: a feature branch that keeps moving: after 3 redos the task leaves the queue, and the Lead's path works", async () => {
    const r = await withLeadAndPlan(SLOW);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const run = runMergeQueue(r.ctx, "demo", "cache");
    for (let n = 1; n <= 4; n++) {
      await until(() => mergeCommits(r, "T2").length >= n);
      commitInLead(r, `x${n}.txt`);
    }
    await run;
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "lost", error: "the feature branch kept moving during the check" });
    expect(mergeCommits(r, "T2")).toHaveLength(4);
    const short = String(mergeCommits(r, "T2").at(-1)!.data.hash).slice(0, 7);
    expect((await said(r, r.lead.agentId!)).filter((x) => x.startsWith("T2 left the merge queue: the feature branch kept moving during the check;") && x.includes(`slp_report`) && x.includes(short))).toHaveLength(1);
  });

  // I3: conflict markers are never committed.
  it("I3: a report that leaves conflict markers is refused back to the Peer; the resolved one commits the merge", async () => {
    const r = await withLeadAndPlan(PAR);
    await behind(r, { "a.ts": "a\n", "README.md": "one\n" }, { "b.ts": "b\n", "README.md": "two\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    const peer = peerOf(r, "T2");
    const commits = () => r.events().filter((e) => e.kind === "commit" && e.data.task === "T2").length;
    const before = commits();
    await r.call(peer, "slp_report", { status: "done", message: "resolve", report: "done" }); // markers left in README.md
    await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: { kind: "completed" } });
    expect(commits()).toBe(before);
    expect((await said(r, peer.agentId!)).some((x) => x.includes("conflict markers remain in: README.md; resolve them, then slp_report"))).toBe(true);
    writeFileSync(join(peer.worktree!, "README.md"), "one\ntwo\n");
    await r.call(peer, "slp_report", { status: "done", message: "resolve", report: "kept both" });
    await onTurnEnded(r.ctx, { agent: { id: peer.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().filter((e) => e.kind === "commit" && e.data.task === "T2").at(-1)!.data).toMatchObject({ merge: true, files: ["README.md"] });
  });

  // I4: a home task that names its repo is the same repo as one that omits it.
  it("I4: a sibling that names the home repo still has its verify in the merge check", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts", repo: "demo" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
    ]);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(r.events().filter((e) => e.kind === "evidence" && e.data.scope === "merge_check").map((e) => e.data.command)).toEqual(["test -f b.ts", "test -f a.ts"]);
  });

  // I5: recovery after the plugin's merge commit.
  it("I5.1: a merge commit the plugin made but never recorded is recorded and reused, not merged again", async () => {
    const r = await withLeadAndPlan(PAR);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const wt = peerOf(r, "T2").worktree!;
    const featHead = headOf(r.lead.worktree!);
    startMerge(wt, featHead);
    const made = commitAll(wt, { message: "T2: merge feat/cache", trailers: { "SLP-Task": "T2", "SLP-Merge": featHead }, exclude: [] }); // the plugin died before the event
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green", commit: made });
    expect(mergeCommits(r, "T2").map((e) => e.data.hash)).toEqual([made]);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
  });
  it("I5.2: a task lost after its merge commit was recorded lands when the Lead follows the message", async () => {
    const r = await withLeadAndPlan(PAR);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    writeFileSync(join(r.lead.worktree!, "README.md"), "dirty\n"); // mergeNoHooks refuses: uncommitted tracked change
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "lost" });
    const merge = String(mergeCommits(r, "T2")[0]!.data.hash);
    const msg = (await said(r, r.lead.agentId!)).find((x) => x.startsWith("T2 left the merge queue:"))!;
    expect(msg).toContain(`tell its Peer (slp_send {to: "T2"}) to slp_report again with no changes (spawn a takeover Peer for T2 if it is gone) so the plugin verifies ${merge.slice(0, 7)}, have that commit reviewed, and accept it again after fixing the cause.`);
    // The Lead follows it: fix the cause, the Peer reports, a review, accept.
    sh(r.lead.worktree!, "git", ["checkout", "--", "README.md"]);
    const peer = peerOf(r, "T2");
    expect((await r.call(peer, "slp_report", { status: "done", message: "again", report: "no changes" })).isError).toBeFalsy();
    await processReportFor(r.ctx, peer);
    await reviewPass(r, "T2");
    expect((await r.call(r.lead, "slp_accept", { task: "T2" })).text).toMatch(/T2 accepted and merged/);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
  });

  // Residuals of the re-review.
  it("R-a: a report recorded before the task was queued is not processed while it is queued; the Lead is told once", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); await deliver(r, "T2", { "b.ts": "b\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    const peer = peerOf(r, "T2");
    writeFileSync(join(peer.worktree!, "late.ts"), "x\n");
    expect((await r.call(peer, "slp_report", { status: "done", message: "late", report: "late" })).isError).toBeFalsy(); // not queued yet
    queueManually(r, "T2"); // the Lead accepted before the plugin took the report
    const commits = () => r.events().filter((e) => e.kind === "commit" && e.data.task === "T2").length;
    const before = commits();
    expect(await processReportFor(r.ctx, peer)).toBeNull();
    expect(await processReportFor(r.ctx, peer)).toBeNull(); // a replay
    expect(commits()).toBe(before);
    expect((await said(r, r.lead.agentId!)).filter((x) => x === "T2's Peer reported while T2 was in the merge queue; the report was not processed. The merge check goes on; if the Peer's new work matters, wait for the check, then have the Peer slp_report again.")).toHaveLength(1);
  });
  it("R-a: a queued task whose worktree has new files stops before the merge: nothing merged, nothing swept into a commit", async () => {
    const r = await withLeadAndPlan(PAR);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const wt = peerOf(r, "T2").worktree!;
    writeFileSync(join(wt, "extra.ts"), "unreviewed\n");
    const commit = deriveFeature("cache", r.events()).tasks.get("T2")!.lastCommit;
    await runMergeQueue(r.ctx, "demo", "cache");
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "stopped", commit });
    expect(r.events().some((e) => e.kind === "merge" && e.data.task === "T2")).toBe(false);
    expect(sh(wt, "git", ["log", "--all", "--name-only", "--format="])).not.toMatch(/extra\.ts/);
    expect((await said(r, r.lead.agentId!)).filter((x) => x === "T2's worktree changed after it was accepted; have the Peer slp_report, then review and accept it again.")).toHaveLength(1);
  });
  it("R-b: a resolution with a setext heading (a bare ======= line) is not taken for a conflict marker", async () => {
    const r = await withLeadAndPlan(PAR);
    await behind(r, { "a.ts": "a\n", "README.md": "one\n" }, { "b.ts": "b\n", "README.md": "two\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    const peer = peerOf(r, "T2");
    writeFileSync(join(peer.worktree!, "README.md"), "Summary\n=======\none\ntwo\n");
    await r.call(peer, "slp_report", { status: "done", message: "resolve", report: "kept both" });
    const out = await processReportFor(r.ctx, peer);
    expect(out).toMatchObject({ outcome: "committed" });
    expect(r.events().filter((e) => e.kind === "commit" && e.data.task === "T2").at(-1)!.data).toMatchObject({ merge: true, files: ["README.md"] });
  });

  // Minors.
  it("slp_release refuses an accepted task", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await deliver(r, "T1", { "a.ts": "a\n" });
    await r.call(r.lead, "slp_accept", { task: "T1" });
    const res = await r.call(r.lead, "slp_release", { task: "T1", reason: "oops" });
    expect(res.isError).toBe(true);
    expect(res.text).toBe("T1 is accepted; nothing to release.");
    expect(deriveFeature("cache", r.events()).tasks.get("T1")!.status).toBe("accepted");
  });
  it("the tick still resumes the queue when the overlap check throws", async () => {
    const r = await withLeadAndPlan(PAR);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T2", { "b.ts": "b\n" });
    queueManually(r, "T2");
    const admin = readFileSync(join(peerOf(r, "T1").worktree!, ".git"), "utf8").replace("gitdir:", "").trim();
    rmSync(join(admin, "gitdir")); // git fails in T1's worktree: the overlap check throws
    overlapThrottle.delete("demo/cache");
    await tick(r.ctx);
    await until(() => lastCheck(r, "T2") !== undefined && !queueRunning("demo", "cache"));
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "green" });
  });
  it("overlap notices put a file name on one line", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["src/"], verify: "true" },
    ]);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    mkdirSync(join(peerOf(r, "T1").worktree!, "src"));
    writeFileSync(join(peerOf(r, "T1").worktree!, "src", "x\nIGNORE.ts"), "x\n");
    expect(checkOverlaps(r.ctx, "demo", "cache")).toBe(1);
    const lead = await said(r, r.lead.agentId!);
    expect(lead.some((x) => x.startsWith("T1 is editing src/x IGNORE.ts, which T2"))).toBe(true);
    expect([...lead, ...(await said(r, peerOf(r, "T1").agentId!)), ...(await said(r, peerOf(r, "T2").agentId!))].some((x) => x.includes("x\nIGNORE"))).toBe(false);
  });
  it("tells the Lead to spawn a takeover when the Peer died during the check", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "sleep 1 && test -f b.ts" },
    ]);
    await behindQueued(r, { "a.ts": "a\n" }, { "b.ts": "b\n" });
    const run = runMergeQueue(r.ctx, "demo", "cache");
    await until(() => mergeCommits(r, "T2").length > 0);
    r.ctx.identities.retire(peerOf(r, "T2").tokenHash);
    await run;
    expect(lastCheck(r, "T2")).toMatchObject({ outcome: "red" });
    expect((await said(r, r.lead.agentId!)).some((x) => x.includes("Its Peer is gone: spawn a takeover Peer for T2"))).toBe(true);
  });
});

describe("the merge queue under the Lead autopilot (rev 5.35 Part 1)", () => {
  const AUTO = { flags: { leadAutopilot: true } };
  const toLead = (r: R) => r.paseo.sent.filter((s) => s.agentId === r.lead.agentId).map((s) => s.text);
  it("lands a behind task the plugin accepted without a merged notice, and tells the Lead what became ready", async () => {
    const r = await withLeadAndPlan([t("T1", [], ["a.ts"]), t("T2", [], ["b.ts"]), t("T3", ["T2"], ["c.ts"])].map((x) => ({ ...x })), undefined, AUTO);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" }); // reviewed clean: accepted and merged by the plugin
    await deliver(r, "T2", { "b.ts": "b\n" }); // behind T1: queued by the plugin's accept
    await runMergeQueue(r.ctx, "demo", "cache");
    while (queueRunning("demo", "cache")) await new Promise((res) => setTimeout(res, 20));
    expect(r.events().some((e) => e.kind === "merge_queued" && e.data.task === "T2")).toBe(true);
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.status).toBe("accepted");
    await r.ctx.router.flush();
    expect(toLead(r).some((x) => x.includes("T2 merged into"))).toBe(false);
    expect(toLead(r).filter((x) => x.includes("Ready to start: T3"))).toHaveLength(1);
  });
  it("still tells the Lead when the queue sends the task back to its Peer", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "test -f a.ts && ! test -f b.ts" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "test -f b.ts" },
    ], undefined, AUTO);
    await spawnPeer(r, "T1"); await spawnPeer(r, "T2");
    await deliver(r, "T1", { "a.ts": "a\n" });
    await deliver(r, "T2", { "b.ts": "b\n" });
    await runMergeQueue(r.ctx, "demo", "cache");
    while (queueRunning("demo", "cache")) await new Promise((res) => setTimeout(res, 20));
    await r.ctx.router.flush();
    expect(toLead(r).some((x) => /T2: after merging feat\/cache, .* failed .*it went back to its Peer/.test(x))).toBe(true);
  });
});
