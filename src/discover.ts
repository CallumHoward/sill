import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import ignoreFactory from "ignore";
import { glob, isDynamicPattern } from "tinyglobby";

const EXTENSIONS = "{json,jsonc,json5,yaml,yml,toml}";

const DEFAULT_IGNORE = ["**/node_modules/**", "**/.git/**"];

// Machine-generated lockfiles: huge, and validating them is pure cost.
// An explicit file argument still includes them.
const LOCKFILE_IGNORE = [
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/deno.lock",
  "**/bun.lock",
  "**/composer.lock",
  "**/Cargo.lock",
  "**/flake.lock",
];

/**
 * Resolve positional arguments to candidate files (repo-relative POSIX paths). No arguments → every
 * config-format file under cwd, honoring the root .gitignore. Explicit file arguments bypass ignore
 * rules, and must exist: a check of a deleted file must not pass by checking nothing.
 */
export async function discoverFiles(
  args: string[],
  opts: { cwd: string; exclude: string[] },
): Promise<string[]> {
  const ignore = [...DEFAULT_IGNORE, ...LOCKFILE_IGNORE, ...opts.exclude];
  const patterns: string[] = [];
  const literal: string[] = [];
  const missing: string[] = [];

  for (const arg of args) {
    const absolute = path.resolve(opts.cwd, arg);
    const kind = await pathKind(absolute);
    // Mapping globs match cwd-relative paths, so ./a.json must become a.json.
    const relative = path.relative(opts.cwd, absolute).replaceAll("\\", "/");
    if (kind === "dir") patterns.push(`${relative || "."}/**/*.${EXTENSIONS}`);
    else if (kind === "file") literal.push(relative);
    else if (isDynamicPattern(arg)) patterns.push(arg);
    else missing.push(arg);
  }
  if (missing.length > 0) throw new Error(`no such file or directory: ${missing.join(", ")}`);
  if (args.length === 0) patterns.push(`**/*.${EXTENSIONS}`);

  let matched: string[] = [];
  if (patterns.length > 0) {
    matched = await glob(patterns, { cwd: opts.cwd, ignore, dot: true });
    matched = await applyGitignore(matched, opts.cwd);
  }
  return [...new Set([...literal, ...matched])].toSorted();
}

async function pathKind(path: string): Promise<"dir" | "file" | "none"> {
  try {
    const stats = await stat(path);
    return stats.isDirectory() ? "dir" : "file";
  } catch {
    return "none";
  }
}

async function applyGitignore(paths: string[], cwd: string): Promise<string[]> {
  let gitignore: string;
  try {
    gitignore = await readFile(path.join(cwd, ".gitignore"), "utf8");
  } catch {
    return paths;
  }
  const matcher = ignoreFactory().add(gitignore);
  return paths.filter((p) => !matcher.ignores(p));
}
