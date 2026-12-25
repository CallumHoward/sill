import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import packageJson from "../package.json" with { type: "json" };
import { run } from "./run.ts";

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

  it("rejects an unknown command", async () => {
    expect(await run(["nope"])).toBe(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('unknown command "nope"'));
  });
});
