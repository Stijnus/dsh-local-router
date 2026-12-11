# AGENTS.md — dsh-local-router

Hardened fork of `dsh-local-ai` (Apache-2.0; see NOTICE). Host-only DSH bundle:
local-model provider routing. This file records the fork's decisions so a future
change does not reintroduce the upstream defects.

## Layout

- `src/index.ts` — function plugin (`name`/`inject`/`Config`/`apply`, no default
  export). Registers adapters, the `llm/stream` waterfall listener, five tools,
  the `/ollama` command, and the routing counters.
- `src/config.ts` — **fork-owned**. Schema + `resolveConfig`. Validates route
  targets against the plugin's own providers, keyword scopes, fallback policy,
  and `always` position.
- `src/route.ts` — **fork-owned**. Scoped keyword matching, re-entry marker,
  fallback policy, routing events.
- `src/adapter.ts`, `openai-adapter.ts`, `limits.ts`, `ollama.ts`, `health.ts`,
  `serialize.ts`, `translate.ts`, `openai*.ts`, `sanitize.ts` — **upstream,
  unchanged**. Do not edit them for routing work; routing belongs in the three
  fork-owned files.
- `test/route.spec.ts`, `test/config.spec.ts` — fork-owned; keep the cases that
  pin the fixed defects.

## Hard rules

- **Cloud is never a route target.** A rule whose `provider` is not `ollama` or
  a configured `openai:<name>` must fail the mount. Upstream accepted any
  string, and such a rule re-entered `llm/stream` with the same text and
  recursed without bound.
- **Never match on the whole transcript by default.** `scope` defaults to
  `user`. A rule that reads the transcript must say so.
- **Fallback is explicit.** `onFailure` (or the global `fallback`) decides
  between `cloud` and `error`. Never add an unlogged fallback path; every
  fallback and fail-closed error emits a `RouteEvent` and is counted.
- **A cancellation is not a failure.** Forward the terminal `aborted` chunk;
  never start a cloud call for a request the caller cancelled.
- **`IMAGE_OFFLOAD_REQUIRED` is always rethrown**, never answered from the
  cloud.
- **Mark every re-route.** `rerouteOptions` stamps `ROUTED_MARKER`; the decision
  function skips marked requests even without a provider guard.
- **`always` is last.** Rules are first-match-wins.

## Checks

```sh
pnpm run check   # typecheck src+test, then 159 tests
pnpm run build   # lib/index.js + lib/types
```

The composition spec builds the package and mounts it through a real Loader;
keep it green — it is the only test that exercises the shipped artifact.

## Install

Published to npm as `dsh-local-router`; releases are tag-driven
(`.github/workflows/release.yml`, see RELEASING.md). For development, mount the
directory: `Plugins > Add plugin` with this directory, or
`dsh plugin --profile web add ./plugins/dsh-local-router`. Never install it
alongside `dsh-local-ai` (duplicate `ollama` adapter).
