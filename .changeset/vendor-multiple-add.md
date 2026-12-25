---
"@wcmj/sill": patch
---

`sill vendor` accepts several `--add` flags. Previously it kept only the last one and exited 0. If any value is not an `http(s)` URL, nothing is written.
