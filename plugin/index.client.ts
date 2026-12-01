import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { CollapsedItem } from "./client/collapsed";
import { collapseRouterMessage } from "./shared/collapse";
import { WAKE } from "./shared/rpc";

/** Wakes the daemon side after a plugin reload (spec §7), and collapses router messages to one line (rev 5.16). It decides nothing. */
export default function contribute(client: PluginClientContext) {
  const wake = () => { void client.rpc(WAKE, {}).catch(() => undefined); };
  wake();
  const timer = setInterval(wake, 60_000);
  const offs = [
    client.addTimelineRenderer({ kind: "slp-collapsed", version: 1, schema: z.object({ label: z.string(), text: z.string() }), Component: CollapsedItem }),
    client.addTimelineTransformer({
      id: "slp-collapse-router", query: { itemType: "user_message" },
      transform: ({ item }) => { const c = collapseRouterMessage(item); return c ? { items: [{ type: "plugin", kind: "slp-collapsed", version: 1, data: { label: c.label, text: c.text } }] } : undefined; },
    }),
  ];
  return () => { clearInterval(timer); for (const off of offs) void off(); };
}
