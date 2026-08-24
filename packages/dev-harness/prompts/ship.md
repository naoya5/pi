---
description: Prepare reviewed work as a ready pull request without merging
argument-hint: "<run-id>"
---

Use the `product-harness` skill. Prepare run $ARGUMENTS for shipment.

Recheck signed reviews against the current fingerprint and clean feature branch. Ask the human to run `/harness-publish` for the draft PR. Wait for required CI on that exact head. Ask the human to run `/harness-ready` only after checks pass. Report the PR and remaining human merge decision. Never merge or arm auto-merge.
