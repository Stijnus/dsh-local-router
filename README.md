# dsh-local-router

Local-first provider routing for DeepSeek Harness. A hardened fork of
[`dsh-local-ai`](https://github.com/PerryLink/dsh-local-ai) (Apache-2.0; see
[NOTICE](NOTICE) for attribution and the list of changes).

**Cloud by default, local by exception.** A request reaches a local model only
when a rule matches; everything else stays on the cloud route. What this fork
adds is control over *what a rule reads* and *what happens when the local
attempt fails*.

```sh
dsh plugin --profile desktop add dsh-local-router
# or: Plugins > Add plugin, then install "Local router"
```

Working on the plugin itself? Mount the directory instead:

```sh
dsh plugin --profile web add ./plugins/dsh-local-router
# or: Plugins > Add plugin, and pick this directory
```

Do not mount this bundle together with `dsh-local-ai`: both register the
`ollama` provider route, and the second registration fails with
`DUPLICATE_ADAPTER`.

## What it does

- Registers the `ollama` `LlmAdapter` route over Ollama's native `/api/chat`
  NDJSON stream.
- Registers one `openai:<name>` route per configured OpenAI-compatible backend
  (LM Studio, vLLM, llama.cpp `--server`) over `/v1/chat/completions` SSE.
- Routes requests by `purpose` (`compaction`, `session-title`) or by scoped
  keywords, first match wins.
- Exposes `ollama_list`, `ollama_show`, `ollama_pull`, `ollama_remove`,
  `ollama_health`, and the `/ollama` status command.
- Reports routing, cloud-fallback, and fail-closed counts in `/ollama`, and
  logs every fallback with the provider/model and reason.
- Serves **Settings → Local router**: the counters, the effective config, and an
  editor for the `route` rules and the fallback policy. Saves go through the
  profile's config editor, so `cordis.patch.yml` keeps its comments and its
  other plugins. The section is absent in profiles without a Web UI.
- Persists the counters in this profile's `plugin-data/dsh-local-router/`, so
  they survive a host restart or a hot reload.

## What changed from upstream

| Defect | Upstream behaviour | Here |
|---|---|---|
| Non-local route target | `route[].provider` accepted any string; a cloud target re-entered `llm/stream` with the same text and recursed without bound | Targets are validated against `ollama` + configured `openai:*`; a cloud target fails the mount with an explanation |
| Keyword scope | Matched the system prompt plus the whole transcript, so one mention pinned every later turn to local, and injected persona text participated | Defaults to the latest user turn; `scope: conversation` or `transcript` opts back in |
| Keyword shape | One `keywords` list | `anyKeywords` / `allKeywords` / `noneKeywords`, plus an `always` + `noneKeywords` blanket-except rule |
| Fallback policy | Always retried on the cloud, silently | Per-rule `onFailure: cloud \| error` (global `fallback` default), and every fallback is logged and counted |
| Cancellation | A cancelled request could fall through to a cloud call | A cancellation is forwarded, never re-issued |
| Re-entry | Guard recognized only this plugin's own provider ids | A marker on the re-routed request plus the provider guard, so cooperating routers cannot ping-pong |
| Dead config | An `always` rule before later rules silently swallowed them | `always` is only valid on the last rule |

## Configuration

All keys are validated at mount; an invalid value fails the profile load.

| Key | Default | Meaning |
|---|---|---|
| `baseURL` | `http://127.0.0.1:11434` | Ollama HTTP API base URL |
| `requestTimeoutMs` | `30000` | Idle timeout per chat stream |
| `compactionTimeoutMs` | `1800000` | Idle timeout for `purpose: compaction` |
| `maxConcurrentRequests` | `2` | Concurrent local generations per provider |
| `queueTimeoutMs` | `30000` | Queue wait before the fallback policy applies |
| `graceMs` | `15000` | Kill grace for the health CLI probe |
| `defaultContextWindow` | `8192` | Context when a model has no exact value |
| `maxTokens` | `4096` | Output cap when a model has no exact value |
| `temperature` | — | Default sampling temperature (0..2) |
| `vision` | `true` | Advertise image input when the model reports it |
| `visionCacheTtlMs` | `30000` | `/api/show` capability cache |
| `fallback` | `cloud` | `cloud` or `error` for every rule without its own `onFailure` |
| `models` | `[]` | Harness-visible name → Ollama model id mapping |
| `backends` | `[]` | OpenAI-compatible backends |
| `route` | `[]` | Routing rules, first match wins |

### A cheap-first routing set

```yaml
route:
  - model: local-small
    purpose: compaction        # high volume, low stakes
  - model: local-small
    purpose: session-title
  - model: local-small
    anyKeywords: ["confidential", "internal only"]
    onFailure: error           # local or fail — never cloud
  - model: local-small
    always: true
    noneKeywords: ["public"]   # offline-first for everything else
```

`/ollama` then shows, for example:

```text
- routing: 12 local request(s), 2 cloud fallback(s), 1 fail-closed error(s)
  last fallback: local provider error TIMEOUT at 2026-12-11T17:04:11.000Z
```

## Settings → Local router

With a Web UI profile the plugin contributes one Settings section:

- **Routing** — routed / cloud-fallback / fail-closed counts, the window they
  cover (`since …`), the local API endpoint, and the last fallback or
  fail-closed reason.
- **Rules** — add, remove, reorder, and edit `model`, `provider`, `purpose`,
  `scope`, `onFailure`, `any`/`all`/`none` keywords, and `always`. Order matters
  because rules are first-match-wins.
- **Fallback** — the global `cloud` / `error` policy for rules that do not set
  their own.

Every save is validated with the same `resolveConfig` that guards the mount: a
cloud route target, an `always` rule that is not last, or a malformed keyword
list is rejected in the form and nothing is written. The section reads
`GET /api/dsh-local-router/state` and writes
`POST /api/dsh-local-router/config`, both owner-only and same-origin.

## Limitations

Everything below is a design boundary of this router, not an unimplemented
feature; each is enforced by the code and pinned by a test or a live scenario.

- **No difficulty classification and no escalation.** The router cannot tell a
  hard request from an easy one, and it cannot route *to* the cloud by rule —
  "cloud where hard" is expressed as cloud-by-default. A draft-local-then-
  escalate design needs a separate listener.
- **Fail-closed only covers failures before the first token.** Once local
  content has started, a later failure is forwarded and cannot be retracted.
- **Queue timeouts obey the rule's policy.** With `onFailure: cloud` a
  saturated local provider becomes a cloud call; that is why `fallback: error`
  exists.
- **The OpenAI-compatible route is text-only**; image content fails with
  `UNSUPPORTED_CONTENT`.
- **The local route carries no reasoning control.** A re-routed request drops
  the session's `reasoningEffort`, because the harness rejects an effort the
  target model does not declare *before* the adapter runs; forwarding it turned
  every local attempt into `UNSUPPORTED_REASONING_EFFORT` and a silent cloud
  fallback (the 0.1.0 defect). Local models are therefore not effort-steered
  through this route — configure the model itself.
- **Compaction quality is the model's.** A small local model can poison session
  memory with a bad summary; test it on real sessions before enabling
  `purpose: compaction`.
- **Installed in the Desktop profile** as a linked bundle at
  `~/.dsh/profiles/desktop` (`dsh-local-router` in `dsh.profile.bundles`); the
  `ollama_*` tools registered live in the running host on install. Routing is
  inert until `route` has at least one rule.
- **Routes cannot be reordered across `always`,** and the settings section
  cannot edit `models`/`backends`; those stay in `cordis.patch.yml`.
- **Peer dependencies resolve from this directory** in a linked development
  install: it loads `@deepseek-ai/*` from this package's own `node_modules`
  (0.2.3-alpha.4) rather than the host's 0.2.2-rc.5 copies. Registration and
  tools work; a harness error class thrown from here can be seen as `UNKNOWN` by
  the host's normalization, because `instanceof` compares per loaded copy. An
  **npm install does not have this split** — the profile supplies the host's
  copies — and the development tree cannot be aligned to 0.2.2-rc.5 today:
  `dsh-session-data`, `dsh-session-data-persisted`, `dsh-session-store`,
  `dsh-tool-registry-native` and `dsh-invariants` publish no 0.2.2-rc.5 release.
  Do not delete `node_modules` while the bundle is linked.

## Verified

Against the real local server (`ollama 0.40.21`, `qwen2.5:3b`, 32 768 ctx) using
the **shipped** `lib/index.js` and the route config read from the profile
patch:

| Request | Result |
|---|---|
| `purpose: compaction` | routed to `qwen2.5:3b`, answered `LOCAL_OK` |
| no purpose | stayed on the fake cloud adapter (`CLOUD`) — no re-route |
| `anyKeywords` / `allKeywords` | routed locally; `noneKeywords` excluded |
| `always` + `noneKeywords` | routed the included text, cloud for the excluded |
| `scope: user` vs `conversation` | earlier turn ignored, then matched |
| `onFailure: error` vs `cloud`, dead local port | threw `HTTP_502` with no cloud call, then fell back |
| cancelled request | forwarded, no cloud call |
| `openai:<name>` backend over SSE | answered `OPENAI_OK` |

`node scripts/verify-live-routing.mjs` runs all thirteen scenarios against a
running Ollama and exits non-zero when any expectation fails.

## Development

```sh
pnpm install
pnpm run typecheck   # src + test against pinned harness types
pnpm test            # 186 tests, including a real Loader composition mount
pnpm run build       # lib/index.js + lib/types
```

`src/adapter.ts`, `src/limits.ts`, `src/serialize.ts`, `src/translate.ts`,
`src/openai*.ts`, `src/ollama.ts`, `src/health.ts`, and `src/sanitize.ts` are
upstream code, retained unchanged. The fork replaces `src/config.ts`,
`src/route.ts`, and the routing wiring in `src/index.ts`.

## License

Apache-2.0. This is a modified version of `dsh-local-ai`; see [NOTICE](NOTICE).
