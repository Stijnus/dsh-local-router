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
- `src/stats.ts` — **fork-owned**. Routing counters persisted in the profile's
  `plugin-data/dsh-local-router/stats.json`; a filesystem failure degrades to
  in-memory counters and never breaks a request.
- `src/web.ts` — **fork-owned**. The owner-only routes: the settings section's
  `GET /api/dsh-local-router/state` and `POST /api/dsh-local-router/config`, plus
  the Plugins page's `GET /api/dsh-local-router/version` (`?refresh=1` bypasses
  the 5-minute cache).
- `src/runtimes.ts` — **fork-owned**. Bounded, best-effort probe of Ollama,
  LM Studio, llama.cpp, and vLLM (plus custom configured backends) for the
  setup panel: installed software, listening server, models, install links and
  commands. A failed probe is a status, never a failed settings read.
- `src/version-check.ts` — **fork-owned**, generic and dependency-free. Semantic
  version comparison and the npm `latest` probe with registry fallback
  (`registry.npmjs.org`, then `registry.npmmirror.com`). Bundled into
  `lib/index.js`; never patch `lib/` by hand.
- `client.js` — **fork-owned**. Browser half: one `settings.section` entry, the
  same editor as `plugins.bundle.config` (My Plugins → Settings), and the
  `plugins.bundle.settings` version card portaled into the right-hand
  `[data-package-info]` rail. Plain JS in the module-loader wrapper (no Client
  package is loaded as a module).
- `src/adapter.ts`, `openai-adapter.ts`, `limits.ts`, `ollama.ts`, `health.ts`,
  `serialize.ts`, `translate.ts`, `openai*.ts`, `sanitize.ts` — **upstream,
  unchanged**. Do not edit them for routing work; routing belongs in the three
  fork-owned files. Local deviations, each pinning a live defect:
  - `ollama.ts`: `deleteVoid` replaces upstream `deleteJson` (Ollama's
    `/api/delete` answers 2xx with an empty body); a 400 whose body reports a
    context-size overflow is classified `CONTEXT_WINDOW_EXCEEDED`, the code the
    harness's compaction engine recovers from; `contextFactsOf` reads the tag's
    pinned `num_ctx` and the architecture maximum from one `/api/show`.
  - `adapter.ts`: installed models with no `models` mapping are advertised
    (`autoDiscover`); a model's real window resolves mapping → tag `num_ctx` →
    `min(architecture, autoContextWindow)` → `defaultContextWindow`; the real
    window is cached and re-sent as `options.num_ctx`, while `resolveModel`
    advertises `real + compactionHeadroom` and `defaultMaxTokens` is clamped to
    the real window.
  - `serialize.ts`: emits `options.num_ctx` (when known) and `truncate: false`
    by default, so an over-long prompt fails instead of silently losing the
    system prompt and oldest turns.
- `test/route.spec.ts`, `test/config.spec.ts`, `test/context.spec.ts` —
  fork-owned; keep the cases that pin the fixed defects.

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
- **An overflow is not a cloud fallback.** `CONTEXT_WINDOW_EXCEEDED` is
  rethrown from every routing path (like `IMAGE_OFFLOAD_REQUIRED`) so the
  harness's compaction engine compacts and retries; answering it from the cloud
  would both skip compaction and leak a locally routed request.
- **Never send a window the server will not allocate.** `options.num_ctx` is
  always the real window; `resolveModel` advertises `real + compactionHeadroom`
  because compaction-basic's cloud-sized default reserve otherwise leaves a
  local model no pressure budget. The allowance must match the preset's
  `headroomTokens`; too large compacts too late.
- **A summary must fit its model.** A `purpose: compaction` route is skipped
  (the call stays on the session's route) when the estimated prompt plus a
  summary reserve exceeds the target's real window. Never let a purpose rule
  summarize a larger history than its model can hold.
- **Use the host-admitted Peer.** On DSH 0.3 a web route is authenticated
  before its handler and the handler receives the Peer; call
  `connection.admit()` only when no Peer was passed (0.2). A second admission
  throws `cannot get property "connection.authentication" without inject`,
  which the web server reports as a bodyless 400 (the 0.1.2 settings defect).
- **Capability probes stay out of the generation slot.** `request()` reads the
  cached window; it must not call `/api/show` while holding a gate slot, or a
  saturated provider deadlocks behind its own probe.
- **`IMAGE_OFFLOAD_REQUIRED` is always rethrown**, never answered from the
  cloud.
- **Mark every re-route.** `rerouteOptions` stamps `ROUTED_MARKER`; the decision
  function skips marked requests even without a provider guard.
- **`always` is last.** Rules are first-match-wins.
- **Settings writes go through `configEditor`.** Never read, filter, or rewrite
  the profile's `cordis.patch.yml` from plugin code; a rejected save must be
  reported to the user, not swallowed.
- **The settings section is optional.** `webServer` and `connection` arrive via
  `ctx.inject`, so a headless or ACP profile keeps the provider and the tools
  and simply has no browser surface.

## Checks

```sh
pnpm run check   # typecheck src+test, then 253 tests
pnpm run build   # lib/index.js + lib/types
```

The composition spec builds the package and mounts it through a real Loader;
keep it green — it is the only test that exercises the shipped artifact.
`node scripts/verify-live-routing.mjs` exercises the shipped `lib/index.js`
against a real Ollama (thirteen scenarios: purposes, keyword scopes, both
fallback policies, cancellation, and the OpenAI-compatible route).
`node scripts/verify-live-context.mjs` exercises the zero-config path against
the shipped artifact and a real Ollama (ten scenarios): discovery with no
`models` mapping, the real window (tag-pinned `num_ctx` / architecture cap), the
compaction allowance on top, the matching `num_ctx` on the wire,
`truncate: false`, and the overflow 400 classified as
`CONTEXT_WINDOW_EXCEEDED`.

## Install

Published to npm as `dsh-local-router`; releases are tag-driven
(`.github/workflows/release.yml`, see RELEASING.md). For development, mount the
directory: `Plugins > Add plugin` with this directory, or
`dsh plugin --profile web add ./plugins/dsh-local-router`. Never install it
alongside `dsh-local-ai` (duplicate `ollama` adapter).
