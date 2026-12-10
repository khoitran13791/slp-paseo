import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { processesIn, stopProcessesIn } from "../server/reap";

const started: number[] = [];
const sh = (cwd: string, script: string) => Number(execFileSync("sh", ["-c", script], { cwd, encoding: "utf8" }).trim());
/** A process whose parent is gone, as an agent leaves one: only its working directory ties it to the worktree. */
const orphan = (cwd: string) => { const pid = sh(cwd, "sleep 300 >/dev/null 2>&1 & echo $!"); started.push(pid); return pid; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
afterEach(() => { for (const pid of started.splice(0)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } } });

describe("stopping what an agent left in a worktree", () => {
  it("finds processes in the directory and below it, not beside it, and stops them", async () => {
    const root = mkdtempSync(join(tmpdir(), "slp-reap-"));
    const wt = join(root, "slp-cache-T1-1"); mkdirSync(join(wt, "sub"), { recursive: true }); mkdirSync(join(root, "slp-cache-T1-10"));
    try {
      const inside = [orphan(wt), orphan(join(wt, "sub"))];
      const beside = orphan(join(root, "slp-cache-T1-10"));
      expect((await processesIn([wt])).sort()).toEqual([...inside].sort());
      expect((await stopProcessesIn([wt])).sort()).toEqual([...inside].sort());
      expect(inside.filter(alive)).toEqual([]);
      expect(alive(beside)).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it("leaves a process with a controlling terminal alone: a person's shell, not an agent's command", async () => {
    const wt = mkdtempSync(join(tmpdir(), "slp-reap-"));
    try {
      // `script` (outside the worktree) gives its child a terminal; the child then runs in the worktree.
      const script = sh(tmpdir(), `script -q /dev/null sh -c 'cd "${wt}" && exec sleep 300' </dev/null >/dev/null 2>&1 & echo $!`);
      started.push(script);
      let child = 0;
      for (let n = 0; n < 50 && !child; n++) { await new Promise((r) => setTimeout(r, 100)); child = Number(execFileSync("sh", ["-c", `pgrep -P ${script} || true`], { encoding: "utf8" }).trim()) || 0; }
      started.push(child);
      expect(execFileSync("ps", ["-o", "tty=", "-p", String(child)], { encoding: "utf8" }).trim()).not.toMatch(/^\?\??$/);
      expect(await processesIn([wt])).toEqual([]);
    } finally { rmSync(wt, { recursive: true, force: true }); }
  });
});
