/** Rev 5.16 (spec §7.1 Gập tin router): what the client shows instead of a router message. Display only; agents get the full text. */
export interface Collapsed { label: string; text: string }
const ROLE_LABEL: Record<string, string> = { supervisor: "Supervisor", lead: "Lead", "peer-impl": "Peer", "peer-review": "Reviewer" };
const TO: Record<string, string> = { supervisor: "Lead", lead: "Supervisor", "peer-impl": "Lead", "peer-review": "Lead" };
const preview = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 80 ? `${t.slice(0, 79)}…` : t; };

export function collapseRouterMessage(item: { type: string; text?: string; messageId?: string }): Collapsed | null {
  if (item.type !== "user_message" || typeof item.text !== "string") return null;
  const text = item.text;
  const from = /^\[SLP from ([\w-]+)(?: (T\d+))? · ([^\]]+)\]/.exec(text);
  if (from) return { label: `${ROLE_LABEL[from[1]!] ?? from[1]}${from[2] ? ` ${from[2]}` : ""} → ${TO[from[1]!] ?? "?"} · ${from[3]}`, text };
  const watch = /^\[SLP watch #(\d+) · ([^\]]+)\]/.exec(text);
  if (watch) return { label: `Watch #${watch[1]} · ${watch[2]}`, text };
  const plugin = /^\[SLP plugin\]\s*/.exec(text);
  if (plugin) return { label: `Plugin · ${preview(text.slice(plugin[0].length))}`, text };
  if (item.messageId?.startsWith("slp-")) return { label: `Plugin · ${preview(text)}`, text };
  return null;
}
