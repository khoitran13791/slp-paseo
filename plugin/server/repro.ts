import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { expandHome } from "./config";

/** Rev 5.28 (Part 1): the largest repro file the plugin copies. A test file or a script is far smaller. */
export const REPRO_MAX_BYTES = 256 * 1024;

const problemOf = (file: string): string | null => {
  if (!existsSync(file)) return "no such file";
  try {
    const s = statSync(file);
    if (!s.isFile()) return "not a file";
    return s.size > REPRO_MAX_BYTES ? `larger than ${REPRO_MAX_BYTES / 1024} KB` : null;
  } catch { return "cannot be read"; }
};

/**
 * Rev 5.28 (Part 1): copy the files a reviewer saved for its findings' repros into <featureDir>/reviews/<task>-<n>/, named
 * f<finding>-<order>-<name>, so the Peer can run them after the reviewer's worktree is gone. Like slp_report's pictures
 * (rev 5.25), a bad path is named, never a reason to refuse the review; a blank one is skipped unnamed.
 */
export function storeReproFiles(featureDir: string, task: string, perFinding: ReadonlyArray<readonly string[]>, cwd: string | null): { dir: string | null; stored: string[][]; skipped: string[] } {
  const skipped: string[] = [];
  const good = perFinding.map((files) => files.filter((f) => f.trim() !== "").flatMap((given) => {
    const file = resolve(cwd ?? "/", expandHome(given));
    const why = problemOf(file);
    if (why) { skipped.push(`${given} (${why})`); return []; }
    return [{ given, file }];
  }));
  if (!good.some((files) => files.length)) return { dir: null, stored: perFinding.map(() => []), skipped };
  const root = join(featureDir, "reviews");
  let n = 1;
  while (existsSync(join(root, `${task}-${n}`))) n += 1;
  const dir = join(root, `${task}-${n}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stored = good.map((files, i) => files.flatMap((c, j) => {
    const dest = join(dir, `f${i + 1}-${j + 1}-${basename(c.file)}`);
    try { copyFileSync(c.file, dest); return [dest]; } catch { skipped.push(`${c.given} (cannot be copied)`); return []; }
  }));
  return { dir, stored, skipped };
}
