/** Rev 5.16 (spec §7.1 Gập tin router): what the client shows instead of a router message. Display only; agents get the full text. */
export interface Collapsed { label: string; text: string }
const ROLE_LABEL: Record<string, string> = { supervisor: "Supervisor", lead: "Lead", "peer-impl": "Peer", "peer-review": "Reviewer", qa: "QA" };
const preview = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 80 ? `${t.slice(0, 79)}…` : t; };

/** The router joins a batch with this separator (router.ts flush); each batched message starts with an [SLP …] header. */
const BATCHED = /\n\n---\n\n\[SLP /g;

/** Labelled by sender only (final review M3): one Lead header reaches the Supervisor and Peers alike; "+N" marks a batch. */
export function collapseRouterMessage(item: { type: string; text?: string; messageId?: string }): Collapsed | null {
  if (item.type !== "user_message" || typeof item.text !== "string") return null;
  const text = item.text;
  const extra = text.match(BATCHED)?.length ?? 0;
  const label = (l: string): Collapsed => ({ label: extra ? `${l} +${extra}` : l, text });
  const from = /^\[SLP from ([\w-]+)(?: (T\d+))? · ([^\]]+)\]/.exec(text);
  if (from) return label(`${ROLE_LABEL[from[1]!] ?? from[1]}${from[2] ? ` ${from[2]}` : ""} · ${from[3]}`);
  const qa = /^\[SLP qa #(\d+) · ([^\]]+)\]/.exec(text);
  if (qa) return label(`QA #${qa[1]} · ${qa[2]}`);
  const watch = /^\[SLP watch #(\d+) · ([^\]]+)\]/.exec(text);
  if (watch) return label(`Watch #${watch[1]} · ${watch[2]}`);
  const plugin = /^\[SLP plugin\]\s*/.exec(text);
  if (plugin) return label(`Plugin · ${preview(text.slice(plugin[0].length).split("\n\n---\n\n")[0]!)}`);
  if (item.messageId?.startsWith("slp-")) return label(`Plugin · ${preview(text)}`);
  return null;
}
