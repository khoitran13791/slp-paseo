/**
 * The body of a "## <name>" section: from the line after its heading to the next "# " or "## " heading ("### sub" stays inside).
 * A heading inside a fenced block is text. null when the spec has no such section.
 */
export function sectionOf(markdown: string, name: string): string | null {
  const all = markdown.split("\n");
  const head = new RegExp(`^##\\s+${name}\\b`);
  let fence: string | null = null;
  let start = -1;
  let end = all.length;
  for (let i = 0; i < all.length; i++) {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(all[i]!);
    if (fence) { if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]!.trim()) fence = null; continue; }
    if (f) { fence = f[1]!; continue; }
    if (start < 0) { if (head.test(all[i]!)) start = i + 1; }
    else if (/^#{1,2}\s/.test(all[i]!)) { end = i; break; }
  }
  return start < 0 ? null : all.slice(start, end).join("\n").trim();
}

/** Rev 5.17 (spec §6.2): ids of the "## Examples" table, rows whose first cell is E<number>, in order, each once. */
export function exampleIds(markdown: string): string[] {
  const s = sectionOf(markdown, "Examples");
  return s ? [...new Set([...s.matchAll(/^\s*\|\s*(E\d+)\s*\|/gm)].map((m) => m[1]!))] : [];
}

/** The cells after the id of each "## Examples" row, whitespace collapsed, by id (the first row of an id counts), to compare two versions. */
export function exampleRows(markdown: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const m of (sectionOf(markdown, "Examples") ?? "").matchAll(/^\s*\|\s*(E\d+)\s*\|(.*)$/gm)) if (!rows.has(m[1]!)) rows.set(m[1]!, m[2]!.replace(/\s+/g, " ").trim());
  return rows;
}

/** Rev 5.21 (spec §6.9): the body of "### <name>" (the name may sit in backticks) inside a section's body, up to the next "### "; null when absent. */
export function subsectionOf(section: string, name: string): string | null {
  const all = section.split("\n");
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = all.findIndex((l) => new RegExp(`^###\\s+\`?${esc}\`?\\s*$`).test(l));
  if (start < 0) return null;
  const rest = all.slice(start + 1);
  const end = rest.findIndex((l) => /^###\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}
