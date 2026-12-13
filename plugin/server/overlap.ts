import { existsSync } from "node:fs";
import { appendPlugin, leadAddress, notify, type Ctx } from "./context";
import { unsafeGitDrivers } from "./git";
import { changedSinceBase, fileEntries, isRunning, sharedPaths, touchedFiles } from "./parallel";
import { deriveFeature } from "./store/derive";
import { oneLine } from "./watch";

/** Rev 5.27: last overlap check per feature, so the 30 s tick checks at most every 2 min. */
export const overlapThrottle = new Map<string, number>();
export const OVERLAP_EVERY_MS = 120_000;

/**
 * Rev 5.27 (spec Part 2): a file changed by running task A that running task B touches (touch set or changed files).
 * Notifies the Lead and both Peers once per (pair, path) and stops nobody.
 */
export function checkOverlaps(ctx: Ctx, project: string, feature: string): number {
  const events = ctx.stores.feature(project, feature).all();
  const st = deriveFeature(feature, events);
  if (st.halted) return 0;
  const running = [...st.tasks.values()].filter((t) => isRunning(t) && t.worktree && t.base && existsSync(t.worktree) && !unsafeGitDrivers(t.worktree).length);
  if (running.length < 2) return 0;
  const seen = new Set(events.filter((e) => e.kind === "ops" && e.data.type === "overlap").map((e) => `${(e.data.tasks as string[]).join("|")}|${String(e.data.path)}`));
  const changed = new Map(running.map((t) => [t.id, changedSinceBase(t.worktree!, t.base!, t.mergeCommit)]));
  const touched = new Map(running.map((t) => [t.id, touchedFiles(t)]));
  let recorded = 0;
  for (const a of running) for (const b of running) {
    if (a.id === b.id || (a.repo ?? project) !== (b.repo ?? project)) continue;
    const hits = sharedPaths(changed.get(a.id)!, touched.get(b.id)!).filter((p) => changed.get(a.id)!.includes(p));
    for (const path of hits) {
      const pair = [a.id, b.id].sort();
      const key = `${pair.join("|")}|${path}`;
      if (seen.has(key)) continue;
      seen.add(key); recorded++;
      const shown = oneLine(path); // a file name is the Peer's text: one line in a message
      appendPlugin(ctx, project, feature, { kind: "ops", data: { type: "overlap", tasks: pair, path, editor: a.id, summary: `${a.id} edits ${path}, also touched by ${b.id}` } });
      notify(ctx, leadAddress(project, feature), `${a.id} is editing ${shown}, which ${b.id} (running) also touches. Let both continue (the merge check sorts it out), slp_release one, or tell one Peer to leave the file.`);
      const outside = !sharedPaths(fileEntries(a.touchSet), [path]).length;
      // A queued task's Peer is idle and must not be woken: a report from it would change the commit under its check (final review C1).
      if (!a.queued) notify(ctx, { role: "peer-impl", project, feature, task: a.id }, outside
        ? `${shown} belongs to ${b.id}, running beside you. Leave it unless your task needs it; if you change it, say why in your report.`
        : `${b.id}, running beside you, also touches ${shown}. Keep your change to it small and say in your report what you changed there.`);
      if (!b.queued) notify(ctx, { role: "peer-impl", project, feature, task: b.id }, `${a.id}, running beside you, is editing ${shown}. If you change it too, keep your change small and say so in your report; the plugin merges and checks both.`);
    }
  }
  return recorded;
}
