import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";

const exec = promisify(execFile);
const signal = (pid: number, sig: NodeJS.Signals | 0): boolean => { try { process.kill(pid, sig); return true; } catch { return false; } };
const settle = async (pids: readonly number[], ms: number) => {
  const end = Date.now() + ms;
  while (pids.some((p) => signal(p, 0)) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
};

// lsof and ps exit 1 when they could not read some process or a pid is gone; what they printed still holds.
const stdoutOf = (cmd: string, args: string[]) => exec(cmd, args, { maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? "");

/**
 * Pids whose working directory is one of `dirs` or inside one, without a controlling terminal, this process aside: agents run
 * their commands without one, a person's shell cd'd into the worktree has one. lsof ships with macOS and most Linux; [] without it.
 */
export async function processesIn(dirs: readonly string[]): Promise<number[]> {
  if (!dirs.length) return [];
  const roots = dirs.flatMap((d) => { try { return [d, realpathSync(d)]; } catch { return [d]; } }); // lsof prints /private/var for /var
  const pids = new Set<number>(); let pid = 0;
  for (const line of (await stdoutOf("lsof", ["-a", "-d", "cwd", "-Fpn", "-w"])).split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== process.pid && roots.some((r) => line.slice(1) === r || line.slice(1).startsWith(`${r}/`))) pids.add(pid);
  }
  if (!pids.size) return [];
  return (await stdoutOf("ps", ["-o", "pid=,tty=", "-p", [...pids].join(",")])).split("\n").map((l) => l.trim().split(/\s+/))
    .filter(([p, tty]) => p && (tty === "??" || tty === "?")).map(([p]) => Number(p));
}

/**
 * Stops every process running in `dirs` (SIGTERM, 2 s to exit, then SIGKILL) and returns their pids. An agent's
 * leftovers (a test's writer whose parent crashed, a run_in_background job) are reparented to launchd when the agent stops,
 * so their working directory is the one tie left: one wrote 97 GB into a deleted temp dir for 8 hours (grasp p6 T4, 2026-12-10).
 */
export async function stopProcessesIn(dirs: readonly string[]): Promise<number[]> {
  const pids = await processesIn(dirs);
  if (!pids.length) return [];
  for (const p of pids) signal(p, "SIGTERM");
  await settle(pids, 2000);
  const stubborn = pids.filter((p) => signal(p, 0));
  for (const p of stubborn) signal(p, "SIGKILL");
  await settle(stubborn, 1000);
  return pids;
}
