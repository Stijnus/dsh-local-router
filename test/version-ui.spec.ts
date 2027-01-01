/**
 * Plugins page UI: the existing settings form is reused as `plugins.bundle.config`
 * (no duplicate editor and no inline main-column version card), and the
 * `plugins.bundle.settings` slot portals the Latest release card into the
 * right-hand `[data-package-info]` rail below the native version facts.
 * @module dsh-local-router/test/version-ui.spec
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const PACKAGE_NAME = 'dsh-local-router'
const VERSION_PATH = '/api/dsh-local-router/version'
const STATE_PATH = '/api/dsh-local-router/state'
const SUBJECT = { kind: 'bundle', pkg: { name: PACKAGE_NAME } }
const OTHER_BUNDLE = { kind: 'bundle', pkg: { name: 'other-plugin' } }
const RAIL_SELECTOR = `[data-plugin-detail="${PACKAGE_NAME}"] [data-package-info]`

const CHECKED_AT = Date.UTC(2027, 0, 1, 14, 2)
const UP_TO_DATE = {
  name: PACKAGE_NAME,
  current: '0.1.4',
  latest: '0.1.4',
  status: 'up-to-date',
  registry: 'https://registry.npmjs.org',
  npmUrl: 'https://www.npmjs.com/package/dsh-local-router',
  releaseUrl: 'https://github.com/Stijnus/dsh-local-router/releases/latest',
  checkedAt: CHECKED_AT,
}
const UPDATE = {
  ...UP_TO_DATE,
  latest: '0.1.5',
  status: 'update-available',
  releaseUrl: 'https://github.com/Stijnus/dsh-local-router/releases/tag/v0.1.5',
}
const AHEAD = {
  ...UP_TO_DATE,
  latest: '0.1.3',
  status: 'ahead',
}

type FakeNode = Record<string, any>

interface View {
  registrations: Map<string, { spec: Record<string, any>; component: (props?: any) => any }>
  requests: string[]
  portals: Array<{ children: any; container: any }>
  created: FakeNode[]
  aside: { children: FakeNode[]; append(node: FakeNode): void }
  native: FakeNode
  render(name: string, props?: any): any
  runEffects(): void
}

/** Load client.js with a tiny hook runtime, a fake rail, and slot capture. */
async function mount(options: { version?: Record<string, unknown>; versionFail?: boolean } = {}): Promise<View> {
  let definition: any
  const registrations = new Map<string, { spec: Record<string, any>; component: (props?: any) => any }>()
  const requests: string[] = []
  const portals: Array<{ children: any; container: any }> = []
  const created: FakeNode[] = []
  const effects: Array<() => unknown> = []
  const state: any[] = []
  const refs: any[] = []
  const effectStates: Array<{ deps: unknown[] | undefined }> = []
  let index = 0
  let refIndex = 0
  let effectIndex = 0

  const react: Record<string, any> = {
    Fragment: 'fragment',
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }),
    useState: (initial: unknown) => {
      const at = index++
      if (!(at in state)) state[at] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      return [state[at], (value: unknown) => {
        state[at] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(state[at]) : value
      }]
    },
    useEffect: (fn: () => unknown, deps?: unknown[]) => {
      const at = effectIndex++
      const previous = effectStates[at]
      const same = previous !== undefined && deps !== undefined && previous.deps !== undefined
        && previous.deps.length === deps.length
        && deps.every((dep, position) => Object.is(dep, previous.deps![position]))
      if (same) return
      effectStates[at] = { deps }
      effects.push(fn)
    },
    useCallback: (fn: unknown) => fn,
    useRef: (initial?: unknown) => {
      const at = refIndex++
      if (!(at in refs)) refs[at] = { current: initial }
      return refs[at]
    },
  }

  const native: FakeNode = { tagName: 'DIV', className: 'native-version-facts' }
  const aside: { children: FakeNode[]; append(node: FakeNode): void } = {
    children: [native],
    append(node: FakeNode) { node.parent = this; this.children.push(node) },
  }
  const document = {
    querySelector: (selector: string) => selector === RAIL_SELECTOR ? aside : null,
    createElement: (tag: string) => {
      const node: FakeNode = {
        tagName: tag.toUpperCase(),
        className: '',
        attrs: {} as Record<string, unknown>,
        setAttribute(name: string, value: unknown) { this.attrs[name] = value },
        append(child: FakeNode) { (this.children ??= []).push(child) },
        remove() {
          const parent = this.parent as { children?: FakeNode[] } | undefined
          const at = parent?.children?.indexOf(this) ?? -1
          if (at >= 0) parent!.children!.splice(at, 1)
        },
      }
      created.push(node)
      return node
    },
  }
  const reactDom = {
    createPortal: (children: unknown, container: unknown) => {
      const portal = { type: 'portal', props: {}, children, container }
      portals.push(portal)
      return portal
    },
  }

  const fakeFetch = async (path: string) => {
    requests.push(path)
    if (path === STATE_PATH) {
      return Response.json({
        version: '0.1.4',
        baseURL: 'http://127.0.0.1:11434',
        fallback: 'cloud',
        models: [],
        backends: [],
        route: [],
        stats: { routed: 0, fallbacks: 0, failures: 0 },
      })
    }
    if (path.startsWith(VERSION_PATH)) {
      if (options.versionFail === true) throw new Error('offline')
      return Response.json(options.version ?? UP_TO_DATE)
    }
    throw new Error(`Unexpected request to ${path}`)
  }

  const window = {
    __ModuleLoader__: { load: (value: any) => { definition = value } },
    addEventListener() {},
    removeEventListener() {},
  }
  new Function('window', 'document', 'fetch', 'AbortController', source)(
    window, document, fakeFetch, AbortController,
  )
  if (definition === undefined) throw new Error('client module was not registered')
  if (definition.id !== PACKAGE_NAME) throw new Error(`unexpected module id ${definition.id}`)
  const module = definition.factory((id: string) => {
    if (id === 'react') return react
    if (id === 'react-dom') return reactDom
    return {}
  })
  module.apply({
    locale: { bind: () => (key: string) => key, register() {} },
    effect: (fn: () => unknown) => { fn() },
    slots: {
      inject: (_name: string, fn: () => void) => fn(),
      register: (spec: Record<string, any>, component: (props?: any) => any) => {
        registrations.set(spec.name, { spec, component })
        return () => {}
      },
    },
  })
  await new Promise(resolve => setImmediate(resolve))

  function expand(node: any): any {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(expand)
    if (typeof node.type === 'function') return expand(node.type(node.props))
    return {
      ...node,
      children: node.children === undefined
        ? node.children
        : Array.isArray(node.children) ? node.children.map(expand) : expand(node.children),
    }
  }
  function render(name: string, props?: any): any {
    index = 0
    refIndex = 0
    effectIndex = 0
    effects.length = 0
    const registration = registrations.get(name)
    if (registration === undefined) throw new Error(`slot not registered: ${name}`)
    const element = registration.component(props)
    if (element === null || element === undefined) return null
    return expand(element)
  }
  function runEffects(): void {
    for (const fn of effects.slice()) fn()
  }
  return { registrations, requests, portals, created, aside, native, render, runEffects }
}

async function flush(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

function textOf(node: any): string {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') {
    if (node.type === 'style') return ''
    return textOf(node.children)
  }
  return ''
}

function findNode(node: any, predicate: (candidate: any) => boolean): any {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNode(child, predicate)
      if (hit !== null) return hit
    }
    return null
  }
  if (predicate(node)) return node
  return findNode(node.children, predicate)
}

function checkRoot(tree: any): any {
  return findNode(tree, node => typeof node?.props?.['data-plugin-version-check'] === 'string')
}

/** Render the bundle-settings slot, attach the rail card, and settle its first check. */
async function mountRail(view: View): Promise<{ container: FakeNode; tree: any }> {
  expect(view.render('plugins.bundle.settings', { subject: SUBJECT })).toBeNull()
  view.runEffects()
  expect(view.aside.children).toHaveLength(2)
  expect(view.aside.children[0]).toBe(view.native)
  const container = view.aside.children[1]!
  expect(container.className).toBe('lr-version-rail')
  expect(container.attrs['data-plugin-version-rail']).toBe('')

  const loading = view.render('plugins.bundle.settings', { subject: SUBJECT })
  expect(textOf(loading)).toMatch(/versionRailTitle/)
  expect(textOf(loading)).toMatch(/versionChecking/)
  expect(checkRoot(loading).props['data-plugin-version-check']).toBe('checking')

  view.runEffects()
  await flush()
  await flush()
  const tree = view.render('plugins.bundle.settings', { subject: SUBJECT })
  return { container, tree }
}

describe('Plugins page settings and version card', () => {
  it('reuses the existing settings form as bundle config and renders a summary', async () => {
    const view = await mount()
    expect(view.registrations.get('plugins.bundle.config')!.spec.key).toBe(PACKAGE_NAME)
    expect(view.registrations.get('plugins.bundle.settings')!.spec.id).toBe('local-router-version')

    const summary = view.render('plugins.bundle.config', { view: 'summary' })
    expect(textOf(summary)).toBe('summary')

    view.render('plugins.bundle.config', { view: 'page' })
    view.runEffects()
    await flush()
    await flush()
    const tree = view.render('plugins.bundle.config', { view: 'page' })
    const text = textOf(tree)
    expect(text).toMatch(/overview/)
    expect(text).toMatch(/rules/)
    expect(text).toMatch(/save/)
    // The version card lives only in the right rail, never in the main column.
    expect(text).not.toMatch(/versionTitle|versionRailTitle|versionCheck|versionUpToDate/)
    expect(findNode(tree, node => typeof node?.props?.['data-plugin-version-check'] === 'string')).toBeNull()
    expect(view.requests.filter(path => path.startsWith(VERSION_PATH))).toHaveLength(0)
  })

  it('mounts the Latest release card in the right rail below the native version facts', async () => {
    const view = await mount()
    const { container, tree } = await mountRail(view)
    expect(view.aside.children).toHaveLength(2)
    expect(view.aside.children[1]).toBe(container)
    expect(view.portals.at(-1)!.container).toBe(container)

    const text = textOf(tree)
    expect(text).toMatch(/versionRailTitle/)
    expect(text).not.toMatch(/versionTitle/)
    expect(text).toMatch(/versionUpToDate/)
    expect(text).toMatch(/versionLatest/)
    expect(text).not.toMatch(/versionCurrent/)
    expect(text).toMatch(/versionLastChecked/)
    expect(text).toMatch(/0\.1\.4/)
    expect(checkRoot(tree).props['data-plugin-version-check']).toBe('up-to-date')
    expect(view.requests.filter(path => path.startsWith(VERSION_PATH))).toHaveLength(1)
    expect(view.requests.at(-1)).toBe(VERSION_PATH)

    const button = findNode(tree, node => node.type === 'button' && node.props?.className === 'lr-version__check')
    expect(button).not.toBeNull()
    button.props.onClick()
    await flush()
    await flush()
    view.render('plugins.bundle.settings', { subject: SUBJECT })
    const checks = view.requests.filter(path => path.startsWith(VERSION_PATH))
    expect(checks).toHaveLength(2)
    expect(checks[1]).toBe(`${VERSION_PATH}?refresh=1`)
  })

  it('offers the release link and linked-copy note when an update exists', async () => {
    const view = await mount({ version: UPDATE })
    const { tree } = await mountRail(view)
    const text = textOf(tree)
    expect(text).toMatch(/versionAvailable/)
    expect(text).toMatch(/0\.1\.5/)
    expect(text).toMatch(/versionLinkedNote/)
    expect(text).not.toMatch(/versionCurrent/)
    expect(checkRoot(tree).props['data-plugin-version-check']).toBe('update-available')
    const link = findNode(tree, node => node.type === 'a' && node.props?.className === 'lr-version__link')
    expect(link).not.toBeNull()
    expect(link.props.href).toBe(UPDATE.releaseUrl)
    expect(textOf(link)).toMatch(/versionRelease/)
  })

  it('reports ahead and not-published states', async () => {
    const ahead = await mount({ version: AHEAD })
    const aheadTree = (await mountRail(ahead)).tree
    expect(textOf(aheadTree)).toMatch(/versionAhead/)
    expect(textOf(aheadTree)).toMatch(/versionAheadDetail/)
    expect(textOf(aheadTree)).not.toMatch(/versionCurrent/)
    expect(checkRoot(aheadTree).props['data-plugin-version-check']).toBe('ahead')

    const unpublished = await mount({
      version: { ...UP_TO_DATE, latest: null, status: 'unpublished', registry: null },
    })
    const unpublishedTree = (await mountRail(unpublished)).tree
    const text = textOf(unpublishedTree)
    expect(text).toMatch(/versionUnpublished/)
    expect(text).toMatch(/versionUnpublishedDetail/)
    expect(text).not.toMatch(/versionLatest/)
    expect(findNode(unpublishedTree, node => node.type === 'dl')).toBeNull()
    expect(checkRoot(unpublishedTree).props['data-plugin-version-check']).toBe('unpublished')
  })

  it('reports an unreachable registry with a retryable button', async () => {
    const view = await mount({ versionFail: true })
    const { tree } = await mountRail(view)
    const text = textOf(tree)
    expect(text).toMatch(/versionUnreachable/)
    expect(text).toMatch(/versionUnreachableDetail/)
    expect(checkRoot(tree).props['data-plugin-version-check']).toBe('error')
    const button = findNode(tree, node => node.type === 'button' && node.props?.className === 'lr-version__check')
    expect(button.props.disabled).toBe(false)
  })

  it('renders only for its own bundle and does not touch the rail otherwise', async () => {
    const view = await mount()
    expect(view.render('plugins.bundle.settings', { subject: OTHER_BUNDLE })).toBeNull()
    expect(view.aside.children).toHaveLength(1)
    expect(view.created).toHaveLength(0)
    expect(view.portals).toHaveLength(0)
  })
})
