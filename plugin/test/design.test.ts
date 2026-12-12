import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DesignInput, designCheck, designForQa, designFlags, designProblem, fileProblem, firstScreenNote, firstScreenTask, pictureFlag, renderDesign, storeDesign, storeTaskPictures } from "../server/design";
import { deriveFeature } from "../server/store/derive";
import type { SlpEvent } from "../server/store/events";
import { pictureAt, PNG_BYTES, tmpDir } from "./helpers";

const input = (over: Record<string, unknown> = {}) => DesignInput.parse({ directions: [{ name: "Calm cards", summary: "Cards on a grey page.", pictures: ["a.png"] }, { name: "Dense table", summary: "One table.", pictures: ["b.png", "c.png"] }], ...over });

describe("design pictures (rev 5.25)", () => {
  it("refuses only a file it cannot copy, and flags one that does not look like a PNG, JPEG, GIF or WebP by its extension and first bytes", () => {
    const dir = tmpDir("slp-design-");
    const png = pictureAt(dir, "a.png");
    writeFileSync(join(dir, "b.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    writeFileSync(join(dir, "c.GIF"), "GIF89a....");
    writeFileSync(join(dir, "d.webp"), Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]));
    symlinkSync(png, join(dir, "link.png"));
    for (const f of ["a.png", "b.jpg", "c.GIF", "d.webp", "link.png"]) {
      expect(fileProblem(join(dir, f)), f).toBeNull();
      expect(pictureFlag(join(dir, f)), f).toBeNull();
    }
    expect(fileProblem(join(dir, "missing.png"))).toBe("no such file");
    expect(fileProblem(dir)).toBe("not a file");
    writeFileSync(join(dir, "page.html"), "<html>");
    expect(fileProblem(join(dir, "page.html"))).toBeNull();
    expect(pictureFlag(join(dir, "page.html"))).toBe("not a picture the chat can show (PNG, JPEG, GIF or WebP)");
    writeFileSync(join(dir, "error.png"), "<html>502 Bad Gateway</html>");
    expect(pictureFlag(join(dir, "error.png"))).toBe("does not look like a PNG (a failed screenshot?)");
    writeFileSync(join(dir, "empty.jpeg"), "");
    expect(pictureFlag(join(dir, "empty.jpeg"))).toBe("does not look like a JPEG (a failed screenshot?)");
  });
  it("names every picture of a round it cannot copy, records a link as it is, and flags without refusing what does not look like a picture", () => {
    const cwd = tmpDir("slp-design-");
    pictureAt(cwd, "a.png"); pictureAt(cwd, "b.png");
    expect(designProblem(input(), cwd)).toBe("1 picture cannot be stored:\n- direction 2: c.png: no such file\nNothing was saved; fix it and call slp_design again in this turn.");
    expect(designProblem(input({ directions: [{ name: "x", summary: "s", pictures: ["https://example.com/mock.png", "nope.png", "gone.png"] }] }), cwd)).toMatch(/^2 pictures cannot be stored:\n- direction 1: nope\.png: no such file\n- direction 1: gone\.png: no such file\n/);
    writeFileSync(join(cwd, "c.png"), "<html>502</html>");
    expect(designProblem(input(), cwd)).toBeNull();
    expect(designFlags(input(), cwd)).toEqual(["- direction 2: c.png: does not look like a PNG (a failed screenshot?)"]);
    expect(designFlags(input({ directions: [{ name: "x", summary: "s", pictures: ["https://example.com/mock", "a.png"] }] }), cwd)).toEqual(["- direction 1: https://example.com/mock: a link, not a picture: the human sees the link only"]);
    expect(designFlags(input({ handed: true, directions: [{ name: "x", summary: "s", pictures: ["c.png"] }] }), cwd)).toEqual([]); // the human's own files are not judged
  });
  it("copies the pictures to design/<round>/ as <direction>-<n>.<ext>, numbers the rounds, and reads a relative path from the caller's worktree", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    for (const f of ["a.png", "b.png", "c.png"]) pictureAt(cwd, f);
    const dir = join(featureDir, "design", "1");
    expect(storeDesign(featureDir, input(), cwd)).toEqual({ round: 1, dir, directions: [
      { n: 1, name: "Calm cards", summary: "Cards on a grey page.", pictures: [join(dir, "1-1.png")] },
      { n: 2, name: "Dense table", summary: "One table.", pictures: [join(dir, "2-1.png"), join(dir, "2-2.png")] },
    ] });
    expect(readFileSync(join(dir, "2-2.png"))).toEqual(PNG_BYTES);
    mkdirSync(join(featureDir, "design", "work")); // the Lead's scratch folder is not a round
    const two = storeDesign(featureDir, input({ directions: [{ name: "one\nline", summary: "a\n\n## b", pictures: [join(cwd, "a.png")] }] }), null);
    expect(two).toMatchObject({ round: 2, directions: [{ name: "one line", summary: "a ## b" }] });
  });
  it("keeps the link of a handed-in design as it is and copies any file", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    writeFileSync(join(cwd, "mock.pdf"), "%PDF-1.7");
    const handed = input({ handed: true, directions: [{ name: "The human's mock", summary: "Sent on 2026-12-12.", pictures: ["https://www.figma.com/file/abc", "mock.pdf"] }] });
    expect(designProblem(handed, cwd)).toBeNull();
    expect(storeDesign(featureDir, handed, cwd).directions[0]!.pictures).toEqual(["https://www.figma.com/file/abc", join(featureDir, "design", "1", "1-2.pdf")]);
  });
  it("renders each picture as a markdown image with its plain path under it, and keeps the link valid for a path with a space (Review Focus 3)", () => {
    const md = renderDesign("cache", { round: 1, handed: false, directions: [
      { n: 1, name: "Calm cards", summary: "Cards on a grey page.", pictures: ["/h/design/1/1-1.png"] },
      { n: 2, name: "Dense [table]", summary: "One table.", pictures: ["/h/my app/design/1/2-1.png"] },
    ] });
    expect(md).toBe([
      "# Design round 1 — cache", "",
      "## 1 — Calm cards", "Cards on a grey page.", "", "![1 — Calm cards (1/1)](/h/design/1/1-1.png)", "/h/design/1/1-1.png", "",
      "## 2 — Dense [table]", "One table.", "", "![2 — Dense table (1/1)](</h/my app/design/1/2-1.png>)", "/h/my app/design/1/2-1.png", "",
    ].join("\n"));
    const handed = renderDesign("cache", { round: 2, handed: true, directions: [{ n: 1, name: "Mock", summary: "s", pictures: ["https://www.figma.com/file/abc", "/h/design/2/1-2.pdf"] }] });
    expect(handed).toBe("# Design round 2 — cache (handed in by the human)\n\n## 1 — Mock\ns\n\nhttps://www.figma.com/file/abc\n\n/h/design/2/1-2.pdf\n");
  });
});

let seq = 0;
const ev = (kind: SlpEvent["kind"], data: Record<string, unknown> = {}, by_role: SlpEvent["by_role"] = "lead"): SlpEvent =>
  ({ seq: ++seq, ts: "2026-12-12T00:00:00.000Z", feature: "f", kind, id: null, by_role, by_agent: null, refs: [], supersedes: null, data });
const brief = (data: Record<string, unknown> = {}) => ev("brief", { version: 1, sha256: "b", path: "/h/f/brief.v1.md", ...data }, "supervisor");
const survey = (ui?: string) => ev("survey", { version: 1, sha256: "s", path: "/h/f/survey.v1.md", options: [{ id: "O1", name: "a", smallest: true, size: { tasks: 3, newArtifacts: 0 } }], recommend: { option: "O1", reason: "r" }, ...(ui ? { ui } : {}) });
const round = (handed = false) => ev("design", { round: 1, dir: "/h/f/design/1", handed, directions: [{ n: 1, name: "Calm cards", summary: "s", pictures: ["/h/f/design/1/1-1.png"] }, { n: 2, name: "Dense table", summary: "s", pictures: ["/h/f/design/1/2-1.png"] }] });
const picked = brief({ design: { round: 1, direction: 2 } });
const SPEC = "# Spec\n## Examples\n| E1 | a | b |\n";
const WITH_DESIGN = `${SPEC}## Design\nDirection 2, Dense table [D4].\n`;

describe("the spec's design check (rev 5.25)", () => {
  const check = (events: SlpEvent[], md: string) => designCheck(deriveFeature("f", events), md);
  it("names a ui-new feature with no chosen direction, and a missing Design section", () => {
    expect(check([brief(), survey("new")], SPEC)).toEqual([
      'the survey says ui "new" and no design direction is chosen: the design round comes first (the Lead\'s slp_design, then the human\'s pick recorded with slp_brief design), or the human hands a design in',
      'the spec has no "## Design" section: the chosen direction and its D#, each screen with the picture it follows, what is fixed (layout, components, type), and the E# rows QA checks against a picture',
    ]);
    expect(check([brief(), survey("new"), round()], WITH_DESIGN)).toHaveLength(1); // a round nobody picked from is not a chosen direction
    expect(check([brief(), survey("new"), round(), picked], SPEC)).toEqual([expect.stringMatching(/^the spec has no "## Design" section/)]);
    expect(check([brief(), survey("new"), round(), picked], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), survey("new"), brief({ design_skipped: "the human: no design round" })], SPEC)).toEqual([]); // the human skipped it (Review Focus 4)
  });
  it("accepts a design the human handed in as the chosen direction, whatever the survey says", () => {
    expect(check([brief(), survey("new"), round(true), picked], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), round(true), picked], SPEC)).toEqual([expect.stringMatching(/^the spec has no "## Design" section/)]);
  });
  it("asks a ui-existing spec only for the section, and says nothing for ui none or a survey from before rev 5.25 (Review Focus 1)", () => {
    expect(check([brief(), survey("existing")], SPEC)).toEqual(['the survey says ui "existing" and the spec has no "## Design" section naming the screen and pattern it reuses, with its path']);
    expect(check([brief(), survey("existing")], WITH_DESIGN)).toEqual([]);
    expect(check([brief(), survey("none")], SPEC)).toEqual([]);
    expect(check([brief(), survey()], SPEC)).toEqual([]);
    expect(check([brief()], SPEC)).toEqual([]);
  });
});

describe("QA's design section (rev 5.25)", () => {
  const forQa = (events: SlpEvent[], md: string) => designForQa(deriveFeature("f", events), md);
  it("gives QA the spec's Design section and the chosen direction's pictures, and nothing for a feature with neither", () => {
    expect(forQa([brief()], SPEC)).toBeNull();
    expect(forQa([brief(), survey("existing")], `${SPEC}## Design\nReuses the settings list (src/settings/List.tsx).\n`)).toBe("Reuses the settings list (src/settings/List.tsx).");
    expect(forQa([brief(), survey("new"), round(), picked], WITH_DESIGN)).toBe("Direction 2, Dense table [D4].\n\nPictures of the chosen direction (round 1, direction 2 — Dense table):\n- /h/f/design/1/2-1.png");
    expect(forQa([brief(), survey("new"), round(), picked], SPEC)).toMatch(/^The spec has no "## Design" section\.\n\nPictures of the chosen direction/);
  });
});

describe("the first screen (rev 5.25)", () => {
  const plan = (tasks: Array<Record<string, unknown>>) => ev("plan", { version: 1, sha256: "p", path: "/h/f/plan.v1.md", tasks: tasks.map((x) => ({ title: "t", dependsOn: [], verifies: [], touchSet: [], verify: "true", ...x })) });
  it("names the first visible task of a ui-existing feature, and no task otherwise", () => {
    const tasks = plan([{ id: "T1" }, { id: "T2", visible: true }, { id: "T3", visible: true }]);
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), tasks]))).toBe("T2");
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), tasks, ev("ruling", { decision: "d", reason: "r", cost_if_wrong: "c", drop: ["T2"] })]))).toBe("T3");
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("new"), tasks]))).toBeNull();
    expect(firstScreenTask(deriveFeature("f", [brief(), survey(), tasks]))).toBeNull();
    expect(firstScreenTask(deriveFeature("f", [brief(), survey("existing"), plan([{ id: "T1" }])]))).toBeNull();
  });
  it("copies a task's screenshots to design/tasks/<task>-<n>/, skips what is not a picture and says why, and never throws (Review Focus 2)", () => {
    const cwd = tmpDir("slp-design-"); const featureDir = tmpDir("slp-feature-");
    pictureAt(cwd, "a.png"); writeFileSync(join(cwd, "error.png"), "<html>");
    const one = storeTaskPictures(featureDir, "T3", ["a.png", "error.png", "/nope/b.png"], cwd);
    const dir = join(featureDir, "design", "tasks", "T3-1");
    expect(one).toEqual({ dir, stored: [join(dir, "1.png")], skipped: ["error.png (does not look like a PNG (a failed screenshot?))", "/nope/b.png (no such file)"] });
    expect(storeTaskPictures(featureDir, "T3", [join(cwd, "a.png")], null).dir).toBe(join(featureDir, "design", "tasks", "T3-2"));
    expect(storeTaskPictures(featureDir, "T3", ["/nope/b.png"], cwd)).toEqual({ dir: null, stored: [], skipped: ["/nope/b.png (no such file)"] });
    expect(storeTaskPictures(featureDir, "T3", [], cwd)).toEqual({ dir: null, stored: [], skipped: [] });
  });
  it("writes the note the Supervisor passes on: the pictures, no question", () => {
    const note = firstScreenNote("cache", "T3", ["/h/f/design/tasks/T3-1/1.png", "/h/f/design/tasks/T3-1/2.png"]);
    expect(note).toMatch(/^T3 of cache shows the feature's first screen\. Pass these pictures on to the human as information[\s\S]*Ask nothing; nothing waits on them\. The commit is not reviewed yet\.\n\n!\[T3 \(1\/2\)\]\(\/h\/f\/design\/tasks\/T3-1\/1\.png\)\n\/h\/f\/design\/tasks\/T3-1\/1\.png\n\n!\[T3 \(2\/2\)\]/);
  });
});
