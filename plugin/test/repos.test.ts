import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { canWrite } from "../server/authority";
import { featuresTouching, refreshDigest } from "../server/context";
import { headOf } from "../server/git";
import { agentWorktrees, repoEvidenceBlockers, repoOrder, sameHeads, setupFor, taskRepo, verifyFor } from "../server/repos";
import { deriveFeature, taskDef } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";
import { finalReviewMissing } from "../server/finalReview";
import { latestQaResult } from "../server/qa";
import { onTurnEnded } from "../server/hooks";
import { qualify } from "../server/touch";
import { expandHome, headsOf } from "../server/tools/repoWork";
import { finalizeReview, processReportFor } from "../server/tools/work";
import { EXAMPLES, bound, dropAll, initRepo, ready, sh, tmpDir, withLeadAndPlan } from "./helpers";

let seq = 0;
const ev = (kind: SlpEvent["kind"], data: Record<string, unknown> = {}, extra: Partial<SlpEvent> = {}): SlpEvent =>
  ({ seq: ++seq, ts: new Date(Date.UTC(2026, 11, 5, 0, seq)).toISOString(), feature: "f", kind, id: null, by_role: "plugin", by_agent: null, refs: [], supersedes: null, data, ...extra });
const joinEv = (repo: string) => ev("repo_join", { repo, path: `/r/${repo}`, worktree: `/w/${repo}`, branch: "feat/f", baseBranch: "origin/main", local: false });
const specEv = (v: number, repos: unknown[]) => ev("spec", { version: v, sha256: `s${v}`, path: `/s${v}`, verify: ["npm test"], setup: "npm ci", repos }, { by_role: "lead" });
const okEv = (v: number) => ev("human_decision", { decides: "approve_spec", target: `s${v}` }, { by_role: "supervisor" });

describe("repo model (rev 5.21)", () => {
  it("derives joined repos once each, and per-repo verify from the latest approved spec that listed them", () => {
    const st = deriveFeature("f", [joinEv("api"), joinEv("web"), joinEv("api"), specEv(1, [{ repo: "api", verify: ["pytest"], setup: "uv sync" }]), okEv(1), specEv(2, []), okEv(2)]);
    expect([...st.repos.keys()]).toEqual(["api", "web"]);
    expect(st.repos.get("api")).toMatchObject({ path: "/r/api", worktree: "/w/api", branch: "feat/f", baseBranch: "origin/main", local: false, warning: null });
    expect(st.approvedRepos).toEqual([]);
    expect(st.repoVerify.get("api")).toEqual({ verify: ["pytest"], setup: "uv sync" }); // kept from v1: v2 no longer lists it
    expect(verifyFor(st, "home", "api")).toEqual(["pytest"]);
    expect(setupFor(st, "home", "api")).toBe("uv sync");
    expect(verifyFor(st, "home", "home")).toEqual(["npm test"]);
    expect(setupFor(st, "home", "home")).toBe("npm ci");
    expect(verifyFor(st, "home", "web")).toBeNull();
    expect(setupFor(st, "home", "web")).toBeNull();
  });
  it("orders repos as the latest approved spec lists them, then the other joined ones by name", () => {
    const st = deriveFeature("f", [joinEv("zeta"), joinEv("api"), joinEv("web"), specEv(1, [{ repo: "web", verify: ["t"] }, { repo: "api", verify: ["t"] }]), okEv(1)]);
    expect(st.approvedRepos).toEqual(["web", "api"]);
    expect(repoOrder(st)).toEqual(["web", "api", "zeta"]);
  });
  it("gives a one-repo feature no repos, and keeps its spec without repos", () => {
    const st = deriveFeature("f", [ev("spec", { version: 1, sha256: "s1", path: "/s1", verify: ["t"] }, { by_role: "lead" }), okEv(1)]);
    expect(st.repos.size).toBe(0);
    expect(st.approvedRepos).toEqual([]);
    expect(st.spec!.repos).toBeUndefined();
    expect(repoOrder(st)).toEqual([]);
  });
  it("keeps taskDef as before for a task without repo, adds repo when set, and reads a task's repo", () => {
    const t = { id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["b", "a"], verify: "x" };
    expect(taskDef(t)).toEqual({ verify: "x", touchSet: ["a", "b"], dependsOn: [], verifies: [] });
    expect(taskDef({ ...t, repo: "api" })).toEqual({ verify: "x", touchSet: ["a", "b"], dependsOn: [], verifies: [], repo: "api" });
    expect(taskRepo(t, "home")).toBe("home");
    expect(taskRepo({ repo: "api" }, "home")).toBe("api");
  });
  it("compares head sets; null stands for a one-repo feature, whose events carry none", () => {
    expect(sameHeads(undefined, null)).toBe(true);
    expect(sameHeads({ a: "1" }, null)).toBe(false);
    expect(sameHeads({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(sameHeads({ a: "1" }, { a: "1", b: "2" })).toBe(false);
    expect(sameHeads({ a: "1", b: "3" }, { a: "1", b: "2" })).toBe(false);
    expect(sameHeads(undefined, { a: "1" })).toBe(false);
  });
  it("qualifies touch entries by repo as seen from a home, and leaves contracts bare", () => {
    expect(qualify("src/x.ts", "home", "home")).toBe("src/x.ts");
    expect(qualify("src/x.ts", "api", "home")).toBe("api:src/x.ts");
    expect(qualify("contract:proto", "api", "home")).toBe("contract:proto");
  });
  it("lists an agent's extra worktrees from its agent_worktree ops", () => {
    const events = [
      ev("ops", { type: "agent_worktree", agentId: "a1", repo: "api", worktree: "/w1", branch: "b1", commit: "c1" }),
      ev("ops", { type: "agent_worktree", agentId: "a2", repo: "api", worktree: "/w2", branch: "b2", commit: "c2" }),
    ];
    expect(agentWorktrees(events, "a1")).toEqual([{ repo: "api", worktree: "/w1", branch: "b1", commit: "c1" }]);
  });
  it("lets only the plugin write repo_join", () => {
    expect(canWrite("plugin", "repo_join")).toBe(true);
    expect(canWrite("lead", "repo_join")).toBe(false);
    expect(canWrite("supervisor", "repo_join")).toBe(false);
  });
});

/** `ready()` plus a second repo "api" with its own bare origin; `brief(repos)` writes brief v2 naming them. */
async function withApi(over: Record<string, unknown> = {}, opts: { remote?: boolean } = {}) {
  const r = await ready(over);
  const api = initRepo("api");
  const apiOrigin = join(r.home, "api-origin.git");
  if (opts.remote !== false) { sh(r.home, "git", ["init", "-q", "--bare", apiOrigin]); sh(api, "git", ["remote", "add", "origin", apiOrigin]); sh(api, "git", ["push", "-q", "origin", "main"]); }
  const brief = (repos: string[], extra: Record<string, unknown> = {}) => r.call(r.sup, "slp_brief", { feature: "cache", title: "Cache", markdown: "# Brief v2", premises: [], repos, ...extra });
  const joins = () => r.events().filter((e) => e.kind === "repo_join");
  return { ...r, api, apiOrigin, brief, joins };
}

describe("a repo joins the feature (rev 5.21)", () => {
  it("takes the repo on, makes the Lead's worktree on feat/<slug> from its base, and lists it in the brief result", async () => {
    const r = await withApi();
    const out = await r.brief([r.api]);
    expect(out.isError, out.text).toBeFalsy();
    const j = r.joins();
    expect(j).toHaveLength(1);
    expect(j[0]!.data).toMatchObject({ repo: "api", path: r.api, branch: "feat/cache", baseBranch: "origin/main", local: false });
    const wt = String(j[0]!.data.worktree);
    expect(wt).toBe(join(r.ctx.worktreeRoot, "api", "feat-cache"));
    expect(headOf(wt)).toBe(sh(r.api, "git", ["rev-parse", "origin/main"]));
    expect(r.ctx.projects.get("api")).toEqual({ repo: r.api });
    expect(out.text).toContain(`Repos: api → ${wt}`);
  });
  it("joins a repo once, whether named again by path, by a symlink or by its project name (Review Focus 1)", async () => {
    const r = await withApi();
    const link = join(r.home, "api-link"); symlinkSync(r.api, link);
    await r.brief([r.api]);
    expect((await r.brief([link, `${r.api}/`])).isError).toBeFalsy();
    expect((await r.brief(["api"])).isError).toBeFalsy();
    expect(r.joins()).toHaveLength(1);
  });
  it("skips the home repo and refuses a folder that is no repo, a repo with no commit, a taken feat/<slug>, or git drivers, writing no brief", async () => {
    const r = await withApi();
    expect((await r.brief([r.repo])).isError).toBeFalsy();
    expect(r.joins()).toHaveLength(0);
    const versions = () => r.events().filter((e) => e.kind === "brief").length;
    const before = versions();
    const plain = tmpDir("slp-plain-");
    expect((await r.brief([plain])).text).toMatch(/not inside a git repo/);
    const empty = join(tmpDir("slp-empty-"), "empty"); mkdirSync(empty); sh(empty, "git", ["init", "-q", "-b", "main"]);
    expect((await r.brief([empty])).text).toMatch(/has no commit yet/);
    sh(r.api, "git", ["branch", "feat/cache"]);
    expect((await r.brief([r.api])).text).toMatch(/already has a branch feat\/cache/);
    const driven = initRepo("driven"); sh(driven, "git", ["config", "filter.x.clean", "node x.js"]);
    expect((await r.brief([driven])).text).toMatch(/runs commands/);
    expect(versions()).toBe(before);
    expect(r.joins()).toHaveLength(0);
  });
  it("in local mode starts from the checked-out branch's last commit, never an uncommitted file (Review Focus 2)", async () => {
    const r = await withApi({}, { remote: false });
    writeFileSync(join(r.api, "dirty.txt"), "not committed\n");
    await r.brief([r.api]);
    const d = r.joins()[0]!.data;
    expect(d).toMatchObject({ local: true, baseBranch: "main" });
    expect(existsSync(join(String(d.worktree), "dirty.txt"))).toBe(false);
    expect(existsSync(join(String(d.worktree), "README.md"))).toBe(true);
  });
  it("joins with a warning when the repo's fetch fails, starting from the remote branch it already has (cross-check)", async () => {
    const r = await withApi();
    sh(r.api, "git", ["fetch", "-q", "origin"]);
    sh(r.api, "git", ["remote", "set-url", "origin", join(r.home, "gone.git")]);
    const out = await r.brief([r.api]);
    expect(out.isError, out.text).toBeFalsy();
    const d = r.joins()[0]!.data;
    expect(String(d.warning)).toMatch(/fetch from origin failed/);
    expect(d).toMatchObject({ baseBranch: "origin/main", local: false });
  });
  it("refuses a submodule as an extra repo, like the home repo (cross-check)", async () => {
    const r = await withApi();
    const sub = initRepo("sub"); const parent = initRepo("parent");
    sh(parent, "git", ["-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "lib"]);
    sh(parent, "git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "add lib"]);
    expect((await r.brief([join(parent, "lib")])).text).toMatch(/submodule/);
    expect(r.joins()).toHaveLength(0);
  });
  it("names the joined repos in the Lead's kickoff, survey kickoff included, and tells a live Lead about a later join", async () => {
    const r = await withApi();
    await r.brief([r.api], { request: "make the desktop show X", goal: "X visible" });
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const kickoff = String(r.paseo.created[0]!.prompt);
    expect(kickoff).toContain("## Other repos of this feature");
    expect(kickoff).toContain(`- api: your worktree ${join(r.ctx.worktreeRoot, "api", "feat-cache")} (main checkout ${r.api})`);
    expect(kickoff).not.toContain("# Brief v2");
    const web = initRepo("web");
    await r.brief([r.api, web]);
    await r.ctx.router.flush();
    const lead = r.paseo.created[0]!.id;
    expect(r.paseo.sent.some((s) => s.agentId === lead && s.text.includes("Repo web joined this feature"))).toBe(true);
  });
  it("lists every joined repo in the digest, so a replacement Lead finds its worktrees (Review Focus 3)", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    const digest = refreshDigest(r.ctx, "demo", "cache");
    expect(digest).toContain(`Repos: api → ${join(r.ctx.worktreeRoot, "api", "feat-cache")} (feat/cache from origin/main; main checkout ${r.api})`);
    expect(readFileSync(join(r.ctx.stores.featureDir("demo", "cache"), "digest.md"), "utf8")).toContain("Repos: api");
  });
});

const multiSpec = (extra = "", run = "## Run\nstart api, then demo against it\n") =>
  `# Spec\n## Repos\n- demo: home\n- api: backend\n## Decisions added by the Lead\nNone.\n${EXAMPLES}${run}## Verify\n### demo\n\`true\`\n### api\n\`test -f README.md\`\n${extra}`;
const multiArgs = (over: Record<string, unknown> = {}) => ({ markdown: multiSpec(), verify: ["true"], repos: [{ repo: "api", verify: ["test -f README.md"] }], ...over });

describe("spec rules for several repos (rev 5.21)", () => {
  async function withLead(over: Record<string, unknown> = {}) {
    const r = await withApi(over);
    await r.brief([r.api]);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    return { ...r, lead };
  }
  it("records each extra repo's verify and setup; once approved they are the repo's", async () => {
    const r = await withLead();
    const out = await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("`npm ci`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "npm ci" }] }));
    expect(out.isError, out.text).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "spec").at(-1)!.data.repos).toEqual([{ repo: "api", verify: ["test -f README.md"], setup: "npm ci" }]);
    await r.human("duyệt spec");
    expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "duyệt spec" })).isError).toBeFalsy();
    const st = deriveFeature("cache", r.events());
    expect(st.approvedRepos).toEqual(["api"]);
    expect(st.repoVerify.get("api")).toEqual({ verify: ["test -f README.md"], setup: "npm ci" });
  });
  it("wants every repo's commands, the home repo's included, under its own ### subsection", async () => {
    const r = await withLead();
    const noHome = multiSpec().replace("### demo\n", "");
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: noHome }))).text).toMatch(/"### demo" subsection/);
    const swapped = multiSpec().replace("### demo\n`true`\n### api\n`test -f README.md`", "### demo\n`test -f README.md`\n### api\n`true`");
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: swapped }))).text).toMatch(/"### demo" subsection: true/);
  });
  it("needs a ## Run with more than one repo while QA is on, and not while it is off", async () => {
    const r = await withLead();
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("", "") }))).text).toMatch(/needs a "## Run" section/);
    r.ctx.config.flags.qa = false;
    expect((await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec("", "") }))).isError).toBeFalsy();
  });
  it("takes on a repo the spec names by path, and refuses the home repo or a repo twice", async () => {
    const r = await withLead();
    const web = initRepo("web");
    const md = multiSpec().replace("### api", "### web\n`true`\n### api");
    const out = await r.call(r.lead, "slp_spec", multiArgs({ markdown: md, repos: [{ repo: web, verify: ["true"] }, { repo: "api", verify: ["test -f README.md"] }] }));
    expect(out.isError, out.text).toBeFalsy();
    expect(r.joins().map((e) => e.data.repo)).toEqual(["api", "web"]);
    expect((await r.call(r.lead, "slp_spec", multiArgs({ repos: [{ repo: "demo", verify: ["true"] }] }))).text).toMatch(/home repo demo/);
    expect((await r.call(r.lead, "slp_spec", multiArgs({ repos: [{ repo: "api", verify: ["true"] }, { repo: r.api, verify: ["true"] }] }))).text).toMatch(/names api twice/);
  });
  it("tells the Supervisor each repo's commands and the ship order, and warns when ## Repos is missing", async () => {
    const r = await withLead();
    await r.call(r.lead, "slp_spec", multiArgs({ markdown: multiSpec().replace("## Repos\n- demo: home\n- api: backend\n", "") }));
    await r.ctx.router.flush();
    const msg = r.paseo.sent.filter((s) => s.agentId === "sup-1").map((s) => s.text).join("\n");
    expect(msg).toContain("Repos: api — verify `test -f README.md` (ship order: demo, api).");
    expect(msg).toContain('Warning: the spec has no "## Repos" section');
  });
});

const API_TASKS = [
  { id: "T1", title: "home side", dependsOn: [], verifies: [], touchSet: ["src.ts"], verify: "test -f src.ts" },
  { id: "T2", title: "api side", repo: "api", dependsOn: [], verifies: [], touchSet: ["api.ts"], verify: "test -f api.ts" },
];
/** A feature "cache" in demo with repo api joined, the multi-repo spec approved, and an approved plan. */
async function withApiPlan(tasks: Array<Record<string, unknown>> = API_TASKS, over: Record<string, unknown> = {}, opts: { remote?: boolean; spec?: Record<string, unknown> } = {}) {
  const r = await withApi(over, opts);
  await r.brief([r.api]);
  expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
  const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
  const spec = await r.call(lead, "slp_spec", multiArgs(opts.spec));
  expect(spec.isError, spec.text).toBeFalsy();
  await r.human("spec ok");
  expect((await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "spec ok" })).isError).toBeFalsy();
  const plan = await r.call(lead, "slp_plan", { markdown: "# Plan", tasks });
  expect(plan.isError, plan.text).toBeFalsy();
  expect((await r.call(r.sup, "slp_approve_plan", { feature: "cache", sha256: deriveFeature("cache", r.events()).plan!.sha256 })).isError).toBeFalsy();
  const apiWt = deriveFeature("cache", r.events()).repos.get("api")!.worktree;
  return { ...r, lead, apiWt };
}
/** A running feature "other" in project api with one unfinished task touching src/x.ts (its own repo). */
const otherInApi = (r: { ctx: import("../server/context").Ctx }) =>
  r.ctx.stores.feature("api", "other").append({ feature: "other", kind: "plan", by_role: "lead", by_agent: "lead-x", data: { version: 1, sha256: "p", path: "/p", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" }] } }, new Date());

describe("plans across repos (rev 5.21)", () => {
  it("keeps a task's repo through plan approval, and refuses a repo the approved spec does not list", async () => {
    const r = await withApiPlan();
    expect(deriveFeature("cache", r.events()).tasks.get("T2")!.repo).toBe("api");
    const out = await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: [...API_TASKS, { id: "T3", title: "web", repo: "web", dependsOn: [], verifies: [], touchSet: [], verify: "true" }] });
    expect(out.text).toMatch(/repo_not_in_spec: T3 works in web/);
  });
  it("warns about an overlap with a feature of another home in the same repo, and not across repos", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    otherInApi(r);
    expect((await r.call(r.sup, "slp_spawn", { role: "lead", feature: "cache", prompt: "go" })).isError).toBeFalsy();
    const lead = r.ctx.identities.byAgent(r.paseo.created[0]!.id)!;
    await r.call(lead, "slp_spec", multiArgs());
    await r.human("ok spec"); await r.call(r.sup, "slp_human_decision", { feature: "cache", decides: "approve_spec", quote: "ok spec" });
    const plan = await r.call(lead, "slp_plan", { markdown: "# Plan", tasks: [
      { id: "T1", title: "home", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" },
      { id: "T2", title: "api", repo: "api", dependsOn: [], verifies: [], touchSet: ["src/x.ts"], verify: "true" },
    ] });
    expect(plan.text).toContain("T2 touches api:src/x.ts, also in feature api/other");
    expect(plan.text).not.toMatch(/T1 touches/);
  });
  it("finds the features that touch a committed file in the same repo, whatever their home", async () => {
    const r = await withApi();
    await r.brief([r.api]);
    otherInApi(r);
    expect(featuresTouching(r.ctx, "demo", "cache", ["src/x.ts"], "api")).toEqual([{ project: "api", slug: "other", files: ["src/x.ts"] }]);
    expect(featuresTouching(r.ctx, "demo", "cache", ["src/x.ts"])).toEqual([]);
  });
});

describe("tasks in an extra repo (rev 5.21)", () => {
  it("runs a task's Peer and reviewer in that repo, and accepts into the Lead's worktree there", async () => {
    const r = await withApiPlan();
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "do the api side" })).isError).toBeFalsy();
    const made = r.paseo.created.at(-1)!;
    const peer = r.ctx.identities.byAgent(made.id)!;
    expect(peer.repo).toBe("api");
    expect(peer.worktree).toBe(join(r.ctx.worktreeRoot, "api", "slp-cache-T2-1"));
    expect(sh(peer.worktree!, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"])).toBe(join(r.api, ".git"));
    expect(r.paseo.openedWorkspaces).toContain(r.api); // the workspace sits under api's Paseo project
    expect(String(made.prompt)).toContain("## Repos\nYou work in api, in this worktree.");
    expect(String(made.prompt)).toContain(`- demo: ${r.lead.worktree}`);
    writeFileSync(join(peer.worktree!, "api.ts"), "export const api = 1;\n");
    await r.call(peer, "slp_report", { status: "done", message: "api", report: "added api.ts" });
    expect(await processReportFor(r.ctx, peer)).toMatchObject({ outcome: "committed", evidenceOk: true });
    const commit = deriveFeature("cache", r.events()).tasks.get("T2")!.lastCommit!;
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", task: "T2", prompt: "review" })).isError).toBeFalsy();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    expect(rev.repo).toBe("api");
    expect(headOf(rev.worktree!)).toBe(commit);
    await r.call(rev, "slp_review", { commit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, rev);
    const acc = await r.call(r.lead, "slp_accept", { task: "T2" });
    expect(acc.isError, acc.text).toBeFalsy();
    expect(sh(r.apiWt, "git", ["log", "-1", "--format=%s"])).toBe("Merge T2: api side");
    expect(sh(r.lead.worktree!, "git", ["log", "-1", "--format=%s"])).not.toBe("Merge T2: api side");
    expect(r.events().filter((e) => e.kind === "merge").at(-1)!.data).toMatchObject({ task: "T2", repo: "api", target: "feat/cache" });
    expect(existsSync(peer.worktree!)).toBe(false);
    expect(existsSync(rev.worktree!)).toBe(false);
  });
  it("runs each repo's own setup in its worktrees", async () => {
    const r = await withApiPlan(API_TASKS, {}, { spec: { markdown: multiSpec("`true # api setup`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "true # api setup" }] } });
    await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" });
    const peer = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const setups = r.events().filter((e) => e.kind === "ops" && e.data.type === "setup");
    expect(setups.map((e) => [e.data.command, e.data.worktree])).toEqual([["true # api setup", peer.worktree]]);
  });
  it("merges a repo's base into its feature branch with slp_merge_main {repo}, and names the joined repos for an unknown one", async () => {
    const r = await withApiPlan();
    const other = join(tmpDir("slp-clone-"), "api2"); sh(r.home, "git", ["clone", "-q", r.apiOrigin, other]);
    sh(other, "git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "upstream change"]); sh(other, "git", ["push", "-q", "origin", "main"]);
    const out = await r.call(r.lead, "slp_merge_main", { repo: "api" });
    expect(out.isError, out.text).toBeFalsy();
    expect(sh(r.apiWt, "git", ["log", "--format=%s"])).toContain("upstream change");
    expect((await r.call(r.lead, "slp_merge_main", { repo: "web" })).text).toMatch(/web has not joined cache; joined: demo, api/);
  });
  it("counts the writer cap per repo, across homes", async () => {
    const r = await withApiPlan(API_TASKS, { limits: { maxWriters: 1 } });
    bound(r.ctx, { role: "peer-impl", project: "api", feature: "other", task: "T1", reviewCommit: null, parentAgentId: null }, "peer-of-api");
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T2", prompt: "x" })).text).toMatch(/writer cap of repo api reached \(1\)/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-impl", task: "T1", prompt: "x" })).isError).toBeFalsy();
  });
});

const commitIn = (wt: string, file: string) => { writeFileSync(join(wt, file), `${file}\n`); sh(wt, "git", ["add", file]); sh(wt, "git", ["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", `change ${file}`]); };

describe("the final review across repos (rev 5.21)", () => {
  async function started(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { finalReview: true }, ...over }, opts);
    dropAll(r);
    const out = await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "look at the protocol" });
    return { ...r, out };
  }
  it("gives the reviewer a worktree per extra repo at its head, records the heads, and lists the repos in its brief", async () => {
    const r = await started();
    expect(r.out.isError, r.out.text).toBeFalsy();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const extra = r.events().filter((e) => e.kind === "ops" && e.data.type === "agent_worktree");
    expect(extra).toHaveLength(1);
    expect(extra[0]!.data).toMatchObject({ agentId: rev.agentId, repo: "api", commit: headOf(r.apiWt) });
    expect(headOf(String(extra[0]!.data.worktree))).toBe(headOf(r.apiWt));
    const start = r.events().find((e) => e.kind === "ops" && e.data.type === "final_review_start")!;
    expect(start.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain("## Other repos of this feature");
    expect(prompt).toContain(`- api: ${String(extra[0]!.data.worktree)}`);
  });
  it("counts the review only while every repo's head holds, and retires a reviewer of older heads with its worktrees", async () => {
    const r = await started();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(rev, "slp_review", { commit: rev.reviewCommit, verdict: "pass", findings: [] });
    await finalizeReview(r.ctx, rev);
    const st = () => deriveFeature("cache", r.events());
    expect(finalReviewMissing(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", st()))).toBeNull();
    const oldApiWt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    commitIn(r.apiWt, "late.ts");
    expect(finalReviewMissing(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", st()))).toMatch(/no clean final review/);
    expect((await r.call(r.lead, "slp_spawn", { role: "peer-review", final: true, prompt: "again" })).isError).toBeFalsy();
    expect(r.ctx.identities.byAgent(rev.agentId!)).toBeNull();
    expect(existsSync(oldApiWt)).toBe(false);
  });
  it("settles the final review's findings outside the spec only while every repo's head holds (rev 5.23)", async () => {
    const r = await started();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    await r.call(rev, "slp_review", { commit: rev.reviewCommit, verdict: "pass", findings: [{ severity: "outside_spec", file: "src.ts", issue: "[high] api retries forever" }] });
    await finalizeReview(r.ctx, rev);
    const settle = () => r.call(r.lead, "slp_rule", { decision: "later", reason: "r", cost_if_wrong: "c", settle: { review: "final", findings: [{ finding: "api retries forever", do: "later", why: "w" }] } });
    expect((await settle()).text).toMatch(/^Recorded R\d+\. The Supervisor answers with slp_settle; QA waits for its answer\.$/);
    commitIn(r.apiWt, "late.ts");
    expect(await settle()).toMatchObject({ isError: true, text: expect.stringMatching(/settle: final has no counted review with findings outside the spec/) });
  });
  it("leaves no worktree or branch behind and starts no reviewer when an extra repo's setup fails (Review Focus 4)", async () => {
    const r = await started({}, { spec: { markdown: multiSpec("`false`\n"), repos: [{ repo: "api", verify: ["test -f README.md"], setup: "false" }] } });
    expect(r.out.isError).toBe(true);
    expect(r.out.text).toMatch(/^api: setup `false` failed/);
    expect(r.paseo.created.filter((c) => String((c.config as { provider: string }).provider).startsWith("slp-peer-review"))).toHaveLength(0);
    expect(sh(r.api, "git", ["branch", "--list", "slp/cache/review-final-*"])).toBe("");
    expect(sh(r.api, "git", ["worktree", "list"]).split("\n")).toHaveLength(2); // the main checkout and the Lead's feat/cache
  });
  it("invalidates the review when the reviewer changes a tracked file in an extra repo's worktree", async () => {
    const r = await started();
    const rev = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    writeFileSync(join(wt, "README.md"), "changed\n");
    await onTurnEnded(r.ctx, { agent: { id: rev.agentId! }, outcome: { kind: "completed" } });
    expect(r.events().some((e) => e.kind === "ops" && e.data.type === "review_invalidated")).toBe(true);
  });
});

describe("QA across repos (rev 5.21)", () => {
  async function qaStarted() {
    const r = await withApiPlan(); dropAll(r);
    const out = await r.call(r.sup, "slp_qa", { feature: "cache" });
    expect(out.isError, out.text).toBeFalsy();
    const qa = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    return { ...r, qa };
  }
  it("records the heads, gives QA a worktree per repo, and names them with ## Run in its brief", async () => {
    const r = await qaStarted();
    expect(r.events().find((e) => e.kind === "qa")!.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    const extra = r.events().filter((e) => e.kind === "ops" && e.data.type === "agent_worktree" && e.data.agentId === r.qa.agentId);
    expect(extra.map((e) => e.data.repo)).toEqual(["api"]);
    const prompt = String(r.paseo.created.at(-1)!.prompt);
    expect(prompt).toContain(`## Worktrees\n- ${"demo"} (home): your own worktree, at ${headOf(r.lead.worktree!)}\n- api: ${String(extra[0]!.data.worktree)} at ${headOf(r.apiWt)}`);
    expect(prompt).toContain("## Run (from the approved spec)\nstart api, then demo against it");
  });
  it("gives a base worktree for every repo, and the same ones when asked again", async () => {
    const r = await qaStarted();
    const first = await r.call(r.qa, "slp_qa_base", {});
    expect(first.isError, first.text).toBeFalsy();
    const bases = r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_base");
    expect(bases.map((e) => e.data.repo ?? "demo")).toEqual(["demo", "api"]);
    expect(String(bases[1]!.data.commit)).toBe(sh(r.api, "git", ["merge-base", headOf(r.apiWt), "origin/main"]));
    const again = await r.call(r.qa, "slp_qa_base", {});
    expect(again.text).toBe(`Base worktree: ${String(bases[0]!.data.worktree)} at ${String(bases[0]!.data.commit).slice(0, 7)}.\nBase worktree (api): ${String(bases[1]!.data.worktree)} at ${String(bases[1]!.data.commit).slice(0, 7)}.`);
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_base")).toHaveLength(2);
  });
  it("invalidates a run that changed a tracked file in an extra repo's worktree", async () => {
    const r = await qaStarted();
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    writeFileSync(join(wt, "README.md"), "changed\n");
    await r.call(r.qa, "slp_qa_result", { commit: r.qa.reviewCommit, examples: [{ id: "E1", verdict: "pass", did: "ran it", saw: "it worked", evidence: [] }] });
    await onTurnEnded(r.ctx, { agent: { id: r.qa.agentId! }, outcome: { kind: "completed" } });
    const bad = r.events().find((e) => e.kind === "ops" && e.data.type === "qa_invalid")!;
    expect(String(bad.data.reason)).toContain("api:README.md");
  });
  it("counts a result only on the heads it ran on, and retires QA with its worktrees", async () => {
    const r = await qaStarted();
    const wt = String(r.events().find((e) => e.kind === "ops" && e.data.type === "agent_worktree")!.data.worktree);
    await r.call(r.qa, "slp_qa_result", { commit: r.qa.reviewCommit, examples: [{ id: "E1", verdict: "pass", did: "ran it", saw: "it worked", evidence: [] }] });
    await onTurnEnded(r.ctx, { agent: { id: r.qa.agentId! }, outcome: { kind: "completed" } });
    const heads = headsOf(r.ctx, "demo", deriveFeature("cache", r.events()));
    expect(latestQaResult(r.events(), headOf(r.lead.worktree!), heads)).toBeDefined();
    expect(existsSync(wt)).toBe(false);
    commitIn(r.apiWt, "late.ts");
    expect(latestQaResult(r.events(), headOf(r.lead.worktree!), headsOf(r.ctx, "demo", deriveFeature("cache", r.events())))).toBeUndefined();
  });
});

describe("the ship package across repos (rev 5.21)", () => {
  async function readyToShip(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { qa: false }, ...over }, opts);
    dropAll(r);
    return r;
  }
  it("verifies every changed repo and gives each a section and an On approval line", async () => {
    const r = await readyToShip();
    commitIn(r.apiWt, "api.ts");
    r.ctx.config.ship.openPr = false;
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both sides" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toContain(`### api @ ${headOf(r.apiWt).slice(0, 7)}`);
    expect(pkg.text).toContain(`- full suite green on ${headOf(r.apiWt)}`);
    expect(pkg.text).toContain("- api: slp_ship pushes feat/cache to origin. No PR is opened (ship.openPr is false).");
    expect(pkg.text).toContain("## Repos (from the approved spec)\n- demo: home\n- api: backend");
    const ev = r.events().filter((e) => e.kind === "ship_package").at(-1)!;
    expect(ev.data.heads).toEqual({ demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) });
    expect(ev.data.repos).toEqual([{ repo: "api", head: headOf(r.apiWt), branch: "feat/cache", changed: true, push: true, pr: false }]);
    expect(r.events().some((e) => e.kind === "evidence" && e.data.scope === "feature" && e.data.repo === "api" && e.data.commit === headOf(r.apiWt))).toBe(true);
  });
  it("skips a repo with no changes and says so", async () => {
    const r = await readyToShip();
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "home only" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toContain("- api: no changes in api; nothing is pushed");
    expect(r.events().some((e) => e.kind === "evidence" && e.data.repo === "api")).toBe(false);
  });
  it("builds no package when an extra repo's full suite fails, and names the repo", async () => {
    const r = await readyToShip({}, { spec: { repos: [{ repo: "api", verify: ["test -f nope"] }], markdown: multiSpec().replace("`test -f README.md`", "`test -f nope`") } });
    commitIn(r.apiWt, "api.ts");
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError).toBe(true);
    expect(pkg.text).toMatch(/the full suite of api failed on [0-9a-f]{7}/);
    expect(r.events().some((e) => e.kind === "ship_package")).toBe(false);
  });
  it("wants QA on the current heads of every repo", async () => {
    const r = await readyToShip({ flags: { qa: true } });
    commitIn(r.apiWt, "api.ts");
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/no QA result on [0-9a-f]{7}/);
  });

  // Askii check 2026-12-05: a 126 s suite outlived the Supervisor's tool call; its retry ran npm ci under the running suite.
  /** Holds every setup and suite run (not the runner probe, `true` with a 60 s timeout) until open() is called. */
  function gateSuites(r: Awaited<ReturnType<typeof readyToShip>>) {
    const real = r.ctx.run;
    let open!: () => void;
    const gate = new Promise<void>((res) => { open = res; });
    const suites: string[] = [];
    r.ctx.run = (async (...args: Parameters<typeof real>) => {
      if (!(args[2] === "true" && args[3] === 60)) { suites.push(args[2]); await gate; }
      return real(...args);
    }) as typeof real;
    return { open, suites };
  }
  const supSays = (r: Awaited<ReturnType<typeof readyToShip>>, re: RegExp) => r.paseo.sent.some((s) => s.agentId === "sup-1" && re.test(s.text));
  it("answers within limits.shipWaitSeconds while the suites run, never starts a second run, and packages from the first", async () => {
    const r = await readyToShip({ limits: { shipWaitSeconds: 0.05 } });
    commitIn(r.apiWt, "api.ts");
    const g = gateSuites(r);
    const first = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(first.isError, first.text).toBeFalsy();
    expect(first.text).toMatch(/still running/);
    const second = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(second.isError, second.text).toBeFalsy();
    expect(second.text).toMatch(/still running/);
    expect(g.suites).toHaveLength(1);
    g.open();
    await vi.waitFor(() => expect(supSays(r, /full suite of cache passed/)).toBe(true));
    expect(g.suites).toHaveLength(2); // home, then api
    expect(r.events().some((e) => e.kind === "ship_package")).toBe(false);
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    expect(pkg.text).toContain(`### api @ ${headOf(r.apiWt).slice(0, 7)}`);
    expect(g.suites).toHaveLength(2); // the green runs on these heads count; nothing ran again
  });
  it("tells the Supervisor when a suite that outlived the call fails, and runs it again on the next call", async () => {
    const r = await readyToShip({ limits: { shipWaitSeconds: 0.05 } }, { spec: { repos: [{ repo: "api", verify: ["test -f nope"] }], markdown: multiSpec().replace("`test -f README.md`", "`test -f nope`") } });
    commitIn(r.apiWt, "api.ts");
    const g = gateSuites(r);
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" })).text).toMatch(/still running/);
    g.open();
    await vi.waitFor(() => expect(supSays(r, /the full suite of api failed on [0-9a-f]{7}/)).toBe(true));
    r.ctx.config.limits.shipWaitSeconds = 40;
    const again = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/the full suite of api failed on [0-9a-f]{7}/);
    expect(g.suites.filter((c) => c.includes("nope"))).toHaveLength(2);
  });
});

describe("repoEvidenceBlockers (rev 5.21)", () => {
  const h = "a".repeat(40);
  const evid = (command: string, over: Record<string, unknown> = {}) => ev("evidence", { scope: "feature", repo: "api", commit: h, command, exitCode: 0, ...over }, { by_role: "plugin" });
  const state = (events: SlpEvent[]) => deriveFeature("f", [joinEv("api"), ...events]);
  it("blocks a changed repo with no approved verify, with no green evidence on its head, or whose evidence ran another command", () => {
    const none = state([]);
    expect(repoEvidenceBlockers(none, [], "demo", { api: h }, ["api"])).toEqual(["api has changes but no approved verify; ask the Lead for a spec version that lists api under repos"]);
    const events = [specEv(1, [{ repo: "api", verify: ["pytest"] }]), okEv(1)];
    expect(repoEvidenceBlockers(state(events), events, "demo", { api: h }, ["api"])).toEqual([`no green full-suite evidence for api on ${h.slice(0, 7)}`]);
    const wrong = [...events, evid("npm test")];
    const out = repoEvidenceBlockers(state(wrong), wrong, "demo", { api: h }, ["api"]);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("ran `npm test`, not its approved verify `pytest`");
  });
});

describe("slp_ship across repos (rev 5.21)", () => {
  async function packaged(over: Record<string, unknown> = {}, opts: Parameters<typeof withApiPlan>[2] = {}) {
    const r = await withApiPlan(API_TASKS, { flags: { qa: false }, ...over }, opts);
    dropAll(r);
    commitIn(r.lead.worktree!, "home.ts");
    commitIn(r.apiWt, "api.ts");
    r.ctx.config.ship.openPr = false;
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both sides" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    return r;
  }
  it("pushes every changed repo in order and records shipped once with the heads", async () => {
    const r = await packaged();
    await r.human("ok ship");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(out.isError, out.text).toBeFalsy();
    expect(sh(r.origin, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.lead.worktree!));
    expect(sh(r.apiOrigin, "git", ["rev-parse", "feat/cache"])).toBe(headOf(r.apiWt));
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo", "api"]);
    const shipped = r.events().filter((e) => e.kind === "shipped");
    expect(shipped).toHaveLength(1);
    expect(shipped[0]!.data).toMatchObject({ heads: { demo: headOf(r.lead.worktree!), api: headOf(r.apiWt) }, pushed: { demo: true, api: true } });
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/^Already shipped/);
  });
  it("after a partial push, a retry pushes only what is missing, without asking again (Review Focus 5)", async () => {
    const r = await packaged();
    sh(r.api, "git", ["remote", "set-url", "origin", join(r.home, "missing.git")]);
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).isError).toBe(true);
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo"]);
    sh(r.api, "git", ["remote", "set-url", "origin", r.apiOrigin]);
    await r.human("khoan đã");
    const again = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(again.isError, again.text).toBeFalsy();
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo", "api"]);
  });
  it("checks the words again when nothing went out in any repo, so a retraction stops the retry (Review Focus 5)", async () => {
    const r = await packaged();
    for (const repo of [r.repo, r.api]) sh(repo, "git", ["remote", "set-url", "origin", join(r.home, "missing.git")]);
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).isError).toBe(true);
    expect(r.events().some((e) => e.kind === "pushed")).toBe(false);
    await r.human("khoan, đừng ship nữa");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/ship refused/);
  });
  it("refuses a package one of whose repos moved since", async () => {
    const r = await packaged();
    commitIn(r.apiWt, "later.ts");
    await r.human("ok ship");
    expect((await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" })).text).toMatch(/new commits since the latest ship package/);
  });
  it("leaves a repo with no remote in place (local mode), pushing the other", async () => {
    const r = await packaged({}, { remote: false });
    await r.human("ok ship");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    expect(out.isError, out.text).toBeFalsy();
    expect(out.text).toContain("- api: feat/cache @");
    expect(out.text).toContain("stays in");
    expect(r.events().find((e) => e.kind === "shipped")!.data.pushed).toEqual({ demo: true, api: false });
  });
  it("opens a PR per repo whose body names the other repo's branch", async () => {
    const r = await packaged();
    const dir = join(r.home, "fake-gh"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "gh"), `#!/bin/sh\nprintf '%s\\n---\\n' "$*" >> "${dir}/calls"\ncase "$1 $2" in\n  "pr view") exit 1;;\n  "pr create") echo "https://github.com/o/$(basename "$PWD")/pull/1";;\nesac\n`);
    chmodSync(join(dir, "gh"), 0o755);
    r.ctx.config.ship.openPr = true;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both" })).isError).toBeFalsy();
    await r.human("ok ship");
    const saved = process.env.PATH; process.env.PATH = `${dir}:${saved}`;
    let out;
    try { out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" }); } finally { process.env.PATH = saved; }
    expect(out.isError, out.text).toBeFalsy();
    const calls = readFileSync(join(dir, "calls"), "utf8");
    expect(calls).toContain("## Same feature\n- api: feat/cache");
    expect(calls).toContain("## Same feature\n- demo: feat/cache");
    expect(r.events().find((e) => e.kind === "shipped")!.data.prs).toEqual({ demo: "https://github.com/o/demo/pull/1", api: "https://github.com/o/api/pull/1" });
  });
  async function withFailingGh(r: Awaited<ReturnType<typeof packaged>>, run: () => Promise<void>) {
    const dir = join(r.home, "fake-gh-fail"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "gh"), `#!/bin/sh\ncase "$1 $2" in\n  "pr view") exit 1;;\n  "pr create") if [ "$(basename "$PWD")" = demo ]; then echo "boom" >&2; exit 1; fi; echo "https://github.com/o/$(basename "$PWD")/pull/1";;\nesac\n`);
    chmodSync(join(dir, "gh"), 0o755);
    const saved = process.env.PATH; process.env.PATH = `${dir}:${saved}`;
    try { await run(); } finally { process.env.PATH = saved; }
  }
  it("without_pr skips only the repo whose PR failed; the others still get theirs", async () => {
    const r = await packaged();
    r.ctx.config.ship.openPr = true;
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both" })).isError).toBeFalsy();
    await r.human("ok ship");
    await withFailingGh(r, async () => {
      const first = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
      expect(first.isError).toBe(true);
      expect(r.events().some((e) => e.kind === "ops" && e.data.type === "pr_failed" && e.data.repo === "demo")).toBe(true);
      expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo"]);
      await r.human("fine, go on without a PR for it");
      const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "fine, go on without a PR for it", without_pr: true });
      expect(out.isError, out.text).toBeFalsy();
      expect(out.text).toContain("no PR, as the human decided (boom)");
    });
    expect(r.events().filter((e) => e.kind === "pushed").map((e) => e.data.repo)).toEqual(["demo", "api"]);
    const shipped = r.events().filter((e) => e.kind === "shipped");
    expect(shipped).toHaveLength(1);
    expect(shipped[0]!.data).toMatchObject({ prs: { demo: null, api: "https://github.com/o/api/pull/1" }, prErrors: { demo: "boom" }, withoutPr: true });
  });
  it("with ship.openPr auto, a failed PR in one repo does not stop the ship", async () => {
    const r = await packaged();
    r.ctx.config.ship.openPr = true; // the package plans the PRs (auto needs a GitHub remote); the setting at ship time decides whether a failure stops it
    expect((await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "both" })).isError).toBeFalsy();
    r.ctx.config.ship.openPr = "auto";
    await r.human("ok ship");
    await withFailingGh(r, async () => {
      const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
      expect(out.isError, out.text).toBeFalsy();
      expect(out.text).toContain("no PR (boom)");
    });
    const shipped = r.events().filter((e) => e.kind === "shipped");
    expect(shipped).toHaveLength(1);
    expect(shipped[0]!.data).toMatchObject({ prs: { demo: null, api: "https://github.com/o/api/pull/1" }, prErrors: { demo: "boom" } });
    expect(shipped[0]!.data.withoutPr).toBeUndefined();
  });
  it("tells the Lead of a feature homed in a shipped repo to merge its base after the human merges", async () => {
    const r = await packaged();
    bound(r.ctx, { role: "lead", project: "api", feature: "other", task: null, reviewCommit: null, parentAgentId: null }, "lead-of-api");
    r.ctx.stores.feature("api", "other").append({ feature: "other", kind: "brief", by_role: "supervisor", by_agent: "s", data: { version: 1, sha256: "b", path: "/b" } }, new Date());
    await r.human("ok ship");
    await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ok ship" });
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "lead-of-api" && s.text.includes("call slp_merge_main and re-run acceptance"))).toBe(true);
  });
});

describe("final review fixes (rev 5.21)", () => {
  it("does not compare contracts across projects: they stay per home project", async () => {
    const r = await withLeadAndPlan();
    r.ctx.projects.register(initRepo("api"));
    r.ctx.stores.feature("api", "other").append({ feature: "other", kind: "plan", by_role: "lead", by_agent: "lead-x", data: { version: 1, sha256: "p", path: "/p", tasks: [
      { id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["contract:api"], verify: "true" }] } }, new Date());
    const plan = await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: [{ id: "T1", title: "t", dependsOn: [], verifies: [], touchSet: ["contract:api"], verify: "true" }] });
    expect(plan.isError, plan.text).toBeFalsy();
    expect(plan.text).not.toContain("also in feature");
  });
  it("tells the Lead of another project's feature that joined this repo when a one-repo feature ships", async () => {
    const r = await withLeadAndPlan(undefined, undefined, { flags: { qa: false } });
    dropAll(r);
    r.ctx.config.ship.openPr = false;
    r.ctx.projects.register(initRepo("api"));
    r.ctx.stores.feature("api", "f2").append({ feature: "f2", kind: "repo_join", by_role: "plugin", by_agent: null, data: { repo: "demo", path: r.repo, worktree: "/w/demo", branch: "feat/f2", baseBranch: "origin/main", local: false } }, new Date());
    bound(r.ctx, { role: "lead", project: "api", feature: "f2", task: null, reviewCommit: null, parentAgentId: null }, "lead-f2");
    const pkg = await r.call(r.sup, "slp_ship_package", { feature: "cache", summary: "s" });
    expect(pkg.isError, pkg.text).toBeFalsy();
    await r.human("ship đi");
    const out = await r.call(r.sup, "slp_ship", { feature: "cache", quote: "ship đi" });
    expect(out.isError, out.text).toBeFalsy();
    await r.ctx.router.flush();
    const told = r.paseo.sent.filter((s) => s.agentId === "lead-f2");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toContain('slp_merge_main {repo: "demo"}');
  });
  it("does not say pushed-without-PR after a partial push of several repos, and does once every repo is pushed", () => {
    const pkg = ev("ship_package", { commit: "h", plan: { push: true, pr: true }, heads: { home: "h", api: "a" }, repos: [{ repo: "api", head: "a", changed: true, push: true, pr: true }] });
    const pushed = (repo: string, commit: string) => ev("pushed", { repo, commit, branch: "feat/f", remote: "origin" });
    expect(deriveFeature("f", [pkg, pushed("home", "h")]).pushedNotShipped).toBeNull();
    expect(deriveFeature("f", [pkg, pushed("api", "a")]).pushedNotShipped).toBeNull();
    expect(deriveFeature("f", [pkg, pushed("home", "h"), pushed("api", "a")]).pushedNotShipped).toMatchObject({ commit: "a" });
    const one = ev("ship_package", { commit: "h", plan: { push: true, pr: true } });
    expect(deriveFeature("f", [one, ev("pushed", { commit: "h", remote: "origin", branch: "feat/f" })]).pushedNotShipped).toMatchObject({ commit: "h" });
  });
  it("does not wait on the human's ship approval after a partial push of several repos: they approved, the retry needs no new word", () => {
    const pkg = ev("ship_package", { commit: "h", plan: { push: true, pr: true }, heads: { home: "h", api: "a" }, repos: [{ repo: "api", head: "a", changed: true, push: true, pr: true }] });
    expect(deriveFeature("f", [pkg]).waitingOnHuman).toContain("approve ship h");
    expect(deriveFeature("f", [pkg, ev("pushed", { repo: "home", commit: "h", branch: "feat/f", remote: "origin" })]).waitingOnHuman).not.toContain("approve ship h");
  });
  it("refuses a QA base worktree for a run that started before a repo joined, and leaves no base worktree", async () => {
    const r = await withApiPlan(); dropAll(r);
    expect((await r.call(r.sup, "slp_qa", { feature: "cache" })).isError).toBeFalsy();
    const qa = r.ctx.identities.byAgent(r.paseo.created.at(-1)!.id)!;
    const web = initRepo("web");
    expect((await r.brief([r.api, web])).isError).toBeFalsy();
    const out = await r.call(qa, "slp_qa_base", {});
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/predates the join of web[\s\S]*new slp_qa round/);
    expect(r.events().filter((e) => e.kind === "ops" && e.data.type === "qa_base")).toHaveLength(0);
  });
  it("names a repo by project name or absolute path; a relative path is refused, and ~/ expands to the home folder", async () => {
    const r = await withApi();
    const out = await r.brief(["../elsewhere"]);
    expect(out.isError).toBe(true);
    expect(out.text).toContain('SLP: name a repo by its project name or by the absolute path of its main checkout (got "../elsewhere")');
    expect(expandHome("~/x/y")).toBe(join(process.env.HOME ?? "", "x/y"));
    expect(expandHome("rel/x")).toBe("rel/x");
    expect(expandHome("/abs")).toBe("/abs");
  });
});
