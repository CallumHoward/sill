---
"@wcmj/sill": patch
---

Fix schemas being mixed up when they share an `$id`, introduced or left open in 0.2.1:

- Two different schemas claiming one `$id` could be treated as the same when checked in one run, so files were checked against the wrong one. This is now always reported.
- Identical schemas with an empty `$id` at different addresses resolved relative `$ref`s against the first address.
- The same schema at several addresses could still fail with `already exists` when a schema in another draft used the same `$id`.

A schema address that points inside a document, such as `./tool.json#/$defs/service`, now checks against that part. Previously the whole document was used.
