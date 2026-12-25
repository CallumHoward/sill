import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { AnySchema } from "ajv";

import type { SchemaCache } from "./cache.ts";
import { loadMetaSchema } from "./metaschemas.ts";

export interface VendorStore {
  dir: string;
  /** Remote URL → filename under {@link dir}. */
  manifest: Record<string, string>;
}

export interface Registry {
  /** Normalize a schema reference from a file to an absolute URI. */
  resolveRef(ref: string, fromFile: string): string;
  /** Load and parse a schema document; also used as Ajv's loadSchema. */
  load(uri: string): Promise<AnySchema>;
}

function resolveRef(ref: string, fromFile: string): string {
  if (/^https?:\/\//.test(ref)) return ref;
  if (ref.startsWith("file://")) return ref;
  const [file = ref, pointer] = ref.split("#", 2);
  const url = pathToFileURL(file ? path.resolve(path.dirname(fromFile), file) : fromFile);
  if (pointer) url.hash = pointer;
  return url.href;
}

export function createRegistry(opts: { cache: SchemaCache; vendor?: VendorStore }): Registry {
  const parsed = new Map<string, Promise<AnySchema>>();

  async function loadNow(uri: string): Promise<AnySchema> {
    if (uri.startsWith("file://")) {
      const text = await readFile(fileURLToPath(uri), "utf8");
      return JSON.parse(text) as AnySchema;
    }
    const metaSchema = loadMetaSchema(uri);
    if (metaSchema) return metaSchema;
    const vendored = opts.vendor?.manifest[uri];
    if (opts.vendor !== undefined && vendored !== undefined) {
      const text = await readFile(path.join(opts.vendor.dir, vendored), "utf8");
      return JSON.parse(text) as AnySchema;
    }
    const response = await opts.cache.fetchText(uri);
    return JSON.parse(response.body) as AnySchema;
  }

  return {
    resolveRef,
    load(uri) {
      const key = uri.replace(/#.*$/, "");
      let promise = parsed.get(key);
      if (!promise) {
        promise = loadNow(key);
        parsed.set(key, promise);
      }
      return promise;
    },
  };
}
