import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DesignInput, designFlags, designProblem, fileProblem, pictureFlag, renderDesign, storeDesign } from "../server/design";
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
