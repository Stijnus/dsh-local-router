/**
 * Local runtime discovery for the settings panel and the /ollama guidance.
 *
 * Local models need a runtime installed and a model downloaded. This module
 * probes the runtimes the router knows how to talk to (Ollama on its native
 * API; LM Studio, llama.cpp, and vLLM on their OpenAI-compatible endpoints)
 * and reports both facts independently: installed software, a listening
 * server, and the models each server currently offers. Nothing here throws:
 * a down or missing runtime is a status the UI can turn into an install or
 * start instruction, never a failed settings read.
 * @module dsh-local-router/runtimes
 */

import { existsSync as fsExistsSync } from 'node:fs'
import { homedir as osHomedir } from 'node:os'
import { join } from 'node:path'
import type { ResolvedOpenAIBackend } from './config.ts'
import type { FetchLike } from './ollama.ts'

/** One model a runtime reports as available (downloaded or loadable). */
export interface RuntimeModel {
  name: string
  size?: number
}

/** One suggested starter model for a fresh Ollama install. */
export interface StarterModel {
  name: string
  note: string
}

/** Suggested models to pull after installing Ollama. */
export const STARTER_MODELS: readonly StarterModel[] = [
  { name: 'qwen2.5:3b', note: '~2 GB · quick general chat' },
  { name: 'llama3.2:3b', note: '~2 GB · lightweight assistant' },
  { name: 'gemma3:4b', note: '~3 GB · multimodal (vision)' },
]

/** Where an OpenAI-compatible runtime can be added as a backend. */
export interface RuntimeConnectTarget {
  name: string
  baseURL: string
}

/** One runtime row the settings panel renders. */
export interface RuntimeStatus {
  /** Stable id: a known runtime or `backend:<name>` for a custom backend. */
  id: string
  label: string
  installed: boolean
  running: boolean
  /** Already registered as a route target (`ollama` or a configured backend). */
  configured: boolean
  endpoint: string
  version?: string
  models: RuntimeModel[]
  installUrl?: string
  modelsUrl?: string
  docsUrl?: string
  installCommand?: string
  startCommand?: string
  /** Present when a detected server can be added as an OpenAI-compatible backend. */
  connect?: RuntimeConnectTarget
}

/** Inputs the runtime probe needs; the network, process, and filesystem edges are injectable for tests. */
export interface RuntimeProbeOptions {
  ollamaBaseURL: string
  backends: readonly ResolvedOpenAIBackend[]
  fetchImpl: FetchLike
  /** Resolve a CLI executable on PATH; resolves true when found. */
  resolveExecutable?: (command: string) => Promise<boolean>
  timeoutMs?: number
  platform?: NodeJS.Platform
  exists?: (path: string) => boolean
  home?: string
  env?: NodeJS.ProcessEnv
}

/** Default per-runtime HTTP deadline: localhost answers in milliseconds or is down. */
const DEFAULT_TIMEOUT_MS = 1_200

const LMSTUDIO_DEFAULT_URL = 'http://127.0.0.1:1234/v1'
const LLAMACPP_DEFAULT_URL = 'http://127.0.0.1:8080/v1'
const VLLM_DEFAULT_URL = 'http://127.0.0.1:8000/v1'

/** Read a JSON body within a deadline. Any non-2xx or invalid body rejects. */
async function getJson(
  url: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json', ...headers },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

/** True when at least one executable resolves on PATH. Never rejects. */
async function hasExecutable(
  resolve: RuntimeProbeOptions['resolveExecutable'],
  commands: readonly string[],
): Promise<boolean> {
  if (resolve === undefined) return false
  const found = await Promise.all(commands.map(async command => {
    try {
      return await resolve(command)
    } catch {
      return false
    }
  }))
  return found.some(Boolean)
}

/** True when any candidate path exists. Never throws. */
function anyExists(exists: (path: string) => boolean, paths: readonly string[]): boolean {
  return paths.some(path => {
    try {
      return exists(path)
    } catch {
      return false
    }
  })
}

/** Normalized base URLs compare without a trailing slash. */
function normalizedUrl(url: string): string {
  return url.replace(/\/+$/u, '')
}

/** Whether a base URL points at this machine. */
function isLoopback(baseURL: string): boolean {
  try {
    const host = new URL(baseURL).hostname.toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

/** Whether a configured backend targets a known runtime (by name or default port). */
function matchesBackend(
  backend: ResolvedOpenAIBackend,
  namePattern: RegExp,
  defaultUrl: string,
): boolean {
  if (namePattern.test(backend.name.toLowerCase())) return true
  if (!isLoopback(backend.baseURL)) return false
  try {
    const expected = new URL(defaultUrl)
    const actual = new URL(backend.baseURL)
    return actual.protocol === expected.protocol
      && actual.port === expected.port
      && normalizedUrl(actual.pathname) === normalizedUrl(expected.pathname)
  } catch {
    return false
  }
}

/** Probe an OpenAI-compatible `/models` endpoint (LM Studio, llama.cpp, vLLM). */
async function probeOpenAi(
  baseURL: string,
  apiKey: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<{ running: boolean; models: RuntimeModel[] }> {
  try {
    const headers: Record<string, string> = apiKey.length > 0 ? { authorization: `Bearer ${apiKey}` } : {}
    const body = await getJson(`${normalizedUrl(baseURL)}/models`, fetchImpl, timeoutMs, headers)
    if (typeof body !== 'object' || body === null) return { running: false, models: [] }
    const data = (body as { data?: unknown }).data
    // A valid OpenAI-compatible /models answer has a data array. Anything
    // else on this port is some other local service, not a connectable server.
    if (!Array.isArray(data)) return { running: false, models: [] }
    const models: RuntimeModel[] = []
    for (const entry of data) {
      if (typeof entry === 'object' && entry !== null) {
        const id = (entry as { id?: unknown }).id
        if (typeof id === 'string' && id.length > 0) models.push({ name: id })
      }
    }
    return { running: true, models }
  } catch {
    return { running: false, models: [] }
  }
}

/** Probe Ollama's version and tag list independently. */
async function probeOllama(
  baseURL: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<{ running: boolean; version?: string; models: RuntimeModel[] }> {
  const base = normalizedUrl(baseURL)
  const [versionResult, tagsResult] = await Promise.allSettled([
    getJson(`${base}/api/version`, fetchImpl, timeoutMs),
    getJson(`${base}/api/tags`, fetchImpl, timeoutMs),
  ])
  let version: string | undefined
  if (versionResult.status === 'fulfilled') {
    const value = (versionResult.value as { version?: unknown }).version
    if (typeof value === 'string' && value.length > 0) version = value
  }
  const models: RuntimeModel[] = []
  if (tagsResult.status === 'fulfilled') {
    const list = (tagsResult.value as { models?: unknown }).models
    if (Array.isArray(list)) {
      for (const entry of list) {
        if (typeof entry === 'object' && entry !== null) {
          const name = (entry as { name?: unknown }).name
          const size = (entry as { size?: unknown }).size
          if (typeof name === 'string' && name.length > 0) {
            models.push(typeof size === 'number' && Number.isFinite(size) ? { name, size } : { name })
          }
        }
      }
    }
  }
  const running = versionResult.status === 'fulfilled' || tagsResult.status === 'fulfilled'
  return {
    running,
    ...version === undefined ? {} : { version },
    models,
  }
}

/** Candidate app/data locations for a runtime, by platform. */
function appLocations(
  id: 'ollama' | 'lmstudio',
  platform: NodeJS.Platform,
  home: string,
  env: NodeJS.ProcessEnv,
): string[] {
  if (platform === 'darwin') {
    if (id === 'ollama') {
      return ['/Applications/Ollama.app', join(home, 'Applications', 'Ollama.app')]
    }
    return [
      '/Applications/LM Studio.app',
      join(home, 'Applications', 'LM Studio.app'),
      join(home, '.lmstudio'),
    ]
  }
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    if (id === 'ollama') {
      return [join(local, 'Programs', 'Ollama', 'ollama.exe')]
    }
    return [
      join(local, 'LM-Studio', 'LM Studio.exe'),
      join(local, 'Programs', 'LM Studio', 'LM Studio.exe'),
      join(home, '.lmstudio'),
    ]
  }
  if (id === 'ollama') {
    return ['/usr/local/bin/ollama', '/usr/bin/ollama']
  }
  return [join(home, '.lmstudio'), '/opt/LM Studio/lm-studio']
}

/**
 * Probe the known local runtimes plus every configured OpenAI-compatible
 * backend not already matched to one of them. Best effort and bounded: every
 * HTTP probe has its own deadline and every probe failure is a status.
 * @param options - endpoints, configured backends, and injectable edges.
 * @returns runtime rows in a stable order (Ollama, LM Studio, llama.cpp, vLLM, then custom backends).
 */
export async function probeRuntimes(options: RuntimeProbeOptions): Promise<RuntimeStatus[]> {
  const fetchImpl = options.fetchImpl
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? fsExistsSync
  const home = options.home ?? osHomedir()
  const env = options.env ?? process.env
  const resolveExecutable = options.resolveExecutable
  const backends = options.backends

  const lmStudioBackend = backends.find(backend =>
    matchesBackend(backend, /lm[- ]?studio/u, LMSTUDIO_DEFAULT_URL))
  const llamaBackend = backends.find(backend =>
    backend !== lmStudioBackend && matchesBackend(backend, /llama/u, LLAMACPP_DEFAULT_URL))
  const vllmBackend = backends.find(backend =>
    backend !== lmStudioBackend && backend !== llamaBackend && matchesBackend(backend, /vllm|v-llm/u, VLLM_DEFAULT_URL))
  const matched = new Set<ResolvedOpenAIBackend>([
    ...lmStudioBackend === undefined ? [] : [lmStudioBackend],
    ...llamaBackend === undefined ? [] : [llamaBackend],
    ...vllmBackend === undefined ? [] : [vllmBackend],
  ])
  const custom = backends.filter(backend => !matched.has(backend))

  const lmStudioEndpoint = lmStudioBackend?.baseURL ?? LMSTUDIO_DEFAULT_URL
  const llamaEndpoint = llamaBackend?.baseURL ?? LLAMACPP_DEFAULT_URL
  const vllmEndpoint = vllmBackend?.baseURL ?? VLLM_DEFAULT_URL

  const [
    ollamaProbe,
    lmStudioProbe,
    llamaProbe,
    vllmProbe,
    ollamaCli,
    lmsCli,
    llamaCli,
    vllmCli,
    customProbes,
  ] = await Promise.all([
    probeOllama(options.ollamaBaseURL, fetchImpl, timeoutMs),
    probeOpenAi(lmStudioEndpoint, lmStudioBackend?.apiKey ?? '', fetchImpl, timeoutMs),
    probeOpenAi(llamaEndpoint, llamaBackend?.apiKey ?? '', fetchImpl, timeoutMs),
    probeOpenAi(vllmEndpoint, vllmBackend?.apiKey ?? '', fetchImpl, timeoutMs),
    hasExecutable(resolveExecutable, ['ollama']),
    hasExecutable(resolveExecutable, ['lms', 'lm-studio']),
    hasExecutable(resolveExecutable, ['llama-server', 'llama-cli']),
    hasExecutable(resolveExecutable, ['vllm']),
    Promise.all(custom.map(backend =>
      probeOpenAi(backend.baseURL, backend.apiKey, fetchImpl, timeoutMs))),
  ])

  const ollamaInstalled = ollamaProbe.running
    || ollamaCli
    || anyExists(exists, appLocations('ollama', platform, home, env))
  const lmStudioInstalled = lmStudioProbe.running
    || lmsCli
    || anyExists(exists, appLocations('lmstudio', platform, home, env))
  const llamaInstalled = llamaProbe.running || llamaCli
  const vllmInstalled = vllmProbe.running || vllmCli

  const runtimes: RuntimeStatus[] = [
    {
      id: 'ollama',
      label: 'Ollama',
      installed: ollamaInstalled,
      running: ollamaProbe.running,
      configured: true,
      endpoint: options.ollamaBaseURL,
      ...ollamaProbe.version === undefined ? {} : { version: ollamaProbe.version },
      models: ollamaProbe.models,
      installUrl: 'https://ollama.com/download',
      modelsUrl: 'https://ollama.com/library',
      docsUrl: 'https://docs.ollama.com/quickstart',
      ...platform === 'win32'
        ? {}
        : {
            installCommand: platform === 'darwin'
              ? 'brew install ollama'
              : 'curl -fsSL https://ollama.com/install.sh | sh',
          },
      startCommand: 'ollama serve',
    },
    {
      id: 'lmstudio',
      label: 'LM Studio',
      installed: lmStudioInstalled,
      running: lmStudioProbe.running,
      configured: lmStudioBackend !== undefined,
      endpoint: lmStudioEndpoint,
      models: lmStudioProbe.models,
      installUrl: 'https://lmstudio.ai/download',
      modelsUrl: 'https://lmstudio.ai/models',
      docsUrl: 'https://lmstudio.ai/docs/app/api/endpoints/openai',
      ...lmsCli ? { startCommand: 'lms server start' } : {},
      ...lmStudioBackend !== undefined || !lmStudioProbe.running
        ? {}
        : { connect: { name: 'lmstudio', baseURL: lmStudioEndpoint } },
    },
    {
      id: 'llamacpp',
      label: 'llama.cpp',
      installed: llamaInstalled,
      running: llamaProbe.running,
      configured: llamaBackend !== undefined,
      endpoint: llamaEndpoint,
      models: llamaProbe.models,
      installUrl: 'https://github.com/ggml-org/llama.cpp',
      modelsUrl: 'https://huggingface.co/models?library=gguf',
      docsUrl: 'https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md',
      ...platform === 'darwin' ? { installCommand: 'brew install llama.cpp' } : {},
      startCommand: 'llama-server -m model.gguf',
      ...llamaBackend !== undefined || !llamaProbe.running
        ? {}
        : { connect: { name: 'llamacpp', baseURL: llamaEndpoint } },
    },
    {
      id: 'vllm',
      label: 'vLLM',
      installed: vllmInstalled,
      running: vllmProbe.running,
      configured: vllmBackend !== undefined,
      endpoint: vllmEndpoint,
      models: vllmProbe.models,
      installUrl: 'https://docs.vllm.ai/en/latest/getting_started/installation.html',
      modelsUrl: 'https://huggingface.co/models',
      docsUrl: 'https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html',
      ...platform === 'darwin'
        ? {}
        : { installCommand: 'pip install vllm', startCommand: 'vllm serve <model>' },
      ...vllmBackend !== undefined || !vllmProbe.running
        ? {}
        : { connect: { name: 'vllm', baseURL: vllmEndpoint } },
    },
  ]

  if (custom.length > 0) {
    custom.forEach((backend, index) => {
      const probe = customProbes[index]!
      runtimes.push({
        id: `backend:${backend.name}`,
        label: backend.name,
        installed: probe.running,
        running: probe.running,
        configured: true,
        endpoint: backend.baseURL,
        models: probe.models,
      })
    })
  }
  return runtimes
}
