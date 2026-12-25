---
"@wcmj/sill": patch
---

Files that name the same schema by different addresses can be checked together. Previously all but the first failed with `schema with key or id "…" already exists`, for example when one file used `https://www.schemastore.org/tsconfig` and another matched `https://www.schemastore.org/tsconfig.json` in the catalog. Two different schemas that claim the same `$id` are still reported.

The same error no longer appears when several schemas `$ref` one address, or when a schema spells its dialect with the other scheme, such as `https://json-schema.org/draft-04/schema#` in Composer's schema.
