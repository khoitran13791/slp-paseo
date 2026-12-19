import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expandHome, loadSlpConfig, parseSlpConfig } from "../server/config";
import { tmpDir } from "./helpers";

describe("parseSlpConfig", () => {
  it("defaults to a plain shell runner, QA on and two QA rounds (rev 5.17)", () => {
    const c = parseSlpConfig({});
    expect(c.sandbox).toEqual({ runner: [] });
    expect(c.flags.qa).toBe(true);
    expect(c.limits.qaRounds).toBe(2);
    expect(expandHome("~/.ssh")).toBe(join(homedir(), ".ssh"));
  });
  it("turns the Lead autopilot on by default (rev 5.35)", () => {
    expect(parseSlpConfig({}).flags.leadAutopilot).toBe(true);
    expect(parseSlpConfig({ flags: { leadAutopilot: false } }).flags.leadAutopilot).toBe(false);
  });
  it("defaults limits.peersPerFeature to 2 and refuses 0 (rev 5.27)", () => {
    expect(parseSlpConfig({}).limits.peersPerFeature).toBe(2);
    expect(() => parseSlpConfig({ limits: { peersPerFeature: 0 } })).toThrow();
    expect(parseSlpConfig({ limits: { peersPerFeature: 1 } }).limits.peersPerFeature).toBe(1);
  });
  it("ignores the removed sandbox keys with one warning, and keeps an old runner value (rev 5.17)", () => {
    const dir = tmpDir(); const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify({ sandbox: { runner: ["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"], hostRunner: ["x"], denyRead: ["~/.ssh"], registryDomains: [], claudeAllowedDomains: [] } }));
    const logs: string[] = [];
    const c = loadSlpConfig(file, (m) => logs.push(m));
    expect(c.sandbox).toEqual({ runner: ["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"] });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/sandbox\.hostRunner, sandbox\.claudeAllowedDomains, sandbox\.registryDomains, sandbox\.denyRead .*no longer used \(rev 5\.17/);
  });
  it("takes ship.openPr as true, false or \"auto\" (rev 5.14, gate E4)", () => {
    for (const v of [true, false, "auto"] as const) expect(parseSlpConfig({ ship: { openPr: v } }).ship.openPr).toBe(v);
    expect(() => parseSlpConfig({ ship: { openPr: "yes" } })).toThrow(/SLP config invalid/);
  });
  it("applies every default from the spec", () => {
    const c = parseSlpConfig({});
    expect(c.flags).toEqual({ ask: true, evidenceCheck: true, touchSetGuard: true, crossVendorReview: true, supervisorPlanApproval: true, autoResume: true, watch: true, qa: true, survey: true, finalReview: true, preReview: true, leadAutopilot: true });
    expect(c.review).toEqual({ task: { model: null, thinkingOptionId: null }, pre: { model: null, thinkingOptionId: null } });
    expect(c.limits).toEqual({ resumeMaxAttempts: 6, challengeAnswerMinutes: 30, noReportNudges: 1, verifyTimeoutSeconds: 900, maxCommitFiles: 500, humanReminderMinutes: 30, maxWriters: 2, peersPerFeature: 2, qaRounds: 2, specBytes: { small: 12000, normal: 50000 }, shipWaitSeconds: 40 });
    expect(c.sandbox.runner).toEqual([]);
    expect("rotation" in c).toBe(false); // rev 5.31: no rotation by context size; the host compacts
    expect(c.vendor).toEqual({ supervisor: null, lead: null, "peer-impl": null, "peer-review": null, qa: null }); // rev 5.32: base providers
    expect(c.watch).toEqual({ intervalMinutes: 15, packToolCalls: 10 });
    expect(c.mcp.port).toBe(47320);
    expect(c.ship).toEqual({ remote: "origin", openPr: "auto" });
    expect(c.models.allowed).toEqual([]);
    expect(c.runtime).toEqual({ claudePluginDir: null });
  });
});

describe("loadSlpConfig (rev 5.11)", () => {
  it("takes a vendor per role and refuses an unknown one (rev 5.32)", () => {
    expect(parseSlpConfig({ vendor: { supervisor: "codex", qa: "codex" } }).vendor).toMatchObject({ supervisor: "codex", qa: "codex", lead: null });
    expect(() => parseSlpConfig({ vendor: { lead: "gpt" } })).toThrow(/vendor/);
  });
  it("runs on defaults when ~/.slp/config.json is missing", () => {
    expect(loadSlpConfig(join(tmpDir(), "none.json")).limits.maxWriters).toBe(2);
  });
  it("ignores a leftover projects section and says so once", () => {
    const file = join(tmpDir(), "config.json"); writeFileSync(file, JSON.stringify({ projects: { demo: { repo: "/r", verify: ["x"] } }, watch: { intervalMinutes: 2 } }));
    const logs: string[] = [];
    const c = loadSlpConfig(file, (m) => logs.push(m));
    expect(c.watch.intervalMinutes).toBe(2);
    expect("projects" in c).toBe(false);
    expect(logs).toEqual([expect.stringMatching(/projects in .*config\.json is no longer used/)]);
    expect(logs[0]).not.toMatch(/maxWriters/);
  });
  it("names limits.maxWriters in that line when an old project set maxWriters (final review M7)", () => {
    const file = join(tmpDir(), "config.json");
    writeFileSync(file, JSON.stringify({ projects: { demo: { repo: "/r", verify: ["x"], maxWriters: 4 }, api: { repo: "/a", verify: ["y"] } } }));
    const logs: string[] = [];
    expect(loadSlpConfig(file, (m) => logs.push(m)).limits.maxWriters).toBe(2);
    expect(logs).toEqual([expect.stringMatching(/projects in .*config\.json is no longer used.*maxWriters of demo is ignored too: .*limits\.maxWriters/)]);
  });
});

it("defaults mcp.allow to empty, and parses an mcp.allow entry (rev 5.16)", () => {
  const d = parseSlpConfig({});
  expect(d.mcp.allow).toEqual({ lead: {}, supervisor: {} });
  expect(d.mcp.port).toBe(47320);
  const c = parseSlpConfig({ mcp: { allow: { lead: { context7: { type: "http", url: "https://mcp.context7.com/mcp" } } } } });
  expect(c.mcp.allow.lead.context7).toEqual({ type: "http", url: "https://mcp.context7.com/mcp" });
  expect(c.mcp.allow.supervisor).toEqual({});
});

it("turns the pre-review on by default and lets review.pre set its model and thinking (rev 5.28)", () => {
  const c = parseSlpConfig({});
  expect(c.flags.preReview).toBe(true);
  expect(c.review.pre).toEqual({ model: null, thinkingOptionId: null });
  expect(parseSlpConfig({ review: { pre: { model: "gpt-6.2-sol", thinkingOptionId: "medium" } } }).review.pre).toEqual({ model: "gpt-6.2-sol", thinkingOptionId: "medium" });
});
