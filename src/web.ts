/**
 * Host HTTP surface of the routing settings section.
 *
* The browser half cannot call host services, so the Host serves two exact
* routes on the same origin the Web UI already trusts:
*
 * - `GET  /api/dsh-local-router/state`  — effective config, rules, counters,
 *   and the probed local runtimes (installed/running/models) so the settings
 *   panel can show install links and commands instead of an empty model list.
 * - `POST /api/dsh-local-router/config` — replace `route` and/or `fallback`.
 *   Also accepts `addBackend: { name, baseURL }` to register a detected
 *   OpenAI-compatible server (e.g. LM Studio) without dropping other backends.
 * - `GET  /api/dsh-local-router/version` — latest npm release for the Plugins
 *   page's version card (`?refresh=1` bypasses the five-minute cache).
 *
 * Writes go through the profile's `configEditor`, never through a direct edit
 * of `cordis.patch.yml` (see the DSH configuration guidance): the editor keeps
 * the rest of the user's file, validates the candidate and serializes writes.
 * A rejected or impossible save is reported to the client instead of being
 * claimed as saved.
 *
 * @module dsh-local-router/web
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { Config, FallbackPolicy, OpenAICompatibleBackend, ResolvedConfig, RouteRule } from './config.ts'
import { resolveConfig } from './config.ts'
import type { PersistedStats } from './stats.ts'
import { VERSION } from './version.ts'
import { createVersionProbe } from './version-check.ts'
import { STARTER_MODELS } from './runtimes.ts'
import type { RuntimeStatus, StarterModel } from './runtimes.ts'

/** Exact path the client reads routing state from. */
export const STATE_PATH = '/api/dsh-local-router/state'
/** Exact path the client posts config changes to. */
export const CONFIG_PATH = '/api/dsh-local-router/config'
/** Exact path the Plugins page's version card reads the latest release from. */
export const VERSION_PATH = '/api/dsh-local-router/version'
/** Git repository the version card links to for releases. */
export const REPOSITORY_URL = 'https://github.com/Stijnus/dsh-local-router'

/** The running package's own name/version, read from its package.json. */
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  version: string
}

/** Read the installed manifest on each request so a linked bump shows at once. */
function currentVersion(): string {
  try {
    const parsed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown }
    if (typeof parsed.version === 'string' && parsed.version !== '') return parsed.version
  } catch {
    // A missing or unreadable manifest leaves the loaded version.
  }
  return packageJson.version
}

/** Maximum accepted request body for a config change. */
const MAX_BODY_BYTES = 64 * 1024
/** Maximum number of rules the editor accepts in one save. */
const MAX_RULES = 100

/** One rule as the editor round-trips it. */
export interface EditableRule {
  model: string
  provider?: string
  purpose?: string
  anyKeywords?: string[]
  allKeywords?: string[]
  noneKeywords?: string[]
  scope?: string
  always?: boolean
  onFailure?: string
}

/** The value `GET /state` returns. Never contains an API key. */
export interface RouterState {
  version: string
  baseURL: string
  fallback: FallbackPolicy
  /**
   * Harness-visible model names the editor offers. Configured aliases come
   * first; downloaded Ollama ids the aliases do not already cover follow, so
   * the field suggests the library and not only `models:`.
   */
  models: Array<{ name: string; model: string }>
  backends: Array<{ name: string; providerId: string }>
  /** Probed local runtimes (Ollama, LM Studio, llama.cpp, vLLM, custom backends). */
  runtimes: RuntimeStatus[]
  /** Suggested Ollama starter models when a server is running with none downloaded. */
  starterModels: readonly StarterModel[]
  route: EditableRule[]
  stats: PersistedStats
}

/** The profile config editor service (`ctx.get('configEditor')`). */
export interface ConfigEditorLike {
  edit: (entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) => Promise<unknown>
}

/** Host callbacks the routes need, so they stay testable without Cordis. */
export interface WebDeps {
  /** Effective (resolved) config of the running mount. */
  readonly resolved: () => ResolvedConfig
  /** Raw config the user wrote, which a save starts from. */
  readonly raw: () => Config
  /** Counters, read on every `GET /state`. */
  readonly stats: () => PersistedStats
  /**
   * Downloaded Ollama model ids, read on each `GET /state` so the editor can
   * suggest the installed library and not only the configured aliases. A
   * rejection degrades the read: the state keeps its aliases and the user can
   * still type an id.
   */
  readonly catalog?: () => Promise<readonly { name: string }[]>
  /**
   * Probed local runtimes for the setup panel. Best effort: a rejection
   * degrades to an empty list instead of failing the settings read.
   */
  readonly runtimes?: () => Promise<readonly RuntimeStatus[]>
  /**
   * The profile row this plugin was mounted from, and the editor that owns it.
   * Optional services arrive in a child context whose `fiber.entry` is not the
   * profile row, so the mount passes them through explicitly.
   */
  readonly owner?: {
    readonly entry: unknown
    readonly editor: () => ConfigEditorLike | undefined
  }
}

/** What a save decided: a validated patch, or an HTTP rejection. */
export type SavePlan =
  | {
      readonly ok: true
      readonly patch: {
        route?: RouteRule[]
        fallback?: FallbackPolicy
        backends?: OpenAICompatibleBackend[]
      }
    }
  | { readonly ok: false; readonly status: number; readonly reason: string }

/**
 * Merge the configured aliases with the downloaded library.
 *
 * The editor field is a harness-visible model name: an alias when the user
 * declared one, otherwise the Ollama id itself (the adapter resolves an
 * unmapped name by identity). A downloaded id that is already an alias target
 * or already an alias name would be a duplicate, so it is skipped.
 *
 * @param resolved - the running mount's effective config.
 * @param discovered - downloaded Ollama ids, possibly empty.
 * @returns alias entries first, then uncovered downloaded ids.
 */
function mergeModels(
  resolved: ResolvedConfig,
  discovered: readonly { name: string }[],
): Array<{ name: string; model: string }> {
  const models = resolved.models.map(entry => ({ name: entry.name, model: entry.model }))
  const names = new Set(models.map(entry => entry.name))
  const ids = new Set(models.map(entry => entry.model))
  for (const model of discovered) {
    if (model.name.length === 0 || names.has(model.name) || ids.has(model.name)) continue
    names.add(model.name)
    ids.add(model.name)
    models.push({ name: model.name, model: model.name })
  }
  return models
}

/**
 * Serialize the running mount for the settings section.
 *
 * The Ollama library read is best effort: a down server never fails the
 * settings read, it only leaves the alias list as the suggestion set.
 */
export async function buildState(deps: WebDeps): Promise<RouterState> {
  const resolved = deps.resolved()
  const raw = deps.raw()
  const route = Array.isArray(raw.route) ? raw.route : []
  // Run the Ollama library read and the runtime probe in parallel: a down
  // server must not add its two deadlines end-to-end to the settings read.
  const [discovered, runtimes] = await Promise.all([
    deps.catalog === undefined
      ? Promise.resolve([] as readonly { name: string }[])
      : deps.catalog().catch(() => [] as readonly { name: string }[]),
    deps.runtimes === undefined
      ? Promise.resolve([] as readonly RuntimeStatus[])
      : deps.runtimes().catch(() => [] as readonly RuntimeStatus[]),
  ])
  return {
    version: VERSION,
    baseURL: resolved.baseURL,
    fallback: resolved.fallback,
    models: mergeModels(resolved, discovered),
    backends: resolved.backends.map(backend => ({ name: backend.name, providerId: backend.providerId })),
    runtimes: [...runtimes],
    starterModels: STARTER_MODELS,
    // The raw rules are what the user wrote; defaults stay implicit so a save
    // does not fill the patch with resolved values.
    route: route.map(toEditable),
    stats: deps.stats(),
  }
}

/** Strip a raw rule down to the fields the editor may round-trip. */
function toEditable(rule: RouteRule): EditableRule {
  const copy: EditableRule = { model: rule.model }
  if (rule.provider !== undefined) copy.provider = rule.provider
  if (rule.purpose !== undefined) copy.purpose = rule.purpose
  if (rule.anyKeywords !== undefined) copy.anyKeywords = [...rule.anyKeywords]
  if (rule.allKeywords !== undefined) copy.allKeywords = [...rule.allKeywords]
  if (rule.noneKeywords !== undefined) copy.noneKeywords = [...rule.noneKeywords]
  if (rule.scope !== undefined) copy.scope = rule.scope
  if (rule.always !== undefined) copy.always = rule.always
  if (rule.onFailure !== undefined) copy.onFailure = rule.onFailure
  return copy
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one optional string list, rejecting non-string members. */
function keywordList(value: unknown): string[] | undefined | false {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_RULES) return false
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 200) return false
    out.push(item)
  }
  return out
}

/**
 * Validate one rule from the browser.
 * @param value - candidate rule.
 * @returns the rule to persist, or `undefined` when the shape is invalid.
 */
export function parseRule(value: unknown): RouteRule | undefined {
  if (!isPlainObject(value)) return undefined
  if (typeof value.model !== 'string' || value.model.length === 0 || value.model.length > 200) return undefined
  const rule: RouteRule = { model: value.model }
  if (value.provider !== undefined) {
    if (typeof value.provider !== 'string' || value.provider.length === 0 || value.provider.length > 200) return undefined
    rule.provider = value.provider
  }
  if (value.purpose !== undefined) {
    if (value.purpose !== 'compaction' && value.purpose !== 'session-title') return undefined
    rule.purpose = value.purpose
  }
  if (value.scope !== undefined) {
    if (value.scope !== 'user' && value.scope !== 'conversation' && value.scope !== 'transcript') return undefined
    rule.scope = value.scope
  }
  if (value.onFailure !== undefined) {
    if (value.onFailure !== 'cloud' && value.onFailure !== 'error') return undefined
    rule.onFailure = value.onFailure
  }
  if (value.always !== undefined) {
    if (typeof value.always !== 'boolean') return undefined
    if (value.always) rule.always = true
  }
  for (const key of ['anyKeywords', 'allKeywords', 'noneKeywords'] as const) {
    const parsed = keywordList(value[key])
    if (parsed === false) return undefined
    if (parsed !== undefined && parsed.length > 0) rule[key] = parsed
  }
  return rule
}

/**
 * Decide whether a `POST /config` body is a valid change.
 *
 * The candidate is validated with the same `resolveConfig` that guards the
 * mount, so an invalid provider target, a misplaced `always` rule or a
 * malformed keyword list is rejected before anything is written.
 *
 * @param deps - the running mount.
 * @param body - the parsed request body.
 * @returns the patch to apply, or the rejection to send.
 */
export function planSave(deps: WebDeps, body: unknown): SavePlan {
  if (!isPlainObject(body)) return { ok: false, status: 400, reason: 'invalid-body' }
  const patch: { route?: RouteRule[]; fallback?: FallbackPolicy; backends?: OpenAICompatibleBackend[] } = {}
  if (Object.hasOwn(body, 'route')) {
    if (!Array.isArray(body.route) || body.route.length > MAX_RULES) {
      return { ok: false, status: 400, reason: 'invalid-route' }
    }
    const rules: RouteRule[] = []
    for (const candidate of body.route) {
      const rule = parseRule(candidate)
      if (rule === undefined) return { ok: false, status: 400, reason: 'invalid-rule' }
      rules.push(rule)
    }
    patch.route = rules
  }
  if (Object.hasOwn(body, 'fallback')) {
    if (body.fallback !== 'cloud' && body.fallback !== 'error') {
      return { ok: false, status: 400, reason: 'invalid-fallback' }
    }
    patch.fallback = body.fallback
  }
  if (Object.hasOwn(body, 'addBackend')) {
    const candidate = body.addBackend
    if (
      !isPlainObject(candidate)
      || typeof candidate.name !== 'string'
      || typeof candidate.baseURL !== 'string'
    ) {
      return { ok: false, status: 400, reason: 'invalid-backend' }
    }
    const name = candidate.name.trim()
    const baseURL = candidate.baseURL.trim()
    if (name.length === 0 || name.length > 64 || baseURL.length === 0 || baseURL.length > 500) {
      return { ok: false, status: 400, reason: 'invalid-backend' }
    }
    const existing = deps.raw().backends ?? []
    const normalize = (value: string): string => {
      try {
        return new URL(value.trim()).href.replace(/\/+$/u, '')
      } catch {
        return value.trim().replace(/\/+$/u, '')
      }
    }
    if (existing.some(backend => backend.name.trim() === name || normalize(backend.baseURL) === normalize(baseURL))) {
      return { ok: false, status: 409, reason: 'backend-exists' }
    }
    patch.backends = [...existing, { name, baseURL }]
  }
  if (patch.route === undefined && patch.fallback === undefined && patch.backends === undefined) {
    return { ok: false, status: 400, reason: 'invalid-body' }
  }

  const candidate = { ...deps.raw(), ...patch }
  try {
    resolveConfig(candidate)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'invalid-config'
    return { ok: false, status: 400, reason }
  }
  return { ok: true, patch }
}

/** Write JSON with the headers an authenticated UI request expects. */
function respond(response: ServerResponse, status: number, payload: unknown): void {
  if (response.writableEnded || response.headersSent) return
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}

/** Bounded JSON body reader. */
function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      request.resume?.()
      reject(error)
    }
    request.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        fail(new Error('body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolvePromise(text.length === 0 ? undefined : JSON.parse(text))
      } catch {
        reject(new Error('invalid-json'))
      }
    })
    request.on('error', (error: Error) => fail(error))
  })
}

function isJsonRequest(request: IncomingMessage): boolean {
  const type = request.headers['content-type']
  if (typeof type !== 'string') return false
  return type.split(';', 1)[0]?.trim().toLowerCase() === 'application/json'
}

/** The Peer an authenticated 0.3 web route receives from the host. */
type AdmittedPeer = { principal?: { kind?: string } }

/** Owner-only admission, mirroring the host's own plugin routes. */
type Admission = { rejection?: number; peer?: { principal?: { kind?: string } } }
interface ConnectionLike {
  admit: (request: IncomingMessage) => Admission
}

/**
 * Register both routes when the profile has a Web server and connection.
 * @param ctx - the plugin context (or a scoped child with the services).
 * @param deps - config and counters read on each request.
 */
export function registerWebRoutes(ctx: Context, deps: WebDeps): void {
  const connection = ctx.get('connection') as ConnectionLike | undefined
  const webServer = ctx.get('webServer') as {
    register: (route: {
      kind: 'exact'
      path: string
      auth?: 'required'
      handler: (request: IncomingMessage, response: ServerResponse, peer?: AdmittedPeer) => void
    }) => () => void
  } | undefined
  if (connection === undefined || webServer === undefined) return
  const logger = (ctx as unknown as { logger?: (name: string) => { warn: (message: string) => void } }).logger?.('local-router')
  // One probe per mount: successful registry reads are cached for five minutes
  // across every request the version card makes; errors are not cached.
  const versionProbe = createVersionProbe({
    name: packageJson.name,
    current: currentVersion,
    repository: REPOSITORY_URL,
  })

  /**
   * A route handler failure must not become the web server's bare 400: that
   * response has no body, so the settings panel can only say "unavailable".
   * Answer with JSON the client can show and keep the reason in the host log.
   */
  const guard = (
    handler: (request: IncomingMessage, response: ServerResponse, peer?: AdmittedPeer) => void | Promise<void>,
  ) => (request: IncomingMessage, response: ServerResponse, peer?: AdmittedPeer): void => {
    const fail = (error: unknown): void => {
      logger?.warn(`settings route failed: ${error instanceof Error ? error.message : String(error)}`)
      respond(response, 500, { reason: 'state-unavailable' })
    }
    try {
      const result = handler(request, response, peer)
      if (result instanceof Promise) result.catch(fail)
    } catch (error) {
      fail(error)
    }
  }

  /**
   * Owner-only admission. DSH 0.3 authenticates a route before its handler and
   * passes the admitted Peer, so no second `admit()` is attempted: that call
   * resolves `connection.authentication` through the caller's scope and throws
   * without an `inject` declaration (the web server then answers a bare 400).
   * Older hosts pass no Peer and keep the direct admission.
   */
  const admitted = (request: IncomingMessage, response: ServerResponse, peer?: AdmittedPeer): boolean => {
    if (peer !== undefined) {
      if (peer.principal?.kind !== 'owner') {
        respond(response, 403, { reason: 'forbidden' })
        return false
      }
      return true
    }
    const admission = connection.admit(request)
    if (admission.rejection !== undefined) {
      respond(response, admission.rejection, { reason: admission.rejection === 401 ? 'unauthorized' : 'forbidden' })
      return false
    }
    // Routing rules decide where the owner's text goes: owner only.
    if (admission.peer?.principal?.kind !== 'owner') {
      respond(response, 403, { reason: 'forbidden' })
      return false
    }
    return true
  }

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: STATE_PATH,
    auth: 'required',
    handler: guard((request, response, peer) => {
      if (!admitted(request, response, peer)) return
      if (request.method !== 'GET') {
        respond(response, 405, { reason: 'method-not-allowed' })
        return
      }
      void buildState(deps).then(
        state => respond(response, 200, state),
        (error: unknown) => {
          logger?.warn(`state read failed: ${error instanceof Error ? error.message : String(error)}`)
          respond(response, 500, { reason: 'state-unavailable' })
        },
      )
    }),
  }))

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: CONFIG_PATH,
    auth: 'required',
    handler: guard((request, response, peer) => {
      if (!admitted(request, response, peer)) return
      if (request.method !== 'POST') {
        respond(response, 405, { reason: 'method-not-allowed' })
        return
      }
      if (!isJsonRequest(request)) {
        respond(response, 415, { reason: 'unsupported-media-type' })
        return
      }
      void (async () => {
        const body = await readBody(request).catch(() => undefined)
        const plan = planSave(deps, body)
        if (!plan.ok) {
          respond(response, plan.status, { reason: plan.reason })
          return
        }
        const entry = deps.owner?.entry ?? (ctx.fiber as unknown as { entry?: unknown } | undefined)?.entry
        const editor = deps.owner?.editor() ?? (ctx.get('configEditor') as ConfigEditorLike | undefined)
        if (entry === undefined || editor === undefined) {
          respond(response, 409, { reason: 'configuration-cannot-be-saved' })
          return
        }
        try {
          await editor.edit(entry, current => ({ ...current, ...plan.patch }))
          // The save succeeded; a failed state read degrades to no embedded
          // state and the client reloads it from `GET /state`.
          const state = await buildState(deps).catch(() => undefined)
          respond(response, 200, { saved: true, ...state === undefined ? {} : { state } })
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'save-rejected'
          respond(response, 409, { reason })
        }
      })()
    }),
  }))

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: VERSION_PATH,
    auth: 'required',
    handler: guard((request, response, peer) => {
      if (!admitted(request, response, peer)) return
      if (request.method !== 'GET') {
        respond(response, 405, { reason: 'method-not-allowed' })
        return
      }
      const url = new URL(request.url ?? VERSION_PATH, 'http://localhost')
      const refresh = url.searchParams.get('refresh') === '1'
      void versionProbe(refresh).then(
        payload => respond(response, 200, payload),
        // Registry failures are a status value, not an HTTP error, so the card
        // can show a retryable message instead of a bare request failure.
        () => respond(response, 200, {
          name: packageJson.name,
          current: currentVersion(),
          latest: null,
          status: 'unreachable',
          registry: null,
          npmUrl: `https://www.npmjs.com/package/${packageJson.name}`,
          releaseUrl: `${REPOSITORY_URL}/releases/latest`,
          checkedAt: Date.now(),
        }),
      )
    }),
  }))
}
