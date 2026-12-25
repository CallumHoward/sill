import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { discoverFiles } from "./discover.ts";

describe("discoverFiles", () => {
  let dir: string;

  async function seed(files: Record<string, string>): Promise<void> {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.join(dir, file, ".."), { recursive: true });
      await writeFile(path.join(dir, file), content);
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "sill-discover-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("finds config-format files recursively with no args", async () => {
    await seed({
      "tsconfig.json": "{}",
      ".github/workflows/ci.yml": "",
      "settings.toml": "",
      "data.json5": "{}",
      "readme.md": "",
      "app.ts": "",
    });
    const files = await discoverFiles([], { cwd: dir, exclude: [] });
    expect(files).toEqual([
      ".github/workflows/ci.yml",
      "data.json5",
      "settings.toml",
      "tsconfig.json",
    ]);
  });

  it("skips node_modules and lockfiles by default", async () => {
    await seed({
      "node_modules/pkg/tsconfig.json": "{}",
      "package-lock.json": "{}",
      "pnpm-lock.yaml": "",
      "Cargo.lock": "",
      "ok.json": "{}",
    });
    const files = await discoverFiles([], { cwd: dir, exclude: [] });
    expect(files).toEqual(["ok.json"]);
  });

  it("honors the root .gitignore", async () => {
    await seed({
      ".gitignore": "generated/\n",
      "generated/out.json": "{}",
      "kept.json": "{}",
    });
    const files = await discoverFiles([], { cwd: dir, exclude: [] });
    expect(files).toEqual(["kept.json"]);
  });

  it("applies config excludes", async () => {
    await seed({ "fixtures/bad.json": "{}", "ok.json": "{}" });
    const files = await discoverFiles([], { cwd: dir, exclude: ["fixtures/**"] });
    expect(files).toEqual(["ok.json"]);
  });

  it("expands directory arguments and passes explicit files through", async () => {
    await seed({
      "sub/a.yaml": "",
      "sub/deep/b.toml": "",
      "package-lock.json": "{}",
      "other.json": "{}",
    });
    const files = await discoverFiles(["sub", "package-lock.json"], { cwd: dir, exclude: [] });
    expect(files).toEqual(["package-lock.json", "sub/a.yaml", "sub/deep/b.toml"]);
  });

  it("names the same file however its path is spelled", async () => {
    await seed({ "a.json": "{}", "sub/b.json": "{}" });
    const args = ["./a.json", "sub/../a.json", path.join(dir, "a.json"), "a.json"];
    expect(await discoverFiles(args, { cwd: dir, exclude: [] })).toEqual(["a.json"]);
  });

  it("expands an absolute directory argument", async () => {
    await seed({ "sub/b.json": "{}", "a.json": "{}" });
    const files = await discoverFiles([path.join(dir, "sub")], { cwd: dir, exclude: [] });
    expect(files).toEqual(["sub/b.json"]);
  });

  it("rejects named files that do not exist, listing each one", async () => {
    await seed({ "a.json": "{}" });
    const args = ["a.json", "gone.yaml", "sub/gone.json"];
    await expect(discoverFiles(args, { cwd: dir, exclude: [] })).rejects.toThrow(
      "no such file or directory: gone.yaml, sub/gone.json",
    );
  });

  it("allows a glob that matches nothing", async () => {
    expect(await discoverFiles(["*.json"], { cwd: dir, exclude: [] })).toEqual([]);
  });

  it("treats non-path arguments as glob patterns", async () => {
    await seed({ "a/x.json": "{}", "b/x.json": "{}", "a/y.yaml": "" });
    const files = await discoverFiles(["**/x.json"], { cwd: dir, exclude: [] });
    expect(files).toEqual(["a/x.json", "b/x.json"]);
  });
});
