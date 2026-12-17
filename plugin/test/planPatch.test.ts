import { describe, expect, it } from "vitest";
import { applySections, mergeTasks, planMarkdownOf } from "../server/planPatch";

const md = "# Plan\nintro\n## T1\nold one\n### detail\nd\n## T2\ntwo\n";
describe("plan patch (rev 5.35 Part 2)", () => {
  it("replaces a section up to the next heading of the same or higher level", () => {
    expect(applySections(md, [{ heading: "## T1", markdown: "## T1\nnew one\n" }])).toBe("# Plan\nintro\n## T1\nnew one\n## T2\ntwo\n");
  });
  it("deletes with null and appends an unknown heading", () => {
    expect(applySections(md, [{ heading: "## T2", markdown: null }, { heading: "## T3", markdown: "## T3\nthree\n" }])).toBe("# Plan\nintro\n## T1\nold one\n### detail\nd\n## T3\nthree\n");
  });
  it("refuses a heading that appears twice", () => {
    expect(() => applySections(`${md}## T1\nagain\n`, [{ heading: "## T1", markdown: "x" }])).toThrow(/appears twice/);
  });
  it("strips the plugin's own sections from a stored plan", () => {
    expect(planMarkdownOf("# Plan\nbody\n\n## Survey gaps (survey v2)\n\n- G1\n\n## Tasks the plugin runs\n\n```json\n[]\n```\n")).toBe("# Plan\nbody");
  });
  it("merges changed tasks in place, appends new ones and drops by id", () => {
    const t = (id: string, title = id) => ({ id, title, dependsOn: [], verifies: [], touchSet: [], verify: "true" });
    expect(mergeTasks([t("T1"), t("T2"), t("T3")], [t("T2", "new"), t("T4")], ["T3"]).map((x) => `${x.id}:${x.title}`)).toEqual(["T1:T1", "T2:new", "T4:T4"]);
  });
});

describe("plan patch edge cases (rev 5.35 final review)", () => {
  it("does not end a section at a # line inside a code fence", () => {
    const fenced = "# Plan\n## T1\n```sh\n# a comment\nrun\n```\n## T2\ntwo\n";
    expect(applySections(fenced, [{ heading: "## T1", markdown: "## T1\nnew\n" }])).toBe("# Plan\n## T1\nnew\n## T2\ntwo\n");
  });
  it("keeps a Lead heading that only starts like the plugin's section", () => {
    expect(planMarkdownOf("# Plan\n\n## Tasks the plugin runs on startup\nx\n\n## Tasks the plugin runs\n\n```json\n[]\n```\n")).toBe("# Plan\n\n## Tasks the plugin runs on startup\nx");
  });
});
