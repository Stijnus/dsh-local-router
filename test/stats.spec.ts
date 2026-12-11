import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StatsStore, statsFile } from '../src/stats.ts'

const created: string[] = []

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lr-stats-'))
  created.push(dir)
  return join(dir, 'nested', 'stats.json')
}

afterEach(async () => {
  for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('statsFile', () => {
  it('lives in the profile plugin-data, never in the profile patch', () => {
    expect(statsFile('/p')).toBe('/p/plugin-data/dsh-local-router/stats.json')
  })
})

describe('StatsStore', () => {
  it('starts from zero when the file does not exist', async () => {
    const store = new StatsStore(await tempFile())
    await store.load()
    expect(store.snapshot()).toMatchObject({ routed: 0, fallbacks: 0, failures: 0 })
  })

  it('persists counters and the window they describe', async () => {
    const file = await tempFile()
    const store = new StatsStore(file, () => new Date('2026-12-11T10:00:00.000Z'))
    store.record('routed')
    store.record('routed')
    store.record('fallback', 'TIMEOUT')
    store.record('failed', 'boom')
    await store.flush()

    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    expect(parsed).toMatchObject({
      routed: 2,
      fallbacks: 1,
      failures: 1,
      lastFallbackAt: '2026-12-11T10:00:00.000Z',
      lastFallbackReason: 'TIMEOUT',
      lastFailure: 'boom',
      since: '2026-12-11T10:00:00.000Z',
      updatedAt: '2026-12-11T10:00:00.000Z',
    })
  })

  it('restores counters after a restart', async () => {
    const file = await tempFile()
    const first = new StatsStore(file)
    first.record('routed')
    first.record('fallback', 'HTTP_500')
    await first.flush()

    const second = new StatsStore(file)
    await second.load()
    const snapshot = second.snapshot()
    expect(snapshot.routed).toBe(1)
    expect(snapshot.fallbacks).toBe(1)
    expect(snapshot.lastFallback?.reason).toBe('HTTP_500')
    expect(snapshot.since).toBeDefined()
  })

  it('treats a corrupt file as empty instead of failing the mount', async () => {
    const file = await tempFile()
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(file, 'not json', 'utf8')
    const store = new StatsStore(file)
    await store.load()
    expect(store.snapshot()).toMatchObject({ routed: 0, fallbacks: 0, failures: 0 })
  })

  it('ignores events after disposal and keeps the last snapshot readable', async () => {
    const store = new StatsStore(undefined)
    store.record('routed')
    await store.dispose()
    store.record('routed')
    expect(store.snapshot().routed).toBe(1)
  })

  it('flushes a debounced write without an explicit flush call', async () => {
    const file = await tempFile()
    const store = new StatsStore(file)
    store.record('routed')
    await new Promise(resolve => setTimeout(resolve, 900))
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    expect(parsed.routed).toBe(1)
    await store.dispose()
  })
})
