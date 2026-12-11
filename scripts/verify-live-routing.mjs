/**
 * Live routing verification: mounts the SHIPPED artifact (`lib/index.js`, the
 * file the Desktop host loads) over the real host services, registers a fake
 * cloud adapter that answers "CLOUD", and drives `ctx.llm.stream` twice with
 * the route config read from the profile patch.
 *
 * Expected:
 *   purpose: compaction -> the local Ollama model answers (routing happened)
 *   no purpose          -> the fake cloud adapter answers (no re-route)
 *
 * Requires a running Ollama with the configured model. Prints one JSON line and
 * exits non-zero when an expectation fails.
 */
import { readFileSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as plugin from '../lib/index.js'

/** Answers with a fixed marker, and never touches a network. */
class CloudProbe extends LlmAdapter {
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
    yield { type: 'text-delta', index: 0, text: 'CLOUD' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

const config = JSON.parse(readFileSync('/tmp/dsh-local-router-config.json', 'utf8'))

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
ctx.llm.registerAdapter(['cloud-probe'], new CloudProbe())
await ctx.plugin(plugin, config)

const message = () => createUserMessage({
  content: [{ type: 'text', text: 'Reply with exactly: LOCAL_OK' }],
  source: { kind: 'user' },
})

/** @param {AsyncIterable<{type: string, text?: string}>} stream */
async function collect(stream) {
  let text = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
  }
  return text
}

const started = Date.now()
const routed = await collect(ctx.llm.stream({
  provider: 'cloud-probe',
  model: 'probe',
  purpose: 'compaction',
  messages: [message()],
  maxTokens: 32,
}))
const routedMs = Date.now() - started

const plain = await collect(ctx.llm.stream({
  provider: 'cloud-probe',
  model: 'probe',
  messages: [message()],
  maxTokens: 32,
}))

const result = {
  config,
  routed_text: routed,
  routed_ms: routedMs,
  plain_text: plain,
  routed_locally: routed.length > 0 && routed !== 'CLOUD',
  passthrough_to_cloud: plain === 'CLOUD',
}
console.log(JSON.stringify(result))
if (!result.routed_locally || !result.passthrough_to_cloud) process.exit(1)
