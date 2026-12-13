/**
 * `OllamaAdapter`: the harness `LlmAdapter` over Ollama's native `/api/chat`
 * streaming endpoint. Transport-only: the registering plugin owns config
 * resolution (one `() => ResolvedConfig` thunk re-read per operation), so a
 * changed base URL, model mapping, or timeout reaches the next request without
 * re-registration, while an in-flight stream keeps the facts it started with.
 * Input modalities follow the model's reported `/api/show` capabilities
 * (`vision` → `['text', 'image']`) unless the `vision` config knob opts out;
 * image payloads resolve through the optional `attachments` service.
 * @module dsh-local-router/adapter
 */

import { contentHasImage, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { AttachmentStore, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import { idleWatchdog, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { sanitizeEndpoint } from './sanitize.ts'
import { contextFactsOf, listModels as listOllamaModels, postStream, readNdjsonLines, showModel } from './ollama.ts'
import type { FetchLike, OllamaContextFacts } from './ollama.ts'
import { serializeRequest } from './serialize.ts'
import { translate } from './translate.ts'
import type { ResolvedConfig, ResolvedModelMapping } from './config.ts'
import { effectiveTimeoutMs, isCompactionRequest, RequestGate } from './limits.ts'

/** Idle-timeout abort code stamped onto a stalled stream's timeout reason. */
const STREAM_IDLE_TIMEOUT_CODE = 'LLM_STREAM_IDLE_TIMEOUT'

/**
 * Deterministic request-image target for this adapter's image projection. The
 * 0.1.6 attachment service replaced the per-request policy object
 * (`ImageRequestPolicy`: `maxPixels`/`maxBytes`) with a per-route target
 * (`ImageRequestTarget`: `width`/`height`/`maxBytes`), where a target at or
 * above the source keeps the source dimensions. 2048×2048 therefore preserves
 * the previous 4 Mi-pixel ceiling exactly, and `maxBytes` keeps the 10 MiB
 * encoded-byte cap per image (a protocol default, not a tunable — the
 * attachment service owns admission limits).
 */
const REQUEST_IMAGE_TARGET: ImageRequestTarget = { width: 2048, height: 2048, maxImageBytes: 10 * 1024 * 1024, imageTargetBytes: 10 * 1024 * 1024 }

/** Constructor options for {@link OllamaAdapter}. */
export interface OllamaAdapterOptions {
  /** Current validated config; called once per operation. */
  config: () => ResolvedConfig
  /** Fetch implementation, injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: FetchLike
  /** Optional attachment service resolving durable image refs to request bytes. */
  resolveAttachments?: () => AttachmentStore | undefined
}

/** The single provider route this adapter owns. */
export const OLLAMA_PROVIDER = 'ollama'

/** Advertise one configured or discovered local model with its input modalities. */
function modelInfo(provider: string, id: string, name: string, vision: boolean): LlmModelInfo {
  return { provider, id, name, inputModalities: vision ? ['text', 'image'] : ['text'] }
}

/**
 * The Ollama provider adapter. One instance serves every harness-visible local
 * model name; the harness model name maps to the wire model id through the
 * configured model mapping (identity when unmapped).
 */
export class OllamaAdapter extends LlmAdapter {
  /**
   * `/api/show` capability cache keyed by `baseURL|model`, so a conversation
   * that resolves the same model repeatedly probes once per TTL window instead
   * of once per request. A failed probe is cached too, so a down server is not
   * retried on every request inside the window. Pull/remove invalidate.
   */
  private readonly factsCache = new Map<string, { readonly facts: OllamaContextFacts; readonly at: number }>()

  /**
   * Windows already advertised to the harness, keyed by harness model name.
   * The stream path reads this synchronously: probing `/api/show` while a
   * generation slot is held would deadlock a saturated provider behind its own
   * capability request. `resolveModel`/`listModels` fill it before any stream
   * the harness starts, and pull/remove clear it.
   */
  private readonly windows = new Map<string, number>()

  /** Admission control shared by every stream this provider serves. */
  private gate: RequestGate | undefined

  constructor(private readonly options: OllamaAdapterOptions) {
    super()
  }

  private fetchImpl(): FetchLike {
    return this.options.fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init))
  }

  /**
   * Drop cached capability probes. Called after a model is pulled or removed,
   * where the cached answer is known to be stale.
   * @param name - the Ollama model id, or undefined to clear every entry.
   */
  invalidateVision(name?: string): void {
    if (name === undefined) {
      this.factsCache.clear()
      this.windows.clear()
      return
    }
    for (const key of [...this.factsCache.keys()]) {
      if (key.endsWith(`|${name}`)) this.factsCache.delete(key)
    }
    // The windows map is keyed by harness name, not wire id; a targeted pull or
    // removal is rare and cheap to reset completely.
    this.windows.clear()
  }

  /** Cache key for one harness-visible model's advertised window. */
  private windowKey(resolved: ResolvedConfig, model: string): string {
    return `${resolved.baseURL}|${model}`
  }

  /**
   * Probe one model's `/api/show` facts (input modalities and both context
   * sizes); a failure degrades to "no facts" and is cached for the TTL.
   * @param name - the Ollama model id.
   */
  private async factsOf(resolved: ResolvedConfig, name: string, signal?: AbortSignal): Promise<OllamaContextFacts | undefined> {
    const key = `${resolved.baseURL}|${name}`
    const ttl = resolved.visionCacheTtlMs
    if (ttl > 0) {
      const cached = this.factsCache.get(key)
      if (cached !== undefined && Date.now() - cached.at < ttl) return cached.facts
    }
    let facts: OllamaContextFacts | undefined
    try {
      facts = contextFactsOf(await showModel(resolved.baseURL, name, this.fetchImpl(), signal))
    } catch {
      facts = undefined
    }
    if (ttl > 0) this.factsCache.set(key, { facts: facts ?? { vision: false }, at: Date.now() })
    return facts
  }

  /**
   * The real (allocated) window for one harness-visible model, probing
   * `/api/show` when it is not cached yet. The router uses it to keep an
   * auxiliary summary off a local model that cannot fit the replayed history.
   * @param model - the harness-visible model name.
   */
  async realWindowOf(model: string): Promise<number> {
    const resolved = this.options.config()
    const cached = this.windows.get(this.windowKey(resolved, model))
    if (cached !== undefined) return cached
    const mapping = resolved.models.find(entry => entry.name === model)
    const real = await this.windowOf(resolved, mapping?.model ?? model, mapping)
    this.windows.set(this.windowKey(resolved, model), real)
    return real
  }

  /**
   * The context window the harness is told about for one Ollama model.
   *
   * Precedence:
   * 1. an explicit `models[].contextWindow`;
   * 2. the size a custom tag pins with `PARAMETER num_ctx` (the size Ollama
   *    will actually allocate);
   * 3. the architecture maximum, capped at `autoContextWindow` so a 1M-token
   *    model does not silently force a giant KV cache;
   * 4. `defaultContextWindow` when the server reports nothing.
   *
   * @param resolved - the running config.
   * @param ollamaName - the wire model id.
   * @param mapping - the explicit mapping for this harness name, if any.
   */
  private async windowOf(
    resolved: ResolvedConfig,
    ollamaName: string,
    mapping?: ResolvedModelMapping,
    signal?: AbortSignal,
    facts?: OllamaContextFacts,
  ): Promise<number> {
    if (mapping?.contextWindow !== undefined) return mapping.contextWindow
    const shown = facts ?? await this.factsOf(resolved, ollamaName, signal)
    if (shown?.pinnedContext !== undefined) return shown.pinnedContext
    if (shown?.nativeContext !== undefined) return Math.min(shown.nativeContext, resolved.autoContextWindow)
    return resolved.defaultContextWindow
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Ollama (local)' }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const resolved = this.options.config()
    const installed = await listOllamaModels(resolved.baseURL, this.fetchImpl()).catch(() => [])
    // Configured aliases always exist, even before their model is pulled; every
    // installed model the aliases do not claim follows, so a downloaded model
    // is selectable with no mapping (the "no extra setup" path).
    const entries: Array<{ name: string; model: string }> = []
    const names = new Set<string>()
    for (const mapping of resolved.models) {
      if (names.has(mapping.name)) continue
      names.add(mapping.name)
      entries.push({ name: mapping.name, model: mapping.model })
    }
    if (resolved.autoDiscover) {
      const claimed = new Set(resolved.models.map(mapping => mapping.model))
      for (const model of installed) {
        if (names.has(model.name) || claimed.has(model.name)) continue
        names.add(model.name)
        entries.push({ name: model.name, model: model.name })
      }
    }
    const facts = await Promise.all(entries.map(entry => this.factsOf(resolved, entry.model)))
    const windows = await Promise.all(entries.map((entry, index) => this.windowOf(
      resolved,
      entry.model,
      resolved.models.find(mapping => mapping.name === entry.name),
      undefined,
      facts[index],
    )))
    entries.forEach((entry, index) => this.windows.set(this.windowKey(resolved, entry.name), windows[index]!))
    return entries.map((entry, index) => modelInfo(
      provider,
      entry.name,
      entry.name,
      resolved.vision && facts[index]?.vision === true,
    ))
  }

  override async resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const resolved = this.options.config()
    const mapping = resolved.models.find(entry => entry.name === model)
    const ollamaName = mapping?.model ?? model
    const facts = await this.factsOf(resolved, ollamaName, signal)
    const realWindow = await this.windowOf(resolved, ollamaName, mapping, signal, facts)
    // `num_ctx` must stay the real allocation; the harness's compaction policy
    // is the only consumer of the advertised number.
    this.windows.set(this.windowKey(resolved, model), realWindow)
    const configuredMaxTokens = mapping?.maxTokens ?? resolved.maxTokens
    // A model can never emit more tokens than its whole window; clamp so a
    // misconfigured pair cannot produce a request the server rejects.
    const defaultMaxTokens = Math.max(1, Math.min(configuredMaxTokens, realWindow))
    return {
      provider,
      id: model,
      name: model,
      inputModalities: resolved.vision && facts?.vision === true ? ['text', 'image'] : ['text'],
      context: { contextWindow: realWindow + resolved.compactionHeadroom },
      defaultMaxTokens,
    }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    // One resolution per stream call: connection facts freeze here and hold for
    // this whole request, so an in-flight stream never observes a config change
    // and the next call re-resolves.
    const resolved = this.options.config()
    const timeoutMs = effectiveTimeoutMs(options, resolved)
    this.gate ??= new RequestGate(resolved.maxConcurrentRequests)
    const release = await this.gate.acquire({
      signal: options.signal,
      timeoutMs: resolved.queueTimeoutMs,
      priority: isCompactionRequest(options),
      label: 'Ollama',
    })
    try {
      const consumer = new AbortController()
      const upstream = options.signal === undefined
        ? consumer.signal
        : AbortSignal.any([options.signal, consumer.signal])
      using watchdog = idleWatchdog(upstream, timeoutMs, STREAM_IDLE_TIMEOUT_CODE)
      const iterator = this.request(options, resolved, watchdog.signal)[Symbol.asyncIterator]()
      let exhausted = false
      try {
        while (true) {
          const result = await watchdog.next(iterator)
          if (result.done) {
            exhausted = true
            return
          }
          yield result.value
        }
      } catch (error: unknown) {
        if (timeoutOf(watchdog.signal, STREAM_IDLE_TIMEOUT_CODE) !== undefined) {
          throw new LlmError(
            `Ollama stream idle timeout after ${timeoutMs}ms`,
            'TIMEOUT',
            { cause: error },
          )
        }
        if (options.signal?.aborted) {
          throw new LlmError('Ollama request aborted by caller', 'ABORTED', { cause: error })
        }
        if (error instanceof LlmError) throw error
        throw new LlmError(`Ollama API stream from ${sanitizeEndpoint(resolved.baseURL)} failed`, 'TRANSPORT', { cause: error })
      } finally {
        consumer.abort('Ollama stream consumer stopped')
        if (!exhausted && iterator.return !== undefined) {
          try {
            await iterator.return()
          } catch (_abortedTransportTeardown) {
            // The consumer controller already owns termination; a return-time abort cannot add a second outcome.
          }
        }
      }
    } finally {
      release()
    }
  }

  private async * request(
    options: GenerateOptions,
    resolved: ResolvedConfig,
    signal: AbortSignal,
  ): AsyncIterable<StreamChunk> {
    const imagesByRef = await this.prepareImages(options, resolved, signal)
    // The harness prices compaction against the window `resolveModel`
    // advertised; send the same number as `num_ctx` so Ollama actually
    // allocates that window instead of its tag/default size. Read it from the
    // cache: probing `/api/show` here would hold this generation slot across a
    // capability round-trip and let a saturated provider deadlock itself.
    const body = serializeRequest(options, resolved, imagesByRef,
      resolved.numCtx ? this.windows.get(this.windowKey(resolved, options.model)) : undefined)
    let response: Response
    try {
      response = await postStream(resolved.baseURL, '/api/chat', body, this.fetchImpl(), signal)
    } catch (error: unknown) {
      // The outer stream distinguishes caller cancellation and watchdog expiry.
      if (signal.aborted) throw error
      // Preserve the client's meaningful HTTP error (e.g. HTTP_401, HTTP_404):
      // a non-2xx response is already a normalized LlmError from `postStream`.
      if (error instanceof LlmError) throw error
      throw new LlmError(
        `Ollama API request to ${sanitizeEndpoint(resolved.baseURL)} failed`,
        'TRANSPORT',
        { cause: error },
      )
    }
    if (!response.body) {
      throw new LlmError('Ollama API returned no response body', 'EMPTY_RESPONSE')
    }
    yield* translate(readNdjsonLines(response.body))
  }

  /**
   * Resolve request-image payloads for one image-bearing request. A text-only
   * route (config opt-out), a missing attachment service, or an unresolvable
   * ref fails loud here — images are never silently dropped.
   * @returns a `attachmentId → base64` map, or `undefined` when the request has no images.
   */
  private async prepareImages(
    options: GenerateOptions,
    resolved: ResolvedConfig,
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, string> | undefined> {
    if (!options.messages.some(message => contentHasImage(message.content))) return undefined
    if (!resolved.vision) {
      throw new LlmError('The Ollama adapter does not support image content for this model (vision disabled).', 'UNSUPPORTED_CONTENT')
    }
    const attachments = this.options.resolveAttachments?.()
    if (attachments === undefined) {
      throw new LlmError('Image content requires the attachments service; mount a profile with @deepseek-ai/dsh-attachment.', 'UNSUPPORTED_CONTENT')
    }
    const map = new Map<string, string>()
    for (const message of options.messages) {
      for (const block of message.content) {
        if (block.type !== 'image') continue
        const ref = block.attachment
        const requestImage = await attachments.readImageRequest(ref, REQUEST_IMAGE_TARGET, signal)
        map.set(String(ref.attachmentId), Buffer.from(requestImage.data).toString('base64'))
      }
    }
    return map
  }
}
