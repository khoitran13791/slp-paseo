export const ROLES = ["supervisor", "lead", "peer-impl", "peer-review", "qa"] as const;
export type Role = (typeof ROLES)[number];
export type Vendor = "claude" | "codex";

export const ROLE_PROVIDER: Record<Role, string> = {
  supervisor: "slp-supervisor",
  lead: "slp-lead",
  "peer-impl": "slp-peer-impl",
  "peer-review": "slp-peer-review",
  qa: "slp-qa",
};

/** Rev 5.17: roles an older ~/.paseo/config.json lacks; the others still start, and only the tool that needs the role refuses. */
const OPTIONAL: readonly Role[] = ["qa"];

export const VENDORS: readonly Vendor[] = ["claude", "codex"];

/** Rev 5.32: a role may have one provider per vendor besides its base one, so the human can switch vendors while older agents keep theirs. */
export const providerIds = (role: Role): string[] => [ROLE_PROVIDER[role], ...VENDORS.map((v) => `${ROLE_PROVIDER[role]}-${v}`)];

export function roleOfProvider(provider: string): Role | null {
  const id = provider.split("/")[0];
  return ROLES.find((r) => providerIds(r).includes(id)) ?? null;
}

export interface RoleProfile { model?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> }
/**
 * vendor/profile/provider: what a NEW agent of each role gets. vendorOf: the vendor of every SLP provider in the config, so an
 * agent keeps its own vendor after the human switches the role (rev 5.32).
 */
export interface RoleSetup { vendor: Record<Role, Vendor>; profile: Partial<Record<Role, RoleProfile>>; missing: Role[]; provider: Record<Role, string>; vendorOf: Record<string, Vendor> }
export type VendorChoice = Partial<Record<Role, Vendor | null>>;
/** Spec §8: the QA profile when the human made none. */
export const QA_DEFAULT_PROFILE: RoleProfile = { model: "claude-opus-5-5", thinkingOptionId: "high" };

interface ProfileLike { provider?: string; model?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> }
/** `paseo.config.get().config`: providers and agentProfiles are top-level (not `agents.providers`). */
interface DaemonConfigLike {
  providers?: Record<string, { extends?: string; paseoTools?: { enabled?: boolean } } | undefined>;
  agentProfiles?: ProfileLike[];
}

/** `choice` (rev 5.32): ~/.slp/config.json `vendor`; null keeps the role's base provider, a vendor picks the role's provider of that vendor. */
export function resolveRoleSetup(raw: unknown, opts: { crossVendorReview: boolean; vendor?: VendorChoice }): RoleSetup {
  const cfg = (raw ?? {}) as DaemonConfigLike;
  const vendor = {} as Record<Role, Vendor>;
  const provider = {} as Record<Role, string>;
  const vendorOf: Record<string, Vendor> = {};
  const missing: Role[] = [];
  for (const role of ROLES) {
    const base = ROLE_PROVIDER[role];
    for (const id of providerIds(role)) {
      const p = cfg.providers?.[id];
      if (p === undefined) continue;
      const ext = p.extends;
      if (ext !== "claude" && ext !== "codex") throw new Error(`SLP: provider ${id} must extend "claude" or "codex" in ~/.paseo/config.json (found ${ext ?? "nothing"})`);
      if (id !== base && id !== `${base}-${ext}`) throw new Error(`SLP: provider ${id} must extend "${id.slice(base.length + 1)}" in ~/.paseo/config.json (found ${ext}); its name says its vendor`);
      // Paseo pre-approves its own MCP tools: terminals, schedules and set_agent_mode would bypass the sandbox and the permission policy (T21 B-3).
      if (p.paseoTools?.enabled !== false) throw new Error(`SLP: ${id} must set paseoTools.enabled to false in ~/.paseo/config.json`);
      vendorOf[id] = ext;
    }
    const wanted = opts.vendor?.[role] ?? null;
    if (wanted) {
      const id = providerIds(role).find((x) => vendorOf[x] === wanted);
      if (!id) throw new Error(`SLP: vendor.${role} is "${wanted}" in ~/.slp/config.json, but no ${base} provider extends "${wanted}". Add "${base}-${wanted}": { "extends": "${wanted}", "paseoTools": { "enabled": false } } to ~/.paseo/config.json with an agent profile, or set vendor.${role} to null.`);
      provider[role] = id; vendor[role] = wanted; continue;
    }
    provider[role] = base;
    if (vendorOf[base]) { vendor[role] = vendorOf[base]; continue; }
    if (OPTIONAL.includes(role)) { missing.push(role); vendor[role] = "claude"; continue; }
    throw new Error(`SLP: provider ${base} must exist in ~/.paseo/config.json and extend "claude" or "codex" (found nothing)`);
  }
  if (opts.crossVendorReview && vendor["peer-review"] === vendor["peer-impl"]) {
    throw new Error("SLP: slp-peer-review must use a different vendor than slp-peer-impl");
  }
  const profiles = cfg.agentProfiles ?? [];
  const profile: Partial<Record<Role, RoleProfile>> = {};
  for (const role of ROLES) {
    const p = profiles.find((x) => x.provider === provider[role]);
    if (p) profile[role] = { model: p.model, thinkingOptionId: p.thinkingOptionId, featureValues: p.featureValues };
  }
  if (!profile.qa && !missing.includes("qa") && vendor.qa === "claude") profile.qa = QA_DEFAULT_PROFILE; // a Claude model id
  return { vendor, profile, missing, provider, vendorOf };
}

/** The vendor an agent runs on, from its own provider: a role switched to another vendor later does not change it (rev 5.32). */
export function vendorOfProvider(setup: RoleSetup, providerId: string): Vendor | null {
  const id = providerId.split("/")[0];
  const role = roleOfProvider(id);
  if (!role) return null;
  return setup.vendorOf[id] ?? VENDORS.find((v) => id === `${ROLE_PROVIDER[role]}-${v}`) ?? setup.vendor[role];
}

export function missingProviderError(role: Role): string {
  const label = role === "qa" ? "SLP QA" : `SLP ${role}`;
  return `SLP: ${ROLE_PROVIDER[role]} is not in ~/.paseo/config.json. Add "${ROLE_PROVIDER[role]}": { "extends": "claude", "label": "${label}", "paseoTools": { "enabled": false } } next to the other slp-* providers (README "1. Install (once)"), then retry.`;
}

export function missingProfileError(role: Role, providerId = ROLE_PROVIDER[role]): string {
  return `SLP: no agent profile for ${providerId}. Create one in Paseo (Settings → Agent profiles) with provider ${providerId} and a model.`;
}

export function normalizeModel(model: string): string {
  return model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
}

export function providerString(providerId: string, model: string | undefined): string {
  return model ? `${providerId}/${normalizeModel(model)}` : providerId;
}
