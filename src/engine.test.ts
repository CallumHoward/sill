import type { AnySchemaObject } from "ajv";
import { describe, expect, it, vi } from "vitest";

import { createEngine, dialectOf } from "./engine.ts";
import { loadMetaSchema } from "./metaschemas.ts";

// A fresh object per address, as when each one is downloaded separately.
const sharedDoc = (): AnySchemaObject => ({
  $id: "https://example.com/canonical",
  type: "object",
  properties: { port: { $ref: "https://example.com/port.json" } },
});
const loadPort = (uri: string): Promise<AnySchemaObject> =>
  Promise.resolve(uri.endsWith("port.json") ? { type: "integer" } : sharedDoc());

/** Delays the inner $ref, so the shared document is registered before it is complete. */
const loadSlowly = async (uri: string) => {
  if (uri.endsWith("port.json")) await new Promise((resolve) => setTimeout(resolve, 20));
  return loadPort(uri);
};

const withPortDef = () => ({
  $id: "https://example.com/canonical",
  type: "object",
  $defs: { port: { $ref: "port.json" } },
});

describe("dialectOf", () => {
  it("detects each dialect from the meta-schema URI", () => {
    expect(dialectOf("https://json-schema.org/draft/2020-12/schema")).toBe("2020-12");
    expect(dialectOf("https://json-schema.org/draft/2019-09/schema")).toBe("2019-09");
    expect(dialectOf("http://json-schema.org/draft-07/schema#")).toBe("draft-07");
    expect(dialectOf("http://json-schema.org/draft-06/schema#")).toBe("draft-06");
    expect(dialectOf("http://json-schema.org/draft-04/schema#")).toBe("draft-04");
  });

  it("defaults to 2020-12 when unspecified", () => {
    expect(dialectOf()).toBe("2020-12");
  });
});

describe("createEngine", () => {
  const loadSchema = vi.fn<(uri: string) => Promise<AnySchemaObject>>();

  it("compiles and validates across dialects", async () => {
    const engine = createEngine({ loadSchema, validateFormats: true });
    const v2020 = await engine.compile("mem://a", {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { port: { type: "integer" } },
    });
    expect(v2020({ port: 80 })).toBe(true);
    expect(v2020({ port: "80" })).toBe(false);

    const v04 = await engine.compile("mem://b", {
      $schema: "http://json-schema.org/draft-04/schema#",
      type: "object",
      required: ["name"],
    });
    expect(v04({})).toBe(false);
  });

  it("returns the same validator for repeat compiles of one URI", async () => {
    const engine = createEngine({ loadSchema, validateFormats: true });
    const schema = { type: "object" } as const;
    const first = await engine.compile("mem://same", schema);
    const second = await engine.compile("mem://same", schema);
    expect(second).toBe(first);
  });

  it("resolves remote $refs through loadSchema", async () => {
    loadSchema.mockResolvedValueOnce({ type: "string" });
    const engine = createEngine({ loadSchema, validateFormats: true });
    const validate = await engine.compile("https://example.com/root.json", {
      type: "object",
      properties: { name: { $ref: "https://example.com/name.json" } },
    });
    expect(loadSchema).toHaveBeenCalledWith("https://example.com/name.json");
    expect(validate({ name: "ok" })).toBe(true);
    expect(validate({ name: 1 })).toBe(false);
  });

  it("anchors relative $refs at the schema URI", async () => {
    loadSchema.mockImplementation((uri) =>
      uri === "https://example.com/nested/leaf.json"
        ? Promise.resolve({ type: "number" })
        : Promise.reject(new Error(`unexpected ${uri}`)),
    );
    const engine = createEngine({ loadSchema, validateFormats: true });
    const validate = await engine.compile("https://example.com/nested/root.json", {
      type: "object",
      properties: { n: { $ref: "./leaf.json" } },
    });
    expect(validate({ n: 5 })).toBe(true);
    expect(validate({ n: "5" })).toBe(false);
  });

  it.each([
    ["in parallel", true],
    ["one after the other", false],
  ])("accepts one document served from two addresses, compiled %s", async (_label, parallel) => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const first = engine.compile("https://example.com/a", sharedDoc());
    if (!parallel) await first;
    const second = engine.compile("https://example.com/b", sharedDoc());
    for (const validate of await Promise.all([first, second])) {
      expect(validate({ port: 80 })).toBe(true);
      expect(validate({ port: "80" })).toBe(false);
    }
  });

  it("accepts a document reached by $ref from one address and directly from another", async () => {
    const wrapper = { properties: { nested: { $ref: "https://example.com/a" } } };
    for (const refFirst of [true, false]) {
      const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
      const viaRef = () => engine.compile("https://example.com/wrapper", wrapper);
      const direct = () => engine.compile("https://example.com/b", sharedDoc());
      const order = refFirst ? [viaRef, direct] : [direct, viaRef];
      for (const compile of order) await compile();
      expect((await viaRef())({ nested: { port: "80" } })).toBe(false);
      expect((await direct())({ port: "80" })).toBe(false);
    }
  });

  it("compiles schemas in parallel that share a $ref under another address", async () => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const wrapper = { properties: { nested: { $ref: "https://example.com/a" } } };
    const validators = await Promise.all([
      engine.compile("https://example.com/one", wrapper),
      engine.compile("https://example.com/two", wrapper),
    ]);
    for (const validate of validators) expect(validate({ nested: { port: "80" } })).toBe(false);
  });

  it("compiles a schema while another is still loading it by $ref", async () => {
    const engine = createEngine({ loadSchema: loadSlowly, validateFormats: true });
    const wrapper = { properties: { nested: { $ref: "https://example.com/a" } } };
    const viaRef = engine.compile("https://example.com/one", wrapper);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const direct = await engine.compile("https://example.com/a", sharedDoc());
    expect(direct({ port: "80" })).toBe(false);
    expect((await viaRef)({ nested: { port: "80" } })).toBe(false);
  });

  it.each([
    "http://json-schema.org/draft/2020-12/schema",
    "http://json-schema.org/draft/2019-09/schema",
    "https://json-schema.org/draft-07/schema#",
    "https://json-schema.org/draft-06/schema#",
    "https://json-schema.org/draft-04/schema#",
  ])("accepts a schema that spells its dialect %s", async ($schema) => {
    const engine = createEngine({
      loadSchema: (uri) => loadMetaSchema(uri) ?? Promise.reject(new Error(uri)),
      validateFormats: true,
    });
    const validate = await engine.compile("https://example.com/s", { $schema, type: "string" });
    expect(validate(1)).toBe(false);
  });

  it.each([
    ["in parallel", true],
    ["one after the other", false],
  ])("rejects a conflicting document fetched from the $id itself, %s", async (_label, parallel) => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const $id = "https://example.com/canonical";
    const first = engine.compile("https://example.com/a", { $id, type: "string" });
    if (!parallel) await first;
    const second = engine.compile($id, { $id, type: "number" });
    await expect(second).rejects.toThrow(/already exists/);
    expect((await first)("text")).toBe(true);
  });

  it("tracks documents separately for each dialect", async () => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const $id = "https://example.com/canonical";
    const draft07 = { $schema: "http://json-schema.org/draft-07/schema#", $id, type: "string" };
    const latest = () => ({ $id, type: "number" });
    await engine.compile("https://example.com/a", draft07);
    await engine.compile("https://example.com/b", latest());
    const validate = await engine.compile("https://example.com/c", latest());
    expect(validate(1)).toBe(true);
    expect(validate("text")).toBe(false);
  });

  it("resolves $refs of identical documents with an empty $id against their own address", async () => {
    const engine = createEngine({
      loadSchema: (uri) =>
        Promise.resolve(
          uri.endsWith("leaf.json")
            ? { type: uri.includes("/a/") ? "string" : "number" }
            : { $id: "", $ref: "./leaf.json" },
        ),
      validateFormats: true,
    });
    const validate = await engine.compile("https://example.com/root", {
      properties: {
        a: { $ref: "https://example.com/a/schema.json" },
        b: { $ref: "https://example.com/b/schema.json" },
      },
    });
    expect(validate({ a: "text", b: 1 })).toBe(true);
    expect(validate({ b: "text" })).toBe(false);
  });

  it("keeps boolean schemas, loaded directly or by $ref", async () => {
    const engine = createEngine({
      loadSchema: () => Promise.resolve(false),
      validateFormats: true,
    });
    const viaRef = await engine.compile("https://example.com/root", {
      properties: { never: { $ref: "https://example.com/never" } },
    });
    expect(viaRef({})).toBe(true);
    expect(viaRef({ never: 1 })).toBe(false);
    const direct = await engine.compile("https://example.com/never", false);
    expect(direct(1)).toBe(false);
  });

  const loadWithPortDef = (uri: string): Promise<AnySchemaObject> =>
    uri.endsWith("port.json") ? loadPort(uri) : Promise.resolve(withPortDef());

  it.each([
    ["on its own", false],
    ["after the whole document", true],
  ])("uses the subschema an address points into, compiled %s", async (_label, rootFirst) => {
    const engine = createEngine({ loadSchema: loadWithPortDef, validateFormats: true });
    if (rootFirst) await engine.compile("https://example.com/a", withPortDef());
    const validate = await engine.compile("https://example.com/a#/$defs/port", withPortDef());
    expect(validate(80)).toBe(true);
    expect(validate({})).toBe(false);
  });

  it("rejects a conflicting document when an address points into it", async () => {
    const $id = "https://example.com/canonical";
    const other = { $id, $defs: { port: { type: "string" } } };
    const engine = createEngine({
      loadSchema: (uri) => (uri === $id ? Promise.resolve(other) : loadWithPortDef(uri)),
      validateFormats: true,
    });
    await engine.compile("https://example.com/a", withPortDef());
    await expect(engine.compile(`${$id}#/$defs/port`, other)).rejects.toThrow(/already exists/);
  });

  it.each([
    ["an object", withPortDef()],
    ["a boolean", true],
  ])("reports an address that points at nothing in %s", async (_label, schema) => {
    const engine = createEngine({
      loadSchema: () => Promise.resolve(schema),
      validateFormats: true,
    });
    const missing = engine.compile("https://example.com/a#/$defs/nope", schema);
    await expect(missing).rejects.toThrow(/#\/\$defs\/nope/);
  });

  it.each([[null], ["text"], [[]]])(
    "reports a $ref to JSON that is no schema: %j",
    async (json) => {
      const engine = createEngine({
        loadSchema: () => Promise.resolve(json as unknown as AnySchemaObject),
        validateFormats: true,
      });
      const compile = engine.compile("https://example.com/root", {
        $ref: "https://example.com/not-a-schema",
      });
      await expect(compile).rejects.toThrow(/not-a-schema is not a JSON Schema/);
    },
  );

  it("accepts a schema already embedded in another document", async () => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const inner = { $id: "https://example.com/inner", type: "string" };
    await engine.compile("https://example.com/outer", { $defs: { inner: { ...inner } } });
    const validate = await engine.compile(inner.$id, inner);
    expect(validate(1)).toBe(false);
  });

  it("keeps compiling after a schema fails", async () => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    const broken = engine.compile("https://example.com/broken", { type: 5 });
    const fine = engine.compile("https://example.com/fine", { type: "string" });
    await expect(broken).rejects.toThrow(/schema is invalid/);
    expect((await fine)("ok")).toBe(true);
  });

  it("rejects a different document that claims an $id already in use", async () => {
    const engine = createEngine({ loadSchema: loadPort, validateFormats: true });
    await engine.compile("https://example.com/a", sharedDoc());
    const impostor = { ...sharedDoc(), required: ["port"] };
    await expect(engine.compile("https://example.com/b", impostor)).rejects.toThrow(
      /https:\/\/example\.com\/canonical.* already exists/,
    );
  });

  it("honors validateFormats: false", async () => {
    const engine = createEngine({ loadSchema, validateFormats: false });
    const validate = await engine.compile("mem://fmt", {
      type: "string",
      format: "uri",
    });
    expect(validate("definitely not a uri")).toBe(true);
  });
});
