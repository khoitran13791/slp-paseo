import { describe, expect, it } from "vitest";
import { missingProfileError, missingProviderError, normalizeModel, providerString, resolveRoleSetup, roleOfProvider, vendorOfProvider } from "../server/roles";

const off = { enabled: false };
const providers = {
  "slp-supervisor": { extends: "claude", paseoTools: off }, "slp-lead": { extends: "claude", paseoTools: off },
  "slp-peer-impl": { extends: "claude", paseoTools: off }, "slp-peer-review": { extends: "codex", paseoTools: off },
};

describe("roles", () => {
  it("maps provider ids, with or without a model suffix", () => {
    expect(roleOfProvider("slp-lead")).toBe("lead");
    expect(roleOfProvider("slp-peer-impl/claude-sonnet-5")).toBe("peer-impl");
    expect(roleOfProvider("claude")).toBeNull();
  });
  // Shape of `paseo.config.get().config` (MutableDaemonConfig): the file's `agents.providers`
  // is exposed as top-level `providers`, and `agentProfiles` is top-level too
  // (paseo 0.12 daemon-config-store.ts:210, protocol messages.ts:174-210).
  it("reads vendors and profiles from the daemon config", () => {
    const s = resolveRoleSetup({ providers, agentProfiles: [{ id: "p", name: "Lead", provider: "slp-lead", model: "claude-opus-5-5", thinkingOptionId: "high" }] }, { crossVendorReview: true });
    expect(s.vendor).toEqual({ supervisor: "claude", lead: "claude", "peer-impl": "claude", "peer-review": "codex", qa: "claude" });
    expect(s.profile.lead).toEqual({ model: "claude-opus-5-5", thinkingOptionId: "high", featureValues: undefined });
    expect(s.profile.supervisor).toBeUndefined();
  });
  it("starts without an slp-qa provider, marks qa missing, and gives QA the default profile when it has none (rev 5.17)", () => {
    const providers = { "slp-supervisor": { extends: "claude", paseoTools: { enabled: false } }, "slp-lead": { extends: "claude", paseoTools: { enabled: false } }, "slp-peer-impl": { extends: "claude", paseoTools: { enabled: false } }, "slp-peer-review": { extends: "codex", paseoTools: { enabled: false } } };
    const a = resolveRoleSetup({ providers }, { crossVendorReview: true });
    expect(a.missing).toEqual(["qa"]);
    const b = resolveRoleSetup({ providers: { ...providers, "slp-qa": { extends: "claude", paseoTools: { enabled: false } } } }, { crossVendorReview: true });
    expect(b.missing).toEqual([]);
    expect(b.vendor.qa).toBe("claude");
    expect(b.profile.qa).toEqual({ model: "claude-opus-5-5", thinkingOptionId: "high" });
    expect(() => resolveRoleSetup({ providers: { ...providers, "slp-qa": { extends: "claude" } } }, { crossVendorReview: true })).toThrow(/slp-qa must set paseoTools\.enabled to false/);
    expect(missingProviderError("qa")).toMatch(/"slp-qa": \{ "extends": "claude", "label": "SLP QA", "paseoTools": \{ "enabled": false \} \}/);
    expect(missingProviderError("qa")).toContain('(README "1. Install (once)")');
    // The default is a Claude model: a Codex slp-qa without a profile gets none (final review 2026-12-01).
    const c = resolveRoleSetup({ providers: { ...providers, "slp-qa": { extends: "codex", paseoTools: { enabled: false } } } }, { crossVendorReview: true });
    expect(c.vendor.qa).toBe("codex");
    expect(c.profile.qa).toBeUndefined();
  });
  it("does not read the file-shaped agents.providers key", () => {
    expect(() => resolveRoleSetup({ agents: { providers } }, { crossVendorReview: true })).toThrow(/slp-supervisor/);
  });
  it("rejects a reviewer on the same vendor as the implementer", () => {
    expect(() => resolveRoleSetup({ providers: { ...providers, "slp-peer-review": { extends: "claude", paseoTools: off } } }, { crossVendorReview: true })).toThrow(/different vendor/);
    expect(() => resolveRoleSetup({ providers: { ...providers, "slp-peer-review": { extends: "claude", paseoTools: off } } }, { crossVendorReview: false })).not.toThrow();
  });
  it("rejects a missing provider", () => {
    expect(() => resolveRoleSetup({ providers: { "slp-lead": { extends: "claude" } } }, { crossVendorReview: true })).toThrow(/slp-supervisor/);
  });
  it("refuses a role provider that still exposes Paseo tools (T21 B-3)", () => {
    expect(() => resolveRoleSetup({ providers: { ...providers, "slp-lead": { extends: "claude", paseoTools: { disabledTools: ["create_agent"] } } } }, { crossVendorReview: true }))
      .toThrow(/slp-lead must set paseoTools.enabled to false/);
    expect(() => resolveRoleSetup({ providers: { ...providers, "slp-supervisor": { extends: "claude" } } }, { crossVendorReview: true }))
      .toThrow(/slp-supervisor must set paseoTools.enabled to false/);
  });
  it("names the missing profile instead of sending a provider without a model", () => {
    expect(missingProfileError("lead")).toMatch(/no agent profile for slp-lead/);
  });
  it("builds provider strings and normalizes models", () => {
    expect(providerString("slp-lead", "claude-opus-5-5")).toBe("slp-lead/claude-opus-5-5");
    expect(providerString("slp-lead-codex", "gpt-6.2-sol")).toBe("slp-lead-codex/gpt-6.2-sol");
    expect(providerString("slp-lead", undefined)).toBe("slp-lead");
    expect(normalizeModel("claude/claude-sonnet-5")).toBe("claude-sonnet-5");
  });

  describe("vendor switch (rev 5.32)", () => {
    const both = { ...providers, "slp-supervisor-codex": { extends: "codex", paseoTools: off }, "slp-qa-codex": { extends: "codex", paseoTools: off } };
    const agentProfiles = [{ provider: "slp-supervisor", model: "claude-opus-5-5" }, { provider: "slp-supervisor-codex", model: "gpt-6.2-sol", thinkingOptionId: "high" }, { provider: "slp-qa-codex", model: "gpt-6.2-sol" }];
    it("maps a role's per-vendor providers to the role", () => {
      expect(roleOfProvider("slp-supervisor-codex/gpt-6.2-sol")).toBe("supervisor");
      expect(roleOfProvider("slp-qa-claude")).toBe("qa");
      expect(roleOfProvider("slp-lead-gpt")).toBeNull();
    });
    it("keeps each role on its base provider when ~/.slp/config.json picks no vendor", () => {
      const s = resolveRoleSetup({ providers: both, agentProfiles }, { crossVendorReview: true });
      expect(s.provider.supervisor).toBe("slp-supervisor");
      expect(s.vendor.supervisor).toBe("claude");
      expect(s.profile.supervisor).toMatchObject({ model: "claude-opus-5-5" });
      expect(s.vendorOf).toMatchObject({ "slp-supervisor": "claude", "slp-supervisor-codex": "codex", "slp-qa-codex": "codex" });
      expect(s.missing).toEqual(["qa"]); // no base slp-qa and no vendor picked
    });
    it("starts new agents on the provider and profile of the vendor the config picks, and back again", () => {
      const s = resolveRoleSetup({ providers: both, agentProfiles }, { crossVendorReview: true, vendor: { supervisor: "codex", qa: "codex" } });
      expect(s.provider).toMatchObject({ supervisor: "slp-supervisor-codex", qa: "slp-qa-codex", lead: "slp-lead" });
      expect(s.vendor).toMatchObject({ supervisor: "codex", qa: "codex", lead: "claude" });
      expect(s.profile.supervisor).toMatchObject({ model: "gpt-6.2-sol", thinkingOptionId: "high" });
      expect(s.profile.qa).toMatchObject({ model: "gpt-6.2-sol" });
      expect(s.missing).toEqual([]);
      const back = resolveRoleSetup({ providers: both, agentProfiles }, { crossVendorReview: true, vendor: { supervisor: "claude" } });
      expect(back.provider.supervisor).toBe("slp-supervisor"); // the base provider is Claude: no slp-supervisor-claude needed
    });
    it("refuses a vendor the role has no provider for, and a provider whose name says another vendor", () => {
      expect(() => resolveRoleSetup({ providers }, { crossVendorReview: true, vendor: { lead: "codex" } })).toThrow(/vendor\.lead is "codex".*"slp-lead-codex": \{ "extends": "codex"/);
      expect(() => resolveRoleSetup({ providers: { ...providers, "slp-lead-codex": { extends: "claude", paseoTools: off } } }, { crossVendorReview: true })).toThrow(/slp-lead-codex must extend "codex"/);
      expect(() => resolveRoleSetup({ providers: { ...providers, "slp-lead-codex": { extends: "codex" } } }, { crossVendorReview: true })).toThrow(/slp-lead-codex must set paseoTools\.enabled to false/);
    });
    it("checks the reviewer against the implementer's chosen vendor", () => {
      const withCodexPeer = { ...providers, "slp-peer-impl-codex": { extends: "codex", paseoTools: off } };
      expect(() => resolveRoleSetup({ providers: withCodexPeer }, { crossVendorReview: true, vendor: { "peer-impl": "codex" } })).toThrow(/different vendor/);
      const ok = resolveRoleSetup({ providers: { ...withCodexPeer, "slp-peer-review-claude": { extends: "claude", paseoTools: off } } }, { crossVendorReview: true, vendor: { "peer-impl": "codex", "peer-review": "claude" } });
      expect(ok.provider).toMatchObject({ "peer-impl": "slp-peer-impl-codex", "peer-review": "slp-peer-review-claude" });
    });
    it("names an agent's vendor from its own provider, not from the role's current pick", () => {
      const s = resolveRoleSetup({ providers: both, agentProfiles }, { crossVendorReview: true, vendor: { supervisor: "codex" } });
      expect(vendorOfProvider(s, "slp-supervisor/claude-opus-5-5")).toBe("claude");
      expect(vendorOfProvider(s, "slp-supervisor-codex/gpt-6.2-sol")).toBe("codex");
      expect(vendorOfProvider(s, "slp-lead-codex")).toBe("codex"); // removed from the config since: its name still says
      expect(vendorOfProvider(s, "codex/gpt-6.2-sol")).toBeNull();
    });
  });
  it("names the provider of the vendor in use when its profile is missing", () => {
    expect(missingProfileError("qa", "slp-qa-codex")).toMatch(/no agent profile for slp-qa-codex/);
  });
});
