import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectRegistries } from "../server/registries";

describe("detectRegistries", () => {
  it("opens npm for package.json and lets the role write the npm and pnpm caches and tmp", () => {
    const r = detectRegistries(["package.json", "src/a.ts"], []);
    expect(r.domains).toEqual(["registry.npmjs.org", "registry.yarnpkg.com"]);
    expect(r.caches).toEqual(expect.arrayContaining([join(homedir(), ".npm"), join(homedir(), "Library/pnpm/store"), join(homedir(), "Library/Caches/pnpm"), join(homedir(), ".cache/node/corepack"), tmpdir()]));
  });
  it("finds manifests in subfolders and several ecosystems at once", () => {
    const r = detectRegistries(["packages/web/package.json", "api/pyproject.toml", "tools/requirements-dev.txt", "svc/go.mod"], []);
    expect(r.domains).toEqual(expect.arrayContaining(["registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "proxy.golang.org", "sum.golang.org"]));
  });
  it("covers Cargo, Gemfile, Maven and Gradle with the spec's domains", () => {
    expect(detectRegistries(["Cargo.toml"], []).domains).toEqual(["crates.io", "index.crates.io", "static.crates.io"]);
    expect(detectRegistries(["Gemfile"], []).domains).toEqual(["rubygems.org"]);
    expect(detectRegistries(["pom.xml"], []).domains).toEqual(["repo.maven.apache.org", "plugins.gradle.org"]);
    expect(detectRegistries(["app/build.gradle.kts"], []).domains).toEqual(["repo.maven.apache.org", "plugins.gradle.org"]);
  });
  it("opens nothing for a repo without manifests, but tmp stays writable", () => {
    expect(detectRegistries(["README.md"], [])).toEqual({ domains: [], caches: [tmpdir()] });
  });
  it("adds the company registries, trimmed and lower-cased, and never loopback", () => {
    expect(detectRegistries([], [" NPM.corp.example ", "npm.corp.example", "localhost", "127.0.0.1", "[::1]", "0.0.0.0"]).domains).toEqual(["npm.corp.example"]);
  });
  it("does not take a file named like a manifest inside another name", () => {
    expect(detectRegistries(["docs/my-package.json.md", "notGemfile"], []).domains).toEqual([]);
  });
});
