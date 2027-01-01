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
  counters, a **Local runtimes** setup list (Ollama, LM Studio, llama.cpp,
  vLLM, and configured custom backends with install/model/docs links, start
  commands, models, and a **Use as backend** action), and an editor for the
  `route` rules and the fallback policy, served over owner-only routes and
  saved through the profile config editor. The model field suggests the
  configured aliases and the ids installed in Ollama (read from `/api/tags`
  with a 2 s deadline), and an alias shows the id it resolves to.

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
failure is always rethrown, never answered from the cloud. A
`CONTEXT_WINDOW_EXCEEDED` failure is rethrown too: it is the harness's signal to
compact the session and retry, and a cloud answer would skip compaction while
leaking a locally routed request.

## Telemetry

Routing counters are written to
`~/.dsh/profiles/<profile>/plugin-data/dsh-local-router/stats.json` on a short
debounce, so `/ollama` and the settings section report a window that survives a
restart. A corrupt file or a read-only profile falls back to in-memory counters.

## Configuration

Routing is inert until at least one rule exists, but *selecting* a local model
in the picker needs no rule and no mapping: every installed Ollama model is
discovered. The common keys are `baseURL`, `route`, `models`, `backends`,
`fallback`, `maxConcurrentRequests`, `autoDiscover`, `autoContextWindow`,
`numCtx`, `truncate`, and `queueTimeoutMs`; `cordis.patch.yml` documents each
one inline.

## Choosing a model per purpose

`purpose` lets the two auxiliary calls use different local models. The Desktop
profile keeps compaction on the small model and titles on a larger one:

```yaml
models:
  - name: local-small
    model: qwen2.5:3b
    contextWindow: 32768
    maxTokens: 2048
  - name: local-title
    model: gpt-oss:20b
    contextWindow: 131072
    maxTokens: 512
    think: false
route:
  - model: local-small
    purpose: compaction
  - model: local-title
    purpose: session-title
```

A rule names the alias, not the Ollama id: `contextWindow`, `maxTokens`,
`temperature`, and `think` are read from the mapping for the harness-visible
name, so a rule that types `gpt-oss:20b` directly loses them. The settings
section suggests both the aliases and the installed ids; pick the alias when
the mapping carries settings.

A compaction summary replays the history it is about to compact, so the routed
model must have a window at least that large. When a `purpose: compaction` rule
names a model too small for the request (a 3B model for a large cloud session),
the call stays on the session's own route instead of overflowing, which would
lose the compaction.

A model selected directly in the model picker no longer needs a mapping. The
adapter discovers every installed id and resolves its real window from one
`/api/show`: an explicit `models[].contextWindow` wins, then the tag's pinned
`num_ctx`, then the architecture maximum capped at `autoContextWindow` (default
65536), then `defaultContextWindow`. The harness is told `real window +
compactionHeadroom` (default 65536, the headroom `compaction-basic` reserves)
while `num_ctx` keeps the real window, so proactive compaction fires just below
the real limit. A mapping is now only an alias or an explicit override:

```yaml
models:
  - name: local-big
    model: qwen4-35b-a3b-cloudroom:64k
    contextWindow: 65536
    maxTokens: 8192
```

`think: false` is required for a reasoning model. `think` is inferred from the
model id for ids matching `r1` / `reason` / `think` / `qwen3`; `gpt-oss:20b`
does not match, so it follows Ollama's default, which is thinking on for that
model. The session-title provider caps output at 64 tokens, so reasoning
consumes the whole budget and the provider receives empty content; it then
discards the call and publishes its stub title instead. With `think: false` the
same call returns a five-word title in seconds.

Model load time counts against the provider's deadline. `gpt-oss:20b` took
about 50 s to cold-load on this machine, so the profile raises the title
provider's `timeoutMs` from the bundled 60 s to 120 s; only the first title
after Ollama unloads the model is slow.

## Interoperability

- Do not mount `dsh-local-ai` alongside this plugin: both register `ollama`.
- The `llm/stream` listener always continues through `next()` unless a rule
  actually routes, and it marks its own re-routed request so no cooperating
  router can re-route it again.
- It provides no service key and mutates no globals; its web surface is the
  owner-only state/config/version routes for the settings section and plugin
  page.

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
- The real window is enforced: the adapter sends it as `options.num_ctx`, so
  Ollama allocates the window the conversation actually gets. A tag's pinned
  `num_ctx` wins over the architecture maximum
  (`qwen4-35b-a3b-cloudroom:4bit` pins 32768 while its card reports 1M).
- The advertised window is `real + compactionHeadroom` (default 65536, the
  `compaction-basic` default reserve). This is what lets a local model build a
  pressure budget at all: with a real 65536 window and a 65536 reserve, the
  exact window leaves zero budget, so proactive compaction can never run. The
  harness therefore displays the larger number; `num_ctx` and the actual
  allocation stay the real window.
- `truncate: false` is the default, so an over-long prompt fails with
  `CONTEXT_WINDOW_EXCEEDED` instead of Ollama silently dropping the system
  prompt and the oldest turns. The harness compacts and retries; `truncate:
  true` restores the silent drop.
- The agent preset builds its own `compaction-basic` row, so a profile-level
  override of `compaction-basic` does not reach it. `compactionHeadroom` exists
  to match whatever the preset resolves: set it to the preset's
  `headroomTokens`. An allowance below the real reserve compacts early (safe);
  an allowance above it compacts too late, past the real window.
- **The whole tool catalogue ships with every request.** A local model must fit
  the system prompt plus every mounted tool schema, not just the conversation.
  In one measured profile the REA MCP server alone contributed 255 tools
  (~85k tokens), so a 32k model rejected a "hi" turn as 97,880 tokens. Routing
  cannot shrink that payload; the profile's tool surface has to fit the served
  window.
- Compaction quality depends on the local model; test it before routing
  `purpose: compaction` locally.
