import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import packageJson from "../package.json" with { type: "json" };
import { run } from "./run.ts";

const commands = vi.hoisted(() => ({
  runCheck: vi.fn<(args: string[], options: unknown) => Promise<number>>(),
  runIdentify: vi.fn<(args: string[], options: unknown) => Promise<number>>(),
  runVendor: vi.fn<(args: string[], options: unknown) => Promise<number>>(),
  runCache: vi.fn<(args: string[], options: unknown) => Promise<number>>(),
}));

vi.mock("./commands/check.ts", () => ({ runCheck: commands.runCheck }));
vi.mock("./commands/identify.ts", () => ({ runIdentify: commands.runIdentify }));
vi.mock("./commands/vendor.ts", () => ({ runVendor: commands.runVendor }));
vi.mock("./commands/cache.ts", () => ({ runCache: commands.runCache }));

const DEFAULTS = {
  reporter: undefined,
  offline: false,
  catalog: true,
  config: undefined,
  cacheDir: undefined,
  ttl: undefined,
  concurrency: 12,
  failOnUnmatched: false,
  add: undefined,
};

describe("run", () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prints the version when asked", async () => {
    expect(await run(["--version"])).toBe(0);
    expect(log).toHaveBeenCalledWith(packageJson.version);
  });

  it("prints usage when asked for help", async () => {
    expect(await run(["--help"])).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Usage:"));
  });

  it.each([["0"], ["many"]])("rejects a concurrency of %s", async (value) => {
    expect(await run(["--concurrency", value])).toBe(2);
  });

  it.each([
    { argv: [], command: "runCheck", args: [] },
    { argv: ["check", "a.json", "b.json"], command: "runCheck", args: ["a.json", "b.json"] },
    { argv: ["identify", "a.json"], command: "runIdentify", args: ["a.json"] },
    { argv: ["vendor"], command: "runVendor", args: [] },
    { argv: ["cache", "clear"], command: "runCache", args: ["clear"] },
  ] as const)("dispatches $argv to $command", async ({ argv, command, args }) => {
    commands[command].mockResolvedValue(7);
    expect(await run([...argv])).toBe(7);
    expect(commands[command]).toHaveBeenCalledWith(args, DEFAULTS);
  });

  it("forwards every flag to the command as an option", async () => {
    await run([
      "--reporter=json",
      "--offline",
      "--no-catalog",
      "--config=sill.jsonc",
      "--cache-dir=.cache",
      "--ttl=30m",
      "--concurrency=3",
      "--fail-on-unmatched",
      "--add=https://example.com/s.json",
      "--add=https://example.com/t.json",
      "check",
    ]);
    expect(commands.runCheck).toHaveBeenCalledWith([], {
      reporter: "json",
      offline: true,
      catalog: false,
      config: "sill.jsonc",
      cacheDir: ".cache",
      ttl: "30m",
      concurrency: 3,
      failOnUnmatched: true,
      add: ["https://example.com/s.json", "https://example.com/t.json"],
    });
  });

  it("rejects an unknown command", async () => {
    expect(await run(["nope"])).toBe(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('unknown command "nope"'));
  });
});
