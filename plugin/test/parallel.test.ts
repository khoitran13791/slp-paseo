import { describe, expect, it } from "vitest";
import { schedule, scheduleText, sharedPaths, taskAncestors } from "../server/parallel";
import type { PlanTask } from "../server/store/derive";
import { withLeadAndPlan } from "./helpers";

const t = (id: string, dependsOn: string[], touchSet: string[]): PlanTask => ({ id, title: id, dependsOn, verifies: [], touchSet, verify: "true" });

describe("schedule (rev 5.27)", () => {
  it("directory entries overlap files under them; equal files overlap; contracts are ignored", () => {
    expect(sharedPaths(["tests/components/"], ["tests/components/x.test.tsx", "src/a.ts"])).toEqual(["tests/components/", "tests/components/x.test.tsx"]);
    expect(sharedPaths(["src/a.ts"], ["src/a.ts"])).toEqual(["src/a.ts"]);
    expect(sharedPaths(["contract:api"], ["contract:api"])).toEqual([]);
    expect(sharedPaths(["src/a.ts"], ["src/b.ts"])).toEqual([]);
  });
  it("follows dependencies transitively and ignores premise ids", () => {
    const anc = taskAncestors([t("T1", ["D1"], []), t("T2", ["T1"], []), t("T3", ["T2"], [])]);
    expect([...anc.get("T3")!].sort()).toEqual(["T1", "T2"]);
    expect(anc.get("T1")!.size).toBe(0);
  });
  it("levels independent tasks together and lists pairs forced serial by shared paths as hubs", () => {
    const s = schedule([t("T1", [], ["a.ts"]), t("T2", [], ["b.ts"]), t("T6", [], ["i18n/copy.ts", "c.ts"]), t("T3", ["T1"], ["i18n/copy.ts"]), t("T4", ["T2"], ["d.ts"]), t("T5", ["T3", "T4"], ["e.ts"])]);
    expect(s.levels).toEqual([["T1", "T2", "T6"], ["T3", "T4"], ["T5"]]);
    expect(s.serial).toEqual([{ a: "T3", b: "T6", paths: ["i18n/copy.ts"] }]);
    expect(s.hubs).toEqual(["i18n/copy.ts"]);
    expect(scheduleText(s, 2)).toBe("Parallel schedule (up to 2 Peer-impls at once):\n- T1 ‖ T2 ‖ T6 → T3 ‖ T4 → T5\nRun one after the other (they share paths):\n- T3, T6: i18n/copy.ts\nHub paths: i18n/copy.ts. Give each to one task, or let a skeleton task create what the others fill, to run more in parallel.");
  });
  it("leaves accepted tasks out and says when nothing can run in parallel", () => {
    const s = schedule([t("T1", [], ["a.ts"]), t("T2", ["T1"], ["a.ts"])], new Set(["T1"]));
    expect(s.levels).toEqual([["T2"]]);
    expect(scheduleText(schedule([t("T1", [], ["src/"]), t("T2", [], ["src/x.ts"])]), 2)).toBe("Parallel schedule (up to 2 Peer-impls at once):\n- T1 ‖ T2\nRun one after the other (they share paths):\n- T1, T2: src/, src/x.ts\nHub paths: src/, src/x.ts. Give each to one task, or let a skeleton task create what the others fill, to run more in parallel.");
  });
});

describe("slp_plan shows the schedule (rev 5.27)", () => {
  it("returns it to the Lead and sends it to the Supervisor with the plan", async () => {
    const r = await withLeadAndPlan([
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["b.ts"], verify: "true" },
    ]);
    const res = await r.call(r.lead, "slp_plan", { markdown: "# Plan v2", tasks: [
      { id: "T1", title: "a", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
      { id: "T2", title: "b", dependsOn: [], verifies: [], touchSet: ["a.ts"], verify: "true" },
    ] });
    expect(res.text).toContain("- T1 ‖ T2");
    expect(res.text).toContain("- T1, T2: a.ts");
    await r.ctx.router.flush();
    expect(r.paseo.sent.some((s) => s.agentId === "sup-1" && s.text.includes("Parallel schedule (up to 2 Peer-impls at once)"))).toBe(true);
  });
});
