---
description: Run separated real-surface verification for a harness run
argument-hint: "<run-id>"
---

Use the `product-harness` skill. Verify run $ARGUMENTS.

Load signed state, confirm the workspace fingerprint, then dispatch project-scoped `verifier`, `reviewer`, and `security` agents in parallel. They use OpenCode Zen free models and must not have authored the implementation. Require observed evidence, record FAIL precisely, and return to implementation on any blocker. CI green alone is not a PASS.
