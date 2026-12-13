/**
 * Config schema and resolution for `dsh-local-router`.
 *
 * Differences from the upstream `dsh-local-ai` schema, each of which fixes an
 * observed defect:
 *
 * 1. `route[].provider` is validated against this plugin's own routes
 *    (`ollama`, `openai:<configured backend>`). Upstream accepted any string;
 *    a rule targeting a cloud provider re-entered the waterfall and recursed
 *    without bound. Cloud routing is expressed by *not* matching, never by a
 *    rule.
 * 2. Keywords get explicit scopes. Upstream scanned the system prompt plus the
 *    whole transcript, so one mention of a keyword pinned every later turn to
 *    the local model, and any injected persona text participated. The default
 *    is now the latest user message.
 * 3. Keywords split into `anyKeywords` / `allKeywords` / `noneKeywords`, so
 *    "everything except …" is expressible without a sentinel keyword.
 * 4. `onFailure` per rule plus a global `fallback` policy: `cloud` (default,
 *    upstream behaviour) or `error` (fail closed for confidential routes that
 *    must never silently reach a remote provider).
 * 5. An `always` rule must be last: rules are first-match-wins, so an earlier
 *    `always` would make every later rule dead config.
 *
 * Every tunable is a validated Schemastery field changeable from cordis.yml;
 * resolution fails loud at mount rather than silently skipping a rule.
 * @module dsh-local-router/config
 */

import z from '@deepseek-ai/schemastery'

/** Which part of a request the keyword tests read. */
export type KeywordScope = 'user' | 'conversation' | 'transcript'

/** What a routed request may do when the local attempt fails before content. */
export type FallbackPolicy = 'cloud' | 'error'

/** Purpose values the host emits for auxiliary calls. */
export type RoutePurpose = 'compaction' | 'session-title'

/** One harness-visible model mapping onto an Ollama model id. */
export interface ModelMapping {
  /** Harness-visible model name (what `GenerateOptions.model` uses). */
  name: string
  /** Ollama model id; defaults to {@link name}. */
  model?: string
  /** Combined request/response context capacity in tokens. */
  contextWindow?: number
  /** Per-request output cap in tokens. */
  maxTokens?: number
  /** Default sampling temperature for this model (0..2). */
  temperature?: number
  /** Ollama thinking toggle; omitted = infer from the model id (r1/qwen3/think/reasoning). */
  think?: boolean
}

/** One local-model routing rule, matched in list order (first match wins). */
export interface RouteRule {
  /** Target harness-visible model name, resolved through the model mapping. */
  model: string
  /**
   * Target provider id; defaults to `ollama`. Must name one of this plugin's
   * routes (`ollama` or `openai:<configured backend>`) — cloud providers are
   * not valid targets.
   */
  provider?: string
  /** Route when the request purpose matches this task type. */
  purpose?: RoutePurpose
  /** Transitional alias for {@link anyKeywords}. */
  keywords?: string[]
  /** Route when at least one keyword appears in the scoped text (case-insensitive). */
  anyKeywords?: string[]
  /** Route only when every keyword appears in the scoped text (case-insensitive). */
  allKeywords?: string[]
  /** Never route when any of these appears in the scoped text (case-insensitive). */
  noneKeywords?: string[]
  /** Which text the keyword tests read; defaults to `user`. */
  scope?: KeywordScope
  /** Route every eligible request (except `noneKeywords`); only valid on the last rule. */
  always?: boolean
  /** Override the global fallback policy for this rule. */
  onFailure?: FallbackPolicy
}

/** One OpenAI-compatible local backend (LM Studio / vLLM / llama.cpp server). */
export interface OpenAICompatibleBackend {
  /** Backend name, used in the provider id `openai:<name>` and logs. */
  name: string
  /** Base URL including the `/v1` prefix, e.g. `http://127.0.0.1:1234/v1`. */
  baseURL: string
  /** Optional bearer API key (most local servers leave it empty). */
  apiKey?: string
  /** Harness-visible → backend model mappings. */
  models?: ModelMapping[]
  /** Per-request output cap used when a model has no exact value. */
  maxTokens?: number
  /** Default sampling temperature; omitted leaves the backend default. */
  temperature?: number
}

/** Raw plugin config — every field optional; {@link resolveConfig} supplies defaults. */
export interface Config {
  /** Ollama HTTP API base URL; `/api/*` paths are appended. */
  baseURL?: string
  /** Per-request HTTP timeout in milliseconds. */
  requestTimeoutMs?: number
  /** Idle timeout for `purpose: 'compaction'` requests, independent of {@link requestTimeoutMs}. */
  compactionTimeoutMs?: number
  /** Maximum concurrent generations per local provider; excess requests queue (compaction first). */
  maxConcurrentRequests?: number
  /** Maximum queue wait for a local-provider slot before the request fails to its fallback. */
  queueTimeoutMs?: number
  /** Subprocess terminate grace in milliseconds (health-check CLI). */
  graceMs?: number
  /**
   * Advertise every installed Ollama model whose id no `models` entry claims,
   * so a downloaded model is selectable without a mapping. Defaults to true.
   */
  autoDiscover?: boolean
  /**
   * Upper bound on the real context window auto-discovered models are given
   * (default 65536). A model whose architecture maximum is larger is allocated
   * at this size, so a 1M-token model does not turn every request into a giant
   * KV cache. Explicit `models[].contextWindow` values and a tag's pinned
   * `num_ctx` still win. The harness additionally sees
   * {@link compactionHeadroom}.
   */
  autoContextWindow?: number
  /**
   * Send `options.num_ctx` on each request with the real window (default
   * true). Without it Ollama keeps the model tag's own default, which can be
   * larger or smaller than the advertised window and makes the harness's
   * compaction math wrong.
   */
  numCtx?: boolean
  /**
   * Whether Ollama may silently truncate a conversation that does not fit the
   * window (Ollama's `truncate` request field). Defaults to `false`: a
   * truncated prompt silently loses the system prompt and the oldest turns,
   * while a 400 lets the harness's compaction engine compact and retry. Set
   * `true` to restore Ollama's drop-the-oldest behaviour.
   */
  truncate?: boolean
  /**
   * Tokens of compaction headroom the harness reserves. `compaction-basic`
   * defaults to 65536, and a local window at or below that can never build a
   * pressure budget: proactive compaction silently does nothing and a full
   * window overflows before the summarizer can act. The adapter therefore
   * advertises `contextWindow + compactionHeadroom` to the harness while
   * `num_ctx` keeps the real window, so compaction triggers just below the
   * real limit. Set this to the mounted preset's `headroomTokens`, or `0` to
   * report the exact window (no allowance).
   */
  compactionHeadroom?: number
  /** Context capacity used when a model has no exact value. */
  defaultContextWindow?: number
  /** Per-request output cap used when a model has no exact value. */
  maxTokens?: number
  /** Default sampling temperature; omitted leaves the provider default. */
  temperature?: number
  /** Declare and serialize image support when the model reports vision; `false` keeps the route text-only. */
  vision?: boolean
  /** Milliseconds a `/api/show` capability probe stays cached (default 30 s; 0 disables caching). */
  visionCacheTtlMs?: number
  /**
   * What a routed request does when the local attempt fails before producing
   * content. `cloud` (default) preserves the conversation at the cost of a
   * silent remote call; `error` fails closed for confidential rules.
   */
  fallback?: FallbackPolicy
  /** Harness-visible → Ollama model mappings. */
  models?: ModelMapping[]
  /** OpenAI-compatible local backends (LM Studio / vLLM / llama.cpp). */
  backends?: OpenAICompatibleBackend[]
  /** Local-model routing rules (first match wins). */
  route?: RouteRule[]
}

/** Fully resolved model mapping. */
export interface ResolvedModelMapping {
  readonly name: string
  readonly model: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  readonly temperature?: number
  readonly think?: boolean
}

/** Fully resolved routing rule. */
export interface ResolvedRouteRule {
  readonly model: string
  readonly provider: string
  readonly purpose?: RoutePurpose
  readonly anyKeywords: readonly string[]
  readonly allKeywords: readonly string[]
  readonly noneKeywords: readonly string[]
  readonly scope: KeywordScope
  readonly always: boolean
  readonly onFailure: FallbackPolicy
}

/** Fully resolved OpenAI-compatible backend. */
export interface ResolvedOpenAIBackend {
  readonly name: string
  /** The harness provider id this backend registers under (`openai:<name>`). */
  readonly providerId: string
  readonly baseURL: string
  readonly apiKey: string
  readonly defaultContextWindow: number
  readonly maxTokens: number
  readonly temperature?: number
  readonly requestTimeoutMs: number
  readonly compactionTimeoutMs: number
  readonly maxConcurrentRequests: number
  readonly queueTimeoutMs: number
  readonly models: readonly ResolvedModelMapping[]
}

/** Fully resolved config. */
export interface ResolvedConfig {
  readonly baseURL: string
  readonly requestTimeoutMs: number
  readonly compactionTimeoutMs: number
  readonly maxConcurrentRequests: number
  readonly queueTimeoutMs: number
  readonly graceMs: number
  readonly autoDiscover: boolean
  readonly autoContextWindow: number
  readonly numCtx: boolean
  readonly truncate: boolean
  readonly compactionHeadroom: number
  readonly defaultContextWindow: number
  readonly maxTokens: number
  readonly temperature?: number
  readonly vision: boolean
  readonly visionCacheTtlMs: number
  readonly fallback: FallbackPolicy
  readonly models: readonly ResolvedModelMapping[]
  readonly backends: readonly ResolvedOpenAIBackend[]
  readonly route: readonly ResolvedRouteRule[]
}

const KEYWORD_SCOPES = ['user', 'conversation', 'transcript'] as const
const FALLBACK_POLICIES = ['cloud', 'error'] as const
const ROUTE_PURPOSES = ['compaction', 'session-title'] as const

/** Schemastery schema mirroring {@link Config}; the loader validates with it. */
export const Config = z.object({
  baseURL: z.string().default('http://127.0.0.1:11434'),
  // A cold local model can spend minutes loading and prefilling before its
  // first token; the old 30 s default killed the first turn of any large model.
  requestTimeoutMs: z.number().default(300_000),
  compactionTimeoutMs: z.number().default(1_800_000),
  maxConcurrentRequests: z.number().default(2),
  queueTimeoutMs: z.number().default(30_000),
  graceMs: z.number().default(15_000),
  autoDiscover: z.boolean().default(true),
  autoContextWindow: z.number().default(65_536),
  numCtx: z.boolean().default(true),
  truncate: z.boolean().default(false),
  compactionHeadroom: z.number().default(65_536),
  defaultContextWindow: z.number().default(8192),
  maxTokens: z.number().default(4096),
  temperature: z.number(),
  vision: z.boolean().default(true),
  visionCacheTtlMs: z.number().default(30_000),
  fallback: z.union([...FALLBACK_POLICIES]).default('cloud'),
  models: z.array(z.object({
    name: z.string().required(),
    model: z.string(),
    contextWindow: z.number(),
    maxTokens: z.number(),
    temperature: z.number(),
    think: z.boolean(),
  })).default([]),
  backends: z.array(z.object({
    name: z.string().required(),
    baseURL: z.string().required(),
    apiKey: z.string(),
    models: z.array(z.object({
      name: z.string().required(),
      model: z.string(),
      contextWindow: z.number(),
      maxTokens: z.number(),
      temperature: z.number(),
      think: z.boolean(),
    })).default([]),
    maxTokens: z.number(),
    temperature: z.number(),
  })).default([]),
  route: z.array(z.object({
    model: z.string().required(),
    provider: z.string(),
    purpose: z.union([...ROUTE_PURPOSES]),
    keywords: z.array(z.string()).default([]),
    anyKeywords: z.array(z.string()).default([]),
    allKeywords: z.array(z.string()).default([]),
    noneKeywords: z.array(z.string()).default([]),
    scope: z.union([...KEYWORD_SCOPES]).default('user'),
    always: z.boolean().default(false),
    onFailure: z.union([...FALLBACK_POLICIES]),
  })).default([]),
})

/** Throw unless `value` is a positive safe integer. */
function assertPositiveInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive safe integer, got ${String(value)}`)
  }
}

/** Throw unless `value` is a non-negative safe integer (`0` disables a cache). */
function assertNonNegativeInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer, got ${String(value)}`)
  }
}

/** Throw unless `value` is a finite number in `[min, max]`. */
function assertFiniteRange(name: string, value: number, min: number, max: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new TypeError(`${name} must be a finite number in [${min}, ${max}], got ${String(value)}`)
  }
}

/**
 * Validate an http(s) URL string and normalize it to a clean base (no query,
 * no fragment, no trailing slash).
 * @param name - config key, for the error message.
 * @param value - raw URL value.
 * @returns the normalized base URL.
 */
export function normalizeBaseUrl(name: string, value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch (error) {
    throw new TypeError(`${name} must be a valid URL, got ${JSON.stringify(value)} (${error instanceof Error ? error.message : 'invalid URL'})`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TypeError(`${name} must use http(s), got ${JSON.stringify(parsed.protocol)}`)
  }
  parsed.search = ''
  parsed.hash = ''
  return parsed.href.replace(/\/+$/u, '')
}

/** Trim, reject empty, and deduplicate one resolved keyword list. */
function resolveKeywords(label: string, values: readonly string[] | undefined): readonly string[] {
  const seen = new Set<string>()
  for (const [index, raw] of (values ?? []).entries()) {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new TypeError(`${label}[${index}] must be a non-empty string`)
    }
    seen.add(raw.trim())
  }
  return [...seen]
}

/**
 * Validate raw values and fill explicit defaults. Invalid URLs, numeric
 * bounds, duplicate model names, unknown route targets, dead `always` rules,
 * or empty keyword lists throw here — misconfiguration fails loud at mount.
 * @param config - raw (possibly partial) plugin config.
 * @returns the fully resolved config.
 */
export function resolveConfig(config: Config = {}): ResolvedConfig {
  const baseURL = normalizeBaseUrl('baseURL', config.baseURL ?? 'http://127.0.0.1:11434')

  const requestTimeoutMs = config.requestTimeoutMs ?? 300_000
  assertPositiveInt('requestTimeoutMs', requestTimeoutMs)

  const compactionTimeoutMs = config.compactionTimeoutMs ?? 1_800_000
  assertPositiveInt('compactionTimeoutMs', compactionTimeoutMs)

  const maxConcurrentRequests = config.maxConcurrentRequests ?? 2
  assertPositiveInt('maxConcurrentRequests', maxConcurrentRequests)

  const queueTimeoutMs = config.queueTimeoutMs ?? 30_000
  assertPositiveInt('queueTimeoutMs', queueTimeoutMs)

  const graceMs = config.graceMs ?? 15_000
  assertPositiveInt('graceMs', graceMs)

  const autoDiscover = config.autoDiscover ?? true
  if (typeof autoDiscover !== 'boolean') throw new TypeError('autoDiscover must be a boolean')

  const autoContextWindow = config.autoContextWindow ?? 65_536
  assertPositiveInt('autoContextWindow', autoContextWindow)

  const numCtx = config.numCtx ?? true
  if (typeof numCtx !== 'boolean') throw new TypeError('numCtx must be a boolean')

  const truncate = config.truncate ?? false
  if (typeof truncate !== 'boolean') throw new TypeError('truncate must be a boolean')

  const compactionHeadroom = config.compactionHeadroom ?? 65_536
  assertNonNegativeInt('compactionHeadroom', compactionHeadroom)

  const defaultContextWindow = config.defaultContextWindow ?? 8192
  assertPositiveInt('defaultContextWindow', defaultContextWindow)

  const maxTokens = config.maxTokens ?? 4096
  assertPositiveInt('maxTokens', maxTokens)

  const temperature = config.temperature
  if (temperature !== undefined) assertFiniteRange('temperature', temperature, 0, 2)

  const vision = config.vision ?? true
  const visionCacheTtlMs = config.visionCacheTtlMs ?? 30_000
  assertNonNegativeInt('visionCacheTtlMs', visionCacheTtlMs)

  const fallback = config.fallback ?? 'cloud'
  if (!FALLBACK_POLICIES.includes(fallback)) {
    throw new TypeError(`fallback must be one of ${FALLBACK_POLICIES.join(', ')}, got ${JSON.stringify(fallback)}`)
  }

  const models = resolveMappings(config.models, 'models')

  const backends = (config.backends ?? []).map((backend, index) => {
    if (typeof backend.name !== 'string' || backend.name.trim().length === 0) {
      throw new TypeError(`backends[${index}].name must be a non-empty string`)
    }
    const name = backend.name.trim()
    if (name === DEFAULT_PROVIDER) {
      throw new TypeError(`backends[${index}].name must not be the reserved provider id ${JSON.stringify(DEFAULT_PROVIDER)}`)
    }
    if (typeof backend.baseURL !== 'string' || backend.baseURL.trim().length === 0) {
      throw new TypeError(`backends[${index}].baseURL must be a non-empty string`)
    }
    const backendBaseURL = normalizeBaseUrl(`backends[${index}].baseURL`, backend.baseURL)
    const backendMaxTokens = backend.maxTokens ?? maxTokens
    assertPositiveInt(`backends[${index}].maxTokens`, backendMaxTokens)
    const backendTemperature = backend.temperature
    if (backendTemperature !== undefined) assertFiniteRange(`backends[${index}].temperature`, backendTemperature, 0, 2)
    return {
      name,
      providerId: openaiProviderId(name),
      baseURL: backendBaseURL,
      apiKey: backend.apiKey ?? '',
      defaultContextWindow,
      maxTokens: backendMaxTokens,
      ...backendTemperature === undefined ? {} : { temperature: backendTemperature },
      requestTimeoutMs,
      compactionTimeoutMs,
      maxConcurrentRequests,
      queueTimeoutMs,
      models: resolveMappings(backend.models, `backends[${index}].models`),
    } satisfies ResolvedOpenAIBackend
  })

  const localProviders = new Set<string>([DEFAULT_PROVIDER, ...backends.map(backend => backend.providerId)])

  const route = (config.route ?? []).map((rule, index) => {
    if (typeof rule.model !== 'string' || rule.model.trim().length === 0) {
      throw new TypeError(`route[${index}].model must be a non-empty string`)
    }
    const provider = (rule.provider ?? DEFAULT_PROVIDER).trim()
    if (provider.length === 0) {
      throw new TypeError(`route[${index}].provider must be a non-empty string`)
    }
    // A cloud target here would re-enter the `llm/stream` waterfall with the
    // same text, match the same rule again, and recurse without bound. Cloud
    // routing is expressed by not matching, so reject it at mount instead.
    if (!localProviders.has(provider)) {
      throw new TypeError(
        `route[${index}].provider ${JSON.stringify(provider)} is not one of this plugin's local routes `
        + `(${[...localProviders].join(', ')}); cloud providers are not valid route targets — `
        + 'leave unmatched requests on the cloud instead',
      )
    }
    const purpose = rule.purpose
    if (purpose !== undefined && !ROUTE_PURPOSES.includes(purpose)) {
      throw new TypeError(`route[${index}].purpose must be one of ${ROUTE_PURPOSES.join(', ')}, got ${JSON.stringify(purpose)}`)
    }
    const scope = rule.scope ?? 'user'
    if (!KEYWORD_SCOPES.includes(scope)) {
      throw new TypeError(`route[${index}].scope must be one of ${KEYWORD_SCOPES.join(', ')}, got ${JSON.stringify(scope)}`)
    }
    const onFailure = rule.onFailure ?? fallback
    if (!FALLBACK_POLICIES.includes(onFailure)) {
      throw new TypeError(`route[${index}].onFailure must be one of ${FALLBACK_POLICIES.join(', ')}, got ${JSON.stringify(onFailure)}`)
    }

    const anyKeywords = resolveKeywords(`route[${index}].anyKeywords`, [
      ...(rule.keywords ?? []),
      ...(rule.anyKeywords ?? []),
    ])
    const allKeywords = resolveKeywords(`route[${index}].allKeywords`, rule.allKeywords)
    const noneKeywords = resolveKeywords(`route[${index}].noneKeywords`, rule.noneKeywords)
    const always = rule.always ?? false

    if (!always && purpose === undefined && anyKeywords.length === 0 && allKeywords.length === 0) {
      throw new TypeError(
        `route[${index}] must declare a purpose, at least one anyKeywords/allKeywords entry, or always: true`,
      )
    }
    if (always && index !== (config.route ?? []).length - 1) {
      throw new TypeError(
        `route[${index}]: an always rule must be the last route entry — rules are first-match-wins, `
        + 'so every rule after it would be unreachable',
      )
    }

    return {
      model: rule.model.trim(),
      provider,
      ...purpose === undefined ? {} : { purpose },
      anyKeywords,
      allKeywords,
      noneKeywords,
      scope,
      always,
      onFailure,
    } satisfies ResolvedRouteRule
  })

  return {
    baseURL,
    requestTimeoutMs,
    compactionTimeoutMs,
    maxConcurrentRequests,
    queueTimeoutMs,
    graceMs,
    autoDiscover,
    autoContextWindow,
    numCtx,
    truncate,
    compactionHeadroom,
    defaultContextWindow,
    maxTokens,
    ...temperature === undefined ? {} : { temperature },
    vision,
    visionCacheTtlMs,
    fallback,
    models,
    backends,
    route,
  }
}

/** The provider id routing rules target when `provider` is omitted. */
export const DEFAULT_PROVIDER = 'ollama'

/** Prefix for OpenAI-compatible backend provider ids. */
export const OPENAI_PROVIDER_PREFIX = 'openai:'

/**
 * Build the harness provider id for one OpenAI-compatible backend.
 * @param name - configured backend name.
 * @returns the `openai:<name>` provider id.
 */
export function openaiProviderId(name: string): string {
  return `${OPENAI_PROVIDER_PREFIX}${name}`
}

/**
 * Validate and normalize one model-mapping list (top-level or per-backend).
 * Duplicate harness-visible names throw; the wire id defaults to the name.
 * @param mappings - the raw mappings.
 * @param label - the config path prefix for error messages.
 * @returns the resolved mappings.
 */
function resolveMappings(mappings: ModelMapping[] | undefined, label: string): readonly ResolvedModelMapping[] {
  const seenNames = new Set<string>()
  return (mappings ?? []).map((mapping, index) => {
    if (typeof mapping.name !== 'string' || mapping.name.trim().length === 0) {
      throw new TypeError(`${label}[${index}].name must be a non-empty string`)
    }
    const name = mapping.name.trim()
    if (seenNames.has(name)) throw new TypeError(`${label}[${index}]: duplicate model name ${JSON.stringify(name)}`)
    seenNames.add(name)
    const model = (mapping.model ?? name).trim()
    if (model.length === 0) throw new TypeError(`${label}[${index}].model must be a non-empty string`)
    const contextWindow = mapping.contextWindow
    if (contextWindow !== undefined) assertPositiveInt(`${label}[${index}].contextWindow`, contextWindow)
    const modelMaxTokens = mapping.maxTokens
    if (modelMaxTokens !== undefined) assertPositiveInt(`${label}[${index}].maxTokens`, modelMaxTokens)
    const modelTemperature = mapping.temperature
    if (modelTemperature !== undefined) assertFiniteRange(`${label}[${index}].temperature`, modelTemperature, 0, 2)
    const think = mapping.think
    if (think !== undefined && typeof think !== 'boolean') throw new TypeError(`${label}[${index}].think must be a boolean`)
    return {
      name,
      model,
      ...contextWindow === undefined ? {} : { contextWindow },
      ...modelMaxTokens === undefined ? {} : { maxTokens: modelMaxTokens },
      ...modelTemperature === undefined ? {} : { temperature: modelTemperature },
      ...think === undefined ? {} : { think },
    }
  })
}

/**
 * Resolve one harness-visible model name to its Ollama model id, or return
 * `undefined` when no mapping matches (the identity mapping applies).
 * @param resolved - resolved config.
 * @param name - harness-visible model name.
 * @returns the mapped Ollama model id, or `undefined` when unmapped.
 */
export function ollamaModelOf(resolved: ResolvedConfig, name: string): string | undefined {
  const mapping = resolved.models.find(entry => entry.name === name)
  return mapping?.model
}
