import { isDeepStrictEqual } from "node:util";

import Ajv, { type AnySchema, type AnySchemaObject, type ValidateFunction } from "ajv";
import AjvDraft04 from "ajv-draft-04";
import addFormatsImport from "ajv-formats";
import Ajv2019 from "ajv/dist/2019.js";
import Ajv2020 from "ajv/dist/2020.js";
import type AjvCore from "ajv/dist/core.js";
import draft06Meta from "ajv/dist/refs/json-schema-draft-06.json" with { type: "json" };

import { isMetaSchema } from "./metaschemas.ts";

// ajv-formats is CJS; under ESM interop the callable may sit on .default.
const addFormats = (
  typeof addFormatsImport === "function"
    ? addFormatsImport
    : (addFormatsImport as { default: typeof addFormatsImport }).default
) as (ajv: AjvCore) => AjvCore;

export type Dialect = "2020-12" | "2019-09" | "draft-07" | "draft-06" | "draft-04";

const LATEST: Dialect = "2020-12";

function idKeyOf(dialect: Dialect): "id" | "$id" {
  return dialect === "draft-04" ? "id" : "$id";
}

/** Loaders parse whatever JSON an address returns, which need not be a schema. */
function assertSchema(uri: string, value: unknown): void {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject && typeof value !== "boolean") throw new Error(`${uri} is not a JSON Schema`);
}

/** The $id each dialect's metaschema is published under. */
const META_SCHEMA_IDS: Record<Dialect, string> = {
  "2020-12": "https://json-schema.org/draft/2020-12/schema",
  "2019-09": "https://json-schema.org/draft/2019-09/schema",
  "draft-07": "http://json-schema.org/draft-07/schema",
  "draft-06": "http://json-schema.org/draft-06/schema",
  "draft-04": "http://json-schema.org/draft-04/schema",
};

function swapScheme(uri: string): string {
  return uri.startsWith("https:") ? uri.replace("https:", "http:") : uri.replace("http:", "https:");
}

/** Map a schema's $schema meta-URI to its dialect; default to the latest. */
export function dialectOf(metaSchema?: unknown): Dialect {
  const meta = typeof metaSchema === "string" ? metaSchema : "";
  if (meta.includes("2019-09")) return "2019-09";
  if (meta.includes("draft-04")) return "draft-04";
  if (meta.includes("draft-06")) return "draft-06";
  if (meta.includes("draft-07")) return "draft-07";
  return LATEST;
}

export interface Engine {
  /** Compile a schema, caching per URI so N files share one validator. */
  compile(uri: string, schema: AnySchema): Promise<ValidateFunction>;
}

export interface EngineOptions {
  /** Resolver for remote $refs encountered during compilation. */
  loadSchema: (uri: string) => Promise<AnySchema>;
  validateFormats: boolean;
}

export function createEngine(options: EngineOptions): Engine {
  const instances = new Map<Dialect, AjvCore>();
  const compiled = new Map<string, Promise<ValidateFunction>>();
  const documents = new Map<Dialect, Map<string, AnySchemaObject>>();
  const queues = new Map<Dialect, Promise<unknown>>();

  /**
   * Run compiles for one dialect in turn. Ajv registers a schema before its remote $refs have
   * loaded, so a second compile on the same instance can trip over the half-loaded one.
   */
  function inTurn<T>(dialect: Dialect, task: () => Promise<T>): Promise<T> {
    const turn = (queues.get(dialect) ?? Promise.resolve()).then(task, task);
    queues.set(dialect, turn);
    return turn;
  }

  /**
   * The object to give a dialect's Ajv instance for a document fetched from a URI. A document
   * without an id is anchored at that URI, so its relative $refs resolve against it. The same
   * document is often served from several addresses, and Ajv accepts a repeated id only for the
   * identical object. A different document with that id is returned as is, for Ajv to reject.
   */
  function identify(dialect: Dialect, uri: string, schema: AnySchemaObject): AnySchemaObject {
    const idKey = idKeyOf(dialect);
    const id: string = schema[idKey] || uri;
    const document = { ...schema, [idKey]: id };
    const byId = documents.get(dialect) ?? new Map<string, AnySchemaObject>();
    documents.set(dialect, byId);
    const known = byId.get(id);
    if (known && isDeepStrictEqual(known, document)) return known;
    if (!known) byId.set(id, document);
    return document;
  }

  /**
   * Load a remote $ref. A metaschema from another dialect names itself as its $schema, which Ajv
   * would load again forever, so it is handed over as a plain schema.
   */
  async function loadRef(dialect: Dialect, uri: string): Promise<AnySchemaObject> {
    const schema = await options.loadSchema(uri);
    assertSchema(uri, schema);
    // Ajv takes a boolean schema here too; only its types say otherwise.
    if (typeof schema === "boolean") return schema as unknown as AnySchemaObject;
    if (!isMetaSchema(uri)) return identify(dialect, uri, schema);
    const { $schema: _self, ...plain } = schema;
    return identify(dialect, uri, plain);
  }

  function instanceFor(dialect: Dialect): AjvCore {
    let ajv = instances.get(dialect);
    if (ajv) return ajv;
    const opts = {
      allErrors: true,
      strict: false,
      validateFormats: options.validateFormats,
      loadSchema: (uri: string) => loadRef(dialect, uri),
      // Schema-authoring noise (unknown formats/keywords) is not our finding
      // to report; real failures still throw or surface as errors.
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    };
    switch (dialect) {
      case "2020-12": {
        ajv = new Ajv2020(opts);
        break;
      }
      case "2019-09": {
        ajv = new Ajv2019(opts);
        break;
      }
      case "draft-04": {
        ajv = new AjvDraft04(opts);
        break;
      }
      case "draft-06": {
        ajv = new Ajv(opts);
        ajv.addMetaSchema(draft06Meta);
        break;
      }
      case "draft-07": {
        ajv = new Ajv(opts);
        break;
      }
    }
    addFormats(ajv);
    // Schemas spell their dialect with either scheme, but Ajv knows only one and refuses a second
    // copy of its own metaschema.
    const metaSchema = ajv.getSchema(META_SCHEMA_IDS[dialect])?.schema;
    if (metaSchema !== undefined) ajv.addSchema(metaSchema, swapScheme(META_SCHEMA_IDS[dialect]));
    instances.set(dialect, ajv);
    return ajv;
  }

  /** Compile a document, or the part of it that a pointer names. */
  async function compileDocument(
    dialect: Dialect,
    address: string,
    pointer: string | undefined,
    schema: AnySchemaObject,
  ): Promise<ValidateFunction> {
    const ajv = instanceFor(dialect);
    const document = identify(dialect, address, schema);
    // Already registered: a metaschema, or a schema embedded in another document.
    const existing = ajv.getSchema(address);
    const reusable =
      existing && (isMetaSchema(address) || isDeepStrictEqual(existing.schema, document));
    const whole = reusable ? existing : await ajv.compileAsync(document);
    if (!pointer) return whole;
    // Ajv compiles the whole document to follow a $ref into it, so doing that first costs nothing.
    const id = String(document[idKeyOf(dialect)]).replace(/#.*$/, "");
    return ajv.compileAsync({ $ref: `${id}#${pointer}` });
  }

  async function compileNow(uri: string, schema: AnySchema): Promise<ValidateFunction> {
    assertSchema(uri, schema);
    const [address = uri, pointer] = uri.split("#", 2);
    if (typeof schema === "boolean") {
      if (pointer) throw new Error(`${uri} does not exist: the whole schema is ${String(schema)}`);
      return instanceFor(LATEST).compile(schema);
    }
    const dialect = dialectOf(schema.$schema);
    return inTurn(dialect, () => compileDocument(dialect, address, pointer, schema));
  }

  return {
    compile(uri, schema) {
      let promise = compiled.get(uri);
      if (!promise) {
        promise = compileNow(uri, schema);
        compiled.set(uri, promise);
      }
      return promise;
    },
  };
}
