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
- **Discovers the local library**: every installed Ollama model that no
  `models` entry claims is advertised in the model picker with the context
  window the server will actually allocate (see
  [Zero-config local models](#zero-config-local-models)).
- Registers one `openai:<name>` route per configured OpenAI-compatible backend
  (LM Studio, vLLM, llama.cpp `--server`) over `/v1/chat/completions` SSE.
- Routes requests by `purpose` (`compaction`, `session-title`) or by scoped
  keywords, first match wins.
- Exposes `ollama_list`, `ollama_show`, `ollama_pull`, `ollama_remove`,
  `ollama_health`, and the `/ollama` status command.
- **Finds and guides local runtimes.** Settings → Local router checks Ollama,
  LM Studio, llama.cpp, and vLLM on load and shows whether each is installed,
  running, and what models it offers. Missing runtimes get install links;
  stopped servers get start commands; a fresh Ollama gets starter model
  commands; and a detected OpenAI-compatible server can be added as a backend
  with one click (see [Local runtimes](#local-runtimes-and-install-guidance)).
- Reports routing, cloud-fallback, and fail-closed counts in `/ollama`, and
  logs every fallback with the provider/model and reason.
- Serves **Settings → Local router**: the counters, the effective config, and an
  editor for the `route` rules and the fallback policy. Saves go through the
  profile's config editor, so `cordis.patch.yml` keeps its comments and its
  other plugins. The same editor is the **My Plugins → Local router → Settings**
  tab, and the plugin page's right-hand version rail shows a **Latest release**
  card backed by npm. Both surfaces are absent in profiles without a Web UI.
- Persists the counters in this profile's `plugin-data/dsh-local-router/`, so
  they survive a host restart or a hot reload.

## Zero-config local models

Install the bundle, keep Ollama running, and the whole local library is
selectable in the model picker with no `models` mapping and no per-model
tuning:

- **Discovery** — every `/api/tags` entry no alias claims is advertised
  (`autoDiscover`, default on). A `models` entry is now an *override*: an alias,
  or an explicit `contextWindow` / `maxTokens` / temperature.
- **Real windows** — `/api/show` supplies the tag's pinned `num_ctx` and the
  architecture maximum. The advertised window is, in order: the explicit
  mapping, the tag's pinned `num_ctx`, the architecture maximum capped at
  `autoContextWindow` (default 65536), then `defaultContextWindow`.
- **Matching allocation** — the same number is sent as `options.num_ctx`, so
  Ollama allocates exactly the real window. Selecting
  `qwen4-35b-a3b-cloudroom:4bit` (1M card, tag pinned to 32k) allocates 32k,
  not 8192 or 1M.
- **Compaction allowance** — `compaction-basic` reserves 65536 headroom tokens
  by default, so a local window at or below that would never build a pressure
  budget. The adapter advertises `real window + compactionHeadroom` (default
  65536) while `num_ctx` keeps the real window, so proactive compaction fires
  just below the real limit. Set `compactionHeadroom` to your preset's
  `headroomTokens`, or `0` to report the exact window.
- **A summary never overflows its own model.** A `purpose: compaction` rule
  names a model to summarize history with; if the replayed history plus a
  summary reserve cannot fit that model's real window (typically a 3B model
  summarizing a large cloud session), the call stays on the session's own
  route instead of failing the compaction.
- **Overflow, not silent truncation** — `truncate: false` (default) makes a
  prompt that does not fit fail with `CONTEXT_WINDOW_EXCEEDED` instead of
  letting Ollama silently drop the system prompt and the oldest turns. The
  routing layer forwards that failure (never answers it from the cloud), so the
  harness's compaction engine compacts the session and retries locally.

The agent preset builds its own `compaction-basic` row, so a profile-level
`- id: compaction-basic` override does not reach it — that is why the allowance
exists. If you tune `headroomTokens` inside the preset, set `compactionHeadroom`
to the same number; an advertised allowance below the real headroom still
compacts early (safe), an allowance above it compacts too late (the window
overflows before a summary can run).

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
| `requestTimeoutMs` | `300000` | Idle timeout per chat stream |
| `autoDiscover` | `true` | Advertise installed models no `models` entry claims |
| `autoContextWindow` | `65536` | Cap for an auto-discovered architecture maximum |
| `numCtx` | `true` | Send `options.num_ctx` with the advertised window |
| `truncate` | `false` | Let Ollama drop the oldest messages instead of failing the request |
| `compactionHeadroom` | `65536` | Allowance added to the advertised window; match the preset's `headroomTokens`, `0` disables |
| `compactionTimeoutMs` | `1800000` | Idle timeout for `purpose: compaction` |
| `maxConcurrentRequests` | `2` | Concurrent local generations per provider |
| `queueTimeoutMs` | `30000` | Queue wait before the fallback policy applies |
| `graceMs` | `15000` | Kill grace for the health CLI probe |
| `defaultContextWindow` | `8192` | Context when the server reports nothing |
| `maxTokens` | `4096` | Output cap when a model has no exact value |
| `temperature` | — | Default sampling temperature (0..2) |
| `vision` | `true` | Advertise image input when the model reports it |
| `visionCacheTtlMs` | `30000` | `/api/show` capability cache |
| `fallback` | `cloud` | `cloud` or `error` for every rule without its own `onFailure` |
| `models` | `[]` | Optional harness-visible name → Ollama model id mapping (alias / overrides) |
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

- **Local runtimes** — install and setup guidance for Ollama, LM Studio,
  llama.cpp, and vLLM (plus any configured custom backend): installed/running
  status, endpoint and model count, download/install links, copyable start and
  install commands, a model-library link, and starter `ollama pull` commands
  when Ollama is running with no models. A detected server that isn't a
  configured backend gets **Use as backend**. **Rescan** re-probes everything.
- **Routing** — routed / cloud-fallback / fail-closed counts, the window they
  cover (`since …`), the local API endpoint, and the last fallback or
  fail-closed reason.
- **Rules** — add, remove, reorder, and edit `model`, `provider`, `purpose`,
  `scope`, `onFailure`, `any`/`all`/`none` keywords, and `always`. Order matters
  because rules are first-match-wins. The model field suggests the configured
  aliases first and then the ids installed in Ollama (read from `/api/tags` with
  a 2 s deadline), and an alias shows the id it resolves to
  (`local-small → qwen2.5:3b`). When Ollama is unreachable the read degrades to
  the alias list; any id can still be typed.
- **Fallback** — the global `cloud` / `error` policy for rules that do not set
  their own.

Every save is validated with the same `resolveConfig` that guards the mount: a
cloud route target, an `always` rule that is not last, or a malformed keyword
list is rejected in the form and nothing is written. The section reads
`GET /api/dsh-local-router/state` and writes
`POST /api/dsh-local-router/config`, both owner-only and same-origin.

### Local runtimes and install guidance

The router cannot route to a local model until a runtime is installed, a server
is listening, and at least one model is downloaded. The **Local runtimes**
block reports each of those facts independently from a bounded probe:

- **Ollama** — its API (`baseURL`, default `http://127.0.0.1:11434`), version,
  and `/api/tags` models; installed when the CLI or app is found.
- **LM Studio** — `/v1/models` at `http://127.0.0.1:1234/v1` (or a configured
  backend that matches by name or port), plus CLI/app detection.
- **llama.cpp** — `/v1/models` at `http://127.0.0.1:8080/v1` or a matching
  configured backend, plus the `llama-server`/`llama-cli` executables.
- **vLLM** — `/v1/models` at `http://127.0.0.1:8000/v1` or a matching
  configured backend, plus the `vllm` executable.
- **Custom backends** — every configured `backends` entry that does not match a
  known runtime appears with its own status and models.

When a probe finds a listening server that is not configured, **Use as
backend** adds it as `openai:<name>` (LM Studio, llama.cpp, or vLLM) through
`addBackend: { name, baseURL }` on the existing config route. Other backends
and their API keys are preserved; an existing name or URL is rejected. Links
open the vendor's install page, model library, and docs; commands can be copied
to the clipboard. A probe failure degrades to "Runtime information is
unavailable", never a failed settings read.

### My Plugins page and version check

My Plugins → Local router → **Settings** reuses the editor above as the bundle's
`plugins.bundle.config` tab (keyed by `dsh-local-router`); there is no second
form and no version card in the main column. The right-hand version rail gets a
**Latest release** card, mounted as the last child of the native version facts
through `plugins.bundle.settings`. It shows **Check again**, the check status
(Up to date, Update available with a release link, Ahead of npm, Not published
on npm, or unreachable), the last checked time, and the latest npm version.

The card reads `GET /api/dsh-local-router/version`, owner-only and same-origin,
which compares the version in this plugin's `package.json` with the npm
`latest` dist-tag (trying `registry.npmjs.org`, then `registry.npmmirror.com`).
A successful registry read is cached for five minutes; `?refresh=1` (Check
again) bypasses the cache. Errors are never cached and are reported as a status
value, not an HTTP error. A linked local copy is never replaced here: the update
note points at the git checkout and the release page.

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
  exists. A context overflow is the one exception: it is forwarded so the
  harness can compact, never answered remotely, whichever policy applies.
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
  inert until `route` has at least one rule; *selecting* a local model in the
  picker needs no rule and no mapping.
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

Against the real local server (`ollama 0.40.22`, `qwen2.5:3b`, 32 768 ctx;
`qwen4-35b-a3b-cloudroom` 55.5B, 64k tag) using the **shipped** `lib/index.js`:

| Request | Result |
|---|---|
| `purpose: compaction` | routed to `qwen2.5:3b`, answered `LOCAL_OK` |
| no purpose | stayed on the fake cloud adapter (`CLOUD`) — no re-route |
| `anyKeywords` / `allKeywords` | routed locally; `noneKeywords` excluded |
| `always` + `noneKeywords` | routed the included text, cloud for the excluded |
| `scope: user` vs `conversation` | earlier turn ignored, then matched |
| `onFailure: error` vs `cloud`, dead local port | threw `HTTP_502` with no cloud call, then fell back |
| cancelled request | forwarded, no cloud call |
| over-large compaction for a 1k local window | kept on the session route, no local call |
| `openai:<name>` backend over SSE | answered `OPENAI_OK` |
| discovery with no `models` config | all three installed ids advertised |
| real window of `qwen4-…:4bit` / `:64k` / `qwen2.5:3b` | 32768 / 65536 / 32768 |
| advertised (+ compaction allowance) | 98304 / 131072 / 98304 |
| chat wire after `resolveModel` | `num_ctx` equals the real window, `truncate: false` |
| prompt beyond a 512-token window | Ollama 400 mapped to `CONTEXT_WINDOW_EXCEEDED` |

`node scripts/verify-live-routing.mjs` runs all thirteen routing scenarios
against a running Ollama and exits non-zero when any expectation fails.
`node scripts/verify-live-context.mjs` runs the ten zero-config scenarios above.

## Development

```sh
pnpm install
pnpm run typecheck   # src + test against pinned harness types
pnpm test            # 237 tests, including a real Loader composition mount
pnpm run build       # lib/index.js + lib/types
```

`src/adapter.ts`, `src/limits.ts`, `src/serialize.ts`, `src/translate.ts`,
`src/openai*.ts`, `src/ollama.ts`, `src/health.ts`, and `src/sanitize.ts` are
upstream code, retained unchanged. The fork replaces `src/config.ts`,
`src/route.ts`, and the routing wiring in `src/index.ts`.

## More DSH plugins by Stijnus

Install any of these the same way: `dsh plugin add <name>`.

| Plugin | What it does |
| --- | --- |
| [`dsh-composer-predictions`](https://github.com/Stijnus/dsh-composer-predictions) | Tab autocomplete in the composer: next-message ghost text, inline draft continuation, candidate cycling. |
| [`dsh-composer-snippets`](https://github.com/Stijnus/dsh-composer-snippets) | Reusable prompt, command and example snippets, inserted from the `/` menu or a trigger word. |
| [`dsh-prompt-rewrite`](https://github.com/Stijnus/dsh-prompt-rewrite) | Rewrites the composer draft into a structured prompt, with a preview before it replaces anything. |
| [`dsh-workspace-studio`](https://github.com/Stijnus/dsh-workspace-studio) | Collapsible sidebar sections, a background AI organizer, and conversation moves between workspaces. |
| [`dsh-workspace-status`](https://github.com/Stijnus/dsh-workspace-status) | Status marks on workspace rows, a pinned-conversation section, and pinned-only notifications. |
| [`dsh-skills-studio`](https://github.com/Stijnus/dsh-skills-studio) | A Skills page in Settings: inspect what the registry serves, install, edit and validate `SKILL.md` files. |
| [`dsh-rev-eng`](https://github.com/Stijnus/dsh-rev-eng) | The REA and BAMA agent skill packs for reverse engineering apps and building native Mac apps. |
| [`dsh-moodboard`](https://github.com/Stijnus/dsh-moodboard) | Visual reference boards and pinned style guides the agent reads before it generates or restyles UI. |
| [`dsh-ds-kanban`](https://github.com/Stijnus/dsh-ds-kanban) | A live Kanban board over the sessions, goals and subagents Harness already tracks. |
| [`dsh-local-router`](https://github.com/Stijnus/dsh-local-router) | Local-first provider routing: cloud by default, a local model only when a rule matches. |

## License

Apache-2.0. This is a modified version of `dsh-local-ai`; see [NOTICE](NOTICE).
