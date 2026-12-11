/**
 * Persistent routing telemetry for `dsh-local-router`.
 *
 * The counters live in memory for the routing path and are written to the
 * profile's `plugin-data/dsh-local-router/stats.json` on a short debounce, so a
 * host restart or a hot reload no longer resets "how much did local routing
 * save me". The file is plugin-owned: it is never the profile patch, and a
 * corrupt or unwritable file degrades to in-memory counters instead of failing
 * the mount.
 *
 * @module dsh-local-router/stats
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

/** Routing counters reported by `/ollama` and the settings section. */
export interface RouteStats {
  /** Requests re-routed to a local model. */
  routed: number
  /** Local attempts that failed before content and were retried on the cloud. */
  fallbacks: number
  /** Local attempts that failed before content and failed closed (`onFailure: error`). */
  failures: number
  /** When the last cloud fallback happened. */
  lastFallback?: { at: string; reason: string }
  /** Reason of the last fail-closed error. */
  lastFailure?: string
}

/** On-disk record: the counters plus the window they describe. */
export interface PersistedStats extends RouteStats {
  /** ISO timestamp of the first recorded event in this counter set. */
  since?: string
  /** ISO timestamp of the most recent write. */
  updatedAt?: string
}

const DATA_DIRECTORY = 'dsh-local-router'
const FILE_NAME = 'stats.json'
const SAVE_DEBOUNCE_MS = 400

/** Resolve the current profile directory, mirroring host conventions. */
export function profileDirectory(ctx: Context): string {
  try {
    const launched = ctx.get('profileContext') as { dir?: unknown } | undefined
    if (launched !== undefined && typeof launched.dir === 'string' && isAbsolute(launched.dir)) {
      return resolve(launched.dir)
    }
  } catch {
    // A profile context that cannot be read falls through to the environment.
  }
  if (process.env.DSH_PROFILE_DIR !== undefined && process.env.DSH_PROFILE_DIR !== '') {
    return resolve(process.env.DSH_PROFILE_DIR)
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const profile = (process.env.DSH_PROFILE ?? 'web').trim() || 'web'
  return join(home, 'profiles', profile)
}

/** Default stats file for a profile directory. */
export function statsFile(profileDir: string): string {
  return join(profileDir, 'plugin-data', DATA_DIRECTORY, FILE_NAME)
}

/** Narrow an unknown parsed value to a safe counter set. */
function normalize(value: unknown): PersistedStats | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const counter = (key: string): number => {
    const raw = record[key]
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0
  }
  const text = (key: string): string | undefined => {
    const raw = record[key]
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined
  }
  const fallbackAt = text('lastFallbackAt')
  const fallbackReason = text('lastFallbackReason')
  const result: PersistedStats = {
    routed: counter('routed'),
    fallbacks: counter('fallbacks'),
    failures: counter('failures'),
  }
  if (fallbackAt !== undefined && fallbackReason !== undefined) {
    result.lastFallback = { at: fallbackAt, reason: fallbackReason }
  }
  const lastFailure = text('lastFailure')
  if (lastFailure !== undefined) result.lastFailure = lastFailure
  const since = text('since')
  if (since !== undefined) result.since = since
  const updatedAt = text('updatedAt')
  if (updatedAt !== undefined) result.updatedAt = updatedAt
  return result
}

/** The serializable shape written to disk. */
function toRecord(stats: RouteStats, since: string | undefined, updatedAt: string): Record<string, unknown> {
  return {
    routed: stats.routed,
    fallbacks: stats.fallbacks,
    failures: stats.failures,
    ...stats.lastFallback === undefined
      ? {}
      : { lastFallbackAt: stats.lastFallback.at, lastFallbackReason: stats.lastFallback.reason },
    ...stats.lastFailure === undefined ? {} : { lastFailure: stats.lastFailure },
    ...since === undefined ? {} : { since },
    updatedAt,
  }
}

/**
 * Counts routing events and persists them.
 *
 * The routing path calls {@link record} on every `RouteEvent`; the write is
 * debounced so a burst of requests costs one file write. Every filesystem
 * failure is swallowed: telemetry must never break a request.
 */
export class StatsStore {
  private counters: RouteStats = { routed: 0, fallbacks: 0, failures: 0 }
  private since: string | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  /**
   * @param file - absolute path of the JSON file, or `undefined` to stay in memory.
   * @param now - clock, injectable for tests.
   */
  constructor(
    private readonly file: string | undefined,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Load persisted counters. A missing or corrupt file starts from zero. */
  async load(): Promise<void> {
    if (this.file === undefined) return
    try {
      const parsed = normalize(JSON.parse(await readFile(this.file, 'utf8')) as unknown)
      if (parsed === undefined) return
      this.counters = {
        routed: parsed.routed,
        fallbacks: parsed.fallbacks,
        failures: parsed.failures,
        ...parsed.lastFallback === undefined ? {} : { lastFallback: parsed.lastFallback },
        ...parsed.lastFailure === undefined ? {} : { lastFailure: parsed.lastFailure },
      }
      this.since = parsed.since
    } catch {
      // Missing file, unreadable directory, or corrupt JSON: start from zero.
    }
  }

  /** Current counters, copied so callers cannot mutate the store. */
  snapshot(): PersistedStats {
    return {
      ...this.counters,
      ...this.counters.lastFallback === undefined
        ? {}
        : { lastFallback: { ...this.counters.lastFallback } },
      ...this.since === undefined ? {} : { since: this.since },
      ...this.lastWrite === undefined ? {} : { updatedAt: this.lastWrite },
    }
  }

  private lastWrite: string | undefined

  /** Record one event and schedule a write. */
  record(kind: 'routed' | 'fallback' | 'failed', reason?: string): void {
    if (this.disposed) return
    const at = this.now().toISOString()
    if (this.since === undefined) this.since = at
    if (kind === 'routed') {
      this.counters.routed += 1
    } else if (kind === 'fallback') {
      this.counters.fallbacks += 1
      this.counters.lastFallback = { at, reason: reason ?? 'unknown failure' }
    } else {
      this.counters.failures += 1
      this.counters.lastFailure = reason ?? 'unknown failure'
    }
    this.schedule()
  }

  /** Reset every counter, keeping persistence behaviour. */
  reset(): void {
    this.counters = { routed: 0, fallbacks: 0, failures: 0 }
    this.since = this.now().toISOString()
    void this.flush()
  }

  private schedule(): void {
    if (this.file === undefined || this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, SAVE_DEBOUNCE_MS)
    // A pending telemetry write must not keep the host process alive.
    this.timer.unref?.()
  }

  /** Write the current counters now. Failures are ignored by design. */
  async flush(): Promise<void> {
    if (this.file === undefined || this.disposed) return
    const at = this.now().toISOString()
    try {
      await mkdir(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.${process.pid}.tmp`
      await writeFile(temporary, `${JSON.stringify(toRecord(this.counters, this.since, at), null, 2)}\n`, 'utf8')
      await rename(temporary, this.file)
      this.lastWrite = at
    } catch {
      // Read-only profile or a vanished directory: counters stay in memory.
    }
  }

  /** Stop the debounce timer and write one last time. */
  async dispose(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    await this.flush()
    this.disposed = true
  }
}
