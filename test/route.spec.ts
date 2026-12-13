/**
 * Routing decision and streaming fallback for `dsh-local-router`.
 *
 * The cases below pin the behaviour that differs from upstream:
 * keyword scopes (latest user turn by default), any/all/none keywords,
 * validated local targets, the re-entry marker, and the per-rule
 * `cloud`/`error` fallback policy.
 * @module dsh-local-router/test/route.spec
 */

import { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it, vi } from 'vitest'
import { resolveConfig } from '../src/config.ts'
import type { ResolvedRouteRule, RouteRule } from '../src/config.ts'
import { decideRoute, estimatedRequestTokens, isImageOffloadRequired, isRouted, requestText, routeLocal, ruleMatches } from '../src/route.ts'
import type { RouteEvent } from '../src/route.ts'

// Host-shaped GenerateOptions: the purpose union is augmentable, so the
// fixture asserts between mutually assignable shapes.
function options(overrides: Partial<GenerateOptions<string>> = {}): GenerateOptions {
  return {
    provider: 'deepseek',
    model: 'deepseek-v4',
    messages: [createUserMessage({ content: [{ type: 'text', text: 'handle this confidential document offline' }], source: { kind: 'user' } })],
    ...overrides,
  } as GenerateOptions
}

/** Build one resolved rule through the real resolver, so defaults apply. */
function rule(spec: RouteRule): ResolvedRouteRule {
  return resolveConfig({ route: [spec] }).route[0]!
}

function userMessage(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

async function* collect(stream: AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk> {
  for await (const chunk of stream) yield chunk
}

const DECISION = { provider: 'ollama', model: 'local', onFailure: 'cloud' } as const

describe('scopedText and ruleMatches', () => {
  it('reads only the latest user turn by default', () => {
    const request = options({
      system: 'confidential policy applies to every request',
      messages: [
        userMessage('the confidential kickoff brief'),
        userMessage('now write the changelog entry'),
      ],
    })
    const ruleSpec = rule({ model: 'local', anyKeywords: ['confidential'] })
    expect(ruleMatches(ruleSpec, request)).toBe(false)
  })

  it('ignores the system prompt for user scope but sees it for transcript scope', () => {
    const request = options({ system: 'always work offline', messages: [userMessage('write the changelog')] })
    expect(ruleMatches(rule({ model: 'local', anyKeywords: ['offline'] }), request)).toBe(false)
    expect(ruleMatches(rule({ model: 'local', anyKeywords: ['offline'], scope: 'transcript' }), request)).toBe(true)
  })

  it('keeps the upstream whole-transcript text available through requestText', () => {
    expect(requestText(options({ system: 'be terse' }))).toContain('be terse')
    expect(requestText(options())).toContain('confidential')
  })

  it('matches purpose, anyKeywords (case-insensitive), and always', () => {
    expect(ruleMatches(rule({ model: 'local', always: true }), options())).toBe(true)
    expect(ruleMatches(rule({ model: 'local', purpose: 'compaction' }), options({ purpose: 'compaction' }))).toBe(true)
    expect(ruleMatches(rule({ model: 'local', anyKeywords: ['CONFIDENTIAL'] }), options())).toBe(true)
    expect(ruleMatches(rule({ model: 'local', anyKeywords: ['nomatch'] }), options())).toBe(false)
  })

  it('prices text, reasoning, tool calls, and tool schemas for a capacity check', () => {
    const request = options({
      system: 'x'.repeat(400),
      messages: [userMessage('y'.repeat(400))],
      tools: [{ name: 'read', description: 'd', parameters: { type: 'object', properties: {} } }],
    })
    expect(estimatedRequestTokens(request)).toBeGreaterThanOrEqual(200)
  })

  it('requires every allKeywords entry and rejects noneKeywords', () => {
    const both = rule({ model: 'local', allKeywords: ['confidential', 'offline'] })
    expect(ruleMatches(both, options())).toBe(true)
    expect(ruleMatches(both, options({ messages: [userMessage('confidential only')] }))).toBe(false)

    const blanket = rule({ model: 'local', always: true, noneKeywords: ['public'] })
    expect(ruleMatches(blanket, options())).toBe(true)
    expect(ruleMatches(blanket, options({ messages: [userMessage('public changelog')] }))).toBe(false)
  })

  it('ANDs a purpose with keyword constraints', () => {
    const r = rule({ model: 'local', purpose: 'compaction', anyKeywords: ['confidential'] })
    expect(ruleMatches(r, options({ purpose: 'compaction' }))).toBe(true)
    expect(ruleMatches(r, options({ purpose: 'compaction', messages: [userMessage('public')] }))).toBe(false)
    expect(ruleMatches(r, options({ purpose: 'session-title' }))).toBe(false)
  })
})

describe('decideRoute', () => {
  it('never re-routes a request already on the ollama provider', () => {
    const resolved = resolveConfig({ route: [{ model: 'local', always: true }] })
    expect(decideRoute(options({ provider: 'ollama' }), resolved)).toBeUndefined()
  })

  it('returns undefined when no rule matches', () => {
    const resolved = resolveConfig({ route: [{ model: 'local', anyKeywords: ['nomatch'] }] })
    expect(decideRoute(options(), resolved)).toBeUndefined()
  })

  it('returns the first matching rule and its fallback policy', () => {
    const resolved = resolveConfig({
      route: [
        { model: 'first', anyKeywords: ['confidential'], onFailure: 'error' },
        { model: 'second', always: true },
      ],
    })
    expect(decideRoute(options(), resolved)).toEqual({ provider: 'ollama', model: 'first', onFailure: 'error' })
  })

  it('routes to a configured OpenAI-compatible backend by provider', () => {
    const resolved = resolveConfig({
      backends: [{ name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' }],
      route: [{ model: 'qwen', provider: 'openai:lmstudio', always: true }],
    })
    expect(decideRoute(options(), resolved)).toEqual({ provider: 'openai:lmstudio', model: 'qwen', onFailure: 'cloud' })
  })

  it('never re-routes a request already on a backend provider', () => {
    const resolved = resolveConfig({
      backends: [{ name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' }],
      route: [{ model: 'qwen', always: true }],
    })
    expect(decideRoute(options({ provider: 'openai:lmstudio' }), resolved)).toBeUndefined()
  })

  it('never re-routes an already re-routed request (marker guard)', () => {
    const resolved = resolveConfig({ route: [{ model: 'local', always: true }] })
    const marked = { ...options() }
    Object.defineProperty(marked, Symbol.for('dsh-local-router.routed'), { value: true })
    expect(isRouted(marked)).toBe(true)
    expect(decideRoute(marked, resolved)).toBeUndefined()
  })
})

describe('isImageOffloadRequired', () => {
  it('matches only the official offload code', () => {
    expect(isImageOffloadRequired({ code: 'IMAGE_OFFLOAD_REQUIRED' })).toBe(true)
    expect(isImageOffloadRequired({ code: 'SERVER' })).toBe(false)
    expect(isImageOffloadRequired(undefined)).toBe(false)
  })
})

describe('routeLocal', () => {
  it('falls back to the cloud when local fails before producing content', async () => {
    async function* failLocal(): AsyncGenerator<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'down', code: 'SERVER' } } }
    }
    async function* cloud(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const events: RouteEvent[] = []
    const chunks: StreamChunk[] = []
    for await (const chunk of routeLocal(() => failLocal(), options(), DECISION, () => cloud(), 'cloud', {
      onEvent: event => events.push(event),
    })) chunks.push(chunk)
    expect(chunks).toContainEqual({ type: 'text-delta', index: 0, text: 'cloud' })
    expect(events.map(event => event.kind)).toEqual(['routed', 'fallback'])
    expect(events[1]!.provider).toBe('ollama')
  })

  it('fails closed when the policy is error, without touching the cloud', async () => {
    async function* failLocal(): AsyncGenerator<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'down', code: 'SERVER' } } }
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const consume = async (): Promise<void> => {
      for await (const _chunk of routeLocal(() => failLocal(), options(), { ...DECISION, onFailure: 'error' }, () => cloud(), 'error')) {
        // drain
      }
    }
    await expect(consume()).rejects.toMatchObject({ code: 'HTTP_502' })
    expect(cloud).not.toHaveBeenCalled()
  })

  it('drops a cloud reasoning control before the local call', async () => {
    // The harness rejects a request that sets reasoningEffort for a model
    // without the capability, before the adapter runs; keeping it here made
    // every local attempt fail with UNSUPPORTED_REASONING_EFFORT and fall back.
    const seen: Array<GenerateOptions<string>> = []
    async function* local(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'local' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const request = options({ reasoningEffort: 'high' as never })
    for await (const _chunk of routeLocal(
      reRouted => { seen.push(reRouted); return local() },
      request,
      DECISION,
      () => { throw new Error('cloud must not run') },
    )) {
      // drain
    }
    expect(seen).toHaveLength(1)
    expect(seen[0]!.reasoningEffort).toBeUndefined()
    expect(seen[0]!.provider).toBe('ollama')
    expect(seen[0]!.model).toBe('local')
    // The caller's request is untouched.
    expect((request as { reasoningEffort?: string }).reasoningEffort).toBe('high')
  })

  it('never falls back for a cancelled request', async () => {
    async function* abortedLocal(): AsyncGenerator<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORTED' } } }
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const chunks: StreamChunk[] = []
    for await (const chunk of routeLocal(() => abortedLocal(), options(), DECISION, () => cloud())) chunks.push(chunk)
    expect(cloud).not.toHaveBeenCalled()
    expect(chunks[0]).toMatchObject({ type: 'finish', reason: { kind: 'aborted' } })
  })

  it('never answers an IMAGE_OFFLOAD_REQUIRED finish with a silent cloud call', async () => {
    async function* offloadRequired(): AsyncGenerator<StreamChunk> {
      yield {
        type: 'finish',
        reason: { kind: 'error', failure: { message: 'images must be offloaded', code: 'IMAGE_OFFLOAD_REQUIRED' } },
      }
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const consume = async (): Promise<void> => {
      for await (const _chunk of routeLocal(() => offloadRequired(), options(), DECISION, () => cloud())) {
        // drain
      }
    }
    await expect(consume()).rejects.toMatchObject({ code: 'IMAGE_OFFLOAD_REQUIRED' })
    expect(cloud).not.toHaveBeenCalled()
  })

  it('never answers a thrown IMAGE_OFFLOAD_REQUIRED with a silent cloud call', async () => {
    async function* throwOffload(): AsyncGenerator<StreamChunk> {
      throw new LlmError('images must be offloaded', 'IMAGE_OFFLOAD_REQUIRED')
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const consume = async (): Promise<void> => {
      for await (const _chunk of routeLocal(() => throwOffload(), options(), DECISION, () => cloud())) {
        // drain
      }
    }
    await expect(consume()).rejects.toMatchObject({ code: 'IMAGE_OFFLOAD_REQUIRED' })
    expect(cloud).not.toHaveBeenCalled()
  })

  it('never answers a context overflow with a silent cloud call', async () => {
    // CONTEXT_WINDOW_EXCEEDED is the harness's recoverable-overflow signal: its
    // compaction engine compacts and retries. A cloud fallback here would both
    // skip compaction and leak a locally routed request.
    async function* overflow(): AsyncGenerator<StreamChunk> {
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { message: 'request exceeds the available context size', code: 'CONTEXT_WINDOW_EXCEEDED' },
        },
      }
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const consume = async (): Promise<void> => {
      for await (const _chunk of routeLocal(() => overflow(), options(), DECISION, () => cloud())) {
        // drain
      }
    }
    await expect(consume()).rejects.toMatchObject({ code: 'CONTEXT_WINDOW_EXCEEDED' })
    expect(cloud).not.toHaveBeenCalled()
  })

  it('never answers a thrown context overflow with a silent cloud call', async () => {
    async function* throwOverflow(): AsyncGenerator<StreamChunk> {
      throw new LlmError('request exceeds the available context size', 'CONTEXT_WINDOW_EXCEEDED')
    }
    const cloud = vi.fn(async function* cloudStream(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    })
    const consume = async (): Promise<void> => {
      for await (const _chunk of routeLocal(() => throwOverflow(), options(), DECISION, () => cloud())) {
        // drain
      }
    }
    await expect(consume()).rejects.toMatchObject({ code: 'CONTEXT_WINDOW_EXCEEDED' })
    expect(cloud).not.toHaveBeenCalled()
  })

  it('forwards local content once it has started', async () => {
    async function* goodLocal(): AsyncGenerator<StreamChunk> {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'local' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    async function* cloud(): AsyncGenerator<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: 'cloud' }
    }
    const chunks: StreamChunk[] = []
    for await (const chunk of routeLocal(() => goodLocal(), options(), DECISION, () => cloud())) chunks.push(chunk)
    expect(chunks).toContainEqual({ type: 'text-delta', index: 0, text: 'local' })
    expect(chunks).not.toContainEqual({ type: 'text-delta', index: 0, text: 'cloud' })
  })

  it('re-routes the request to the chosen provider and marks it as routed', async () => {
    const seen: Array<{ provider: string; model: string; routed: boolean }> = []
    async function* local(): AsyncGenerator<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const streamLocal = (opts: GenerateOptions<string>): AsyncIterable<StreamChunk> => {
      seen.push({ provider: opts.provider, model: opts.model, routed: isRouted(opts) })
      return collect(local())
    }
    for await (const _chunk of routeLocal(streamLocal, options(), DECISION, () => collect(local()))) { /* drain */ }
    expect(seen).toEqual([{ provider: 'ollama', model: 'local', routed: true }])
  })

  it('re-routes to a backend provider when the decision names one', async () => {
    const seen: Array<{ provider: string; model: string }> = []
    async function* local(): AsyncGenerator<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const streamLocal = (opts: GenerateOptions<string>): AsyncIterable<StreamChunk> => {
      seen.push({ provider: opts.provider, model: opts.model })
      return collect(local())
    }
    const decision = { provider: 'openai:lmstudio', model: 'qwen', onFailure: 'cloud' } as const
    for await (const _chunk of routeLocal(streamLocal, options(), decision, () => collect(local()))) { /* drain */ }
    expect(seen).toEqual([{ provider: 'openai:lmstudio', model: 'qwen' }])
  })
})
