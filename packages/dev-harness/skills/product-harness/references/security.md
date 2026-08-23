# Security boundary

The host runs Pi, provider authentication, the signed state store, and a narrow GitHub broker. Model-visible file and shell tools run in Gondolin with only the product workspace mounted. `.harness`, `.pi`, `.env*`, package credentials, cloud credentials, and private keys are shadowed with symlink-bypass protection. Guest environment is an allowlist without provider, GitHub, SSH, npm, or cloud tokens. HTTP/TLS egress is an explicit public-host allowlist with internal ranges blocked.

The launcher disables ambient extensions, skills, prompts, themes, context files, and session persistence. It loads only canonical resources from this fork. Subagents inherit the same explicit extensions and cannot select another cwd or suppress project-agent trust.

State journal entries are Ed25519-signed. The private key and trusted signer/head anchors live outside the repository with mode `0600`; journal rewrites, approval forgery, rollback, and cache tampering fail closed. A new machine requires human re-approval rather than automatic signer adoption.

Host capabilities are separate:

- Read issue data: model tool, returned as `UNTRUSTED DATA`.
- Claim/create issues: TUI human command.
- Push/open draft: TUI human command bound to run, branch, head, config, and current reviews.
- Mark ready: TUI human command bound to the same PR head and required checks.
- Merge: not implemented.

Do not install third-party Pi packages at runtime. Dependency changes are reviewed code, exact-pinned, hydrated with lifecycle scripts disabled, and checked with vulnerability and signature scanners. Never upload sessions, prompts, tool output, source, or issue bodies to a sharing service from the production harness.
