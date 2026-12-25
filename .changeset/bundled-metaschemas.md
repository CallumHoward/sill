---
"@wcmj/sill": patch
---

Validate JSON Schema files against the metaschemas sill already ships (draft-04 to 2020-12) instead of downloading them from json-schema.org, so they work offline and when that site is unreachable. `sill vendor` no longer vendors metaschemas reached through a `$ref`. A schema that `$ref`s a metaschema from another dialect no longer hangs.
