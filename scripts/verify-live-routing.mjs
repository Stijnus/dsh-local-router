/**
 * Live routing verification against the SHIPPED artifact (`lib/index.js`, the
 * file a host loads) and a real Ollama server.
 *
 * Every hardened feature is exercised end to end, not only in unit tests:
 * purpose routing, scoped keywords (any/all/none), `always`, the sticky-turn
 * scope regression, both fallback policies against a dead local endpoint,
 * cancellation passthrough, and the OpenAI-compatible route through a real
 * loopback SSE server.
 *
 * Prints one JSON line and exits non-zero when any expectation fails.
 * Requires a running Ollama with the configured model.
 */
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as plugin from '../lib/index.js'

const LIVE_BASE_URL = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'
const LIVE_MODEL = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b'
const DEAD_BASE_URL = 'http://127.0.0.1:1'

/** Answers with a fixed marker, counts calls, and never touches a network. */
class CloudProbe extends LlmAdapter {
  calls = 0

  providerInfo(provider) {
    return { id: provider, name: 'Cloud probe' }
  }

  async listModels(provider) {
    return [{ provider, id: 'probe', name: 'probe' }]
  }

  async resolveModel(provider, model) {
    return { provider, id: model, name: model, context: { contextWindow: 128_000 }, defaultMaxTokens: 1024 }
  }

  async *stream() {
    this.calls += 1
    yield { type: 'text-delta', index: 0, text: 'CLOUD' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Mount the shipped plugin over real host services plus the probe. */
async function mount(config) {
  const ctx = new Context()
  for (const service of [
    LlmRuntime,
    SessionProjectionRegistry,
    SystemPrompt,
    ToolRuntime,
    NativeToolRegistry,
    CommandRuntime,
    LocalSubprocessRuntime,
  ]) {
    await ctx.plugin(service)
  }
  const cloud = new CloudProbe()
  ctx.llm.registerAdapter(['cloud-probe'], cloud)
  await ctx.plugin(plugin, config)
  return { ctx, cloud }
}

function user(text) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

async function collect(stream) {
  let text = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
  }
  return text
}

function config(overrides) {
  return {
    baseURL: LIVE_BASE_URL,
    requestTimeoutMs: 120_000,
    models: [{ name: 'local-small', model: LIVE_MODEL, contextWindow: 32768, maxTokens: 32 }],
    route: [],
    ...overrides,
  }
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  return ok
}

async function scenario(name, overrides, request, expect) {
  const { ctx, cloud } = await mount(config(overrides))
  let text
  let error
  try {
    text = await collect(ctx.llm.stream({
      provider: 'cloud-probe',
      model: 'probe',
      maxTokens: 32,
      ...request,
    }))
  } catch (failure) {
    error = failure
  }
  const outcome = await expect({ text, error, cloudCalls: cloud.calls })
  check(name, outcome.ok, outcome.detail)
  return { text, error, cloudCalls: cloud.calls }
}

// --- purpose routing -------------------------------------------------------
await scenario('purpose: compaction routes to the local model', {
  route: [{ model: 'local-small', purpose: 'compaction' }],
}, { purpose: 'compaction', messages: [user('Reply with exactly: LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text !== 'CLOUD' && text.length > 0 && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('an ordinary chat request stays on the cloud', {
  route: [{ model: 'local-small', purpose: 'compaction' }],
}, { messages: [user('Reply with exactly: LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text === 'CLOUD' && cloudCalls === 1,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

// A cloud session sets a reasoning effort. The harness rejects that for a model
// without the capability before the adapter runs, so the router must drop it on
// the local route; keeping it made every live attempt fall back.
await scenario('a cloud reasoning control does not break the local route', {
  route: [{ model: 'local-small', purpose: 'compaction' }],
}, {
  purpose: 'compaction',
  reasoningEffort: 'high',
  messages: [user('Reply with exactly: LOCAL_OK')],
}, ({ text, error, cloudCalls }) => ({
  ok: error === undefined && text !== 'CLOUD' && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (error ${error?.code ?? 'none'}, cloud calls: ${cloudCalls})`,
}))

// --- scoped keyword routing ------------------------------------------------
await scenario('anyKeywords routes a matching user turn', {
  route: [{ model: 'local-small', anyKeywords: ['confidential'] }],
}, { messages: [user('This is confidential: reply with exactly LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text !== 'CLOUD' && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('allKeywords needs every keyword', {
  route: [{ model: 'local-small', allKeywords: ['internal', 'only'] }],
}, { messages: [user('internal note: reply with exactly LOCAL_OK, not only a word')] }, ({ text, cloudCalls }) => ({
  ok: text !== 'CLOUD' && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('noneKeywords excludes an otherwise matching request', {
  route: [{ model: 'local-small', always: true, noneKeywords: ['public'] }],
}, { messages: [user('public: reply with exactly LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text === 'CLOUD' && cloudCalls === 1,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('always routes everything the exclusions allow', {
  route: [{ model: 'local-small', always: true, noneKeywords: ['public'] }],
}, { messages: [user('private: reply with exactly LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text !== 'CLOUD' && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('scope: user ignores an earlier turn (no sticky routing)', {
  route: [{ model: 'local-small', anyKeywords: ['confidential'] }],
}, {
  messages: [user('confidential setup turn'), user('now reply with exactly CLOUD_ONLY')],
}, ({ text, cloudCalls }) => ({
  ok: text === 'CLOUD' && cloudCalls === 1,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

await scenario('scope: conversation opts the earlier turn back in', {
  route: [{ model: 'local-small', anyKeywords: ['confidential'], scope: 'conversation' }],
}, {
  messages: [user('confidential setup turn'), user('reply with exactly LOCAL_OK')],
}, ({ text, cloudCalls }) => ({
  ok: text !== 'CLOUD' && cloudCalls === 0,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

// --- fallback policy -------------------------------------------------------
await scenario('onFailure: error fails closed when the local route is down', {
  baseURL: DEAD_BASE_URL,
  route: [{ model: 'local-small', purpose: 'compaction', onFailure: 'error' }],
}, { purpose: 'compaction', messages: [user('Reply with exactly LOCAL_OK')] }, ({ error, cloudCalls }) => ({
  ok: error !== undefined && cloudCalls === 0,
  detail: `error ${error?.code ?? error?.message ?? 'none'} (cloud calls: ${cloudCalls})`,
}))

await scenario('onFailure: cloud falls back when the local route is down', {
  baseURL: DEAD_BASE_URL,
  route: [{ model: 'local-small', purpose: 'compaction', onFailure: 'cloud' }],
}, { purpose: 'compaction', messages: [user('Reply with exactly LOCAL_OK')] }, ({ text, cloudCalls }) => ({
  ok: text === 'CLOUD' && cloudCalls === 1,
  detail: `${JSON.stringify(text)} (cloud calls: ${cloudCalls})`,
}))

// --- cancellation ----------------------------------------------------------
{
  const { ctx, cloud } = await mount(config({
    baseURL: DEAD_BASE_URL,
    route: [{ model: 'local-small', purpose: 'compaction', onFailure: 'cloud' }],
  }))
  const controller = new AbortController()
  controller.abort()
  let error
  let text = ''
  try {
    text = await collect(ctx.llm.stream({
      provider: 'cloud-probe',
      model: 'probe',
      purpose: 'compaction',
      messages: [user('Reply with exactly LOCAL_OK')],
      signal: controller.signal,
    }))
  } catch (failure) {
    error = failure
  }
  check(
    'a cancelled request never becomes a cloud call',
    cloud.calls === 0,
    `text ${JSON.stringify(text)}, error ${error?.code ?? error?.name ?? 'none'}, cloud calls: ${cloud.calls}`,
  )
}

// --- OpenAI-compatible backend ---------------------------------------------
{
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write('data: {"choices":[{"delta":{"content":"OPENAI_OK"},"finish_reason":null}]}\n\n')
    response.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
    response.write('data: [DONE]\n\n')
    response.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const baseURL = `http://127.0.0.1:${port}/v1`

  const { ctx, cloud } = await mount({
    backends: [{ name: 'fake', baseURL, models: [{ name: 'fake-model', model: 'fake-model' }] }],
    models: [],
    route: [{ model: 'fake-model', provider: 'openai:fake', always: true }],
  })
  let text = ''
  let error
  try {
    text = await collect(ctx.llm.stream({
      provider: 'cloud-probe',
      model: 'probe',
      maxTokens: 32,
      messages: [user('Reply with exactly OPENAI_OK')],
    }))
  } catch (failure) {
    error = failure
  }
  check(
    'openai:<name> backend routes over SSE',
    text.includes('OPENAI_OK') && cloud.calls === 0,
    `text ${JSON.stringify(text)}, error ${error?.message ?? 'none'}, cloud calls: ${cloud.calls}`,
  )
  server.closeAllConnections?.()
  await new Promise(resolve => server.close(resolve))
}

const failed = results.filter(result => !result.ok)
const summary = {
  live: { baseURL: LIVE_BASE_URL, model: LIVE_MODEL },
  passed: results.length - failed.length,
  total: results.length,
  results,
}
console.log(JSON.stringify(summary))
if (failed.length > 0) process.exit(1)
