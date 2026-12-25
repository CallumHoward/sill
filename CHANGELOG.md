# @wcmj/sill

## 0.2.0

### Minor Changes

- 92baf57: Add `"force": true` for `schemas` mappings, so a policy check can apply a schema even when the file names its own (a `$schema` property, a `yaml-language-server` modeline, or a TOML `#:schema` directive). Forced mappings are checked first, as a group. `sill identify` reports `(config wins, forced)` and any inline reference it ignored.

  Config entries in `schemas` now reject unknown keys and a non-boolean `force` at load time, so a typo such as `"forced": true` is an error instead of silently weakening the check. Configs that already carried extra keys in a `schemas` entry will need them removed.

- c0b7568: `sill check` now fails (exit 2) when a file or directory named on the command line does not exist, instead of passing with nothing checked. Globs that match nothing are still allowed.

  Named files now match config mappings however the path is spelled. Previously `sill check ./pnpm-workspace.yaml` skipped a mapping for `pnpm-workspace.yaml`.

### Patch Changes

- b2979c6: Validate JSON Schema files against the metaschemas sill already ships (draft-04 to 2020-12) instead of downloading them from json-schema.org, so they work offline and when that site is unreachable. `sill vendor` no longer vendors metaschemas reached through a `$ref`. A schema that `$ref`s a metaschema from another dialect no longer hangs.

## 0.1.1

### Patch Changes

- c426aaf: Accept `--no-catalog`. It was documented in the README and `--help` but rejected as an unknown option.
