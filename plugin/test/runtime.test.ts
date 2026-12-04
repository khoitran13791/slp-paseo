import { writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { headOf } from "../server/git";
import { createRuntime, type NotificationInput } from "../server/runtime";
import { FAKE_RUNNER, FakePaseo, initRepo, sh, tmpDir } from "./helpers";

describe("runtime", () => {
  const saved = process.env.SLP_HOME;
  afterEach(() => { process.env.SLP_HOME = saved; });
  it("starts without ~/.slp/config.json and trusts the repos in projects.json again (rev 5.11)", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    const repo = initRepo("demo");
    writeFileSync(join(home, "projects.json"), JSON.stringify({ demo: { repo } }));
    const rt = createRuntime();
    expect(rt.ctx.projects.get("demo")).toEqual({ repo });
    expect(() => headOf(repo)).not.toThrow();
    await rt.close();
  });
  it("sends a notification in Paseo's shape: an agent open target and a key within its 128 characters (Paseo 0.18)", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const sent: NotificationInput[] = [];
    const rt = createRuntime({ notify: async (input) => { sent.push(input); return { status: "sent" }; } });
    const key = `demo/cache/spec:${"a".repeat(64)}/${"b".repeat(64)}`;
    rt.ctx.notifyHuman({ title: "SLP cache: waiting on you", body: "approve spec v1", key, open: "sup-1" });
    rt.ctx.notifyHuman({ title: "SLP cache: waiting on you", body: "approve spec v1", key: `${key}:reminder` });
    expect(sent[0]).toMatchObject({ title: "SLP cache: waiting on you", body: "approve spec v1", open: { type: "agent", agentId: "sup-1" } });
    expect(String(sent[0]!.key).length).toBeLessThanOrEqual(128);
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
    expect(sent[1]).not.toHaveProperty("open");
    await rt.close();
    const old = createRuntime(); // an older Paseo: no notifications, and nothing breaks
    expect(() => old.ctx.notifyHuman({ title: "t", body: "b", key: "k" })).not.toThrow();
    await old.close();
  });
  it("closes cleanly when its MCP port was taken, so the plugin can still unload", async () => {
    const taken = createServer(); await new Promise<void>((ok) => taken.listen(0, "127.0.0.1", ok));
    try {
      const home = tmpDir(); process.env.SLP_HOME = home;
      writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: (taken.address() as AddressInfo).port }, runtime: { claudePluginDir: home } }));
      const rt = createRuntime();
      await expect(rt.close()).resolves.toBeUndefined();
    } finally { await new Promise((ok) => taken.close(ok)); }
  });
  it("never blocks or breaks non-SLP agents when the SLP role setup is unusable", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    paseo.daemonConfig = { agents: { providers: {} } }; // file-shaped config: no top-level providers, so setup fails
    await rt.capture(paseo);
    const plain = { config: { provider: "claude/claude-haiku-4-5", cwd: "/x" } };
    expect(await rt.transformCreate(plain)).toBe(plain);
    await expect(rt.transformCreate({ config: { provider: "slp-supervisor", cwd: "/x" } })).rejects.toThrow(/slp-supervisor must exist/);
    await rt.close();
  });
  it("reads agent profiles again each time, so a profile made after start is used (T21 B-1)", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    const off = { enabled: false };
    const providers = { "slp-supervisor": { extends: "claude", paseoTools: off }, "slp-lead": { extends: "claude", paseoTools: off }, "slp-peer-impl": { extends: "claude", paseoTools: off }, "slp-peer-review": { extends: "codex", paseoTools: off } };
    paseo.daemonConfig = { providers, agentProfiles: [] };
    await rt.capture(paseo);
    expect((await rt.ctx.refreshSetup()).profile.lead).toBeUndefined();
    paseo.daemonConfig = { providers, agentProfiles: [{ provider: "slp-lead", model: "claude-opus-5-5", thinkingOptionId: "xhigh" }] };
    expect((await rt.ctx.refreshSetup()).profile.lead).toMatchObject({ model: "claude-opus-5-5" });
    expect(rt.ctx.setup().profile.lead?.model).toBe("claude-opus-5-5");
    await rt.close();
  });
  it("recovers from a broken setup at start once the config is fixed, without a plugin reload", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    const repo = initRepo();
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    paseo.daemonConfig = { providers: {} }; // no slp-* providers yet: the setup at capture fails
    await rt.capture(paseo);
    const off = { enabled: false };
    paseo.daemonConfig = { providers: { "slp-supervisor": { extends: "claude", paseoTools: off }, "slp-lead": { extends: "claude", paseoTools: off }, "slp-peer-impl": { extends: "claude", paseoTools: off }, "slp-peer-review": { extends: "codex", paseoTools: off } }, agentProfiles: [] };
    // No token: the Supervisor registers its repo first, which the host scope (rev 5.16) needs to read it.
    const out = await rt.transformCreate({ config: { provider: "slp-supervisor/claude-opus-5-5", cwd: repo }, env: {} } as never);
    expect((out as { config: { providerOptions: { sandbox: { enabled: boolean } } } }).config.providerOptions.sandbox.enabled).toBe(false);
    await rt.close();
  });
  it("gives an SLP agent its role env back when Paseo reopens its session, and leaves other agents alone (rev 5.10 F6)", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    const off = { enabled: false };
    paseo.daemonConfig = { providers: { "slp-supervisor": { extends: "claude", paseoTools: off }, "slp-lead": { extends: "claude", paseoTools: off }, "slp-peer-impl": { extends: "claude", paseoTools: off }, "slp-peer-review": { extends: "codex", paseoTools: off } }, agentProfiles: [] };
    await rt.capture(paseo);
    const open = { agentId: "sup-1", workspaceId: null, cwd: "/x", reason: "refresh" as const, purpose: "interactive" as const };
    expect((await rt.openSession({ ...open, provider: "slp-supervisor", env: { KEEP: "1" } }))?.env).toMatchObject({ KEEP: "1", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });
    expect(await rt.openSession({ ...open, provider: "claude", env: {} })).toBeUndefined();
    await rt.close();
  });
  it("wakes without any agent hook: the plugin gets its Paseo client, and a broken setup does not throw", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    paseo.daemonConfig = { agents: { providers: {} } }; // setup fails
    await expect(rt.wake(paseo)).resolves.toBeUndefined();
    expect(rt.ctx.paseo()).toBe(paseo);
    await rt.close();
  });
  it("does not tick on wake: the 30 s timer alone paces ticks and resumes, however many clients wake it", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const rt = createRuntime();
    const paseo = new FakePaseo();
    await rt.wake(paseo);
    rt.ctx.resumes.schedule({ agentId: "agent-x", vendor: "claude", at: new Date(0).toISOString(), attempt: 1 }); // a due resume job
    for (let i = 0; i < 3; i++) await rt.wake(paseo);
    expect(paseo.sent).toEqual([]); // no resume sent outside the timer
    expect(rt.ctx.resumes.jobs()).toHaveLength(1);
    await rt.close();
  });
  it("passes flags.survey to the role prompt it builds: no survey section with it off, one by default (rev 5.18)", async () => {
    const off = { enabled: false };
    const providers = Object.fromEntries(["supervisor", "lead", "peer-impl", "peer-review", "qa"].map((r) => [`slp-${r}`, { extends: r === "peer-review" ? "codex" : "claude", paseoTools: off }]));
    const promptFor = async (flags: object, role: string): Promise<string> => {
      const home = tmpDir(); process.env.SLP_HOME = home;
      const repo = initRepo();
      writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home }, flags }));
      const rt = createRuntime();
      const paseo = new FakePaseo();
      paseo.daemonConfig = { providers, agentProfiles: [] };
      await rt.capture(paseo);
      const out = await rt.transformCreate({ config: { provider: `slp-${role}`, cwd: repo }, env: {} } as never);
      await rt.close();
      return (out as { config: { systemPrompt: string } }).config.systemPrompt;
    };
    expect(await promptFor({ survey: false }, "supervisor")).not.toMatch(/survey_skipped/);
    expect(await promptFor({}, "supervisor")).toMatch(/survey_skipped/);
  });
  it("starts a Supervisor in a worktree (a Paseo worktree workspace) and names the main checkout for its host chores", async () => {
    const home = tmpDir(); process.env.SLP_HOME = home;
    const repo = initRepo("app"); const wt = join(tmpDir(), "wt"); sh(repo, "git", ["worktree", "add", "-q", "-b", "x", wt]);
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { runner: FAKE_RUNNER }, mcp: { port: 0 }, runtime: { claudePluginDir: home } }));
    const off = { enabled: false };
    const rt = createRuntime();
    const paseo = new FakePaseo();
    paseo.daemonConfig = { providers: Object.fromEntries(["supervisor", "lead", "peer-impl", "peer-review", "qa"].map((r) => [`slp-${r}`, { extends: r === "peer-review" ? "codex" : "claude", paseoTools: off }])), agentProfiles: [] };
    await rt.capture(paseo);
    const out = await rt.transformCreate({ config: { provider: "slp-supervisor", cwd: wt }, env: {} } as never);
    await rt.close();
    expect((out as { config: { systemPrompt: string } }).config.systemPrompt).toContain(`host chores in the repo's main checkout, ${repo}`);
  });
});
