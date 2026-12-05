import { describe, expect, it } from "vitest";
import { canWrite } from "../server/authority";
import { agentWorktrees, repoOrder, sameHeads, setupFor, taskRepo, verifyFor } from "../server/repos";
import { deriveFeature, taskDef } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";
import { qualify } from "../server/touch";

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
