/**
 * Version helper: semantic comparison, registry fallback, every check status,
 * and the five-minute cache with `refresh` bypass and shared in-flight read.
 * @module dsh-local-router/test/version-check.spec
 */

import { describe, expect, it } from 'vitest'
import { compareVersions, createVersionProbe, fetchLatestVersion, versionStatus } from '../src/version-check.ts'

describe('compareVersions', () => {
  it('orders releases and prereleases', () => {
    expect(compareVersions('1.3.6', '1.3.6')).toBe(0)
    expect(compareVersions('1.3.6', '1.3.7')).toBe(-1)
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('1.3.6', '1.3.6-rc.1')).toBe(1)
    expect(compareVersions('1.3.6-alpha.2', '1.3.6-alpha.10')).toBe(-1)
    expect(compareVersions('1.3.6-1', '1.3.6-alpha')).toBe(-1)
    expect(compareVersions('not-a-version', '1.0.0')).toBeNull()
  })

  it('maps comparison to the check status', () => {
    expect(versionStatus('1.3.6', '1.3.6')).toBe('up-to-date')
    expect(versionStatus('1.3.6', '1.3.7')).toBe('update-available')
    expect(versionStatus('1.3.7', '1.3.6')).toBe('ahead')
    expect(versionStatus('nope', '1.3.6')).toBe('unknown')
  })
})

describe('fetchLatestVersion', () => {
  it('falls back across registries and encodes scoped names', async () => {
    const calls: string[] = []
    const result = await fetchLatestVersion('@scope/demo', {
      fetchImpl: async (url) => {
        calls.push(url)
        if (url.startsWith('https://registry.npmjs.org')) throw new Error('down')
        return Response.json({ version: '2.0.0' })
      },
    })
    expect(result).toEqual({ status: 'ok', latest: '2.0.0', registry: 'https://registry.npmmirror.com' })
    expect(calls).toEqual([
      'https://registry.npmjs.org/@scope%2Fdemo/latest',
      'https://registry.npmmirror.com/@scope%2Fdemo/latest',
    ])
  })

  it('reports unpublished only when every registry answered 404', async () => {
    const notFound = await fetchLatestVersion('demo', {
      fetchImpl: async () => new Response('', { status: 404 }),
    })
    expect(notFound).toEqual({ status: 'unpublished' })
    const failed = await fetchLatestVersion('demo', {
      fetchImpl: async () => new Response('', { status: 500 }),
    })
    expect(failed).toEqual({ status: 'unreachable' })
  })
})

describe('createVersionProbe', () => {
  it('reports every check status', async () => {
    const response = (version: string, status = 200) => async () => new Response(JSON.stringify({ version }), {
      status,
      headers: { 'content-type': 'application/json' },
    })
    const probe = (fetchImpl: () => Promise<Response>) => createVersionProbe({
      name: 'demo',
      current: '1.3.6',
      repository: 'https://github.com/example/demo',
      fetchImpl,
      now: () => 1000,
    })
    const current = await probe(response('1.3.6'))()
    expect(current).toMatchObject({
      status: 'up-to-date',
      latest: '1.3.6',
      checkedAt: 1000,
      npmUrl: 'https://www.npmjs.com/package/demo',
      releaseUrl: 'https://github.com/example/demo/releases/latest',
    })

    const update = await probe(response('1.3.7'))()
    expect(update).toMatchObject({ status: 'update-available', latest: '1.3.7' })
    expect(update.releaseUrl).toBe('https://github.com/example/demo/releases/tag/v1.3.7')

    const ahead = await probe(response('1.3.5'))()
    expect(ahead.status).toBe('ahead')

    const unpublished = await probe(response('', 404))()
    expect(unpublished).toMatchObject({ status: 'unpublished', latest: null, registry: null })

    const unreachable = await probe(async () => { throw new Error('offline') })()
    expect(unreachable).toMatchObject({ status: 'unreachable', latest: null, registry: null })
  })

  it('caches successful answers, bypasses the cache on refresh, and does not cache errors', async () => {
    let clock = 1000
    let calls = 0
    let offline = false
    const probe = createVersionProbe({
      name: 'demo',
      current: '1.3.6',
      repository: 'https://github.com/example/demo',
      now: () => clock,
      fetchImpl: async () => {
        calls += 1
        if (offline) throw new Error('offline')
        return Response.json({ version: '1.3.6' })
      },
    })
    const first = await probe()
    expect(calls).toBe(1)
    clock += 60_000
    expect(await probe()).toEqual(first)
    expect(calls).toBe(1)
    await probe(true)
    expect(calls).toBe(2)
    clock += 5 * 60_000
    await probe()
    expect(calls).toBe(3)

    const failing = createVersionProbe({
      name: 'demo',
      current: '1.3.6',
      repository: 'https://github.com/example/demo',
      fetchImpl: async () => {
        if (offline) throw new Error('offline')
        return Response.json({ version: '1.3.6' })
      },
    })
    offline = true
    expect((await failing()).status).toBe('unreachable')
    offline = false
    expect((await failing()).status).toBe('up-to-date')
  })

  it('shares one in-flight registry read between concurrent callers', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const probe = createVersionProbe({
      name: 'demo',
      current: '1.3.6',
      repository: 'https://github.com/example/demo',
      fetchImpl: async () => {
        calls += 1
        await gate
        return Response.json({ version: '1.3.6' })
      },
    })
    const first = probe()
    const second = probe()
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(calls).toBe(1)
    expect(a).toEqual(b)
  })

  it('re-reads the installed version on a cached registry answer', async () => {
    let current = '0.1.4'
    let calls = 0
    const probe = createVersionProbe({
      name: 'demo',
      current: () => current,
      repository: 'https://github.com/example/demo',
      now: () => 1_000,
      fetchImpl: async () => {
        calls += 1
        return Response.json({ version: '0.1.5' })
      },
    })
    const first = await probe()
    expect(first.current).toBe('0.1.4')
    expect(first.status).toBe('update-available')
    current = '0.1.5'
    const second = await probe()
    expect(calls).toBe(1)
    expect(second.current).toBe('0.1.5')
    expect(second.latest).toBe('0.1.5')
    expect(second.status).toBe('up-to-date')
    expect(second.checkedAt).toBe(first.checkedAt)
  })
})
