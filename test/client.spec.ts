/**
 * The browser half is plain JS loaded by the client module loader, so a syntax
 * or contract mistake would only surface in the running Web UI. This case
 * loads it exactly as the loader does and checks the registrations it makes:
 * the Settings section, the bundle-page Settings tab, and the version rail card.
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
const reactDom = {
  createPortal: (...args: unknown[]) => ({ portal: args }),
}

interface SlotRegistration {
  name: string
  id?: string
  key?: string
  order?: number
  label?: () => string
  component: (props?: unknown) => unknown
}

describe('client module', () => {
  it('registers the settings section, bundle config, and version rail slots', () => {
    const entry = loadClient()
    expect(entry.id).toBe('dsh-local-router')

    const module = entry.factory(name => {
      if (name === 'react') return react
      if (name === 'react-dom') return reactDom
      throw new Error(`unexpected module: ${name}`)
    })
    expect(module.inject).toEqual(['slots', 'locale'])

    const slots: SlotRegistration[] = []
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
        register: (options: Omit<SlotRegistration, 'component'>, render: (props?: unknown) => unknown) => {
          // Rendering outside React must still produce an element, not throw.
          expect(render).toBeTypeOf('function')
          slots.push({ ...options, component: render })
        },
      },
    }
    module.apply(ctx)

    expect(injected).toEqual(['settings.section', 'plugins.bundle.config', 'plugins.bundle.settings'])
    expect(slots).toHaveLength(3)

    const section = slots.find(slot => slot.name === 'settings.section')!
    expect(section).toMatchObject({ name: 'settings.section', id: 'local-router' })
    expect(section.label!()).toBe('section')

    // The existing settings form is reused on the bundle page, not re-edited.
    const bundleConfig = slots.find(slot => slot.name === 'plugins.bundle.config')!
    expect(bundleConfig.key).toBe('dsh-local-router')
    expect(bundleConfig.component({ view: 'summary' })).toEqual({ args: ['span', null, 'summary'] })
    expect(bundleConfig.component({ view: 'page' })).toMatchObject({ args: [expect.any(Function), { t: expect.any(Function) }] })

    const bundleSettings = slots.find(slot => slot.name === 'plugins.bundle.settings')!
    expect(bundleSettings).toMatchObject({ id: 'local-router-version', order: 60 })
    expect(bundleSettings.label!()).toBe('versionTitle')
    expect(bundleSettings.component({ subject: { kind: 'bundle', pkg: { name: 'other-plugin' } } })).toBeNull()
    expect(bundleSettings.component({ subject: { kind: 'bundle', pkg: { name: 'dsh-local-router' } } }))
      .toMatchObject({ args: [expect.any(Function), { t: expect.any(Function) }] })

    // Both locales are registered, so nothing ever shows a raw key.
    expect(dictionaries).toHaveLength(1)
    const dictionary = dictionaries[0] as Record<string, Record<string, unknown>>
    expect(Object.keys(dictionary).sort()).toEqual(['en', 'zh'])
    const keys = [
      'summary',
      'versionTitle',
      'versionRailTitle',
      'versionCheck',
      'versionChecking',
      'versionUpToDate',
      'versionAvailable',
      'versionAhead',
      'versionAheadDetail',
      'versionUnpublished',
      'versionUnpublishedDetail',
      'versionUnreachable',
      'versionUnreachableDetail',
      'versionUnknown',
      'versionUnknownDetail',
      'versionLastChecked',
      'versionCurrent',
      'versionLatest',
      'versionRelease',
      'versionLinkedNote',
      'runtimes',
      'runtimesNote',
      'runtimesRescan',
      'runtimesRescanning',
      'runtimesUnavailable',
      'runtimesHostOutdated',
      'runtimesProbeFailed',
      'runtimesEmptyAlert',
      'runtimesEmptyAlertInstalled',
      'runtimeRescanDone',
      'runtimeRescanFailed',
      'runtimeReady',
      'runtimeDetected',
      'runtimeNoModels',
      'runtimeDetectedNoModels',
      'runtimeInstalled',
      'runtimeMissing',
      'runtimeConfiguredDown',
      'runtimeEndpoint',
      'runtimeVersion',
      'runtimeModels',
      'hintOllama',
      'hintLmStudio',
      'hintLlama',
      'hintVllm',
      'hintCustom',
      'hintNoModelsOllama',
      'hintNoModelsOther',
      'hintInstall',
      'starterTitle',
      'starterNoteQwen',
      'starterNoteLlama',
      'starterNoteGemma',
      'copy',
      'copied',
      'copyFailed',
      'installOllama',
      'installLmStudio',
      'installLlama',
      'installVllm',
      'installRuntime',
      'modelsLibrary',
      'findModels',
      'docs',
      'connectBackend',
      'connecting',
      'connectNote',
      'connected',
      'connectPending',
      'backendExists',
      'connectFailed',
    ]
    for (const locale of ['en', 'zh']) {
      for (const key of keys) {
        expect(typeof dictionary[locale]![key], `${locale}.${key}`).toBe('string')
      }
    }
  })
})
