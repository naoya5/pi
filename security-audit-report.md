# Security Audit Report

Date: 2026-08-24  
Target: `naoya5/pi`, branch `feat/production-dev-harness`, upstream base `460191cfcf27`  
Scope: the production harness and its Pi/Gondolin/subagent integration; upstream attack surfaces that can bypass the harness boundary

## Conclusion

The production harness has no open Critical or High finding in the exercised configuration. It is suitable for preparing PRs, not for automatic merge. Host fallback and automatic merge do not exist.

The fork still contains upstream workflows and server/share features that the production launcher does not load. They are documented under residual risks. The new fork has no repository secrets or GitHub environments, so the legacy `issue-analysis` workflow cannot currently obtain its required credentials.

| Severity | Open in production harness | Fixed during audit | Residual upstream/operational |
|---|---:|---:|---:|
| Critical | 0 | 6 | 1 inactive-by-configuration |
| High | 0 | 3 | 2 outside launcher path |
| Medium | 0 | 2 | 1 |
| Low | 0 | 1 | 1 low-confidence release-cache warning |

## Fixed findings

### HARNESS-HOST-001 - Ambient host code loading - Critical - CONFIRMED

Failure scenario: a previously installed global/project extension executes on the host before sandboxed tools and reads provider, GitHub, or SSH credentials.

Fix: `scripts/pi-harness.mjs` disables ambient extensions, skills, prompts, themes, context files, and sessions. It starts the existing `pi` binary but loads only canonical harness resources from this checkout. Caller-provided resource/system-prompt flags are rejected, and missing `pi` fails before launch.

Verification: real TUI startup listed only `product-harness`, six package prompts, and the three explicit extensions.

### HARNESS-SBX-002 - Guest secret and egress exposure - Critical - CONFIRMED

Failure scenario: model-controlled guest shell reads host `.env` or inherited API tokens and sends them to an arbitrary or internal host.

Fix: Gondolin now wraps the workspace in `ShadowProvider` with symlink-bypass protection, hides signed state/instructions/cloud credentials/secret files, constructs guest environment from a small allowlist, explicitly allowlists public HTTP hosts, and blocks internal ranges. Missing `qemu-img` prevents launch; VM startup failure shuts Pi down instead of falling back to host tools.

Dynamic regexes in the VFS grep path now use a restricted grammar that rejects groups, alternation, repetition, braces, backreferences, empty patterns, and patterns over 256 characters.

Verification: real TUI `!env` exposed only guest defaults and no host/provider/GitHub token; `!cat .env` returned `ENOENT`; `curl https://example.com` returned the policy `403`; Semgrep reported 0 findings after the regex fix.

### HARNESS-SUBAGENT-003 - Child sandbox escape - Critical - CONFIRMED

Failure scenario: a prompt supplies another cwd or disables project-agent confirmation, causing a child Pi to run host tools over arbitrary files.

Fix: subagent schemas no longer accept cwd or a confirmation bypass. Every child is fixed to the parent product root, disables ambient resources, and inherits the three explicit extensions exactly once. Untrusted project agents are denied outside TUI and require confirmation in TUI. Package agent definitions are copied only during signed project initialization.

Verification: focused tests cover argument deduplication and malformed flags; root typecheck and the full isolated test suite pass.

### HARNESS-STATE-004 - Forged approvals and rollback - High - CONFIRMED

Failure scenario: repository state and a plain hash chain are rewritten to claim human approval and independent PASS verdicts.

Fix: journal entries contain the complete next state and are Ed25519-signed. Private identity and per-run latest trusted heads live outside the repository with restrictive modes. State JSON is a recoverable cache. Config approval is bound to its digest, proof/reviews to workspace content, and implementation sessions cannot review themselves. Missing anchors fail closed.

Verification: tests cover journal mutation, rollback, invalid-cache recovery, two independently anchored runs, stale evidence, self-review, dependency ownership, path scopes, and symlink-safe fingerprints.

### PI-SUPPLY-006 - Lifecycle and vulnerable dependency execution - Critical - CONFIRMED

Failure scenario: an extension/dependency install executes an unreviewed lifecycle script with the host environment, or vulnerable HTTP parsing is reachable in Gondolin.

Fix: harness CI uses argv arrays with `shell:false`, minimal environment, and rejects dynamic package runners, rebuilds, lifecycle hooks, and installs without `--ignore-scripts`. Runtime package installation is not used. Gondolin's locked `undici` moved from 6.26.0 to 6.28.0 after reading both security release notes. The sandbox example's `shell-quote` moved from 1.8.3 to 1.10.0.

Verification: OSV Scanner 2.5.1 scanned 7 lockfiles and 408 root packages with 0 remaining vulnerabilities. npm audit found 0 vulnerabilities; 144 production packages had verified registry signatures and 21 attestations.

### HARNESS-GITHUB-CI-008 - Unbound remote effects and CI credentials - High - CONFIRMED

Failure scenario: a model pushes or changes PR state without fresh human authorization, or a workflow exposes a persisted checkout token.

Fix: model tools cannot write GitHub state. Claim/create/push/draft/ready are separate TUI-only commands and recheck signed run/config/fingerprint/head/check state before execution. Merge is absent. Generated CI is commit-pinned, `contents: read`, and `persist-credentials:false`. Existing CI, audit, contributor approval, and issue-analysis checkouts were hardened; workflow permissions moved to job scope. Release smoke expressions no longer interpolate step output directly into shell.

Verification: actionlint passes. Zizmor no longer reports credential persistence, broad CI permissions, template injection, or broad issue-analysis workflow permissions.

## Residual risks

### Legacy issue-analysis workflow - Critical if credentials are configured - currently inactive

`.github/workflows/issue-analysis.yml` still feeds untrusted issue text to a credential-bearing Pi process and can share sessions. In this fork, `gh secret list` and the environments API both returned none, so authorization fails before analysis. Do not add its documented secrets. The production harness replaces it with local `get_issue` data envelopes and TUI-confirmed issue writes.

### Pi same-user server/RPC - High - outside launcher path

The upstream Unix server authenticates by socket permissions and can list/attach/steer sessions for the same OS user. The production launcher starts no server, disables session persistence, and does not mount host runtime sockets into Gondolin. Do not combine the production harness with `pi-server` until per-session capability authentication exists.

### Upstream session sharing - Medium - outside launcher path

Normal Pi sessions can contain prompts, tool arguments/results, cwd, source, and secrets. `/share` can upload them. The production launcher uses `--no-session`, disables ambient share extensions, and treats signed run state as the resume source. Do not enable session sharing in this profile.

### Existing release/workflow scanner heuristics - Low confidence

Zizmor's final offline pass reports one exact-pinned `npm@11.16.0` bootstrap outside the lockfile plus the `pull_request_target` trigger in `pr-gate.yml` and `workflow_run` trigger in `publish-model-catalog.yml`. Bun and automatic npm caches were disabled in artifact-producing jobs. The npm bootstrap disables lifecycle scripts and runs only on trusted release refs. Manual review confirmed that PR Gate does not checkout or execute PR code, and model publishing accepts only successful `main` CI or explicit trusted invocations with pinned checkout refs. Reassess if release triggers, npm trusted-publishing requirements, or artifact provenance change.

## Automated evidence

- `npm run check`: formatter, lint with warnings-as-errors, pinned dependency checks, TypeScript, shrinkwrap/install-lock consistency, browser smoke - PASS.
- `./test.sh`: isolated environment, no API keys - PASS across all workspaces.
- Harness tests: 15 PASS; Gondolin policy tests: 4 PASS; subagent isolation tests: 2 PASS.
- Footer watcher integration test: event-driven refresh synchronization passed 10/10 focused runs and the subsequent full workspace suite; the nested Gondolin node:test file no longer enters Vitest discovery.
- Real TUI and model-driven E2E: fork source launched in Gondolin; Luna initialized a product and signed run, human TUI approval worked, CLI lint/test/audit gates passed, lifecycle reached independent review, and self-review was rejected. Three isolated evaluators recorded test/security PASS and quality FAIL for a real plan-artifact inconsistency. After remediation, a second signed run had `set_plan` materialize every dependency, scope, and criterion in the canonical artifact and reached `reviewing` with current proof.
- Semgrep Community rules: 247 rules over 30 changed integration files - 0 findings after remediation.
- OSV Scanner: 7 lockfiles - 0 findings after remediation.
- gitleaks 8.30.1: 11 pre-existing fixture/identifier findings in history, 0 in changed harness files; values redacted.
- npm audit/signatures: 0 vulnerabilities; 144 verified signatures, 21 attestations.
- actionlint: PASS.
- zizmor 1.29.0: remaining findings are listed above; no open production-harness finding.

## Coverage

- Tracked repository: 1,400 files.
- Changed deliverable: 18 status entries at audit time, all manually reviewed or exercised by focused tests/checks.
- Harness entry/sink inventory: launcher, resource loading, project init, signed store, DAG/task mutation, proof/review recording, subagent child spawn, Gondolin filesystem/environment/network, issue read, issue writes, push/draft, PR-ready, CI action - 13/13 inspected.
- Security categories: injection, auth/session, authorization, secrets, SSRF/egress, deserialization/dangerous functions, crypto, path/symlink, dependencies/supply chain, logging/privacy, DoS, CI/CD, AI prompt injection - 13/13 inspected. Browser-only XSS/CSRF and native memory safety are not applicable to this local CLI package.

Automated scans increase recall; they do not prove absence of all vulnerabilities. The operational guarantees above apply only when launched through `scripts/pi-harness.mjs` without adding ambient resources or legacy secret-bearing workflows.
