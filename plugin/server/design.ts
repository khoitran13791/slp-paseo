import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { z } from "zod";
import { expandHome } from "./config";
import { sectionOf } from "./specSections";
import { chosenDirection, uiOf, type FeatureState } from "./store/derive";

/** Rev 5.25: slp_design's input. A round of directions the Lead made before the spec, or (handed) a design the human handed in. */
export const DesignInput = z.object({
  directions: z.array(z.object({
    name: z.string().min(1).describe("Two or three words"),
    summary: z.string().min(1).describe("What the direction is and its trade-off, in a few sentences"),
    pictures: z.array(z.string().min(1)).min(1).describe("Files: absolute paths, or relative to your worktree. PNG, JPEG, GIF or WebP show in the chat; another file or an http(s) link is recorded and, in a round, flagged to the Supervisor"),
  })).min(1),
  handed: z.boolean().default(false).describe("true: the human handed this design in; no round is made"),
});
export type DesignInput = z.infer<typeof DesignInput>;

/** A direction as the design event records it: n by position; pictures are the copies under ~/.slp (or the link of a handed-in design). */
export interface DesignDirection { n: number; name: string; summary: string; pictures: string[] }
/** A design round as its event records it; a design the human handed in is a round with handed: true. */
export interface DesignRound { round: number; dir: string; handed: boolean; directions: DesignDirection[]; seq: number }

/** What the Paseo chat shows as a picture (its file reader goes by these extensions), and the first bytes each format has. */
const IMAGE_TYPES: Record<string, (b: Buffer) => boolean> = {
  ".png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ".jpg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".gif": (b) => b.subarray(0, 4).toString("latin1") === "GIF8",
  ".webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};
export const isUrl = (s: string): boolean => /^https?:\/\//i.test(s);

/** Free text on one line (the rule of survey.ts): a field cannot start a heading of its own in round.md or in a message. */
const oneLine = (s: string): string => s.replace(/\s+/g, (m) => (/[\r\n]/.test(m) ? " " : m)).trim();

function firstBytes(path: string, n = 12): Buffer {
  const fd = openSync(path, "r");
  try { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, 0)); } finally { closeSync(fd); }
}

/** Why `path` cannot be copied, or null. The only reason slp_design refuses a picture (pre-flight review I2). Never throws (final review I3). */
export function fileProblem(path: string): string | null {
  if (!existsSync(path)) return "no such file";
  try {
    if (!statSync(path).isFile()) return "not a file";
    closeSync(openSync(path, "r"));
  } catch {
    return "cannot be read";
  }
  return null;
}

const FORMAT: Record<string, string> = { ".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".gif": "GIF", ".webp": "WebP" };
/** Why a file that can be copied may not show as a picture, or null: its extension, or first bytes that do not match it. A flag, never a refusal. */
export function pictureFlag(path: string): string | null {
  const ext = extname(path).toLowerCase();
  const check = IMAGE_TYPES[ext];
  if (!check) return "not a picture the chat can show (PNG, JPEG, GIF or WebP)";
  return check(firstBytes(path)) ? null : `does not look like a ${FORMAT[ext]} (a failed screenshot?)`;
}

interface Source { direction: number; given: string; file: string | null } // file null: a link, recorded as it is
/** Every picture of the input with the file it names: `~` expanded, a relative path read from `cwd` (the caller's worktree). */
const sourcesOf = (a: DesignInput, cwd: string | null): Source[] =>
  a.directions.flatMap((d, i) => d.pictures.map((given) => ({ direction: i + 1, given, file: isUrl(given) ? null : resolve(cwd ?? "/", expandHome(given)) })));

const AGAIN = "Nothing was saved; fix it and call slp_design again in this turn.";
/** slp_design's input check, or null: a file it cannot copy. Not a gate: a wrong path must not record a round nobody can look at. */
export function designProblem(a: DesignInput, cwd: string | null): string | null {
  const bad = sourcesOf(a, cwd).flatMap((s) => {
    const why = s.file === null ? null : fileProblem(s.file);
    return why ? [`- direction ${s.direction}: ${s.given}: ${why}`] : [];
  });
  return bad.length ? `${bad.length} picture${bad.length === 1 ? "" : "s"} cannot be stored:\n${bad.join("\n")}\n${AGAIN}` : null;
}

/**
 * Lines about the pictures of a round the Supervisor should open before it shows the round: a link, a file that is not a picture the
 * chat shows, a file whose first bytes do not match its extension. Never a refusal. Empty for a design the human handed in: their own
 * files are not judged. Call after designProblem.
 */
export function designFlags(a: DesignInput, cwd: string | null): string[] {
  if (a.handed) return [];
  return sourcesOf(a, cwd).flatMap((s) => {
    const why = s.file === null ? "a link, not a picture: the human sees the link only" : pictureFlag(s.file);
    return why ? [`- direction ${s.direction}: ${s.given}: ${why}`] : [];
  });
}

/** Copies the pictures to <featureDir>/design/<round>/ as <direction>-<n><ext>. Call designProblem first: this function checks nothing. */
export function storeDesign(featureDir: string, a: DesignInput, cwd: string | null): { round: number; dir: string; directions: DesignDirection[] } {
  const root = join(featureDir, "design");
  let round = 1;
  while (existsSync(join(root, String(round)))) round += 1;
  const dir = join(root, String(round));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sources = sourcesOf(a, cwd);
  const directions = a.directions.map((d, i) => ({
    n: i + 1, name: oneLine(d.name), summary: oneLine(d.summary),
    pictures: sources.filter((s) => s.direction === i + 1).map((s, k) => {
      if (s.file === null) return s.given;
      const dest = join(dir, `${i + 1}-${k + 1}${extname(s.file).toLowerCase()}`);
      copyFileSync(s.file, dest);
      return dest;
    }),
  }));
  return { round, dir, directions };
}

/**
 * A picture as the Supervisor passes it on: a markdown image when the chat can show it (the Paseo chat reads a local path through
 * the daemon), then the plain path or link, for when the image does not show. A path with a space or a parenthesis goes in <…>.
 */
export function pictureLines(label: string, path: string, i: number, of: number): string[] {
  const shown = !isUrl(path) && extname(path).toLowerCase() in IMAGE_TYPES;
  return [...(shown ? [`![${label.replace(/[[\]]/g, "")} (${i}/${of})](${/[\s()<>]/.test(path) ? `<${path}>` : path})`] : []), path];
}

/** round.md, and the lines the Supervisor shows the human: every direction with its summary and pictures. */
export function renderDesign(feature: string, r: { round: number; handed: boolean; directions: readonly DesignDirection[] }): string {
  const out: string[] = [`# Design round ${r.round} — ${feature}${r.handed ? " (handed in by the human)" : ""}`];
  for (const d of r.directions) {
    out.push("", `## ${d.n} — ${d.name}`, d.summary);
    d.pictures.forEach((p, i) => out.push("", ...pictureLines(`${d.n} — ${d.name}`, p, i + 1, d.pictures.length)));
  }
  return `${out.join("\n")}\n`;
}

/**
 * Rev 5.25: what the Supervisor's spec check sends back to the Lead before the human is asked to approve. Lines for slp_spec's message;
 * never a refusal (like the survey's chosen option: an input check of the spec, not a gate). Empty for ui "none", for a survey that
 * states no ui, once the human skipped the design step (slp_brief design_skipped), and when all is in place.
 */
export function designCheck(st: FeatureState, markdown: string): string[] {
  const ui = uiOf(st);
  const pick = chosenDirection(st);
  if (!pick && st.designSkipped !== null) return []; // the human said so: nothing to send back (pre-flight review I4)
  const out: string[] = [];
  if (ui === "new" && !pick) out.push('the survey says ui "new" and no design direction is chosen: the design round comes first (the Lead\'s slp_design, then the human\'s pick recorded with slp_brief design), or the human hands a design in');
  if (sectionOf(markdown, "Design") === null) {
    if (ui === "new" || pick) out.push('the spec has no "## Design" section: the chosen direction and its D#, each screen with the picture it follows, what is fixed (layout, components, type), and the E# rows QA checks against a picture');
    else if (ui === "existing") out.push('the survey says ui "existing" and the spec has no "## Design" section naming the screen and pattern it reuses, with its path');
  }
  return out;
}

/**
 * Rev 5.25: the spec's "## Design" section for QA's brief, followed by the chosen direction's pictures, so QA can open them even when
 * the spec names none. null when the feature has neither.
 */
export function designForQa(st: FeatureState, markdown: string): string | null {
  const section = sectionOf(markdown, "Design");
  const pick = chosenDirection(st);
  if (section === null && !pick) return null;
  return [section ?? 'The spec has no "## Design" section.', ...(pick ? ["", `Pictures of the chosen direction (round ${pick.round}, direction ${pick.n} — ${pick.name}):`, ...pick.pictures.map((p) => `- ${p}`)] : [])].join("\n");
}

/**
 * Rev 5.25: the task whose Peer is asked for a screenshot: the first in plan order that shows something a person sees and was not
 * dropped, for a feature whose survey says ui "existing". null for every other feature.
 */
export function firstScreenTask(st: FeatureState): string | null {
  if (uiOf(st) !== "existing") return null;
  return [...st.tasks.values()].find((t) => t.visible === true && t.status !== "dropped")?.id ?? null;
}

/**
 * Copies a task's screenshots to <featureDir>/design/tasks/<task>-<n>/ as <i><ext>, out of the worktree the plugin commits.
 * A path that cannot be copied or does not look like a picture is skipped and named with the reason: these go to the human
 * unchecked, and nothing here refuses a report.
 */
export function storeTaskPictures(featureDir: string, task: string, pictures: readonly string[], cwd: string | null): { dir: string | null; stored: string[]; skipped: string[] } {
  // A file read that fails is a named skip, never a throw: slp_report must not fail because of its pictures (final review I3).
  const checkOf = (file: string): string | null => { try { return fileProblem(file) ?? pictureFlag(file); } catch { return "cannot be read"; } };
  const checked = pictures.map((given) => { const file = resolve(cwd ?? "/", expandHome(given)); return { given, file, why: checkOf(file) }; });
  const good = checked.filter((c) => c.why === null);
  const skipped = checked.filter((c) => c.why !== null).map((c) => `${c.given} (${c.why})`);
  if (!good.length) return { dir: null, stored: [], skipped };
  const root = join(featureDir, "design", "tasks");
  let n = 1;
  while (existsSync(join(root, `${task}-${n}`))) n += 1;
  const dir = join(root, `${task}-${n}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stored = good.flatMap((c, i) => {
    const dest = join(dir, `${i + 1}${extname(c.file).toLowerCase()}`);
    try { copyFileSync(c.file, dest); return [dest]; } catch { skipped.push(`${c.given} (cannot be copied)`); return []; }
  });
  return { dir, stored, skipped };
}

/** What the plugin sends the Supervisor with the first pictures of a feature: pass them on, ask nothing. */
export function firstScreenNote(feature: string, task: string, pictures: readonly string[]): string {
  return [
    `${task} of ${feature} shows the feature's first screen. Pass these pictures on to the human as information, in one short message in their language that says which task they come from and that the work goes on. Ask nothing; nothing waits on them. The commit is not reviewed yet.`,
    ...pictures.flatMap((p, i) => ["", ...pictureLines(task, p, i + 1, pictures.length)]),
  ].join("\n");
}
