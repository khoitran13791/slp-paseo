import { describe, expect, it } from "vitest";
import { decidePermission } from "../server/permissions";
import type { Identity } from "../server/identity";
import type { Role } from "../server/roles";

const who = (role: Role): Identity => ({ tokenHash: "t", role, project: "p", feature: "f", task: role === "peer-impl" || role === "peer-review" ? "T1" : null, worktree: "/w", workspaceId: null, branch: null, reviewCommit: null, agentId: "a", parentAgentId: null, createdAt: "", retiredAt: null });
const bash = (command: string) => ({ id: "r", name: "Bash", input: { command } });

describe("decidePermission (rev 5.17)", () => {
  it("ignores agents that are not SLP's", () => {
    expect(decidePermission(bash("ls"), null)).toEqual({ action: "ignore" });
  });
  it("denies the paseo CLI and Paseo's MCP tools to every role, quoting tricks included", () => {
    for (const role of ["supervisor", "lead", "peer-impl", "peer-review", "qa"] as const) {
      for (const c of ["paseo ls", 'pa""seo send x hi', "cd x && /usr/local/bin/paseo run", "p\\aseo ls"]) expect(decidePermission(bash(c), who(role)).action).toBe("deny");
      expect(decidePermission({ id: "r", name: "mcp__paseo__create_agent" }, who(role)).action).toBe("deny");
    }
  });
  it("allows tools of mcp.allow servers for the Lead and the Supervisor only", () => {
    const req = { id: "r", name: "mcp__context7__query-docs" };
    expect(decidePermission(req, who("lead"), { mcpAllowed: ["context7"] })).toEqual({ action: "allow" });
    expect(decidePermission(req, who("supervisor"), { mcpAllowed: ["context7"] })).toEqual({ action: "allow" });
    expect(decidePermission(req, who("peer-impl"), { mcpAllowed: ["context7"] }).action).toBe("deny");
  });
  it("never leaves a background role waiting: Peers are sent to the Lead", () => {
    expect(decidePermission(bash("git push"), who("peer-impl"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Lead with slp_ask/) });
    expect(decidePermission({ id: "r", name: "WebFetch", input: { url: "https://x.dev" } }, who("peer-review"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Lead with slp_ask/) });
  });
  it("never leaves QA waiting: it is sent to the Supervisor (rev 5.17)", () => {
    expect(decidePermission(bash("git push"), who("qa"))).toMatchObject({ action: "deny", message: expect.stringMatching(/ask the Supervisor with slp_ask/) });
  });
  it("leaves everything else to the human: push, PRs, edits, localhost, reads outside the repo", () => {
    for (const req of [bash("git push origin main"), bash("gh pr create"), { id: "r", name: "Write", input: { file_path: "/etc/x" } }, { id: "r", name: "WebFetch", input: { url: "http://127.0.0.1:6767" } }, { id: "r", name: "Read", input: { file_path: "/home/u/.slp/config.json" } }]) {
      expect(decidePermission(req, who("supervisor")).action).toBe("defer");
      expect(decidePermission(req, who("lead")).action).toBe("defer");
    }
  });
});
