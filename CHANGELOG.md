# Changelog

## Unreleased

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
