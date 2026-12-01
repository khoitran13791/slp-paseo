import { tmpdir } from "node:os";
import { expandHome } from "./config";

/** Spec §4 rev 5.16: a manifest in the repo opens its ecosystem's registries and lets the role write that ecosystem's caches. */
interface Ecosystem { manifest: RegExp; domains: readonly string[]; caches: readonly string[] }
const ECOSYSTEMS: readonly Ecosystem[] = [
  { manifest: /(^|\/)package\.json$/, domains: ["registry.npmjs.org", "registry.yarnpkg.com"], caches: ["~/.npm", "~/Library/pnpm/store", "~/.local/share/pnpm/store", "~/Library/Caches/pnpm", "~/.cache/pnpm", "~/Library/Caches/Yarn", "~/.cache/yarn", "~/.yarn/berry/cache", "~/.cache/node/corepack"] },
  { manifest: /(^|\/)(pyproject\.toml|requirements[^/]*\.txt)$/, domains: ["pypi.org", "files.pythonhosted.org"], caches: ["~/Library/Caches/pip", "~/.cache/pip", "~/Library/Caches/uv", "~/.cache/uv", "~/Library/Caches/pypoetry", "~/.cache/pypoetry"] },
  { manifest: /(^|\/)go\.mod$/, domains: ["proxy.golang.org", "sum.golang.org"], caches: ["~/go/pkg/mod", "~/Library/Caches/go-build", "~/.cache/go-build"] },
  { manifest: /(^|\/)Cargo\.toml$/, domains: ["crates.io", "index.crates.io", "static.crates.io"], caches: ["~/.cargo/registry", "~/.cargo/git"] },
  { manifest: /(^|\/)Gemfile$/, domains: ["rubygems.org"], caches: ["~/.gem", "~/.bundle/cache"] },
  { manifest: /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/, domains: ["repo.maven.apache.org", "plugins.gradle.org"], caches: ["~/.m2/repository", "~/.gradle/caches"] },
];
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$/i;

export interface HostReach { domains: string[]; caches: string[] }

/** `files`: repo-relative paths (git ls-files). Loopback is dropped from the extra domains: SLP roles never reach local services. */
export function detectRegistries(files: readonly string[], extraDomains: readonly string[]): HostReach {
  const hit = ECOSYSTEMS.filter((e) => files.some((f) => e.manifest.test(f)));
  const extra = extraDomains.map((d) => d.trim().toLowerCase()).filter((d) => d && !LOOPBACK.test(d));
  return {
    domains: [...new Set([...hit.flatMap((e) => e.domains), ...extra])],
    caches: [...new Set([...hit.flatMap((e) => e.caches).map(expandHome), tmpdir()])],
  };
}
