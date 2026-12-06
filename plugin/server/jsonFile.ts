import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function readJson<T>(file: string, fallback: T): T {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : fallback;
}
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

/** A string set kept in a JSON file, so it outlives a plugin reload. Keeps the newest `max` entries. */
export class PersistedSet extends Set<string> {
  constructor(private readonly file: string, private readonly onError?: (error: unknown) => void, private readonly max = 5000) {
    super();
    for (const v of readJson<string[]>(file, [])) super.add(v);
  }
  override add(value: string): this {
    if (this.has(value)) return this;
    super.add(value);
    for (const old of this) { if (this.size <= this.max) break; super.delete(old); }
    this.save();
    return this;
  }
  override delete(value: string): boolean {
    const had = super.delete(value);
    if (had) this.save();
    return had;
  }
  private save(): void {
    try { writeJson(this.file, [...this]); } catch (error) { this.onError?.(error); }
  }
}
