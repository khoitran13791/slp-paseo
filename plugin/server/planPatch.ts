import type { PlanTask } from "./store/derive";

/** Rev 5.35 (Part 2): the Lead's plan text without the sections the plugin appends to the stored file. */
export function planMarkdownOf(stored: string): string {
  // Only the plugin's own heading lines, exactly: a Lead heading that merely starts the same way stays.
  const cut = [/\n\n## Survey gaps \(survey v\d+\)\n/.exec(stored)?.index ?? -1, /\n\n## Tasks the plugin runs\n/.exec(stored)?.index ?? -1].filter((i) => i >= 0);
  return (cut.length ? stored.slice(0, Math.min(...cut)) : stored).trimEnd();
}

const level = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]!.length ?? 0;
/** Heading level of each line; 0 inside a code fence, where a "# comment" is not a heading. */
function levels(lines: readonly string[]): number[] {
  let fence: string | null = null;
  return lines.map((l) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (f && (fence === null || f.startsWith(fence))) { fence = fence === null ? f : null; return 0; }
    return fence === null ? level(l) : 0;
  });
}

/** Rev 5.35 (Part 2): replace, delete (null) or append sections by their exact heading line. */
export function applySections(markdown: string, sections: ReadonlyArray<{ heading: string; markdown: string | null }>): string {
  let lines = markdown.replace(/\n$/, "").split("\n");
  for (const s of sections) {
    const lv = levels(lines);
    const at = lines.flatMap((l, i) => (lv[i]! > 0 && l.trim() === s.heading.trim() ? [i] : []));
    if (at.length > 1) throw new Error(`heading "${s.heading}" appears twice in the plan; patch a heading that is unique`);
    const body = s.markdown === null ? [] : s.markdown.replace(/\n$/, "").split("\n");
    if (!at.length) { if (body.length) lines = [...lines, ...body]; continue; }
    const start = at[0]!; const own = lv[start]!;
    let end = start + 1;
    while (end < lines.length && !(lv[end]! && lv[end]! <= own)) end++;
    lines = [...lines.slice(0, start), ...body, ...lines.slice(end)];
  }
  return `${lines.join("\n")}\n`;
}

/** Rev 5.35 (Part 2): changed tasks replace theirs in place, new ones go last, dropped ones leave. */
export function mergeTasks(base: readonly PlanTask[], changed: readonly PlanTask[], drop: readonly string[]): PlanTask[] {
  const byId = new Map(changed.map((t) => [t.id, t]));
  const kept = base.filter((t) => !drop.includes(t.id)).map((t) => byId.get(t.id) ?? t);
  return [...kept, ...changed.filter((t) => !base.some((b) => b.id === t.id))];
}
