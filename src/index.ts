/**
 * `dsh-local-router` — local-first provider routing for DeepSeek Harness.
 *
 * A hardened fork of `dsh-local-ai`. It registers the `ollama` `LlmAdapter`
 * route plus one `openai:<name>` route per configured OpenAI-compatible
 * backend (LM Studio / vLLM / llama.cpp), exposes discovery/management tools
 * (`ollama_list`, `ollama_show`, `ollama_pull`, `ollama_remove`) plus a health
 * check, routes requests to local models by purpose or scoped keywords, and
 * provides the `/ollama` one-shot status command.
 *
 * What this fork changes (see README.md for the full list):
 * - keyword scopes, so a rule reads the latest user turn by default instead
 *   of the system prompt plus the whole transcript;
 * - `anyKeywords` / `allKeywords` / `noneKeywords` instead of one list;
 * - per-rule `onFailure: 'cloud' | 'error'` so a confidential route can fail
 *   closed instead of being silently answered by the cloud;
 * - a routing marker plus validated targets, so re-entry cannot recurse;
 * - fallback/fail-closed telemetry in `/ollama` and in the log.
 *
 * Function plugin — no default export (the Loader unwraps
 * `exports.default ?? exports`, and a stray default would discard
 * `name`/`inject`/`Config`/`apply`).
 * @module dsh-local-router
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { Config, resolveConfig } from './config.ts'
import { OllamaAdapter, OLLAMA_PROVIDER } from './adapter.ts'
import { OpenAICompatibleAdapter } from './openai-adapter.ts'
import { decideRoute, estimatedRequestTokens, routeLocal } from './route.ts'
import type { RouteEvent } from './route.ts'
import { checkHealth } from './health.ts'
import { contextLengthOf, listModels, listRunning, pullModel, removeModel, showModel } from './ollama.ts'
import type { FetchLike } from './ollama.ts'
import { profileDirectory, StatsStore, statsFile } from './stats.ts'
import { registerWebRoutes } from './web.ts'
import type { ConfigEditorLike } from './web.ts'
import { probeRuntimes } from './runtimes.ts'

export const name = 'local-router'
export const inject = ['llm', 'tools', 'subprocess', 'commands']

/**
 * Deadline for the settings section's model discovery read. The panel reads
 * `/state` on mount and on window focus, so a down or hung Ollama must degrade
 * to the alias list quickly instead of stalling the read.
 */
const CATALOG_TIMEOUT_MS = 2_000

/** Per-runtime deadline for the settings panel's runtime discovery probe. */
const RUNTIME_PROBE_TIMEOUT_MS = 1_200

/**
 * Output tokens a compaction summary reserves when deciding whether its
 * replayed history can fit a routed local model. A summary is a few paragraphs,
 * so 4096 is generous; the point is to keep a purpose rule from summarizing a
 * 200k-token cloud session on a 32k local model.
 */
const COMPACTION_OUTPUT_TOKENS = 4_096

export { Config, resolveConfig, openaiProviderId, OPENAI_PROVIDER_PREFIX, DEFAULT_PROVIDER } from './config.ts'
export type { Config as LocalAiConfig, ModelMapping, OpenAICompatibleBackend, ResolvedConfig, ResolvedModelMapping, ResolvedOpenAIBackend, ResolvedRouteRule, RouteRule } from './config.ts'
export { OllamaAdapter, OLLAMA_PROVIDER } from './adapter.ts'
export { OpenAICompatibleAdapter } from './openai-adapter.ts'
export { VERSION } from './version.ts'
export { REDACTED, redactSecrets, sanitizeEndpoint, sanitizePath, sanitizeText, truncate } from './sanitize.ts'

/** Format a byte count into a compact human-readable string. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const rounded = unit === 0 ? String(Math.round(value)) : value.toFixed(1)
  return `${rounded} ${units[unit]}`
}

/** Routing counters exposed to the `/ollama` overview. */
export type { RouteStats } from './stats.ts'

// Service Definition — canonical values for the ollama_* tools plus the tool contracts registered in apply().
/** One installed-model row reported by `ollama_list`. */
interface ListedModel {
  name: string
  size: number
  parameterSize?: string
  quantization?: string
  running: boolean
}

/** The `ollama_list` canonical value. */
interface ListValue {
  models: ListedModel[]
  running: string[]
  count: number
  totalBytes: number
}

/** The `ollama_show` canonical value. */
interface ShowValue {
  name: string
  parameterSize?: string
  quantization?: string
  contextLength?: number
  family?: string
  format?: string
}

/** Render the `ollama_list` canonical value as model-visible text. */
export function renderList(value: JsonValue): string {
  const list = value as unknown as ListValue
  const models = list.models ?? []
  const lines = [`${models.length} local model(s), ${formatBytes(list.totalBytes ?? 0)} on disk`]
  for (const model of models) {
    const detail = [model.parameterSize, model.quantization].filter(part => part !== undefined).join(' ')
    lines.push(`- ${model.name}${detail.length > 0 ? ` (${detail})` : ''} — ${formatBytes(model.size)}${model.running ? ' [running]' : ''}`)
  }
  if (list.running !== undefined && list.running.length > 0) {
    lines.push(`running: ${list.running.join(', ')}`)
  }
  return lines.join('\n')
}

/** Render the `ollama_show` canonical value as model-visible text. */
export function renderShow(value: JsonValue): string {
  const show = value as unknown as ShowValue
  const detail = [show.parameterSize, show.quantization].filter(part => part !== undefined).join(' ')
  const context = show.contextLength !== undefined ? `context ${show.contextLength}` : undefined
  const parts = [detail, context, show.family, show.format].filter(part => part !== undefined && part.length > 0)
  return `${show.name}${parts.length > 0 ? ` — ${parts.join(', ')}` : ''}`
}

/** Render a health canonical value as model-visible text. */
export function renderHealth(value: JsonValue): string {
  const health = value as unknown as {
    api: { ok: boolean; version?: string }
    process: { present: boolean; error?: string }
  }
  return [
    `API: ${health.api.ok ? `ok${health.api.version !== undefined ? ` (v${health.api.version})` : ''}` : 'down'}`,
    `process: ${health.process.present ? 'alive' : 'not detected'}`,
  ].join('\n')
}

/** Render a pull/remove canonical value as model-visible text. */
export function renderOperation(value: JsonValue): string {
  const op = value as unknown as { name: string; status?: string; removed?: boolean }
  if (op.removed === true) return `removed ${op.name}`
  return `${op.name}: ${op.status ?? 'done'}`
}

/**
 * Mount the plugin: resolve config (fail loud), register the Ollama adapter,
 * the `llm/stream` routing waterfall, the five management tools, and the
 * `/ollama` command. Every contribution goes through its registry's effect
 * (register/on), so stop and hot-reload withdraw all of it.
 * @param ctx - the plugin context (host).
 * @param config - raw plugin config.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const resolved = resolveConfig(config)
  const logger = ctx.logger('local-router')
  // Counters survive a host restart or a hot reload: plugin-owned data in the
  // profile's plugin-data, never the user's cordis.patch.yml.
  const stats = new StatsStore(statsFile(profileDirectory(ctx)))
  void stats.load()
  ctx.effect(() => () => { void stats.dispose() })
  // Lazily-bound so tests can stub `globalThis.fetch` before a call.
  const fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init)

  const adapter = new OllamaAdapter({
    config: () => resolved,
    fetchImpl,
    resolveAttachments: () => ctx.get('attachments'),
  })
  // Service Provider — registers the ollama/openai:* adapter routes, the five management tools, and the /ollama command.
  ctx.llm.registerAdapter([OLLAMA_PROVIDER], adapter)

  // OpenAI-compatible backends (LM Studio / vLLM / llama.cpp) each register as
  // their own provider id (`openai:<name>`), reusing the same adapter class.
  for (const backend of resolved.backends) {
    ctx.llm.registerAdapter([backend.providerId], new OpenAICompatibleAdapter({
      config: () => backend,
      fetchImpl,
    }))
  }

  // Routing waterfall: passthrough by default; a matched rule re-routes to the
  // local model, where the rule's fallback policy decides between a cloud retry
  // and failing closed. The re-routed request carries a marker, so this
  // listener never re-routes its own re-route.
  ctx.on('llm/stream', (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> => {
    const decision = decideRoute(options, resolved)
    if (decision === undefined) return next()
    const onEvent = (event: RouteEvent): void => {
      if (event.kind === 'routed') {
        stats.record('routed')
        return
      }
      const reason = event.reason ?? 'unknown failure'
      if (event.kind === 'fallback') {
        stats.record('fallback', reason)
        logger.warn(`${event.provider}/${event.model} failed before content (${reason}); fell back to the cloud`)
        return
      }
      stats.record('failed', reason)
      logger.warn(`${event.provider}/${event.model} failed before content (${reason}); onFailure=error, request failed closed`)
    }
    const route = (): AsyncIterable<StreamChunk> => routeLocal(
      // The loop's default `purpose` parameter narrows to `never` without a
      // producer package in this program; the two shapes are mutually
      // assignable at the service boundary.
      (reRouted: GenerateOptions<string>) => ctx.llm.stream(reRouted as unknown as GenerateOptions),
      options,
      decision,
      next,
      decision.onFailure,
      { onEvent },
    )
    if (decision.purpose === undefined) return route()

    // An auxiliary summary replays the history it is about to compact. A
    // purpose rule can name a model smaller than that history; routing it
    // there would overflow and lose the compaction. Keep it on the session's
    // own route instead, where the window is at least the history's.
    return (async function* guardedRoute(): AsyncIterable<StreamChunk> {
      if (decision.purpose === 'compaction') {
        const estimated = estimatedRequestTokens(options)
        const window = await adapter.realWindowOf(decision.model).catch(() => undefined)
        if (window !== undefined && estimated + COMPACTION_OUTPUT_TOKENS > window) {
          logger.info(`compaction of ~${estimated} estimated tokens does not fit `
            + `${decision.provider}/${decision.model} (${window}-token window); using the session's own route`)
          yield* next()
          return
        }
      }
      yield* route()
    })()
  })

  ctx.tools.register(defineTool({
    name: 'ollama_list',
    description: 'List local Ollama models with disk usage and which are currently loaded (running).',
    parameters: {},
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderList(value) }],
    },
    async execute(_args, exec): Promise<JsonValue> {
      const [models, running] = await Promise.all([
        listModels(resolved.baseURL, fetchImpl, exec.signal),
        listRunning(resolved.baseURL, fetchImpl, exec.signal).catch(() => []),
      ])
      const runningNames = new Set(running.map(model => model.name))
      const value: ListValue = {
        models: models.map(model => ({
          name: model.name,
          size: model.size,
          ...model.details?.parameter_size === undefined ? {} : { parameterSize: model.details.parameter_size },
          ...model.details?.quantization_level === undefined ? {} : { quantization: model.details.quantization_level },
          running: runningNames.has(model.name),
        })),
        running: running.map(model => model.name),
        count: models.length,
        totalBytes: models.reduce((sum, model) => sum + model.size, 0),
      }
      return value as unknown as JsonValue
    },
  }))

  ctx.tools.register(defineTool({
    name: 'ollama_show',
    description: 'Show details for one local Ollama model: parameter size, quantization, and context length.',
    parameters: {
      name: { type: 'string', required: true, description: 'The Ollama model name to inspect.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderShow(value) }],
    },
    async execute(args, exec): Promise<JsonValue> {
      const name = (args as { name: string }).name
      const show = await showModel(resolved.baseURL, name, fetchImpl, exec.signal)
      const value: ShowValue = {
        name,
        ...show.details?.parameter_size === undefined ? {} : { parameterSize: show.details.parameter_size },
        ...show.details?.quantization_level === undefined ? {} : { quantization: show.details.quantization_level },
        ...show.details?.family === undefined ? {} : { family: show.details.family },
        ...show.details?.format === undefined ? {} : { format: show.details.format },
        ...((): { contextLength?: number } => {
          const contextLength = contextLengthOf(show)
          return contextLength === undefined ? {} : { contextLength }
        })(),
      }
      return value as unknown as JsonValue
    },
  }))

  ctx.tools.register(defineTool({
    name: 'ollama_pull',
    description: 'Pull (download) a model into the local Ollama server.',
    parameters: {
      name: { type: 'string', required: true, description: 'The Ollama model name to pull (e.g. llama3.2).' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderOperation(value) }],
    },
    async execute(args, exec): Promise<JsonValue> {
      const name = (args as { name: string }).name
      const result = await pullModel(resolved.baseURL, name, fetchImpl, exec.signal)
      // The cached `/api/show` answer for this model predates the pull.
      adapter.invalidateVision(name)
      return { name, status: result.status } as unknown as JsonValue
    },
  }))

  ctx.tools.register(defineTool({
    name: 'ollama_remove',
    description: 'Remove (delete) a model from the local Ollama server.',
    parameters: {
      name: { type: 'string', required: true, description: 'The Ollama model name to remove.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderOperation(value) }],
    },
    async execute(args, exec): Promise<JsonValue> {
      const name = (args as { name: string }).name
      await removeModel(resolved.baseURL, name, fetchImpl, exec.signal)
      // A removed model must not keep answering from the capability cache.
      adapter.invalidateVision(name)
      return { name, removed: true } as unknown as JsonValue
    },
  }))

  ctx.tools.register(defineTool({
    name: 'ollama_health',
    description: 'Check the local Ollama server: whether the process is alive and whether the API responds.',
    parameters: {},
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderHealth(value) }],
    },
    async execute(_args, exec): Promise<JsonValue> {
      const health = await checkHealth(resolved.baseURL, fetchImpl, ctx.subprocess, resolved.requestTimeoutMs, resolved.graceMs)
      void exec
      return health as unknown as JsonValue
    },
  }))

  // Consumer — tool execute and command handlers consume the Ollama HTTP client and ctx.subprocess (health liveness probe).
  ctx.commands.register({
    name: 'ollama',
    description: 'One-shot status overview: local models, disk usage, health, and routing suggestions.',
    async handler(): Promise<CommandResult> {
      const health = await checkHealth(resolved.baseURL, fetchImpl, ctx.subprocess, resolved.requestTimeoutMs, resolved.graceMs)
      const lines = ['Ollama status:']
      lines.push(`- API: ${health.api.ok ? `ok${health.api.version !== undefined ? ` (v${health.api.version})` : ''}` : 'down'}`)
      lines.push(`- process: ${health.process.present ? 'alive' : 'not detected'}`)
      let models = [] as Array<{ name: string; size: number }>
      try {
        models = await listModels(resolved.baseURL, fetchImpl)
      } catch {
        // Model listing is best-effort in the overview; health already reported the failure.
      }
      const totalBytes = models.reduce((sum, model) => sum + model.size, 0)
      lines.push(`- models: ${models.length} installed (${formatBytes(totalBytes)})`)
      for (const model of models) lines.push(`  - ${model.name} (${formatBytes(model.size)})`)
      // Always printed: "zero so far" is information, and the persisted window
      // means the number is not silently reset by a restart.
      const counters = stats.snapshot()
      const window = counters.since === undefined ? 'since the plugin loaded' : `since ${counters.since}`
      lines.push(`- routing (${window}): ${counters.routed} local request(s), `
        + `${counters.fallbacks} cloud fallback(s), ${counters.failures} fail-closed error(s)`)
      if (counters.lastFallback !== undefined) {
        lines.push(`  last fallback: ${counters.lastFallback.reason} at ${counters.lastFallback.at}`)
      }
      if (counters.lastFailure !== undefined) {
        lines.push(`  last fail-closed: ${counters.lastFailure}`)
      }
      if (!health.api.ok && !health.process.present) {
        lines.push('suggestion: start the Ollama server (e.g. `ollama serve`) or install it: https://ollama.com/download')
        lines.push('alternative local runtimes (connect in Settings → Local router): LM Studio (https://lmstudio.ai/download), llama.cpp (https://github.com/ggml-org/llama.cpp), vLLM (https://docs.vllm.ai/en/latest/getting_started/installation.html)')
      } else if (models.length === 0) {
        lines.push('suggestion: download a model (e.g. `ollama pull qwen2.5:3b`) — model library: https://ollama.com/library')
        lines.push('other local runtimes (connect in Settings → Local router): LM Studio https://lmstudio.ai/download · llama.cpp https://github.com/ggml-org/llama.cpp')
      }
      if (resolved.route.length === 0 && health.api.ok) {
        lines.push('suggestion: configure `route` rules to route requests to local models')
      }
      return { kind: 'success', text: lines.join('\n') }
    },
  })

  // Settings section, only where the profile has a Web UI. The services are
  // optional: a headless or ACP profile keeps the provider and tools and simply
  // has no browser surface. The profile row and its editor are passed from this
  // mount, because the child context's `fiber.entry` is not the profile row.
  const ownerEntry = (ctx.fiber as unknown as { entry?: unknown } | undefined)?.entry
  ctx.inject(['webServer', 'connection'], (web: Context) => {
    registerWebRoutes(web, {
      resolved: () => resolved,
      raw: () => config,
      stats: () => stats.snapshot(),
      // The editor's model field suggests the installed library as well as the
      // configured aliases, so a downloaded model is never invisible.
      catalog: async () => (await listModels(resolved.baseURL, fetchImpl, AbortSignal.timeout(CATALOG_TIMEOUT_MS)))
        .map(model => ({ name: model.name })),
      // The setup panel needs installed/running runtime status plus each
      // server's models, so a missing Ollama or LM Studio becomes an install
      // link instead of an unexplained empty model picker.
      runtimes: () => probeRuntimes({
        ollamaBaseURL: resolved.baseURL,
        backends: resolved.backends,
        fetchImpl,
        timeoutMs: RUNTIME_PROBE_TIMEOUT_MS,
        resolveExecutable: async command => {
          try {
            await ctx.subprocess.resolveExecutable(command, undefined, AbortSignal.timeout(RUNTIME_PROBE_TIMEOUT_MS))
            return true
          } catch {
            return false
          }
        },
      }),
      owner: {
        entry: ownerEntry,
        editor: () => ctx.get('configEditor') as ConfigEditorLike | undefined,
      },
    })
  })

  logger.info(`ollama adapter registered at ${resolved.baseURL} (${resolved.models.length} mapping(s), `
    + `autoDiscover=${resolved.autoDiscover ? `on, cap ${resolved.autoContextWindow}` : 'off'}, `
    + `${resolved.route.length} route rule(s), fallback=${resolved.fallback}); `
    + `${resolved.backends.length} OpenAI-compatible backend(s): ${resolved.backends.map(backend => backend.providerId).join(', ') || 'none'}`)
}
