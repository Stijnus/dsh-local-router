/**
 * Runtime discovery: installed software, listening servers, and their models
 * are reported independently so the setup panel can turn each missing piece
 * into an install link or start command.
 * @module dsh-local-router/test/runtimes.spec
 */

import { describe, expect, it } from 'vitest'
import { probeRuntimes, STARTER_MODELS } from '../src/runtimes.ts'
import type { RuntimeProbeOptions } from '../src/runtimes.ts'
import { resolveConfig } from '../src/config.ts'
import type { FetchLike } from '../src/ollama.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function fakeFetch(routes: Record<string, unknown>): FetchLike {
  return async url => {
    if (Object.hasOwn(routes, url)) return jsonResponse(routes[url])
    throw new Error(`no route: ${url}`)
  }
}

function options(overrides: Partial<RuntimeProbeOptions>): RuntimeProbeOptions {
  return {
    ollamaBaseURL: 'http://127.0.0.1:11434',
    backends: [],
    fetchImpl: fakeFetch({}),
    resolveExecutable: async () => false,
    exists: () => false,
    platform: 'darwin',
    home: '/Users/tester',
    env: {},
    timeoutMs: 200,
    ...overrides,
  }
}

describe('probeRuntimes', () => {
  it('reports Ollama models and version when the API responds', async () => {
    const runtimes = await probeRuntimes(options({
      fetchImpl: fakeFetch({
        'http://127.0.0.1:11434/api/version': { version: '0.6.0' },
        'http://127.0.0.1:11434/api/tags': {
          models: [{ name: 'qwen2.5:3b', size: 2_000_000_000 }, { name: 'llama3.2:3b' }],
        },
      }),
    }))
    const ollama = runtimes.find(runtime => runtime.id === 'ollama')!
    expect(ollama).toMatchObject({
      label: 'Ollama',
      installed: true,
      running: true,
      configured: true,
      version: '0.6.0',
      endpoint: 'http://127.0.0.1:11434',
      installUrl: 'https://ollama.com/download',
    })
    expect(ollama.models).toEqual([
      { name: 'qwen2.5:3b', size: 2_000_000_000 },
      { name: 'llama3.2:3b' },
    ])
    const lmstudio = runtimes.find(runtime => runtime.id === 'lmstudio')!
    expect(lmstudio).toMatchObject({ installed: false, running: false, configured: false, models: [] })
    expect(lmstudio.installUrl).toBe('https://lmstudio.ai/download')
    expect(lmstudio.connect).toBeUndefined()
  })

  it('treats a running Ollama server with no tags as running and empty', async () => {
    const runtimes = await probeRuntimes(options({
      fetchImpl: fakeFetch({
        'http://127.0.0.1:11434/api/version': { version: '0.6.0' },
        'http://127.0.0.1:11434/api/tags': { models: [] },
      }),
    }))
    const ollama = runtimes.find(runtime => runtime.id === 'ollama')!
    expect(ollama.running).toBe(true)
    expect(ollama.models).toEqual([])
    expect(STARTER_MODELS.length).toBeGreaterThan(0)
  })

  it('detects a running LM Studio server and offers to connect it', async () => {
    const runtimes = await probeRuntimes(options({
      fetchImpl: fakeFetch({
        'http://127.0.0.1:1234/v1/models': { data: [{ id: 'qwen2.5-7b-instruct' }] },
      }),
    }))
    const lmstudio = runtimes.find(runtime => runtime.id === 'lmstudio')!
    expect(lmstudio).toMatchObject({
      installed: true,
      running: true,
      configured: false,
      endpoint: 'http://127.0.0.1:1234/v1',
      models: [{ name: 'qwen2.5-7b-instruct' }],
      connect: { name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' },
    })
    expect(lmstudio.docsUrl).toBe('https://lmstudio.ai/docs/app/api/endpoints/openai')
  })

  it('reports installed software even when its server is down', async () => {
    const runtimes = await probeRuntimes(options({
      resolveExecutable: async command => command === 'ollama' || command === 'lms',
      exists: path => path === '/Applications/LM Studio.app',
    }))
    const ollama = runtimes.find(runtime => runtime.id === 'ollama')!
    expect(ollama).toMatchObject({ installed: true, running: false, models: [] })
    const lmstudio = runtimes.find(runtime => runtime.id === 'lmstudio')!
    expect(lmstudio).toMatchObject({ installed: true, running: false })
    expect(lmstudio.connect).toBeUndefined()
    expect(runtimes.find(runtime => runtime.id === 'vllm')).toMatchObject({ installed: false, running: false })
  })

  it('recognizes configured backends and lists custom backends separately', async () => {
    const resolved = resolveConfig({
      backends: [
        { name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1', apiKey: 'secret-token' },
        { name: 'my-server', baseURL: 'http://127.0.0.1:9001/v1' },
      ],
    })
    const authorized: string[] = []
    const fetchImpl: FetchLike = async (url, init) => {
      if (url === 'http://127.0.0.1:1234/v1/models') {
        const headers = init?.headers as Record<string, string> | undefined
        if (headers?.authorization !== undefined) authorized.push(headers.authorization)
        return jsonResponse({ data: [{ id: 'lm-model' }] })
      }
      if (url === 'http://127.0.0.1:9001/v1/models') {
        return jsonResponse({ data: [{ id: 'custom-model' }] })
      }
      throw new Error(`no route: ${url}`)
    }
    const runtimes = await probeRuntimes(options({
      backends: resolved.backends,
      fetchImpl,
    }))
    const lmstudio = runtimes.find(runtime => runtime.id === 'lmstudio')!
    expect(lmstudio).toMatchObject({
      installed: true,
      running: true,
      configured: true,
      models: [{ name: 'lm-model' }],
    })
    expect(lmstudio.connect).toBeUndefined()
    const custom = runtimes.find(runtime => runtime.id === 'backend:my-server')!
    expect(custom).toMatchObject({
      label: 'my-server',
      installed: true,
      running: true,
      configured: true,
      endpoint: 'http://127.0.0.1:9001/v1',
      models: [{ name: 'custom-model' }],
    })
    expect(authorized).toEqual(['Bearer secret-token'])
    expect(JSON.stringify(runtimes)).not.toContain('secret-token')
  })

  it('reports a configured custom backend that is down as unreachable', async () => {
    const resolved = resolveConfig({ backends: [{ name: 'my-server', baseURL: 'http://127.0.0.1:9001/v1' }] })
    const runtimes = await probeRuntimes(options({ backends: resolved.backends }))
    expect(runtimes.find(runtime => runtime.id === 'backend:my-server')).toMatchObject({
      installed: false,
      running: false,
      configured: true,
      models: [],
    })
  })

  it('does not report a configured but unreachable runtime as installed', async () => {
    const resolved = resolveConfig({
      backends: [{ name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1' }],
    })
    const runtimes = await probeRuntimes(options({ backends: resolved.backends }))
    expect(runtimes.find(runtime => runtime.id === 'lmstudio')).toMatchObject({
      installed: false,
      running: false,
      configured: true,
    })
  })

  it('does not treat a non-OpenAI JSON response as a running server', async () => {
    const runtimes = await probeRuntimes(options({
      fetchImpl: fakeFetch({
        'http://127.0.0.1:1234/v1/models': { hello: 'not OpenAI' },
        'http://127.0.0.1:8080/v1/models': { data: 'not an array' },
      }),
    }))
    expect(runtimes.find(runtime => runtime.id === 'lmstudio')).toMatchObject({
      installed: false,
      running: false,
      models: [],
    })
    expect(runtimes.find(runtime => runtime.id === 'lmstudio')!.connect).toBeUndefined()
    expect(runtimes.find(runtime => runtime.id === 'llamacpp')).toMatchObject({ running: false, models: [] })
  })

  it('reports every runtime as missing with install links instead of throwing', async () => {
    const runtimes = await probeRuntimes(options({
      fetchImpl: async () => { throw new Error('ECONNREFUSED') },
      platform: 'darwin',
    }))
    expect(runtimes.map(runtime => runtime.id)).toEqual(['ollama', 'lmstudio', 'llamacpp', 'vllm'])
    for (const runtime of runtimes) {
      expect(runtime.installed, runtime.id).toBe(false)
      expect(runtime.running, runtime.id).toBe(false)
      expect(runtime.models, runtime.id).toEqual([])
      expect(runtime.installUrl, runtime.id).toMatch(/^https:\/\//u)
    }
    expect(runtimes.find(runtime => runtime.id === 'ollama')!.installCommand).toBe('brew install ollama')
    expect(runtimes.find(runtime => runtime.id === 'llamacpp')!.installCommand).toBe('brew install llama.cpp')
    expect(runtimes.find(runtime => runtime.id === 'vllm')!.startCommand).toBeUndefined()
  })

  it('uses the Linux install command for Ollama and supports app-path detection', async () => {
    const runtimes = await probeRuntimes(options({
      platform: 'linux',
      home: '/home/tester',
      exists: path => path === '/home/tester/.lmstudio',
      fetchImpl: async () => { throw new Error('down') },
    }))
    expect(runtimes.find(runtime => runtime.id === 'ollama')!.installCommand)
      .toBe('curl -fsSL https://ollama.com/install.sh | sh')
    expect(runtimes.find(runtime => runtime.id === 'vllm')!.startCommand).toBe('vllm serve <model>')
    expect(runtimes.find(runtime => runtime.id === 'vllm')!.installCommand).toBe('pip install vllm')
    expect(runtimes.find(runtime => runtime.id === 'lmstudio')!.installed).toBe(true)
  })

  it('omits shell install commands on Windows', async () => {
    const runtimes = await probeRuntimes(options({
      platform: 'win32',
      home: 'C:\\Users\\tester',
      env: { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' },
      fetchImpl: async () => { throw new Error('down') },
    }))
    expect(runtimes.find(runtime => runtime.id === 'ollama')!.installCommand).toBeUndefined()
    expect(runtimes.find(runtime => runtime.id === 'ollama')!.installUrl).toBe('https://ollama.com/download')
    expect(runtimes.find(runtime => runtime.id === 'lmstudio')!.startCommand).toBeUndefined()
  })
})
