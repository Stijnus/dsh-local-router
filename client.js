/**
 * Browser half of `dsh-local-router`.
 *
 * One Settings section: the routing counters the Host persists, and an editor
 * for the `route` rules and the global fallback policy. Everything goes through
 * the Host's two plugin routes and the profile config editor, so the user's
 * `cordis.patch.yml` keeps its comments and its other plugins.
 *
 * The section is a normal React entry in `settings.section`; it inherits the
 * Host theme and locale, and loads no Harness Client package as a module.
 */

window.__ModuleLoader__.load({
  id: 'dsh-local-router',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-local-router'
    const STATE_ENDPOINT = '/api/dsh-local-router/state'
    const CONFIG_ENDPOINT = '/api/dsh-local-router/config'

    const PURPOSES = ['', 'compaction', 'session-title']
    const SCOPES = ['', 'user', 'conversation', 'transcript']
    const POLICIES = ['', 'cloud', 'error']

    const CSS = [
      '.lr-section{display:grid;gap:20px;padding:16px 0;max-width:52rem}',
      '.lr-block{display:grid;gap:10px}',
      '.lr-heading{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);margin:0}',
      '.lr-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin:0}',
      '.lr-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:8px}',
      '.lr-stat{display:grid;gap:2px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}',
      '.lr-stat__value{font-size:18px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.lr-stat__label{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.lr-rules{display:grid;gap:8px}',
      '.lr-rule{display:grid;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}',
      '.lr-rule__top{display:flex;align-items:center;gap:8px}',
      '.lr-rule__index{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);min-width:5.5rem}',
      '.lr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:8px}',
      '.lr-field{display:grid;gap:4px;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.lr-model{display:grid;gap:2px}',
      '.lr-model__map{font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.lr-section :is(input,select){box-sizing:border-box;min-height:30px;width:100%;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}',
      '.lr-section :is(input,select):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.lr-section button{box-sizing:border-box;min-height:30px;padding:4px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}',
      '.lr-section button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.lr-section button:disabled{opacity:.5;cursor:default}',
      '.lr-section button.lr-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-label-primary-inverted)}',
      '.lr-section button.lr-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}',
      '.lr-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.lr-status{font-size:12px;line-height:18px}',
      '.lr-status--error{color:var(--dsw-alias-state-error-primary)}',
      '.lr-status--ok{color:var(--dsw-alias-label-secondary)}',
      '.lr-empty{padding:14px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.lr-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-primary)}',
      '.lr-check input{width:auto;min-height:0}',
      '.lr-icon{padding:0 8px;min-width:28px;font-size:12px}',
    ].join('')

    const DICTIONARIES = {
      en: {
        section: 'Local router',
        overview: 'Routing',
        intro:
          'Requests reach a local model only when a rule matches; everything else stays on the cloud. '
          + 'Counters persist across restarts in this profile.',
        statRouted: 'Routed locally',
        statFallbacks: 'Cloud fallbacks',
        statFailures: 'Failed closed',
        since: 'since {at}',
        sinceBoot: 'since the plugin loaded',
        lastFallback: 'Last fallback: {reason} at {at}',
        lastFailure: 'Last fail-closed: {reason}',
        rules: 'Rules (first match wins)',
        rulesNote:
          'A rule needs a purpose, at least one keyword, or "always". An "always" rule must be last.',
        moveUp: 'Move earlier',
        moveDown: 'Move later',
        remove: 'Remove',
        add: 'Add rule',
        model: 'Model',
        mapsTo: '→ {model}',
        provider: 'Provider',
        purpose: 'Purpose',
        scope: 'Reads',
        onFailure: 'On failure',
        anyKeywords: 'Any keyword',
        allKeywords: 'All keywords',
        noneKeywords: 'No keyword',
        always: 'Every request',
        inherit: 'default',
        none: 'none',
        fallback: 'Fallback for rules without their own policy',
        fallbackCloud: 'cloud — retry remotely (may leak text)',
        fallbackError: 'error — fail closed, never leave the machine',
        save: 'Save',
        saved: 'Saved. The plugin reloaded with the new rules.',
        reload: 'Discard changes',
        loading: 'Loading…',
        empty: 'No rules yet. Add one to start routing to a local model.',
        unavailable: 'Routing settings are unavailable in this profile.',
        dirty: 'Unsaved changes.',
        baseURL: 'Local API',
        noModels: 'No local model names are available; type an Ollama model id.',
        noSave: 'This profile cannot save plugin configuration.',
      },
      zh: {
        section: '本地路由',
        overview: '路由',
        intro:
          '只有命中规则的请求才会发往本地模型，其余留在云端。计数会保存在当前配置档中，重启后仍然有效。',
        statRouted: '本地路由',
        statFallbacks: '云端回退',
        statFailures: '失败关闭',
        since: '自 {at}',
        sinceBoot: '自插件加载',
        lastFallback: '最近回退：{reason}（{at}）',
        lastFailure: '最近失败关闭：{reason}',
        rules: '规则（先匹配先生效）',
        rulesNote: '每条规则需要 purpose、至少一个关键词，或 “always”；“always” 必须是最后一条。',
        moveUp: '上移',
        moveDown: '下移',
        remove: '删除',
        add: '添加规则',
        model: '模型',
        mapsTo: '→ {model}',
        provider: '提供方',
        purpose: '用途',
        scope: '匹配范围',
        onFailure: '失败时',
        anyKeywords: '任一关键词',
        allKeywords: '全部关键词',
        noneKeywords: '排除关键词',
        always: '所有请求',
        inherit: '默认',
        none: '无',
        fallback: '未单独设置时的回退策略',
        fallbackCloud: 'cloud — 重试云端（可能外泄内容）',
        fallbackError: 'error — 失败关闭，绝不出本机',
        save: '保存',
        saved: '已保存，插件已按新规则重新加载。',
        reload: '放弃修改',
        loading: '加载中…',
        empty: '还没有规则。添加一条即可开始路由到本地模型。',
        unavailable: '当前配置档不支持路由设置。',
        dirty: '有未保存的修改。',
        baseURL: '本地 API',
        noModels: '没有可用的本地模型名，可直接填写 Ollama 模型 id。',
        noSave: '当前配置档无法保存插件配置。',
      },
    }

    /** Split a comma-separated keyword field. */
    function splitKeywords(text) {
      return String(text)
        .split(',')
        .map(part => part.trim())
        .filter(part => part.length > 0)
    }

    /** Render a keyword list back into an editable field. */
    function joinKeywords(list) {
      return Array.isArray(list) ? list.join(', ') : ''
    }

    async function fetchJson(path, options) {
      const response = await fetch(path, {
        credentials: 'same-origin',
        headers: { accept: 'application/json', ...(options?.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...options,
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      return { ok: response.ok, status: response.status, payload }
    }

    /** Empty strings mean "inherit", so they are dropped before saving. */
    function toPayloadRule(rule) {
      const out = { model: rule.model }
      if (rule.provider) out.provider = rule.provider
      if (rule.purpose) out.purpose = rule.purpose
      if (rule.scope) out.scope = rule.scope
      if (rule.onFailure) out.onFailure = rule.onFailure
      if (rule.always) out.always = true
      for (const key of ['anyKeywords', 'allKeywords', 'noneKeywords']) {
        const values = splitKeywords(rule[key] ?? '')
        if (values.length > 0) out[key] = values
      }
      return out
    }

    /** Server state → editable drafts. */
    function toDraft(state) {
      return {
        fallback: state?.fallback ?? 'cloud',
        rules: (state?.route ?? []).map(rule => ({
          model: rule.model ?? '',
          provider: rule.provider ?? '',
          purpose: rule.purpose ?? '',
          scope: rule.scope ?? '',
          onFailure: rule.onFailure ?? '',
          always: rule.always === true,
          anyKeywords: joinKeywords(rule.anyKeywords),
          allKeywords: joinKeywords(rule.allKeywords),
          noneKeywords: joinKeywords(rule.noneKeywords),
        })),
      }
    }

    function Stat({ label, value }) {
      return h('div', { className: 'lr-stat' },
        h('span', { className: 'lr-stat__value' }, String(value)),
        h('span', { className: 'lr-stat__label' }, label),
      )
    }

    function RuleEditor({ t, index, rule, providers, models, onChange, onMove, onRemove, first, last }) {
      const field = (label, control) => h('label', { className: 'lr-field' }, label, control)
      const set = patch => onChange({ ...rule, ...patch })
      // An alias is a harness-visible name; show the Ollama id it resolves to,
      // so `local-small` is not mistaken for a downloaded model of its own.
      const mapping = models.find(entry => entry.name === rule.model)

      return h('div', { className: 'lr-rule' },
        h('div', { className: 'lr-rule__top' },
          h('span', { className: 'lr-rule__index' }, `#${index + 1}`),
          h('button', { type: 'button', className: 'lr-icon', title: t('moveUp'), 'aria-label': t('moveUp'), disabled: first, onClick: () => onMove(-1) }, '↑'),
          h('button', { type: 'button', className: 'lr-icon', title: t('moveDown'), 'aria-label': t('moveDown'), disabled: last, onClick: () => onMove(1) }, '↓'),
          h('button', { type: 'button', onClick: onRemove }, t('remove')),
        ),
        h('div', { className: 'lr-grid' },
          field(t('model'), h('span', { className: 'lr-model' },
            h('input', {
              value: rule.model,
              list: 'lr-model-names',
              placeholder: 'qwen2.5:3b',
              onChange: event => set({ model: event.target.value }),
            }),
            mapping !== undefined && mapping.model !== mapping.name
              ? h('span', { className: 'lr-model__map' }, t('mapsTo').replace('{model}', mapping.model))
              : null,
          )),
          field(t('provider'), h('select', { value: rule.provider, onChange: event => set({ provider: event.target.value }) },
            h('option', { value: '' }, `ollama (${t('inherit')})`),
            providers.filter(id => id !== 'ollama').map(id => h('option', { key: id, value: id }, id)),
          )),
          field(t('purpose'), h('select', { value: rule.purpose, onChange: event => set({ purpose: event.target.value }) },
            PURPOSES.map(value => h('option', { key: value, value }, value === '' ? t('none') : value)),
          )),
          field(t('scope'), h('select', { value: rule.scope, onChange: event => set({ scope: event.target.value }) },
            SCOPES.map(value => h('option', { key: value, value }, value === '' ? `user (${t('inherit')})` : value)),
          )),
          field(t('onFailure'), h('select', { value: rule.onFailure, onChange: event => set({ onFailure: event.target.value }) },
            POLICIES.map(value => h('option', { key: value, value }, value === '' ? t('inherit') : value)),
          )),
          field(t('anyKeywords'), h('input', {
            value: rule.anyKeywords,
            placeholder: 'confidential, internal only',
            onChange: event => set({ anyKeywords: event.target.value }),
          })),
          field(t('allKeywords'), h('input', {
            value: rule.allKeywords,
            onChange: event => set({ allKeywords: event.target.value }),
          })),
          field(t('noneKeywords'), h('input', {
            value: rule.noneKeywords,
            onChange: event => set({ noneKeywords: event.target.value }),
          })),
        ),
        h('label', { className: 'lr-check' },
          h('input', { type: 'checkbox', checked: rule.always, onChange: event => set({ always: event.target.checked }) }),
          t('always'),
        ),
        models.length === 0 ? h('p', { className: 'lr-note' }, t('noModels')) : null,
      )
    }

    function RouterSettings({ t }) {
      const [state, setState] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState(false)

      const load = React.useCallback(async signal => {
        try {
          const result = await fetchJson(STATE_ENDPOINT, { signal })
          if (signal?.aborted) return
          if (!result.ok) {
            setStatus({ kind: 'error', text: result.payload?.reason ?? t('unavailable') })
            return
          }
          setState(result.payload)
          setDraft(toDraft(result.payload))
        } catch {
          if (!signal?.aborted) setStatus({ kind: 'error', text: t('unavailable') })
        }
      }, [t])

      React.useEffect(() => {
        const controller = new AbortController()
        void load(controller.signal)
        const onFocus = () => void load(controller.signal)
        window.addEventListener('focus', onFocus)
        return () => {
          controller.abort()
          window.removeEventListener('focus', onFocus)
        }
      }, [load])

      if (state === null || draft === null) {
        return h('div', { className: 'lr-section' },
          h('style', null, CSS),
          h('p', { className: 'lr-note' }, status?.text ?? t('loading')),
        )
      }

      const models = state.models ?? []
      const providers = ['ollama', ...(state.backends ?? []).map(backend => backend.providerId)]
      const counters = state.stats ?? { routed: 0, fallbacks: 0, failures: 0 }
      const since = counters.since === undefined ? t('sinceBoot') : t('since').replace('{at}', counters.since.replace('T', ' ').slice(0, 19))

      const update = (index, next) => {
        const rules = draft.rules.slice()
        rules[index] = next
        setDraft({ ...draft, rules })
        setStatus({ kind: 'ok', text: t('dirty') })
      }
      const move = (index, delta) => {
        const target = index + delta
        if (target < 0 || target >= draft.rules.length) return
        const rules = draft.rules.slice()
        const [item] = rules.splice(index, 1)
        rules.splice(target, 0, item)
        setDraft({ ...draft, rules })
        setStatus({ kind: 'ok', text: t('dirty') })
      }
      const remove = index => {
        const rules = draft.rules.slice()
        rules.splice(index, 1)
        setDraft({ ...draft, rules })
        setStatus({ kind: 'ok', text: t('dirty') })
      }
      const add = () => {
        const fallbackModel = models[0]?.name ?? ''
        setDraft({
          ...draft,
          rules: [...draft.rules, {
            model: fallbackModel,
            provider: '',
            purpose: '',
            scope: '',
            onFailure: '',
            always: false,
            anyKeywords: '',
            allKeywords: '',
            noneKeywords: '',
          }],
        })
        setStatus({ kind: 'ok', text: t('dirty') })
      }

      const save = async () => {
        setBusy(true)
        setStatus(null)
        try {
          const result = await fetchJson(CONFIG_ENDPOINT, {
            method: 'POST',
            body: JSON.stringify({ route: draft.rules.map(toPayloadRule), fallback: draft.fallback }),
          })
          if (result.status === 409 && result.payload?.reason === 'configuration-cannot-be-saved') {
            setStatus({ kind: 'error', text: t('noSave') })
            return
          }
          if (!result.ok) {
            setStatus({ kind: 'error', text: result.payload?.reason ?? String(result.status) })
            return
          }
          if (result.payload?.state !== undefined) {
            setState(result.payload.state)
            setDraft(toDraft(result.payload.state))
          } else {
            await load()
          }
          setStatus({ kind: 'ok', text: t('saved') })
        } catch (error) {
          setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'lr-section' },
        h('style', null, CSS),
        h('datalist', { id: 'lr-model-names' }, models.map(model => h('option', { key: model.name, value: model.name }))),

        h('div', { className: 'lr-block' },
          h('h3', { className: 'lr-heading' }, t('overview')),
          h('p', { className: 'lr-note' }, t('intro')),
          h('div', { className: 'lr-stats' },
            h(Stat, { label: t('statRouted'), value: counters.routed }),
            h(Stat, { label: t('statFallbacks'), value: counters.fallbacks }),
            h(Stat, { label: t('statFailures'), value: counters.failures }),
          ),
          h('p', { className: 'lr-note' }, `${t('baseURL')}: ${state.baseURL} · ${since}`),
          counters.lastFallback === undefined ? null : h('p', { className: 'lr-note' },
            t('lastFallback').replace('{reason}', counters.lastFallback.reason).replace('{at}', counters.lastFallback.at)),
          counters.lastFailure === undefined ? null : h('p', { className: 'lr-note' },
            t('lastFailure').replace('{reason}', counters.lastFailure)),
        ),

        h('div', { className: 'lr-block' },
          h('h3', { className: 'lr-heading' }, t('rules')),
          h('p', { className: 'lr-note' }, t('rulesNote')),
          h('div', { className: 'lr-rules' },
            draft.rules.length === 0
              ? h('div', { className: 'lr-empty' }, t('empty'))
              : draft.rules.map((rule, index) => h(RuleEditor, {
                key: index,
                t,
                index,
                rule,
                providers,
                models,
                first: index === 0,
                last: index === draft.rules.length - 1,
                onChange: next => update(index, next),
                onMove: delta => move(index, delta),
                onRemove: () => remove(index),
              })),
          ),
          h('div', { className: 'lr-actions' }, h('button', { type: 'button', onClick: add }, t('add'))),
        ),

        h('div', { className: 'lr-block' },
          h('h3', { className: 'lr-heading' }, t('fallback')),
          h('select', {
            value: draft.fallback,
            onChange: event => {
              setDraft({ ...draft, fallback: event.target.value })
              setStatus({ kind: 'ok', text: t('dirty') })
            },
          },
            h('option', { value: 'cloud' }, t('fallbackCloud')),
            h('option', { value: 'error' }, t('fallbackError')),
          ),
        ),

        h('div', { className: 'lr-actions' },
          h('button', { type: 'button', className: 'lr-primary', disabled: busy, onClick: save }, t('save')),
          h('button', { type: 'button', disabled: busy, onClick: () => void load() }, t('reload')),
          status === null ? null : h('span', { className: `lr-status lr-status--${status.kind}` }, status.text),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES))
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'local-router', order: 52, label: () => t('section') },
          () => h(RouterSettings, { t }),
        ))
      },
    }
  },
})
