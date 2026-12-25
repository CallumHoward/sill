import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CliOptions } from "../run.ts";
import { runCheck } from "./check.ts";
import { externalRefs, filenameFor, runVendor } from "./vendor.ts";

describe("externalRefs", () => {
  it("collects absolute refs and resolves relative ones against the base", () => {
    const schema = {
      properties: {
        a: { $ref: "https://example.com/other.json" },
        b: { $ref: "./sibling.json" },
        c: { $ref: "#/definitions/local" },
      },
      items: [{ $ref: "../up.json#/defs/x" }],
    };
    const refs = externalRefs(schema, "https://example.com/nested/root.json");
    expect(refs.toSorted()).toEqual([
      "https://example.com/nested/sibling.json",
      "https://example.com/other.json",
      "https://example.com/up.json",
    ]);
  });

  it("skips metaschemas, which sill bundles", () => {
    const schema = {
      a: { $ref: "http://json-schema.org/draft-07/schema#" },
      b: { $ref: "https://json-schema.org/draft/2020-12/meta/core" },
    };
    expect(externalRefs(schema, "https://example.com/root.json")).toEqual([]);
  });

  it("dedupes, drops fragments, and excludes the base itself", () => {
    const schema = {
      a: { $ref: "https://example.com/s.json#/a" },
      b: { $ref: "https://example.com/s.json#/b" },
      self: { $ref: "https://example.com/root.json#/x" },
    };
    expect(externalRefs(schema, "https://example.com/root.json")).toEqual([
      "https://example.com/s.json",
    ]);
  });

  it.each([
    ["absolute", "https://canonical.test/dir/root.json", "https://canonical.test/dir/a.json"],
    ["relative", "../other/root.json", "https://example.com/other/a.json"],
    ["an anchor", "#root", "https://example.com/dir/a.json"],
    ["unusable", "https://", "https://example.com/dir/a.json"],
  ])("resolves refs against the schema's $id when it is %s", (_label, $id, expected) => {
    const schema = { $id, properties: { a: { $ref: "a.json" } } };
    expect(externalRefs(schema, "https://example.com/dir/root.json")).toEqual([expected]);
  });

  it("applies a nested $id to everything below it and nothing beside it", () => {
    const schema = {
      $id: "https://example.com/root.json",
      $defs: {
        inner: { $id: "nested/inner.json", items: [{ $ref: "leaf.json" }] },
        outer: { $ref: "leaf.json" },
      },
    };
    expect(externalRefs(schema, "https://example.com/root.json").toSorted()).toEqual([
      "https://example.com/leaf.json",
      "https://example.com/nested/leaf.json",
    ]);
  });

  it("skips refs to schemas the document itself contains", () => {
    const schema = {
      $id: "https://canonical.test/root.json",
      $defs: { inner: { $id: "inner.json", type: "string" } },
      a: { $ref: "https://canonical.test/root.json#/$defs/inner" },
      b: { $ref: "inner.json" },
    };
    expect(externalRefs(schema, "https://example.com/root.json")).toEqual([]);
  });

  it("uses id instead of $id in draft-04 only", () => {
    const schema = { id: "https://canonical.test/root.json", items: { $ref: "a.json" } };
    const draft04 = { $schema: "http://json-schema.org/draft-04/schema#", ...schema };
    const base = "https://example.com/root.json";
    expect(externalRefs(draft04, base)).toEqual(["https://canonical.test/a.json"]);
    expect(externalRefs(schema, base)).toEqual(["https://example.com/a.json"]);
  });

  it("ignores non-http refs and unresolvable values", () => {
    const schema = { a: { $ref: "ftp://example.com/x" }, b: { $ref: "" } };
    expect(externalRefs(schema, "https://example.com/root.json")).toEqual([]);
  });
});

describe("filenameFor", () => {
  it("derives a name from the URL path", () => {
    expect(filenameFor("https://json.schemastore.org/tsconfig.json", {})).toBe("tsconfig.json");
  });

  it("sanitizes odd characters and defaults empty paths", () => {
    expect(filenameFor("https://example.com/a%20b.json", {})).toBe("a-20b.json");
    expect(filenameFor("https://example.com/", {})).toBe("schema.json");
  });

  it("suffixes on collision with existing manifest names", () => {
    const manifest = { "https://x.test/tsconfig.json": "tsconfig.json" };
    expect(filenameFor("https://y.test/tsconfig.json", manifest)).toBe("tsconfig-1.json");
  });
});

const options = (...add: string[]): CliOptions => ({
  offline: false,
  catalog: false,
  concurrency: 1,
  failOnUnmatched: false,
  add,
});

const respond = (schemas: Record<string, unknown>) =>
  vi.stubGlobal("fetch", (url: string) =>
    Promise.resolve(
      url in schemas ? Response.json(schemas[url]) : new Response(null, { status: 404 }),
    ),
  );

describe("runVendor", () => {
  const ROOT = "https://example.com/root.json";
  const CHILD = "https://example.com/child.json";
  let dir: string;
  const readJson = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(path.join(dir, "schemas", name), "utf8"));

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "sill-vendor-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("vendors an added schema along with the schemas it references", async () => {
    respond({ [ROOT]: { $ref: "./child.json" }, [CHILD]: { type: "string" } });
    expect(await runVendor([], options(ROOT))).toBe(0);
    expect(await readJson("manifest.json")).toEqual({ [CHILD]: "child.json", [ROOT]: "root.json" });
    expect(await readJson("child.json")).toEqual({ type: "string" });
  });

  it("vendors every added schema", async () => {
    respond({ [ROOT]: { type: "object" }, [CHILD]: { type: "string" } });
    expect(await runVendor([], options(ROOT, CHILD))).toBe(0);
    expect(await readJson("manifest.json")).toEqual({ [CHILD]: "child.json", [ROOT]: "root.json" });
  });

  it.each(["./local.json", "https://", "ftp://example.com/s.json"])(
    "writes nothing when one added value is not a schema URL: %s",
    async (invalid) => {
      respond({ [ROOT]: { type: "object" } });
      expect(await runVendor([], options(ROOT, invalid))).toBe(2);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining(invalid));
      await expect(readJson("manifest.json")).rejects.toThrow("ENOENT");
    },
  );

  it("fails when there is nothing to vendor", async () => {
    expect(await runVendor([], options())).toBe(2);
  });

  it("throws when a schema cannot be fetched", async () => {
    respond({});
    await expect(runVendor([], options(ROOT))).rejects.toThrow("404");
  });

  it("vendors everything an offline check needs when $id is on another host", async () => {
    respond({
      "https://mirror.test/root.json": {
        $id: "https://canonical.test/root.json",
        properties: { child: { $ref: "child.json" } },
      },
      "https://canonical.test/child.json": {
        $id: "https://canonical.test/child.json",
        $ref: "leaf.json#/$defs/text",
      },
      "https://canonical.test/leaf.json": { $defs: { text: { type: "string" } } },
    });
    const schema = "https://mirror.test/root.json";
    await writeFile(
      path.join(dir, "sill.config.json"),
      JSON.stringify({ catalog: false, vendor: {}, schemas: [{ files: "data.json", schema }] }),
    );
    expect(await runVendor([], options(schema))).toBe(0);

    vi.stubGlobal("fetch", () => Promise.reject(new Error("network")));
    const offline = { ...options(), offline: true, cacheDir: path.join(dir, "empty-cache") };
    await writeFile(path.join(dir, "data.json"), '{"child":"ok"}');
    expect(await runCheck(["data.json"], offline)).toBe(0);
    await writeFile(path.join(dir, "data.json"), '{"child":5}');
    expect(await runCheck(["data.json"], offline)).toBe(1);
  });
});
