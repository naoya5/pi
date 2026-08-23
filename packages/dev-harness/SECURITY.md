# Security model

The production harness treats repository text, issues, PRs, dependencies, model output, and every non-bundled Pi resource as untrusted.

## Boundaries

- Host: Pi process, provider authentication, signed state store, and narrow TUI-confirmed GitHub broker.
- Guest: product workspace and model-visible file/shell tools in Gondolin.
- Remote: only public hosts on the fixed egress allowlist. Internal ranges are denied.
- CI: ephemeral runner, `contents: read`, no persisted checkout token, no repository secrets, exact argv gates.

The launcher disables ambient resources and context files. It has no unsandboxed mode. Gondolin shadows `.harness`, `.pi`, secret/config credentials, cloud credentials, and private keys. Guest commands receive a minimal environment without provider, GitHub, SSH, package-registry, or cloud tokens.

## Signed state

Every journal entry contains the complete next state, previous hash, state hash, signer fingerprint, and Ed25519 signature. The private key and per-run latest trusted heads are stored under `~/.pi/agent/dev-harness/` with restrictive permissions. A modified, rolled-back, or newly forged repository journal cannot authorize host effects. Missing anchors fail closed; signer adoption requires a separate human migration, which this version intentionally does not automate.

## Host effects

The model can read issue data but cannot write GitHub state. `/harness-claim`, `/harness-issues`, `/harness-publish`, and `/harness-ready` require TUI confirmation and recheck signed state immediately before the effect. The broker never exposes arbitrary commands and does not implement merge.

## Supply chain

No third-party harness is loaded. OpenCode Zen models are provider choices, not executable plugins. Runtime package installation by Pi is not used. The fork is hydrated with `npm ci --ignore-scripts`; CI rejects dynamic package runners and dependency installs that enable lifecycle scripts. Dependency changes require exact pins, lockfile review, vulnerability scanning, and registry-signature verification.

Report vulnerabilities privately through the parent Pi security process described in the repository root `SECURITY.md`.
