import { describe, expect, it } from "vitest";
import { exampleIds, sectionOf, subsectionOf } from "../server/specSections";

describe("spec sections (rev 5.17)", () => {
  const md = "# S\n## Examples\n| id | do | see |\n|---|---|---|\n| E1 | log in | home page |\n|E2| wrong password | \"Sai mật khẩu\" |\n| E1 | dup | dup |\n```\n## Run\n```\n### sub\n## Run\n`pnpm dev`, http://localhost:5173\n## Verify\n`true`\n";
  it("reads a section up to the next # or ## heading, ignoring headings inside fences", () => {
    expect(sectionOf(md, "Run")).toBe("`pnpm dev`, http://localhost:5173");
    expect(sectionOf(md, "Nope")).toBeNull();
  });
  it("lists E# ids of the Examples table once, in order", () => {
    expect(exampleIds(md)).toEqual(["E1", "E2"]);
    expect(exampleIds("# S\n## Examples\nnone\n")).toEqual([]);
  });
});

describe("subsectionOf (rev 5.21)", () => {
  it("reads a ### subsection up to the next ### heading, with or without backticks around the name", () => {
    const s = "### demo\n`true`\n### `api`\n`pytest`\nbaseline ok\n### web\nx";
    expect(subsectionOf(s, "demo")).toBe("`true`");
    expect(subsectionOf(s, "api")).toBe("`pytest`\nbaseline ok");
    expect(subsectionOf(s, "nope")).toBeNull();
    expect(subsectionOf(s, "de")).toBeNull();
  });
});
