/**
 * Settings-section routes: the state the browser reads and the validation a
 * save goes through. The point of these cases is that a bad rule is rejected
 * before it can reach the profile patch, and that an API key never leaves the
 * Host.
 * @module dsh-local-router/test/web.spec
 */

import { describe, expect, it } from 'vitest'
import { buildState, parseRule, planSave } from '../src/web.ts'
import type { WebDeps } from '../src/web.ts'
import { resolveConfig } from '../src/config.ts'
import type { Config } from '../src/config.ts'

const rawConfig: Config = {
  fallback: 'cloud',
  models: [{ name: 'local-small', model: 'qwen2.5:3b', contextWindow: 32768 }],
  backends: [{ name: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1', apiKey: 'secret-token' }],
  route: [
    { model: 'local-small', purpose: 'compaction' },
    { model: 'local-small', anyKeywords: ['confidential'], onFailure: 'error' },
  ],
}

function deps(overrides: Partial<WebDeps> = {}): WebDeps {
  const resolved = resolveConfig(rawConfig)
  return {
    resolved: () => resolved,
    raw: () => rawConfig,
    stats: () => ({ routed: 4, fallbacks: 1, failures: 0, since: '2026-12-11T09:00:00.000Z' }),
    ...overrides,
  }
}

describe('buildState', () => {
  it('reports counters, models, backends and the raw rules', () => {
    const state = buildState(deps())
    expect(state.stats).toMatchObject({ routed: 4, fallbacks: 1, failures: 0 })
    expect(state.models).toEqual([{ name: 'local-small', model: 'qwen2.5:3b' }])
    expect(state.backends).toEqual([{ name: 'lmstudio', providerId: 'openai:lmstudio' }])
    expect(state.fallback).toBe('cloud')
    expect(state.route).toEqual([
      { model: 'local-small', purpose: 'compaction' },
      { model: 'local-small', anyKeywords: ['confidential'], onFailure: 'error' },
    ])
  })

  it('never exposes a backend API key', () => {
    expect(JSON.stringify(buildState(deps()))).not.toContain('secret-token')
  })
})

describe('parseRule', () => {
  it('accepts a minimal rule and drops empty keyword lists', () => {
    expect(parseRule({ model: 'local-small', anyKeywords: [] })).toEqual({ model: 'local-small' })
  })

  it('rejects a missing model and unknown enums', () => {
    expect(parseRule({})).toBeUndefined()
    expect(parseRule({ model: 'x', purpose: 'chat' })).toBeUndefined()
    expect(parseRule({ model: 'x', scope: 'everything' })).toBeUndefined()
    expect(parseRule({ model: 'x', onFailure: 'silent' })).toBeUndefined()
    expect(parseRule({ model: 'x', always: 'yes' })).toBeUndefined()
    expect(parseRule({ model: 'x', anyKeywords: ['ok', 3] })).toBeUndefined()
  })
})

describe('planSave', () => {
  it('accepts a valid route replacement', () => {
    const plan = planSave(deps(), {
      route: [
        { model: 'local-small', purpose: 'session-title' },
        { model: 'local-small', always: true, noneKeywords: ['public'] },
      ],
    })
    expect(plan.ok).toBe(true)
    if (plan.ok) expect(plan.patch.route).toHaveLength(2)
  })

  it('accepts a fallback change alone', () => {
    const plan = planSave(deps(), { fallback: 'error' })
    expect(plan.ok).toBe(true)
    if (plan.ok) expect(plan.patch).toEqual({ fallback: 'error' })
  })

  it('rejects a cloud route target, which would recurse through llm/stream', () => {
    const plan = planSave(deps(), { route: [{ model: 'x', provider: 'anthropic', always: true }] })
    expect(plan.ok).toBe(false)
    if (!plan.ok) expect(plan.status).toBe(400)
  })

  it('rejects an always rule that is not last', () => {
    const plan = planSave(deps(), {
      route: [
        { model: 'x', always: true },
        { model: 'x', purpose: 'compaction' },
      ],
    })
    expect(plan.ok).toBe(false)
  })

  it('rejects a rule with no purpose, keyword or always', () => {
    const plan = planSave(deps(), { route: [{ model: 'x' }] })
    expect(plan.ok).toBe(false)
  })

  it('rejects an empty body, a bad fallback and a non-array route', () => {
    expect(planSave(deps(), {}).ok).toBe(false)
    expect(planSave(deps(), { fallback: 'local' }).ok).toBe(false)
    expect(planSave(deps(), { route: 'nope' }).ok).toBe(false)
    expect(planSave(deps(), null).ok).toBe(false)
  })

  it('keeps the untouched config when only the route changes', () => {
    const plan = planSave(deps(), { route: [{ model: 'local-small', purpose: 'compaction' }] })
    expect(plan.ok).toBe(true)
    if (plan.ok) {
      const candidate = { ...rawConfig, ...plan.patch }
      expect(candidate.backends).toEqual(rawConfig.backends)
      expect(candidate.models).toEqual(rawConfig.models)
    }
  })
})
