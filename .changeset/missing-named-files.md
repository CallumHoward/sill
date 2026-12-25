---
"@wcmj/sill": minor
---

`sill check` now fails (exit 2) when a file or directory named on the command line does not exist, instead of passing with nothing checked. Globs that match nothing are still allowed.

Named files now match config mappings however the path is spelled. Previously `sill check ./pnpm-workspace.yaml` skipped a mapping for `pnpm-workspace.yaml`.
