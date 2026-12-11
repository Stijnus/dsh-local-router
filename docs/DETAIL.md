# Local router

Routes DeepSeek Harness requests to local models on purpose or scoped
keywords, and decides per rule whether a failed local attempt may reach the
cloud.

## What it registers

- The `ollama` provider route, over Ollama's native `/api/chat` stream.
- One `openai:<name>` route per configured OpenAI-compatible backend (LM
  Studio, vLLM, llama.cpp), over `/v1/chat/completions`.
- Tools `ollama_list`, `ollama_show`, `ollama_pull`, `ollama_remove`,
  `ollama_health`.
- The `/ollama` command: health, installed models, disk usage, routing counts
  and the last fallback.
- A **Settings → Local router** section (Web UI profiles only): the persisted
  counters and an editor for the `route` rules and the fallback policy, served
  over two owner-only routes and saved through the profile config editor.

## How routing behaves

Rules are checked in order and the first match wins. Every rule needs a
`purpose`, at least one keyword, or `always`. An `always` rule must be last,
because it would otherwise make later rules unreachable.

`scope` chooses the text the keyword tests read:

- `user` (default) — the latest user turn only. No sticky routing from an
  earlier turn, and no match on system-prompt text.
- `conversation` — every user and assistant message.
- `transcript` — everything, including the system prompt.

`onFailure` decides what happens when the local attempt fails before the first
visible token:

- `cloud` — retry on the configured cloud route. The conversation survives; a
  confidential request may leave the machine.
- `error` — fail the request. Nothing is sent to the cloud.

A cancelled request never falls back. Once local content has started, a later
failure is forwarded and cannot be retracted. An `IMAGE_OFFLOAD_REQUIRED`
failure is always rethrown, never answered from the cloud.

## Telemetry

Routing counters are written to
`~/.dsh/profiles/<profile>/plugin-data/dsh-local-router/stats.json` on a short
debounce, so `/ollama` and the settings section report a window that survives a
restart. A corrupt file or a read-only profile falls back to in-memory counters.

## Configuration

The plugin is inert until at least one rule exists or a caller explicitly
selects `ollama` / `openai:<name>`. The common keys are `baseURL`, `route`,
`models`, `backends`, `fallback`, `maxConcurrentRequests`, and
`queueTimeoutMs`; `cordis.patch.yml` documents each one inline.

## Interoperability

- Do not mount `dsh-local-ai` alongside this plugin: both register `ollama`.
- The `llm/stream` listener always continues through `next()` unless a rule
  actually routes, and it marks its own re-routed request so no cooperating
  router can re-route it again.
- It provides no service key, registers no web route, and mutates no globals.

## Limits

These are boundaries of the design, enforced by the code and pinned by a test
or a live scenario — not features waiting to be built.

- No difficulty classification and no escalation: the router can send a
  request to a local model or leave it on the cloud, not promote a hard
  request to a stronger model. "Cloud where hard" is expressed as
  cloud-by-default; a draft-local-then-escalate design needs a separate
  listener.
- Fail-closed only covers failures before the first visible token. Once local
  content has started, a later failure is forwarded and cannot be retracted.
- Queue timeouts obey the rule's policy: with `onFailure: cloud` a saturated
  local provider becomes a cloud call, which is why `fallback: error` exists.
- The OpenAI-compatible route is text-only; image content fails with
  `UNSUPPORTED_CONTENT`.
- The local route carries no reasoning control: a re-routed request drops the
  session's `reasoningEffort`, because the harness rejects an effort the model
  does not declare before the adapter runs. Forwarding it made every local
  attempt fail as `UNSUPPORTED_REASONING_EFFORT` and fall back to the cloud
  (fixed in 0.1.1).
- Compaction quality depends on the local model; test it before routing
  `purpose: compaction` locally.
