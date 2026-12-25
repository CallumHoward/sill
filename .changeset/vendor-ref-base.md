---
"@wcmj/sill": patch
---

`sill vendor` saves linked schemas under the addresses `sill check` asks for. References are resolved against the schema's own `$id` (`id` in draft-04) instead of its download address, so vendoring `https://www.schemastore.org/package.json` now works offline. After updating, run `sill vendor` again; entries it no longer needs can be deleted from `manifest.json`.
