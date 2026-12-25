import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import packageJson from "../package.json" with { type: "json" };
import { run } from "./run.ts";

vi.mock("./commands/check.ts", () => ({ runCheck: () => Promise.resolve(10) }));
vi.mock("./commands/identify.ts", () => ({ runIdentify: () => Promise.resolve(11) }));
vi.mock("./commands/vendor.ts", () => ({ runVendor: () => Promise.resolve(12) }));
vi.mock("./commands/cache.ts", () => ({ runCache: () => Promise.resolve(13) }));

describe("run", () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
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
    { argv: [], code: 10 },
    { argv: ["check"], code: 10 },
    { argv: ["identify", "a.json"], code: 11 },
    { argv: ["vendor"], code: 12 },
    { argv: ["cache", "clear"], code: 13 },
  ])("dispatches $argv to its command", async ({ argv, code }) => {
    expect(await run(argv)).toBe(code);
  });

  it("rejects an unknown command", async () => {
    expect(await run(["nope"])).toBe(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('unknown command "nope"'));
  });
});
