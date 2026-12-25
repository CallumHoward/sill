import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import packageJson from "../../package.json" with { type: "json" };
import { loadConfig } from "../config.ts";
import { dialectOf } from "../engine.ts";
import { isMetaSchema } from "../metaschemas.ts";
import type { CliOptions } from "../run.ts";

const MAX_DEPTH = 10;

/**
 * Sync vendored schemas: fetch every manifest URL, then walk the transitive $ref closure so
 * vendored validation never needs the network.
 */
export async function runVendor(_args: string[], options: CliOptions): Promise<number> {
  const cwd = process.cwd();
  const loaded = await loadConfig(cwd, options.config);
  const dir = path.resolve(loaded?.dir ?? cwd, loaded?.config.vendor?.dir ?? "schemas");
  const manifestPath = path.join(dir, "manifest.json");

  let manifest: Record<string, string>;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, string>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    manifest = {};
  }

  const added = options.add ?? [];
  const invalid = added.filter((url) => !isRemoteUrl(url));
  if (invalid.length > 0) {
    console.error(`sill vendor --add: expected a schema URL, got ${invalid.join(", ")}`);
    return 2;
  }
  for (const url of added) manifest[url] ??= filenameFor(url, manifest);
  if (Object.keys(manifest).length === 0) {
    console.error(
      `sill vendor: no manifest entries (${manifestPath}). Seed one with: sill vendor --add <url>`,
    );
    return 2;
  }

  await mkdir(dir, { recursive: true });
  const fetched = new Map<string, unknown>();
  // BFS over the $ref closure; newly discovered refs join the manifest.
  let frontier = Object.keys(manifest);
  for (let depth = 0; frontier.length > 0 && depth < MAX_DEPTH; depth += 1) {
    const discovered: string[] = [];
    await Promise.all(
      frontier.map(async (url) => {
        if (fetched.has(url)) return;
        const schema = await fetchSchema(url);
        fetched.set(url, schema);
        for (const ref of externalRefs(schema, url)) {
          if (!(ref in manifest)) {
            manifest[ref] = filenameFor(ref, manifest);
            discovered.push(ref);
          }
        }
      }),
    );
    frontier = discovered;
  }

  const sortedManifest = Object.fromEntries(
    Object.entries(manifest).toSorted(([a], [b]) => a.localeCompare(b)),
  );
  await Promise.all(
    Object.entries(sortedManifest).map(async ([url, name]) => {
      const schema = fetched.get(url);
      if (schema === undefined) return;
      await writeFile(path.join(dir, name), `${JSON.stringify(schema, null, 2)}\n`);
    }),
  );
  await writeFile(manifestPath, `${JSON.stringify(sortedManifest, null, 2)}\n`);

  console.log(`vendored ${fetched.size} schema(s) into ${dir}`);
  return 0;
}

function isRemoteUrl(value: string): boolean {
  return URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);
}

async function fetchSchema(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "user-agent": `sill/${packageJson.version}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GET ${url} → ${response.status}`);
  return response.json();
}

/**
 * Collect absolute forms of every external (non-fragment) $ref in a schema, except metaschemas,
 * which sill bundles. These are the addresses validation will ask for, so refs resolve against the
 * nearest enclosing $id, not the address the schema was downloaded from.
 */
export function externalRefs(schema: unknown, baseUrl: string): string[] {
  const refs = new Set<string>();
  // The document itself, and any schemas embedded in it under their own $id.
  const contained = new Set([baseUrl]);
  const idKey = isDraft04(schema) ? "id" : "$id";

  // fallow-ignore-next-line complexity
  const walk = (node: unknown, parentBase: string): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parentBase);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const { [idKey]: id, $ref } = node as Record<string, unknown>;
    const base = (typeof id === "string" && resolveUrl(id, parentBase)) || parentBase;
    contained.add(base);
    if (typeof $ref === "string" && !$ref.startsWith("#")) {
      // An unresolvable ref is left for validation-time errors.
      const target = resolveUrl($ref, base);
      if (target !== null && /^https?:/.test(target) && !isMetaSchema(target)) refs.add(target);
    }
    for (const value of Object.values(node)) walk(value, base);
  };
  walk(schema, baseUrl);
  return [...refs].filter((ref) => !contained.has(ref));
}

function isDraft04(schema: unknown): boolean {
  return dialectOf((schema as { $schema?: unknown } | null)?.$schema) === "draft-04";
}

/** Absolute form of a reference without its fragment, or null when it cannot be resolved. */
function resolveUrl(reference: string, base: string): string | null {
  if (!URL.canParse(reference, base)) return null;
  const url = new URL(reference, base);
  url.hash = "";
  return url.href;
}

/** Derive a unique, filesystem-safe filename for a schema URL. */
export function filenameFor(url: string, manifest: Record<string, string>): string {
  const taken = new Set(Object.values(manifest));
  const base =
    new URL(url).pathname
      .split("/")
      .findLast(Boolean)
      ?.replaceAll(/[^\w.-]/g, "-")
      .replace(/\.json$/i, "") || "schema";
  for (let n = 0; ; n += 1) {
    const candidate = n === 0 ? `${base}.json` : `${base}-${n}.json`;
    if (!taken.has(candidate)) return candidate;
  }
}
