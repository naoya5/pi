# Pi Production Development Harness

A Pi-native, sandbox-first loop for new products and ongoing features:

```text
intake -> specified -> planned -> implementing -> verifying -> reviewing -> draft-pr -> pr-ready -> shipped
```

The fork keeps Pi core unchanged. A package extension provides signed lifecycle state and human-gated GitHub capabilities. The existing subagent extension runs five project roles. Gondolin routes model-visible tools into a secret-less VM.

## Prepare

```bash
cd /path/to/this/pi-fork
npm ci --ignore-scripts
chmod +x scripts/devp
ln -sf "$PWD/scripts/devp" ~/.local/bin/devp

devp /path/to/product
# or, from a product repository:
devp
```

`devp` starts the existing `pi` command and adds this checkout's reviewed harness resources. It disables ambient extensions, skills, prompts, themes, context files, and session persistence, then loads only:

- `packages/dev-harness/src/extension.ts`
- `packages/coding-agent/examples/extensions/subagent/index.ts`
- `packages/coding-agent/examples/extensions/gondolin/index.ts`
- this package's skill and prompt directories

There is no host-mode flag. If Gondolin cannot start, the harness stops.

## Start a product

In Pi:

```text
/product Build <objective and users>
```

The agent first discovers the stack and calls `harness init_project` with exact argv gates. A useful TypeScript gate set is:

```json
[
  { "id": "install", "category": "setup", "argv": ["npm", "ci", "--ignore-scripts"], "timeoutSeconds": 300 },
  { "id": "check", "category": "lint", "argv": ["npm", "run", "check"], "timeoutSeconds": 300 },
  { "id": "test", "category": "test", "argv": ["npm", "test"], "timeoutSeconds": 600 },
  { "id": "audit", "category": "security", "argv": ["npm", "audit", "--omit=dev", "--audit-level=high"], "timeoutSeconds": 300 }
]
```

Use the stack's real commands. Do not copy this example when the product is not npm-based.

Human gates:

```text
/harness-approve <run>  # approve spec and policy digest
/harness-claim <run> <issue>
/harness-issues <run>
/harness-publish <run>  # push and open a draft PR
/harness-ready <run>    # verify required CI and mark ready
```

The harness never merges.

## Free-model roles

Project agents are pinned to current OpenCode Zen free model IDs:

Before the first delegated run, authenticate the Pi `opencode` provider with `/login` and select OpenCode Zen. `/harness-doctor` fails when any pinned free model is missing or unauthenticated.


| Role | Model |
|---|---|
| architect, reviewer | `opencode/x-preview-f-free` |
| builder, security | `opencode/deepseek-v4-flash-free` |
| verifier | `opencode/nemotron-3-ultra-free` |

`init_project` copies their reviewed definitions into `.pi/agents`. Free catalog entries can change; check `https://opencode.ai/zen/v1/models` before upgrading. There is no paid or Cursor-model fallback.

## Enforcement

- One signed run per product/feature. No mutable global current-run pointer.
- Strict config/state parsing, acyclic DAGs, same-wave write-scope isolation, task ownership.
- Ed25519-signed append-only journal; host-private identity and per-run rollback anchors.
- Approval bound to the project config digest.
- Proof/reviews bound to a content fingerprint; implementation sessions cannot review themselves.
- GitHub writes require TUI confirmation. Issue and PR text is returned as untrusted data.
- Generated CI uses SHA-pinned actions, `contents: read`, no checkout credentials, minimal environment, argv execution, and lifecycle scripts disabled.
- Resume uses signed state, not private transcripts.
- Learning counts only after a lesson is transferred into a committed rule, test, code, or documentation path.

See `skills/product-harness/references/` for the lifecycle, quality, and security contracts.
