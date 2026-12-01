import { z } from "zod";
import { appendPlugin, repoOf, type Ctx } from "../context";
import type { ToolDef } from "../mcp/server";
import { readings } from "../permissions";
import { defineTool, ToolError } from "./define";

const HOST_RESERVED = [/(^|[\s;&|(`/'"])paseo(\s|$|\)|'|")/, /\bgit(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+push\b/, /\bgh\s+pr\b/];

export function hostTools(ctx: Ctx): ToolDef[] {
  return [
    defineTool({
      name: "slp_host_run",
      description: "Run one command on the host, outside your sandbox, in the repo's main checkout: for a real run that needs a key, a domain beyond the registries, or a write outside the repo. The human approves each call (unless they chose Bypass). Never for push or PRs: those go through slp_ship.",
      roles: ["supervisor"], preapprove: false,
      input: z.object({ command: z.string().min(1).max(4000), why: z.string().min(1).max(500) }),
      async run(who, a) {
        if (ctx.setup().vendor.supervisor !== "claude") throw new ToolError("slp_host_run needs a Claude Supervisor; give the human the command to run instead");
        if (readings(a.command).some((c) => HOST_RESERVED.some((re) => re.test(c)))) throw new ToolError("push and PRs go through slp_ship, and paseo belongs to the plugin; this command was not run");
        const repo = repoOf(ctx, who.project);
        const ref = ctx.paseo().agents.ref(who.agentId!);
        // Only a fresh refresh counts (as in hooks.ts): on failure the cached mode may be stale, so read none (the popup path).
        const fresh = await ref.refresh().catch(() => null);
        const mode = fresh ? ref.runtimeInfo?.modeId ?? null : null;
        if (mode === "plan") throw new ToolError("you are in Plan mode; slp_host_run does not run there");
        const r = await ctx.hostRun(repo, a.command, ctx.config.limits.verifyTimeoutSeconds);
        appendPlugin(ctx, who.project, who.feature, { kind: "host_run", data: { command: a.command, why: a.why, mode, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, summary: `host: ${a.command.slice(0, 80)} → ${r.timedOut ? "timed out" : `exit ${r.exitCode}`}` } });
        const status = r.timedOut ? `timed out after ${ctx.config.limits.verifyTimeoutSeconds} s` : `exit ${r.exitCode}`;
        return `${status} (${Math.round(r.durationMs / 1000)} s)\n--- stdout (tail)\n${r.stdoutTail}\n--- stderr (tail)\n${r.stderrTail}`;
      },
    }),
  ];
}
