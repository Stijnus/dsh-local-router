/**
 * Context facts for the "no extra setup" path: an installed Ollama model is
 * advertised with the window the server will actually allocate, the request
 * pins that window with `num_ctx`, and an overflow 400 is classified as the
 * harness's recoverable `CONTEXT_WINDOW_EXCEEDED` condition.
 * @module dsh-local-router/test/context.spec
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { OllamaAdapter } from '../src/adapter.ts'
import { resolveConfig } from '../src/config.ts'
import type { FetchLike } from '../src/ollama.ts'
import { contextFactsOf, httpErrorCode, isContextOverflowMessage, pinnedContextSize } from '../src/ollama.ts'
import { serializeRequest } from '../src/serialize.ts'

function options(model = 'local', overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'ollama',
    model,
    messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
    ...overrides,
  }
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

const CHAT = '{"message":{"role":"assistant","content":"ok"},"done":false}\n'
  + '{"message":{},"done":true,"done_reason":"stop"}\n'

/**
 * A fake Ollama that answers tags/show/chat. `show` is the `/api/show` body;
 * every chat request body is captured for wire assertions.
 */
function fakeOllama(show: unknown, tags: readonly string[] = ['qwen4-35b-a3b-cloudroom:64k']): {
  fetchImpl: FetchLike
  chatBodies: Array<Record<string, unknown>>
} {
  const chatBodies: Array<Record<string, unknown>> = []
  const fetchImpl: FetchLike = async (url, init) => {
    if (url.endsWith('/api/tags')) {
      return new Response(JSON.stringify({
        models: tags.map(name => ({ name, model: name, size: 1, digest: 'd' })),
      }), { status: 200 })
    }
    if (url.endsWith('/api/show')) return new Response(JSON.stringify(show), { status: 200 })
    chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return new Response(CHAT, { status: 200 })
  }
  return { fetchImpl, chatBodies }
}

describe('pinnedContextSize and contextFactsOf', () => {
  it('reads a tag-pinned num_ctx out of the parameters block', () => {
    expect(pinnedContextSize({ parameters: 'num_ctx                        65536\ntemperature                    0.7' })).toBe(65_536)
    expect(pinnedContextSize({ parameters: 'temperature 0.7' })).toBeUndefined()
    expect(pinnedContextSize({})).toBeUndefined()
  })

  it('distills vision, the architecture maximum, and the pinned size', () => {
    const facts = contextFactsOf({
      capabilities: ['tools', 'vision'],
      model_info: { 'qwen4exp.context_length': 1_048_576 },
      parameters: 'num_ctx 65536',
    })
    expect(facts).toEqual({ vision: true, nativeContext: 1_048_576, pinnedContext: 65_536 })
  })
})

describe('context overflow classification', () => {
  it('maps Ollama context-size 400s to CONTEXT_WINDOW_EXCEEDED', () => {
    const message = 'request (43698 tokens) exceeds the available context size (32768 tokens), try increasing it'
    expect(isContextOverflowMessage(message)).toBe(true)
    expect(httpErrorCode(400, message)).toBe('CONTEXT_WINDOW_EXCEEDED')
  })

  it('keeps an unrelated 400 as INVALID_REQUEST', () => {
    expect(httpErrorCode(400, 'invalid options: temperature must be in [0,2]')).toBe('INVALID_REQUEST')
    expect(httpErrorCode(500, 'request exceeds the available context size')).toBe('SERVER')
  })
})

describe('zero-config model discovery', () => {
  it('advertises every installed model without a models mapping', async () => {
    const { fetchImpl } = fakeOllama(
      { capabilities: ['tools'], model_info: { 'qwen4exp.context_length': 1_048_576 }, parameters: 'num_ctx 65536' },
      ['qwen4-35b-a3b-cloudroom:4bit', 'qwen2.5:3b'],
    )
    const adapter = new OllamaAdapter({ config: () => resolveConfig(), fetchImpl })
    const models = await adapter.listModels('ollama')
    expect(models.map(model => model.id)).toEqual(['qwen4-35b-a3b-cloudroom:4bit', 'qwen2.5:3b'])
  })

  it('keeps configured aliases and only appends unclaimed installed ids', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'] }, ['claimed:tag', 'other:tag'])
    const adapter = new OllamaAdapter({
      config: () => resolveConfig({ models: [{ name: 'local-big', model: 'claimed:tag' }] }),
      fetchImpl,
    })
    const models = await adapter.listModels('ollama')
    expect(models.map(model => model.id)).toEqual(['local-big', 'other:tag'])
  })

  it('omits discovery when autoDiscover is off', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'] }, ['other:tag'])
    const adapter = new OllamaAdapter({
      config: () => resolveConfig({ autoDiscover: false, models: [{ name: 'local' }] }),
      fetchImpl,
    })
    expect((await adapter.listModels('ollama')).map(model => model.id)).toEqual(['local'])
  })

  it('prefers a tag-pinned num_ctx over the 1M architecture maximum', async () => {
    const { fetchImpl } = fakeOllama({
      capabilities: ['tools'],
      model_info: { 'qwen4exp.context_length': 1_048_576 },
      parameters: 'num_ctx 65536',
    })
    const adapter = new OllamaAdapter({ config: () => resolveConfig({ compactionHeadroom: 0 }), fetchImpl })
    const info = await adapter.resolveModel('ollama', 'qwen4-35b-a3b-cloudroom:64k')
    expect(info.context).toEqual({ contextWindow: 65_536 })
  })

  it('caps an unpinned large model at autoContextWindow', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'], model_info: { 'qwen4exp.context_length': 1_048_576 } })
    const adapter = new OllamaAdapter({
      config: () => resolveConfig({ autoContextWindow: 32_768, compactionHeadroom: 0 }),
      fetchImpl,
    })
    const info = await adapter.resolveModel('ollama', 'qwen4-35b-a3b-cloudroom:4bit')
    expect(info.context).toEqual({ contextWindow: 32_768 })
  })

  it('lets an explicit mapping override the discovered window', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'], model_info: { 'qwen4exp.context_length': 1_048_576 } })
    const adapter = new OllamaAdapter({
      config: () => resolveConfig({
        compactionHeadroom: 0,
        models: [{ name: 'local', model: 'big:tag', contextWindow: 4096, maxTokens: 256 }],
      }),
      fetchImpl,
    })
    const info = await adapter.resolveModel('ollama', 'local')
    expect(info.context).toEqual({ contextWindow: 4096 })
    expect(info.defaultMaxTokens).toBe(256)
  })

  it('falls back to defaultContextWindow when the server reports no context', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'] })
    const adapter = new OllamaAdapter({ config: () => resolveConfig({ compactionHeadroom: 0 }), fetchImpl })
    const info = await adapter.resolveModel('ollama', 'mystery:tag')
    expect(info.context).toEqual({ contextWindow: 8192 })
  })

  it('clamps defaultMaxTokens to the advertised window', async () => {
    const { fetchImpl } = fakeOllama({ capabilities: ['tools'], model_info: { 'x.context_length': 1024 } })
    const adapter = new OllamaAdapter({
      config: () => resolveConfig({ compactionHeadroom: 0 }),
      fetchImpl,
    })
    const info = await adapter.resolveModel('ollama', 'tiny:tag')
    expect(info.context).toEqual({ contextWindow: 1024 })
    expect(info.defaultMaxTokens).toBe(1024)
  })
})

describe('num_ctx on the wire', () => {
  it('pins the real window after resolveModel', async () => {
    const { fetchImpl, chatBodies } = fakeOllama({
      capabilities: ['tools'],
      model_info: { 'qwen4exp.context_length': 1_048_576 },
      parameters: 'num_ctx 65536',
    })
    const adapter = new OllamaAdapter({ config: () => resolveConfig(), fetchImpl })
    await adapter.resolveModel('ollama', 'local')
    await collect(adapter.stream(options('local')))
    expect(chatBodies).toHaveLength(1)
    expect((chatBodies[0]!.options as Record<string, unknown>).num_ctx).toBe(65_536)
    // Ollama may not silently drop the oldest turns: a 400 is what lets the
    // harness compact and retry.
    expect(chatBodies[0]!.truncate).toBe(false)
  })

  it('omits num_ctx when numCtx is disabled', async () => {
    const { fetchImpl, chatBodies } = fakeOllama({ capabilities: ['tools'], parameters: 'num_ctx 65536' })
    const adapter = new OllamaAdapter({ config: () => resolveConfig({ numCtx: false }), fetchImpl })
    await adapter.resolveModel('ollama', 'local')
    await collect(adapter.stream(options('local')))
    expect((chatBodies[0]!.options as Record<string, unknown> | undefined)?.num_ctx).toBeUndefined()
  })

  it('omits num_ctx when no capability read happened first', async () => {
    const { fetchImpl, chatBodies } = fakeOllama({ capabilities: ['tools'], parameters: 'num_ctx 65536' })
    const adapter = new OllamaAdapter({ config: () => resolveConfig(), fetchImpl })
    await collect(adapter.stream(options('local')))
    expect((chatBodies[0]!.options as Record<string, unknown> | undefined)?.num_ctx).toBeUndefined()
  })

  it('serializes num_ctx through serializeRequest', () => {
    const body = serializeRequest(options('local'), resolveConfig(), undefined, 65_536)
    expect((body.options as Record<string, unknown>).num_ctx).toBe(65_536)
    expect(body.truncate).toBe(false)
  })

  it('restores Ollama truncation when the config allows it', () => {
    const body = serializeRequest(options('local'), resolveConfig({ truncate: true }), undefined, 65_536)
    expect(body.truncate).toBe(true)
  })
})
