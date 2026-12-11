/**
 * The browser half is plain JS loaded by the client module loader, so a syntax
 * or contract mistake would only surface in the running Web UI. This case
 * loads it exactly as the loader does and checks the registration it makes.
 * @module dsh-local-router/test/client.spec
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

interface Loaded {
  id: string
  factory: (require: (name: string) => unknown) => {
    inject: string[]
    apply: (ctx: unknown) => void
  }
}

function loadClient(): Loaded {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const entries: Loaded[] = []
  const window = { __ModuleLoader__: { load: (entry: Loaded) => entries.push(entry) } }
  new Function('window', source)(window)
  expect(entries).toHaveLength(1)
  return entries[0]!
}

const react = {
  createElement: (...args: unknown[]) => ({ args }),
  Fragment: 'fragment',
}

describe('client module', () => {
  it('registers one settings section under the package name', () => {
    const entry = loadClient()
    expect(entry.id).toBe('dsh-local-router')

    const module = entry.factory(name => {
      if (name === 'react') return react
      throw new Error(`unexpected module: ${name}`)
    })
    expect(module.inject).toEqual(['slots', 'locale'])

    const slots: Array<{ name: string; id: string; order: number; label: () => string }> = []
    const injected: string[] = []
    const dictionaries: unknown[] = []
    const ctx = {
      effect: (register: () => unknown) => register(),
      locale: {
        bind: () => (key: string) => key,
        register: (_ns: string, value: unknown) => { dictionaries.push(value) },
      },
      slots: {
        inject: (name: string, callback: () => void) => { injected.push(name); callback() },
        register: (options: { name: string; id: string; order: number; label: () => string }, render: () => unknown) => {
          slots.push(options)
          // Rendering outside React must still produce an element, not throw.
          expect(render).toBeTypeOf('function')
        },
      },
    }
    module.apply(ctx)

    expect(injected).toEqual(['settings.section'])
    expect(slots).toHaveLength(1)
    expect(slots[0]).toMatchObject({ name: 'settings.section', id: 'local-router' })
    expect(slots[0]!.label()).toBe('section')
    // Both locales are registered, so the section never shows a raw key.
    expect(dictionaries).toHaveLength(1)
    expect(Object.keys(dictionaries[0] as object).sort()).toEqual(['en', 'zh'])
  })
})
