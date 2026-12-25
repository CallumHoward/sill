import type { AnySchemaObject } from "ajv";

type JsonModule = Promise<{ default: unknown }>;

/**
 * The JSON Schema metaschemas shipped with Ajv, keyed by URI without scheme or fragment. Validating
 * a schema file must not depend on json-schema.org being reachable.
 */
const LOADERS: Record<string, () => JsonModule> = {
  "json-schema.org/draft-04/schema": () =>
    import("ajv-draft-04/dist/refs/json-schema-draft-04.json", { with: { type: "json" } }),
  "json-schema.org/draft-06/schema": () =>
    import("ajv/dist/refs/json-schema-draft-06.json", { with: { type: "json" } }),
  "json-schema.org/draft-07/schema": () =>
    import("ajv/dist/refs/json-schema-draft-07.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/schema": () =>
    import("ajv/dist/refs/json-schema-2019-09/schema.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/applicator": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/applicator.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/content": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/content.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/core": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/core.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/format": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/format.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/meta-data": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/meta-data.json", { with: { type: "json" } }),
  "json-schema.org/draft/2019-09/meta/validation": () =>
    import("ajv/dist/refs/json-schema-2019-09/meta/validation.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/schema": () =>
    import("ajv/dist/refs/json-schema-2020-12/schema.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/applicator": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/applicator.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/content": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/content.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/core": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/core.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/format-annotation": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/format-annotation.json", {
      with: { type: "json" },
    }),
  "json-schema.org/draft/2020-12/meta/meta-data": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/meta-data.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/unevaluated": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/unevaluated.json", { with: { type: "json" } }),
  "json-schema.org/draft/2020-12/meta/validation": () =>
    import("ajv/dist/refs/json-schema-2020-12/meta/validation.json", { with: { type: "json" } }),
};

/** Schemas in the wild spell these with either scheme, with or without a trailing `#`. */
function keyOf(uri: string): string {
  return uri.replace(/^https?:\/\//, "").replace(/#.*$/, "");
}

export function isMetaSchema(uri: string): boolean {
  return Object.hasOwn(LOADERS, keyOf(uri));
}

/** The bundled metaschema for a URI, or undefined when it is not one sill ships. */
export function loadMetaSchema(uri: string): Promise<AnySchemaObject> | undefined {
  if (!isMetaSchema(uri)) return undefined;
  return LOADERS[keyOf(uri)]?.().then((module) => module.default as AnySchemaObject);
}
