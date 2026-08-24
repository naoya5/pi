# Quality design

Gate commands are argv arrays, never shell strings. CI executes them in order with `shell:false`, minimal environment, timeout, read-only GitHub permissions, and no checkout credentials. Dynamic package runners are rejected. Package installation must disable lifecycle scripts.

A product gate set normally contains:

1. Deterministic dependency hydration.
2. Formatter or lint check with warnings treated as failures.
3. Static types or compilation.
4. Unit tests for local invariants.
5. Integration tests across real boundaries.
6. E2E exercise through the product surface.
7. Dependency vulnerability and registry-integrity checks.
8. Secret, SAST, IaC/container, and GitHub Actions checks where applicable.
9. A measured performance budget for latency, memory, bundle size, or throughput when the change can regress it.

Tests defend observable behavior, boundaries, invariants, transitions, precedence, and real errors. Avoid source-text tests, plumbing mocks, or coverage targets without a risk model. UI proof uses a real browser; CLI/TUI proof drives the real process. A passing compile is never E2E proof.

Every proof and review is bound to the workspace content fingerprint. Any file change invalidates it. The final PR head and configured required checks must describe the same reviewed SHA.
