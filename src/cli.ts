#!/usr/bin/env node
import process from "node:process";

import { run } from "./run.ts";

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error: unknown) {
  console.error(error instanceof Error ? `sill: ${error.message}` : error);
  process.exitCode = 2;
}
