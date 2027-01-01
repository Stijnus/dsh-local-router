# Changelog

## Unreleased

## 0.1.6 — 2027-01-02

### Added

- **Local runtime setup guidance.** Settings → Local router now probes every
  known local runtime on load and reports what is installed, what is running,
  and which models each server offers: Ollama (native API), plus LM Studio,
  llama.cpp, and vLLM on their OpenAI-compatible endpoints, and any custom
  configured backend. Missing runtimes get a download/install link; installed
  but stopped servers get a start command; Ollama with no downloaded models
  shows copyable `ollama pull` starter commands and the model library link.
  The panel has a **Rescan** action and a status alert when no local model is
  ready yet.
- **Connect a detected server as a backend.** A running LM Studio, llama.cpp,
  or vLLM server that is not configured yet gets a **Use as backend** button.
  It registers an `openai:<name>` backend through the profile config editor
  (`POST /api/dsh-local-router/config` with `addBackend`), preserving every
  other backend and its API key; duplicate names/URLs and invalid URLs are
  rejected before anything is written. The `/ollama` command also prints
  install and model-library links when Ollama is missing or has no models.

## 0.1.5 — 2027-01-01

### Added

- **My Plugins page.** The existing settings editor is now also the bundle
  page's **Settings** tab (`plugins.bundle.config`, keyed by
  `dsh-local-router`), and the right-hand version rail shows a **Latest
  release** card below the native version facts (`plugins.bundle.settings`).
  The card compares the running version with the latest npm release through
  the owner-only `GET /api/dsh-local-router/version` route (`?refresh=1`
  bypasses a five-minute cache), showing Up to date, Update available (with a
  release link), Ahead of npm, Not published on npm, or unreachable, plus the
  last checked time and the latest version. A linked copy is never replaced;
  the update note points at its git checkout. No version card is duplicated
  in the main column.

## 0.1.4 — 2026-12-29

### Changed

- Support DeepSeek Harness 0.4.0-rc.1: `engines.dsh` now accepts
  `>=0.4.0-rc.1 <0.5.0-0`, and `VERSION` reports `0.1.4`.
- Verified the Host plugin on 0.4.0-rc.1; typecheck and all 218 tests pass.

## 0.1.3 — 2026-12-13

### Fixed

- Settings → Local router showed "Routing settings are unavailable in this
  profile" on DSH 0.3.0-rc.1. The route handler called `connection.admit()`
  although the 0.3 web server had already authenticated the route; that second
  call resolves `connection.authentication` through the caller's scope, throws
  without an `inject` declaration, and the web server answers the failure with
  a bodyless 400. The handler now uses the Peer the 0.3 web server passes and
  falls back to `admit()` on 0.2, and a handler failure is answered as a JSON
  500 instead of the bare 400.

## 0.1.2 — 2026-12-13

### Added

- **Zero-config local models.** The adapter now advertises every installed
  Ollama model that no `models` entry claims (`autoDiscover`, default on), and
  resolves each model's real window from `/api/show`: an explicit mapping wins,
  then a tag-pinned `num_ctx`, then the architecture maximum capped at
  `autoContextWindow` (default 65536), then `defaultContextWindow`. A freshly
  installed plugin therefore offers the whole local library in the model picker
  with correct context accounting; no per-model mapping is required.
- **`num_ctx` on the wire.** Each request pins `options.num_ctx` to the window
  the harness was told about, so Ollama allocates the same size the harness's
  compaction math assumes. Previously the harness could believe 65536 while the
  server served 32768 (or vice versa).
- **Compaction allowance.** `compaction-basic` reserves 65536 headroom tokens
  by default and the agent preset builds its own row, so a local window at or
  below that had no pressure budget: proactive compaction never ran, a model
  switch failed with `MODEL_SWITCH_COMPACTION_FAILED`, and the session
  overflowed at the window. The adapter now advertises
  `real window + compactionHeadroom` (default 65536) while `num_ctx` keeps the
  real window, so compaction fires just below the real limit. Set the knob to
  the preset's `headroomTokens`, or `0` for exact reporting.
- **Capacity-aware compaction routing.** A `purpose: compaction` rule used to
  send the replayed history to the named model even when it could not fit (a
  32k local model summarizing a large cloud session), which overflowed and lost
  the compaction. The router now estimates the prompt and keeps the summary on
  the session's own route when it cannot fit the target's real window.
- **Context-overflow recovery.** The adapter sends `truncate: false` by default
  and maps Ollama's "request exceeds the available context size" 400 to
  `CONTEXT_WINDOW_EXCEEDED`; the routing layer forwards that failure instead of
  falling back to the cloud, so the harness's compaction engine compacts and
  retries locally. Ollama's silent drop-the-oldest-messages behaviour (which
  quietly loses the system prompt and the first turns) is opt-in through
  `truncate: true`.
- The default `requestTimeoutMs` is now 300 s. The 30 s default killed the
  first turn of any model whose cold load and prefill exceed it; the idle
  watchdog already resets on every generated chunk.
- `OllamaAdapter` is re-exported from the package entry point for hosts and
  tests that need the concrete route.
- The settings section's model field suggests the ids installed in Ollama as
  well as the configured aliases, and an aliased model shows the id it resolves
  to (`local-small → qwen2.5:3b`). Discovery reads `/api/tags` with a 2 s
  deadline; a failed read keeps the alias list, so a down server degrades the
  suggestion set without failing the panel.

### Fixed

- `ollama_remove` reported a failure for a removal that had already succeeded:
  Ollama answers `/api/delete` with a 2xx and an empty body, and the client
  decoded it as JSON, throwing `Unexpected end of JSON input`. The DELETE path
  (`deleteVoid`) now treats any 2xx as success and still fails loud on non-2xx.
- The settings section's primary button rendered its label invisibly: the
  stylesheet used tokens the theme does not define (`--dsw-alias-label-on-brand`,
  `--dsw-alias-fill-l3`). The button now uses the theme's inverted label on the
  brand fill, and inputs/selects use the host's input surface
  (`--dsw-alias-bg-layer-1`).

### Notes

- A purpose can use its own local model. The Desktop profile adds a
  `local-title` mapping (`gpt-oss:20b`) for `purpose: session-title` and keeps
  `local-small` (`qwen2.5:3b`) for `purpose: compaction`. The title mapping
  needs `think: false`: with thinking on, gpt-oss:20b spends the title
  provider's 64-token output budget on reasoning and returns empty content,
  which the provider discards in favour of its stub title. The profile also
  raises that provider's `timeoutMs` from 60 s to 120 s, because a cold 20B
  load measured about 50 s here. This is profile configuration, not a plugin
  default; a rule should name the alias, not the Ollama id, so it inherits the
  mapping's `contextWindow`, `maxTokens`, and `think`.
- A mapping is now an override, not a requirement: use one for a short alias or
  to pin a window/`maxTokens`/temperature, not to make a model selectable.
- The harness's `compaction-basic` default reserves 65536 headroom tokens. A
  local window at or below that leaves no pressure budget, so *proactive*
  compaction cannot run for a local model of that size
  (`MODEL_SWITCH_COMPACTION_FAILED` on a switch, a warning on a step). The
  default agent preset builds its own `compaction-basic` row, so a profile-level
  `- id: compaction-basic` override does not reach it. Overflow recovery does
  reach it: the first request that does not fit compacts and retries. Profiles
  that want smooth proactive compaction must configure compaction inside the
  preset (or use a local window comfortably above 65536 + the output reserve).
- `autoContextWindow` caps an auto-discovered window but never overrides a tag's
  pinned `num_ctx`: a custom `PARAMETER num_ctx` tag is the operator's explicit
  choice.

## 0.1.1 — 2026-12-11

### Fixed

- A re-routed request kept the session's `reasoningEffort`. The harness rejects
  that for a model that does not advertise the capability, *before* the adapter
  runs, so every local attempt failed with `UNSUPPORTED_REASONING_EFFORT` and
  fell back: the live Desktop profile recorded 5 of 5 routed requests falling
  back. The field is now dropped on the local route, and a live scenario pins it.

## 0.1.0 — 2026-12-11

First public release. The registry staged the first upload and the CLI could
not list or approve that stage; approving the pending release in the browser
published it as `0.1.0`.

Hardened fork of `dsh-local-ai` 0.2.35 (Apache-2.0; see NOTICE). The provider
adapters, admission control, wire serialization, and sanitization are upstream
code, retained unchanged. Routing and configuration are rewritten.

### Fixed

- A `route[].provider` naming a provider this plugin does not own is rejected at
  mount. Upstream accepted any string, and such a rule re-entered the
  `llm/stream` waterfall with the same text and recursed without bound.
- Keyword matching is scoped. The default `scope: user` reads the latest user
  turn, so an earlier mention no longer pins every later turn to the local
  model, and injected system-prompt or persona text no longer participates.
  `scope: conversation` and `scope: transcript` (upstream behaviour) opt in.
- Keywords split into `anyKeywords`, `allKeywords`, and `noneKeywords`; the
  deprecated `keywords` list is merged into `anyKeywords`.
- Fallback is a policy, not a constant. Per-rule `onFailure` and the global
  `fallback` choose between `cloud` (upstream behaviour) and `error`, which
  fails closed instead of silently sending a confidential request to a remote
  provider. Every fallback and fail-closed error is logged and counted.
- A cancelled request is forwarded instead of being re-issued on the cloud.
- Re-entry is guarded by a marker on the re-routed request in addition to the
  provider-id guard, so a cooperating router cannot ping-pong a request.
- An `always` rule that is not last now fails the mount; it would have made
  every later rule unreachable.

### Added

- `/ollama` reports routed, cloud-fallback, and fail-closed counts plus the last
  fallback reason.
- `RouteEvent` observer seam on `routeLocal`, and an exported `RouteStats` type.
- **Settings → Local router**: the counters, the effective config, and an editor
  for the `route` rules and the global fallback policy. Saves are validated with
  `resolveConfig` and written through the profile config editor, so the user's
  `cordis.patch.yml` keeps its comments and its other plugins.
- Routing counters persist in the profile's
  `plugin-data/dsh-local-router/stats.json`, so a restart no longer resets them.
- `scripts/verify-live-routing.mjs` covers thirteen live scenarios against a real
  Ollama: purpose routing, `any`/`all`/`none` keywords, `always`, both scopes,
  both fallback policies, cancellation, and the OpenAI-compatible route.

### Changed

- Package renamed to `dsh-local-router`; plugin `name` is `local-router`. Do not
  mount it alongside `dsh-local-ai` (duplicate `ollama` adapter).
