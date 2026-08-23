# Signed lifecycle

| Phase | Entry proof | Exit proof |
|---|---|---|
| `intake` | Objective and observable acceptance | Specification artifact hash |
| `specified` | Spec exists, approval pending | TUI human approval bound to config digest |
| `planned` | Approved spec and valid DAG | Implementation starts without config drift |
| `implementing` | Claimed task ownership and satisfied dependencies | Every unit complete; all changed paths covered by plan scopes |
| `verifying` | Workspace content fingerprint | Real-surface proof exists |
| `reviewing` | Current proof | Independent quality, test, and security PASS verdicts |
| `draft-pr` | Human-confirmed push and draft PR on reviewed SHA | Required CI checks pass on the same SHA |
| `pr-ready` | Human-confirmed ready action | Human merge evidence only |
| `shipped` | Merge SHA | Structural lesson or an evidenced no-change decision |

The signed JSONL journal is authoritative; `state.json` is a recoverable cache. Each run has a separate lock. Returning to implementation invalidates downstream proof instead of carrying stale PASS state forward.

A plan unit has `id`, `title`, `dependsOn`, `writeScopes`, and `acceptance`. Unknown dependencies, cycles, empty acceptance, and same-wave path overlap are invalid. One session owns a claimed task. Its session cannot record an independent review.
