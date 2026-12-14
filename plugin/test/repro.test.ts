import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPRO_MAX_BYTES, storeReproFiles } from "../server/repro";
import { tmpDir } from "./helpers";

describe("repro files (rev 5.28 Part 1)", () => {
  it("copies each finding's files into reviews/<task>-<n>/, named by finding and order", () => {
    const featureDir = tmpDir("slp-feat-"); const src = tmpDir("slp-src-");
    writeFileSync(join(src, "save.test.ts"), "it('saves', () => {});\n");
    writeFileSync(join(src, "case.sh"), "echo wrong\n");
    const out = storeReproFiles(featureDir, "T3", [[join(src, "save.test.ts")], [], [join(src, "case.sh")]], null);
    expect(out.dir).toBe(join(featureDir, "reviews", "T3-1"));
    expect(out.stored).toEqual([[join(out.dir!, "f1-1-save.test.ts")], [], [join(out.dir!, "f3-1-case.sh")]]);
    expect(readFileSync(out.stored[2]![0]!, "utf8")).toBe("echo wrong\n");
    expect(out.skipped).toEqual([]);
    expect(storeReproFiles(featureDir, "T3", [[join(src, "case.sh")]], null).dir).toBe(join(featureDir, "reviews", "T3-2"));
  });
  it("names a missing path, a directory and a file over the limit, skips a blank one, and never throws", () => {
    const featureDir = tmpDir("slp-feat-"); const src = tmpDir("slp-src-");
    mkdirSync(join(src, "dir"));
    writeFileSync(join(src, "big.txt"), Buffer.alloc(REPRO_MAX_BYTES + 1));
    const out = storeReproFiles(featureDir, "T1", [[join(src, "nope.ts"), join(src, "dir"), join(src, "big.txt"), "  "]], null);
    expect(out.dir).toBeNull();
    expect(out.stored).toEqual([[]]);
    expect(out.skipped).toEqual([`${join(src, "nope.ts")} (no such file)`, `${join(src, "dir")} (not a file)`, `${join(src, "big.txt")} (larger than 256 KB)`]);
    expect(existsSync(join(featureDir, "reviews"))).toBe(false);
  });
  it("reads a relative path from the reviewer's worktree", () => {
    const featureDir = tmpDir("slp-feat-"); const wt = tmpDir("slp-wt-");
    writeFileSync(join(wt, "r.sh"), "x");
    expect(storeReproFiles(featureDir, "T1", [["r.sh"]], wt).stored[0]![0]).toMatch(/f1-1-r\.sh$/);
  });
});
