const norm = (e: string) => e.replace(/\/\*\*$/, "/");
export const normTouch = norm;
export function matchTouch(entry: string, file: string): boolean {
  const e = norm(entry);
  return e.endsWith("/") ? file.startsWith(e) : file === e;
}

/** Rev 5.21 (spec §6.9): a touch entry as seen from the home repo `viewer`: bare in that repo, "<repo>:" in another; contracts stay bare. */
export function qualify(entry: string, repo: string, viewer: string): string {
  return entry.startsWith("contract:") || repo === viewer ? entry : `${repo}:${entry}`;
}
