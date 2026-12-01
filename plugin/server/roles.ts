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

export function roleOfProvider(provider: string): Role | null {
  const id = provider.split("/")[0];
  return ROLES.find((r) => ROLE_PROVIDER[r] === id) ?? null;
}

export interface RoleProfile { model?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> }
export interface RoleSetup { vendor: Record<Role, Vendor>; profile: Partial<Record<Role, RoleProfile>>; missing: Role[] }
/** Spec §8: the QA profile when the human made none. */
export const QA_DEFAULT_PROFILE: RoleProfile = { model: "claude-opus-5-5", thinkingOptionId: "high" };

interface ProfileLike { provider?: string; model?: string; thinkingOptionId?: string; featureValues?: Record<string, unknown> }
/** `paseo.config.get().config`: providers and agentProfiles are top-level (not `agents.providers`). */
interface DaemonConfigLike {
  providers?: Record<string, { extends?: string; paseoTools?: { enabled?: boolean } } | undefined>;
  agentProfiles?: ProfileLike[];
}

export function resolveRoleSetup(raw: unknown, opts: { crossVendorReview: boolean }): RoleSetup {
  const cfg = (raw ?? {}) as DaemonConfigLike;
  const vendor = {} as Record<Role, Vendor>;
  const missing: Role[] = [];
  for (const role of ROLES) {
    const p = cfg.providers?.[ROLE_PROVIDER[role]];
    if (p === undefined && OPTIONAL.includes(role)) { missing.push(role); vendor[role] = "claude"; continue; }
    const base = p?.extends;
    if (base !== "claude" && base !== "codex") {
      throw new Error(`SLP: provider ${ROLE_PROVIDER[role]} must exist in ~/.paseo/config.json and extend "claude" or "codex" (found ${base ?? "nothing"})`);
    }
    // Paseo pre-approves its own MCP tools: terminals, schedules and set_agent_mode would bypass the sandbox and the permission policy (T21 B-3).
    if (p?.paseoTools?.enabled !== false) throw new Error(`SLP: ${ROLE_PROVIDER[role]} must set paseoTools.enabled to false in ~/.paseo/config.json`);
    vendor[role] = base;
  }
  if (opts.crossVendorReview && vendor["peer-review"] === vendor["peer-impl"]) {
    throw new Error("SLP: slp-peer-review must use a different vendor than slp-peer-impl");
  }
  const profiles = cfg.agentProfiles ?? [];
  const profile: Partial<Record<Role, RoleProfile>> = {};
  for (const role of ROLES) {
    const p = profiles.find((x) => x.provider === ROLE_PROVIDER[role]);
    if (p) profile[role] = { model: p.model, thinkingOptionId: p.thinkingOptionId, featureValues: p.featureValues };
  }
  if (!profile.qa && !missing.includes("qa") && vendor.qa === "claude") profile.qa = QA_DEFAULT_PROFILE; // a Claude model id
  return { vendor, profile, missing };
}

export function missingProviderError(role: Role): string {
  const label = role === "qa" ? "SLP QA" : `SLP ${role}`;
  return `SLP: ${ROLE_PROVIDER[role]} is not in ~/.paseo/config.json. Add "${ROLE_PROVIDER[role]}": { "extends": "claude", "label": "${label}", "paseoTools": { "enabled": false } } next to the other slp-* providers (README "1. Install (once)"), then retry.`;
}

export function missingProfileError(role: Role): string {
  return `SLP: no agent profile for ${ROLE_PROVIDER[role]}. Create one in Paseo (Settings → Agent profiles) with provider ${ROLE_PROVIDER[role]} and a model.`;
}

export function normalizeModel(model: string): string {
  return model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
}

export function providerString(role: Role, model: string | undefined): string {
  return model ? `${ROLE_PROVIDER[role]}/${normalizeModel(model)}` : ROLE_PROVIDER[role];
}
