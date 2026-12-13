/**
 * Local-model routing decision and the streaming fallback for
 * `dsh-local-router`.
 *
 * A matched rule re-routes one request to a local provider through
 * `ctx.llm.stream`, which re-enters the `llm/stream` waterfall. Three guards
 * keep that re-entry safe, and each one fixes an upstream defect:
 *
 * 1. **Marker** — the re-routed `GenerateOptions` carries
 *    {@link ROUTED_MARKER}, so this listener never re-routes its own
 *    re-routed request. Upstream relied on provider-id matching alone, which
 *    recognized only its own routes; a second provider router could ping-pong
 *    a request between them.
 * 2. **Provider guard** — a request already addressed to one of this plugin's
 *    routes is never re-routed, whichever way it got there.
 * 3. **Validated targets** — config resolution refuses a rule that targets a
 *    provider this plugin does not own, because such a rule re-matches its
 *    own re-routed request and recurses without bound.
 *
 * Fallback semantics: a local attempt that fails before the first visible
 * token is retried on the cloud only when the rule's policy is `cloud`. With
 * `error` it fails closed, so a confidential rule can never silently reach a
 * remote provider. A cancelled request never falls back, and neither does a
 * context overflow: that error carries `CONTEXT_WINDOW_EXCEEDED`, the signal
 * for the harness's compaction engine to compact the session and retry, and
 * answering it from the cloud would defeat both routing and compaction.
 * Mid-stream failures are forwarded, never retracted.
 * @module dsh-local-router/route
 */

import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { CONTEXT_WINDOW_EXCEEDED_CODE, IMAGE_OFFLOAD_REQUIRED_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import { OLLAMA_PROVIDER } from './adapter.ts'
import type { FallbackPolicy, KeywordScope, ResolvedConfig, ResolvedRouteRule, RoutePurpose } from './config.ts'

/** Marks an options object this plugin already re-routed (and any peer may honor). */
export const ROUTED_MARKER: symbol = Symbol.for('dsh-local-router.routed')

/** One routing observation, reported to the host for logging and `/ollama`. */
export interface RouteEvent {
  /** What happened: a re-route, a cloud fallback, or a fail-closed error. */
  readonly kind: 'routed' | 'fallback' | 'failed'
  /** Provider the request was routed to. */
  readonly provider: string
  /** Model the request was routed to. */
  readonly model: string
  /** Human-readable failure reason for fallback/failed events. */
  readonly reason?: string
  /** Stable failure code, when the harness supplied one. */
  readonly code?: string
}

/** Optional observer for routing events. */
export interface RouteIO {
  /** Called at most a few times per routed request; must not throw. */
  readonly onEvent?: (event: RouteEvent) => void
}

/**
 * Whether a failure is the official image-offload circuit asking THIS route to
 * drop retained images and retry.
 * @param failure - the finish reason's failure facts, when present.
 * @returns true for `IMAGE_OFFLOAD_REQUIRED`.
 */
export function isImageOffloadRequired(failure: { readonly code?: string } | undefined): boolean {
  return failure?.code === IMAGE_OFFLOAD_REQUIRED_CODE
}

/**
 * Whether a failure is the harness's context-overflow circuit: the request did
 * not fit the model's window. That is recoverable by compacting the session,
 * so it must reach the harness instead of being answered by the cloud — a
 * cloud fallback would both lose the local window's history pricing and leak a
 * request the caller routed locally.
 * @param failure - the finish reason's failure facts, or a thrown error's shape.
 * @returns true for `CONTEXT_WINDOW_EXCEEDED`.
 */
export function isContextWindowExceeded(failure: { readonly code?: string } | undefined): boolean {
  return failure?.code === CONTEXT_WINDOW_EXCEEDED_CODE
}

/**
 * Whether a stream chunk carries visible model output for fallback timing.
 * @param chunk - stream chunk to inspect.
 * @returns true for a non-empty text, reasoning, or tool-call delta.
 */
function isTokenDelta(chunk: StreamChunk): boolean {
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return chunk.text !== ''
    case 'tool-call-delta':
      return chunk.argumentsDelta !== '' || chunk.name !== undefined
    default:
      return false
  }
}

/** A role-less message is a request-only user input; otherwise use its role. */
function roleOf(message: unknown): string {
  const role = (message as { role?: unknown }).role
  return typeof role === 'string' ? role : 'user'
}

/** Join the text blocks of one message; non-text blocks are ignored. */
function messageText(message: unknown): string {
  const content = (message as { content?: unknown }).content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    const typed = block as { type?: unknown; text?: unknown }
    if (typed.type === 'text' && typeof typed.text === 'string') parts.push(typed.text)
  }
  return parts.join('\n')
}

/**
 * Extract the text a rule's keyword tests read, per its scope.
 * @param scope - which part of the request to read.
 * @param options - the request.
 * @returns the concatenated text (empty when the scope has no content).
 */
export function scopedText(scope: KeywordScope, options: GenerateOptions<string>): string {
  const messages = options.messages ?? []
  switch (scope) {
    case 'user': {
      // Latest user turn only: a request-only input (no role) is a user turn,
      // so scan backwards for the last user-role or role-less message.
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        const role = roleOf(message)
        if (role === 'user') return messageText(message)
      }
      return ''
    }
    case 'conversation':
      return messages
        .filter(message => roleOf(message) !== 'system' && roleOf(message) !== 'developer' && roleOf(message) !== 'tool')
        .map(messageText)
        .filter(text => text.length > 0)
        .join('\n')
    case 'transcript': {
      const parts: string[] = []
      if (options.system !== undefined) parts.push(options.system)
      for (const message of messages) {
        const text = messageText(message)
        if (text.length > 0) parts.push(text)
      }
      return parts.join('\n')
    }
  }
}

/** Whole-transcript text; kept for callers that want the upstream behaviour. */
export function requestText(options: GenerateOptions<string>): string {
  return scopedText('transcript', options)
}

/** Whether a keyword appears case-insensitively in the text. */
export function matchesKeyword(text: string, keyword: string): boolean {
  return text.toLowerCase().includes(keyword.toLowerCase())
}

/**
 * Evaluate one rule's keyword constraints against its scoped text.
 * @param rule - resolved rule.
 * @param options - the request.
 * @returns true when no constraint is declared, or every declared one holds.
 */
export function keywordsMatch(rule: ResolvedRouteRule, options: GenerateOptions<string>): boolean {
  if (rule.anyKeywords.length === 0 && rule.allKeywords.length === 0 && rule.noneKeywords.length === 0) return true
  const text = scopedText(rule.scope, options)
  if (rule.noneKeywords.some(keyword => matchesKeyword(text, keyword))) return false
  if (rule.allKeywords.some(keyword => !matchesKeyword(text, keyword))) return false
  if (rule.anyKeywords.length > 0 && !rule.anyKeywords.some(keyword => matchesKeyword(text, keyword))) return false
  return true
}

/**
 * Whether one resolved rule matches a request. Purpose and keyword facts are
 * ANDed when both are declared; `always` matches every request the keyword
 * constraints allow.
 * @param rule - resolved rule.
 * @param options - the request.
 * @returns true when the rule applies.
 */
export function ruleMatches(rule: ResolvedRouteRule, options: GenerateOptions<string>): boolean {
  const keywordConstraints = rule.anyKeywords.length > 0 || rule.allKeywords.length > 0 || rule.noneKeywords.length > 0
  if (rule.purpose !== undefined && options.purpose !== rule.purpose) return false
  if (!keywordsMatch(rule, options)) return false
  return rule.always || rule.purpose !== undefined || keywordConstraints
}

/**
 * Whether a provider id is one of this plugin's local providers.
 * @param provider - the request's provider id, or `undefined` for the cloud default.
 * @param resolved - the resolved config.
 * @returns true when the request is already addressed to a local provider.
 */
export function isLocalProvider(provider: string | undefined, resolved: ResolvedConfig): boolean {
  if (provider === undefined) return false
  if (provider === OLLAMA_PROVIDER) return true
  return resolved.backends.some(backend => backend.providerId === provider)
}

/** Whether this plugin (or a cooperating peer) already re-routed the request. */
export function isRouted(options: object): boolean {
  return (options as Record<symbol, unknown>)[ROUTED_MARKER] === true
}

/** The chosen local provider + model for one matched request. */
export interface RouteDecision {
  /** The local provider id to route to (`ollama` or `openai:<name>`). */
  readonly provider: string
  /** Harness-visible local model name. */
  readonly model: string
  /** What to do if the local attempt fails before content. */
  readonly onFailure: FallbackPolicy
  /** The auxiliary purpose the rule matched, when it matched one. */
  readonly purpose?: RoutePurpose
}

/**
 * Decide whether a request should route to a local model. A request already
 * addressed to a local provider, or already re-routed by this plugin, never
 * re-routes.
 * @param options - the request.
 * @param resolved - the resolved config.
 * @returns the local route to use, or `undefined` to stay on the cloud route.
 */
export function decideRoute(options: GenerateOptions<string>, resolved: ResolvedConfig): RouteDecision | undefined {
  if (isRouted(options)) return undefined
  if (isLocalProvider(options.provider, resolved)) return undefined
  for (const rule of resolved.route) {
    if (ruleMatches(rule, options)) {
      return {
        provider: rule.provider,
        model: rule.model,
        onFailure: rule.onFailure,
        ...rule.purpose === undefined ? {} : { purpose: rule.purpose },
      }
    }
  }
  return undefined
}

/**
 * Rough prompt size in tokens: visible text plus tool schemas, at the usual
 * four characters per token. The harness's own meter is an estimate too; this
 * one only decides whether an auxiliary summary can possibly fit a local
 * window, and an under-estimate still fails into the overflow-recovery path.
 * @param options - the request to price.
 * @returns the estimated prompt tokens.
 */
export function estimatedRequestTokens(options: GenerateOptions<string>): number {
  let characters = options.system?.length ?? 0
  for (const message of options.messages ?? []) {
    for (const block of message.content) {
      if (block.type === 'text' || block.type === 'reasoning') characters += block.text.length
      else if (block.type === 'tool-call') characters += block.name.length + block.arguments.length
    }
  }
  if (options.tools !== undefined) characters += JSON.stringify(options.tools).length
  return Math.ceil(characters / 4)
}

/**
 * Re-routed options that carry the marker. The spread creates a mutable copy;
 * the loop's own options may be deep-frozen.
 *
 * The copy drops `reasoningEffort`. It is a cloud control: the local providers
 * this plugin registers never advertise `reasoning`, and the harness rejects a
 * request that sets one with `UNSUPPORTED_REASONING_EFFORT` *before* the
 * adapter is called. Keeping it would make every local attempt fail and fall
 * back, which is exactly what the live profile showed.
 * @param options - the original request.
 * @param decision - the local route.
 * @returns a new options object addressed to the local route.
 */
function rerouteOptions(options: GenerateOptions<string>, decision: RouteDecision): GenerateOptions<string> {
  const routed: GenerateOptions<string> = {
    ...options,
    provider: decision.provider,
    model: decision.model,
  }
  delete routed.reasoningEffort
  Object.defineProperty(routed, ROUTED_MARKER, { value: true, enumerable: false })
  return routed
}

/** Read a failure code from an unknown throw. */
function failureCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Stream a locally-routed request with the rule's fallback policy.
 *
 * - Local content that starts is forwarded; a later failure is rethrown.
 * - A failure before the first visible token is retried on the cloud only
 *   when `policy` is `cloud`; otherwise it is rethrown (fail closed).
 * - A caller cancellation never falls back.
 * - `IMAGE_OFFLOAD_REQUIRED` is always rethrown: it is the official
 *   image-offload circuit asking this same route to retry without images, and
 *   a cloud call would skip the circuit while leaking a local-only request.
 *
 * @param streamLocal - produces the local stream for a re-routed request.
 * @param options - the original request.
 * @param decision - the local route to take.
 * @param next - the cloud continuation of the waterfall.
 * @param policy - fallback policy for this rule.
 * @param io - optional routing-event observer.
 * @returns the effective chunk stream.
 */
export async function* routeLocal(
  streamLocal: (options: GenerateOptions<string>) => AsyncIterable<StreamChunk>,
  options: GenerateOptions<string>,
  decision: RouteDecision,
  next: () => AsyncIterable<StreamChunk>,
  policy: FallbackPolicy = decision.onFailure,
  io: RouteIO = {},
): AsyncGenerator<StreamChunk> {
  const upstream = streamLocal(rerouteOptions(options, decision))
  const emit = (event: Omit<RouteEvent, 'provider' | 'model'>): void => {
    io.onEvent?.({ ...event, provider: decision.provider, model: decision.model })
  }
  emit({ kind: 'routed' })

  const failClosed = (reason: string, code?: string): never => {
    emit({ kind: 'failed', reason, ...code === undefined ? {} : { code } })
    throw new LlmError(
      `local route ${decision.provider}/${decision.model} failed before producing content `
      + `(${reason}); onFailure is "error", so the request was not sent to the cloud`,
      'HTTP_502',
    )
  }

  const fallBack = (reason: string, code?: string): void => {
    emit({ kind: 'fallback', reason, ...code === undefined ? {} : { code } })
  }

  let producedContent = false
  const pending: StreamChunk[] = []
  try {
    for await (const chunk of upstream) {
      if (producedContent) {
        yield chunk
        continue
      }
      if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
          if (isImageOffloadRequired(chunk.reason.failure)) {
            throw LlmError.fromFailure(chunk.reason.failure)
          }
          // Overflow recovery is the harness's job: forward the failure so its
          // compaction engine can compact and retry, never answer it remotely.
          if (isContextWindowExceeded(chunk.reason.failure)) {
            throw LlmError.fromFailure(chunk.reason.failure)
          }
          // A cancelled request is the caller's decision: forward the terminal
          // chunk instead of starting a cloud call the caller did not ask for.
          if (chunk.reason.kind === 'aborted' || options.signal?.aborted === true) {
            yield chunk
            return
          }
          const code = chunk.reason.failure.code
          const reason = code === undefined ? 'local provider error' : `local provider error ${code}`
          if (policy === 'error') failClosed(reason, code)
          fallBack(reason, code)
          yield* next()
          return
        }
        yield chunk
        return
      }
      pending.push(chunk)
      if (isTokenDelta(chunk)) {
        producedContent = true
        for (const buffered of pending) yield buffered
        pending.length = 0
      }
    }
    // Stream ended without a finish chunk — flush whatever was buffered.
    for (const buffered of pending) yield buffered
  } catch (error) {
    if (producedContent) {
      for (const buffered of pending) yield buffered
      throw error
    }
    if (isImageOffloadRequired(error as { code?: string } | undefined)) throw error
    if (isContextWindowExceeded(error as { code?: string } | undefined)) throw error
    if (options.signal?.aborted === true || failureCodeOf(error) === 'ABORTED') throw error
    const code = failureCodeOf(error)
    const reason = error instanceof Error ? error.message : String(error)
    if (policy === 'error') failClosed(reason, code)
    fallBack(reason, code)
    yield* next()
  }
}
