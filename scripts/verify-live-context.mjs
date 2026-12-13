/**
 * Live verification of the zero-config local-model path against the SHIPPED
 * artifact (`lib/index.js`) and a real Ollama server.
 *
 * Exercises what a freshly installed bundle relies on with no `models`
 * mapping: discovery of the installed library, the real window resolved from a
 * tag's pinned `num_ctx` / the architecture maximum, the compaction allowance
 * the harness sees on top of it, the matching `num_ctx` sent on the wire,
 * `truncate: false`, and the context-overflow 400 classified as
 * `CONTEXT_WINDOW_EXCEEDED` (the harness's compaction-recovery signal).
 *
 * Prints one JSON line and exits non-zero when any expectation fails.
 * Requires a running Ollama with `qwen2.5:3b` (override with OLLAMA_MODEL).
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { OllamaAdapter, resolveConfig } from '../lib/index.js'

const BASE_URL = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'
const SMALL_MODEL = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b'
const results = []

function record(name, ok, detail) {
  results.push({ name, ok, detail })
}

async function show(model) {
  const response = await fetch(`${BASE_URL}/api/show`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: model }),
  })
  return response.ok ? response.json() : undefined
}

function expectedWindow(shown, cap = 65_536) {
  const pinned = /^\s*num_ctx\s+(\d+)\s*$/mu.exec(shown?.parameters ?? '')
  if (pinned !== null) return Number(pinned[1])
  const info = shown?.model_info ?? {}
  for (const [key, value] of Object.entries(info)) {
    if ((key === 'context_length' || key.endsWith('.context_length')) && Number.isInteger(value) && value > 0) {
      return Math.min(value, cap)
    }
  }
  return 8192
}

const chatBodies = []
function tracingFetch(real, sink) {
  return async (url, init) => {
    if (String(url).includes('/api/chat')) {
      try {
        sink.push(JSON.parse(String(init?.body)))
      } catch {
        // A non-JSON body is not one of ours; let the call proceed untouched.
      }
    }
    return real(url, init)
  }
}

try {
  const tags = await (await fetch(`${BASE_URL}/api/tags`)).json()
  const installed = (tags.models ?? []).map(model => model.name)
  const adapter = new OllamaAdapter({
    config: () => resolveConfig({ autoContextWindow: 65_536 }),
    fetchImpl: tracingFetch(globalThis.fetch, chatBodies),
  })
  const exact = new OllamaAdapter({
    config: () => resolveConfig({ autoContextWindow: 65_536, compactionHeadroom: 0 }),
  })

  const listed = (await adapter.listModels('ollama')).map(model => model.id).sort()
  record(
    'discovery lists the installed library with no models config',
    installed.length > 0 && installed.every(name => listed.includes(name)),
    `installed [${installed.join(', ')}] -> advertised [${listed.join(', ')}]`,
  )

  for (const name of installed.slice(0, 4)) {
    const shown = await show(name)
    const expected = expectedWindow(shown)
    const real = (await exact.resolveModel('ollama', name)).context?.contextWindow
    record(`real window for ${name}`, real === expected, `real ${real}, expected ${expected}`)
    const advertised = (await adapter.resolveModel('ollama', name)).context?.contextWindow
    record(
      `compaction allowance for ${name}`,
      advertised === expected + 65_536,
      `advertised ${advertised}, expected ${expected} + 65536`,
    )
  }

  // The wire window must equal the advertised one; truncate stays off so an
  // over-long prompt fails loudly instead of silently losing the system prompt.
  await adapter.resolveModel('ollama', SMALL_MODEL)
  const chat = (async () => {
    for await (const _chunk of adapter.stream({
      provider: 'ollama',
      model: SMALL_MODEL,
      messages: [createUserMessage({ content: [{ type: 'text', text: 'say OK' }], source: { kind: 'user' } })],
      maxTokens: 8,
    })) {
      // drain
    }
  })()
  await chat.catch(() => undefined)
  const body = chatBodies.at(-1)
  const real = (await exact.resolveModel('ollama', SMALL_MODEL)).context?.contextWindow
  record(
    'chat pins num_ctx to the real window',
    body?.options?.num_ctx === real,
    `num_ctx ${body?.options?.num_ctx}, real ${real}`,
  )
  record(
    'chat disables silent truncation',
    body?.truncate === false,
    `truncate ${String(body?.truncate)}`,
  )

  // A prompt that cannot fit must arrive as the harness's recoverable code.
  const tiny = new OllamaAdapter({
    config: () => resolveConfig({
      compactionHeadroom: 0,
      models: [{ name: 'tiny-window', model: SMALL_MODEL, contextWindow: 512, maxTokens: 16 }],
    }),
    fetchImpl: globalThis.fetch,
  })
  await tiny.resolveModel('ollama', 'tiny-window')
  let overflowCode = 'none'
  try {
    for await (const _chunk of tiny.stream({
      provider: 'ollama',
      model: 'tiny-window',
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'word '.repeat(4000) }],
        source: { kind: 'user' },
      })],
      maxTokens: 8,
    })) {
      // drain
    }
  } catch (error) {
    overflowCode = error?.code ?? 'unknown'
  }
  record(
    'an over-long prompt is CONTEXT_WINDOW_EXCEEDED, not a silent truncation',
    overflowCode === 'CONTEXT_WINDOW_EXCEEDED',
    `code ${overflowCode}`,
  )
} catch (error) {
  record('live context verification', false, error instanceof Error ? error.message : String(error))
}

const passed = results.filter(result => result.ok).length
console.log(JSON.stringify({ live: { baseURL: BASE_URL, model: SMALL_MODEL }, passed, total: results.length, results }))
process.exit(passed === results.length ? 0 : 1)
