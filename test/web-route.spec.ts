/**
 * Route wiring: admission, methods, media type, and the save path through the
 * profile config editor. Uses a fake Web server and connection so the handlers
 * are exercised exactly as the Host would call them.
 * @module dsh-local-router/test/web-route.spec
 */

import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIG_PATH, registerWebRoutes, STATE_PATH, VERSION_PATH } from '../src/web.ts'
import type { WebDeps } from '../src/web.ts'
import { resolveConfig } from '../src/config.ts'
import type { Config } from '../src/config.ts'

const rawConfig: Config = {
  route: [{ model: 'local-small', purpose: 'compaction' }],
  models: [{ name: 'local-small', model: 'qwen2.5:3b' }],
}

const PACKAGE_JSON = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string }
const CURRENT = PACKAGE_JSON.version
const NEXT = CURRENT.replace(/(\d+)$/, patch => String(Number(patch) + 1))
const PREVIOUS = CURRENT.replace(/(\d+)$/, patch => String(Math.max(0, Number(patch) - 1)))

afterEach(() => {
  vi.unstubAllGlobals()
})

interface Captured {
  status: number
  body: unknown
}

function harness(options: {
  principal?: string
  rejection?: number
  editor?: unknown
  catalog?: () => Promise<readonly { name: string }[]>
  admit?: () => unknown
} = {}) {
  const routes = new Map<string, (request: unknown, response: unknown, peer?: unknown) => void>()
  const saves: Array<Record<string, unknown>> = []
  const editor = options.editor ?? {
    edit: async (entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) => {
      saves.push(change({ ...(entry as Record<string, unknown>) }))
    },
  }
  const services: Record<string, unknown> = {
    webServer: {
      register: (route: { path: string; handler: (request: unknown, response: unknown, peer?: unknown) => void }) => {
        routes.set(route.path, route.handler)
        return () => routes.delete(route.path)
      },
    },
    connection: {
      admit: options.admit ?? (() => options.rejection === undefined
        ? { peer: { principal: { kind: options.principal ?? 'owner' } } }
        : { rejection: options.rejection }),
    },
    configEditor: editor,
  }
  const resolved = resolveConfig(rawConfig)
  const deps: WebDeps = {
    resolved: () => resolved,
    raw: () => rawConfig,
    stats: () => ({ routed: 2, fallbacks: 0, failures: 0 }),
    ...options.catalog === undefined ? {} : { catalog: options.catalog },
    owner: { entry: { route: rawConfig.route }, editor: () => editor as never },
  }
  const ctx = {
    effect: (register: () => () => void) => register(),
    get: (name: string) => services[name],
    fiber: { entry: { route: rawConfig.route } },
  }
  registerWebRoutes(ctx as never, deps)
  return { routes, saves }
}

/** Minimal request: an EventEmitter the handler can read a body from. */
function request(method: string, body?: unknown, contentType = 'application/json', url?: string): EventEmitter & Record<string, unknown> {
  const emitter = new EventEmitter() as EventEmitter & Record<string, unknown>
  emitter.method = method
  emitter.headers = body === undefined ? {} : { 'content-type': contentType }
  if (url !== undefined) emitter.url = url
  emitter.resume = () => {}
  // Deliver the body on the next tick so the handler's listeners are attached.
  if (body !== undefined) {
    setTimeout(() => {
      emitter.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
      emitter.emit('end')
    }, 0)
  }
  return emitter
}

function response(): { captured: Captured } & Record<string, unknown> {
  const captured: Captured = { status: 0, body: undefined }
  return {
    captured,
    headersSent: false,
    writableEnded: false,
    writeHead(status: number) { captured.status = status },
    end(payload: string) { captured.body = payload === undefined ? undefined : JSON.parse(payload) },
  }
}

async function call(
  harnessed: ReturnType<typeof harness>,
  path: string,
  req: EventEmitter,
  peer?: { principal: { kind: string } },
) {
  const route = harnessed.routes.get(path)
  if (route === undefined) throw new Error(`no route registered for ${path}`)
  const res = response()
  route(req, res, peer)
  // Let the async body read settle.
  await new Promise(resolve => setTimeout(resolve, 10))
  return res.captured
}

describe('registerWebRoutes', () => {
  it('serves state to a host-admitted owner peer without a second admit call', async () => {
    // DSH 0.3 authenticates the route and passes the Peer; calling admit()
    // again throws there because it resolves connection.authentication
    // through the caller's scope.
    const harnessed = harness({ admit: () => { throw new Error('admit must not be called for a host-admitted peer') } })
    const result = await call(harnessed, STATE_PATH, request('GET'), { principal: { kind: 'owner' } })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ fallback: 'cloud' })
  })

  it('rejects a non-owner host-admitted peer', async () => {
    const harnessed = harness()
    const result = await call(harnessed, STATE_PATH, request('GET'), { principal: { kind: 'guest' } })
    expect(result.status).toBe(403)
    expect(result.body).toEqual({ reason: 'forbidden' })
  })

  it('registers all three exact routes', () => {
    const { routes } = harness()
    expect([...routes.keys()].sort()).toEqual([CONFIG_PATH, STATE_PATH, VERSION_PATH].sort())
  })

  it('serves state to the owner', async () => {
    const harnessed = harness()
    const captured = await call(harnessed, STATE_PATH, request('GET'))
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ fallback: 'cloud', stats: { routed: 2 } })
  })

  it('adds downloaded model ids to the suggestions', async () => {
    const harnessed = harness({
      catalog: async () => [{ name: 'qwen2.5:3b' }, { name: 'gpt-oss:20b' }],
    })
    const captured = await call(harnessed, STATE_PATH, request('GET'))
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({
      models: [
        { name: 'local-small', model: 'qwen2.5:3b' },
        { name: 'gpt-oss:20b', model: 'gpt-oss:20b' },
      ],
    })
  })

  it('serves the alias list when model discovery fails', async () => {
    const harnessed = harness({
      catalog: async () => { throw new Error('ollama down') },
    })
    const captured = await call(harnessed, STATE_PATH, request('GET'))
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ models: [{ name: 'local-small', model: 'qwen2.5:3b' }] })
  })

  it('rejects a non-owner and an unauthenticated caller', async () => {
    expect((await call(harness({ principal: 'guest' }), STATE_PATH, request('GET'))).status).toBe(403)
    expect((await call(harness({ rejection: 401 }), STATE_PATH, request('GET'))).status).toBe(401)
  })

  it('rejects the wrong method and a non-JSON save', async () => {
    const harnessed = harness()
    expect((await call(harnessed, STATE_PATH, request('POST', {}))).status).toBe(405)
    expect((await call(harnessed, CONFIG_PATH, request('GET'))).status).toBe(405)
    expect((await call(harnessed, CONFIG_PATH, request('POST', {}, 'text/plain'))).status).toBe(415)
  })

  it('saves a valid change through the config editor', async () => {
    const harnessed = harness()
    const captured = await call(harnessed, CONFIG_PATH, request('POST', {
      route: [{ model: 'local-small', always: true, noneKeywords: ['public'] }],
      fallback: 'error',
    }))
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ saved: true })
    expect(harnessed.saves).toHaveLength(1)
    expect(harnessed.saves[0]).toMatchObject({ fallback: 'error' })
  })

  it('rejects an invalid rule before anything is written', async () => {
    const harnessed = harness()
    const captured = await call(harnessed, CONFIG_PATH, request('POST', {
      route: [{ model: 'x', provider: 'anthropic', always: true }],
    }))
    expect(captured.status).toBe(400)
    expect(harnessed.saves).toHaveLength(0)
  })

  it('adds a detected OpenAI-compatible backend through the config editor', async () => {
    const harnessed = harness()
    const captured = await call(harnessed, CONFIG_PATH, request('POST', {
      addBackend: { name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' },
    }))
    expect(captured.status).toBe(200)
    expect(harnessed.saves).toHaveLength(1)
    expect(harnessed.saves[0]).toMatchObject({
      backends: [{ name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' }],
    })
  })

  it('reports a missing editor instead of claiming a save', async () => {
    const harnessed = harness()
    harnessed.routes.delete(CONFIG_PATH)
    // Re-register without an editor service.
    const routes = new Map<string, (request: unknown, response: unknown, peer?: unknown) => void>()
    const services: Record<string, unknown> = {
      webServer: { register: (route: { path: string; handler: never }) => { routes.set(route.path, route.handler); return () => {} } },
      connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }) },
    }
    const ctx = { effect: (fn: () => () => void) => fn(), get: (name: string) => services[name], fiber: { entry: {} } }
    registerWebRoutes(ctx as never, {
      resolved: () => resolveConfig(rawConfig),
      raw: () => rawConfig,
      stats: () => ({ routed: 0, fallbacks: 0, failures: 0 }),
    })
    const captured = await call({ routes } as never, CONFIG_PATH, request('POST', { fallback: 'error' }))
    expect(captured.status).toBe(409)
    expect(captured.body).toEqual({ reason: 'configuration-cannot-be-saved' })
  })
})

/** Stub the two npm registries; every other fetch is an unexpected call. */
function stubRegistry(answer: (url: string) => Response | Promise<Response>): string[] {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('https://registry.npmjs.org') || url.startsWith('https://registry.npmmirror.com')) {
      calls.push(url)
      return answer(url)
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  return calls
}

function payloadOf(captured: Captured): Record<string, unknown> {
  return captured.body as Record<string, unknown>
}

describe('version route', () => {
  it('reports up to date and reuses the cached answer until refresh=1', async () => {
    const calls = stubRegistry(() => Response.json({ version: CURRENT }))
    const harnessed = harness()
    const first = await call(harnessed, VERSION_PATH, request('GET', undefined, 'application/json', VERSION_PATH))
    expect(first.status).toBe(200)
    expect(payloadOf(first)).toMatchObject({
      name: PACKAGE_JSON.name,
      current: CURRENT,
      latest: CURRENT,
      status: 'up-to-date',
      registry: 'https://registry.npmjs.org',
      npmUrl: `https://www.npmjs.com/package/${PACKAGE_JSON.name}`,
    })
    expect(typeof payloadOf(first).checkedAt).toBe('number')

    const second = await call(harnessed, VERSION_PATH, request('GET'))
    expect(payloadOf(second).checkedAt).toBe(payloadOf(first).checkedAt)
    expect(calls).toHaveLength(1)

    const refreshed = await call(harnessed, VERSION_PATH, request('GET', undefined, 'application/json', `${VERSION_PATH}?refresh=1`))
    expect(payloadOf(refreshed).status).toBe('up-to-date')
    expect(calls).toHaveLength(2)
  })

  it('reports an available update with its release link', async () => {
    stubRegistry(() => Response.json({ version: NEXT }))
    const captured = await call(harness(), VERSION_PATH, request('GET'))
    expect(payloadOf(captured)).toMatchObject({
      status: 'update-available',
      latest: NEXT,
      releaseUrl: `https://github.com/Stijnus/dsh-local-router/releases/tag/v${NEXT}`,
    })
  })

  it('reports a local copy ahead of npm', async () => {
    stubRegistry(() => Response.json({ version: PREVIOUS }))
    const captured = await call(harness(), VERSION_PATH, request('GET'))
    expect(payloadOf(captured)).toMatchObject({ status: 'ahead', current: CURRENT, latest: PREVIOUS })
  })

  it('reports a package that is not published', async () => {
    const calls = stubRegistry(() => new Response('', { status: 404 }))
    const captured = await call(harness(), VERSION_PATH, request('GET'))
    expect(payloadOf(captured)).toMatchObject({ status: 'unpublished', latest: null, registry: null })
    expect(calls).toHaveLength(2)
  })

  it('reports an unreachable registry as a status value', async () => {
    const calls = stubRegistry(() => { throw new Error('offline') })
    const captured = await call(harness(), VERSION_PATH, request('GET'))
    expect(captured.status).toBe(200)
    expect(payloadOf(captured)).toMatchObject({ status: 'unreachable', latest: null, registry: null })
    expect(calls).toHaveLength(2)
  })

  it('requires owner access and GET', async () => {
    stubRegistry(() => Response.json({ version: CURRENT }))
    const guest = await call(harness({ principal: 'guest' }), VERSION_PATH, request('GET'))
    expect(guest.status).toBe(403)
    const unauthenticated = await call(harness({ rejection: 401 }), VERSION_PATH, request('GET'))
    expect(unauthenticated.status).toBe(401)
    const hostAdmittedGuest = await call(harness(), VERSION_PATH, request('GET'), { principal: { kind: 'guest' } })
    expect(hostAdmittedGuest.status).toBe(403)
    const owner = harness()
    const post = await call(owner, VERSION_PATH, request('POST', {}))
    expect(post.status).toBe(405)
    expect(post.body).toEqual({ reason: 'method-not-allowed' })
  })
})
