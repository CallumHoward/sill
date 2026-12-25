import type { AnySchemaObject } from "ajv";
import { describe, expect, it, vi } from "vitest";

import type { SchemaCache } from "./cache.ts";
import { createEngine } from "./engine.ts";
import { loadMetaSchema } from "./metaschemas.ts";
import { createRegistry } from "./registry.ts";

const DIALECTS = [
  "https://json-schema.org/draft/2020-12/schema",
  "https://json-schema.org/draft/2019-09/schema",
  "http://json-schema.org/draft-07/schema#",
  "http://json-schema.org/draft-06/schema#",
  "http://json-schema.org/draft-04/schema#",
];

/** A real registry and engine whose only route to the network throws. */
function offline() {
  const fetchText = vi.fn<SchemaCache["fetchText"]>(() => Promise.reject(new Error("network")));
  const registry = createRegistry({ cache: { fetchText } as unknown as SchemaCache });
  const engine = createEngine({
    loadSchema: (uri) => registry.load(uri),
    validateFormats: true,
  });
  const compile = async (uri: string) => engine.compile(uri, await registry.load(uri));
  return { engine, compile, fetchText };
}

/** A draft-07 schema whose `nested` property must match the given metaschema. */
const wrapperFor = (uri: string): AnySchemaObject => ({
  $schema: "http://json-schema.org/draft-07/schema#",
  properties: { nested: { $ref: uri } },
});

describe("bundled metaschemas", () => {
  it.each(DIALECTS)("validates schemas against %s without the network", async (uri) => {
    const { compile, fetchText } = offline();
    const validate = await compile(uri);
    expect(validate({ $schema: uri, type: "object" })).toBe(true);
    expect(validate({ $schema: uri, type: 5 })).toBe(false);
    expect(fetchText).not.toHaveBeenCalled();
  });

  it.each(DIALECTS)("accepts the other scheme and fragment spelling of %s", async (uri) => {
    const swapped = uri.startsWith("https:")
      ? `${uri.replace("https:", "http:")}#`
      : uri.replace("http:", "https:").replace("#", "");
    const { compile } = offline();
    const validate = await compile(swapped);
    expect(validate({ type: "object" })).toBe(true);
    expect(validate({ type: 5 })).toBe(false);
  });

  it.each(DIALECTS.slice(0, 4))("resolves a $ref to %s from a draft-07 schema", async (uri) => {
    const { engine, fetchText } = offline();
    const validate = await engine.compile("mem://wrapper", wrapperFor(uri));
    expect(validate({ nested: { type: "object" } })).toBe(true);
    expect(fetchText).not.toHaveBeenCalled();
  });

  it("rejects a $ref to the incompatible draft-04 metaschema instead of hanging", async () => {
    const { engine } = offline();
    const wrapper = wrapperFor("http://json-schema.org/draft-04/schema#");
    await expect(engine.compile("mem://wrapper", wrapper)).rejects.toThrow(/schema is invalid/);
  });

  it("does not claim other json-schema.org documents", () => {
    expect(loadMetaSchema("https://json-schema.org/draft/2020-12/links")).toBeUndefined();
    expect(loadMetaSchema("https://example.com/draft-07/schema")).toBeUndefined();
  });
});
