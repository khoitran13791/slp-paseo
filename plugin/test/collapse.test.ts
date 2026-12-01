import { describe, expect, it } from "vitest";
import { collapseRouterMessage } from "../shared/collapse";

describe("collapseRouterMessage", () => {
  it("labels a Lead message to the Supervisor", () => {
    expect(collapseRouterMessage({ type: "user_message", messageId: "slp-1", text: "[SLP from lead · p2-fetch-article] Spec v2 is ready" })).toEqual({ label: "Lead → Supervisor · p2-fetch-article", text: "[SLP from lead · p2-fetch-article] Spec v2 is ready" });
  });
  it("labels a Peer message with its task", () => {
    expect(collapseRouterMessage({ type: "user_message", text: "[SLP from peer-impl T3 · f] done" })?.label).toBe("Peer T3 → Lead · f");
  });
  it("labels a watch pack", () => {
    expect(collapseRouterMessage({ type: "user_message", messageId: "slp-2", text: "[SLP watch #12 · f] For the Supervisor; no action needed from you.\n…" })?.label).toBe("Watch #12 · f");
  });
  it("labels a plugin notice with its first words", () => {
    expect(collapseRouterMessage({ type: "user_message", messageId: "slp-3", text: "[SLP plugin] T2 committed abc1234, verify exit 0 ✓. Outside touch set: x." })?.label).toBe("Plugin · T2 committed abc1234, verify exit 0 ✓. Outside touch set: x.");
  });
  it("collapses a plugin message id without a prefix, and never the human's own text", () => {
    expect(collapseRouterMessage({ type: "user_message", messageId: "slp-4", text: "The usage limit has reset." })?.label).toBe("Plugin · The usage limit has reset.");
    expect(collapseRouterMessage({ type: "user_message", messageId: "msg_1795533589895_04e61ci10", text: "tao duyệt spec P2 v2" })).toBeNull();
    expect(collapseRouterMessage({ type: "assistant_message", text: "[SLP from lead · f] x" })).toBeNull();
  });
  it("cuts a long plugin label at 80 characters", () => {
    const label = collapseRouterMessage({ type: "user_message", messageId: "slp-5", text: `[SLP plugin] ${"a".repeat(200)}` })!.label;
    expect(label.length).toBeLessThanOrEqual(80 + "Plugin · ".length);
    expect(label.endsWith("…")).toBe(true);
  });
});
