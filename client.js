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
 *
 * The same form is registered as `plugins.bundle.config` so My Plugins →
 * Local router → Settings shows it instead of an empty tab, and
 * `plugins.bundle.settings` mounts the Latest release card into the right-hand
 * version rail of that page (the native rail declares no slot inside it). The
 * card compares the running package with the latest npm release through the
 * Host's `/api/dsh-local-router/version` route; linked copies are never
 * replaced here.
 */

window.__ModuleLoader__.load({
  id: 'dsh-local-router',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    const NS = 'dsh-local-router'
    const STATE_ENDPOINT = '/api/dsh-local-router/state'
    const CONFIG_ENDPOINT = '/api/dsh-local-router/config'
    const VERSION_ENDPOINT = '/api/dsh-local-router/version'
    const PACKAGE_NAME = 'dsh-local-router'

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
      '.lr-runtimes{display:grid;gap:8px}',
      '.lr-runtime{display:grid;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}',
      '.lr-runtime__head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      '.lr-runtime__name{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.lr-runtime__body{display:grid;gap:6px}',
      '.lr-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;line-height:18px;font-weight:500;white-space:nowrap}',
      '.lr-pill--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}',
      '.lr-pill--info{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.lr-pill--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}',
      '.lr-pill--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}',
      '.lr-pill--muted{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l2)}',
      '.lr-links{display:flex;flex-wrap:wrap;align-items:center;gap:10px}',
      '.lr-link{font-size:12px;line-height:18px;color:var(--dsw-alias-brand-primary);text-decoration:none}',
      '.lr-link:hover{text-decoration:underline}',
      '.lr-command{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}',
      '.lr-commands{display:grid;gap:4px}',
      '.lr-code{font-family:var(--dsw-alias-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:18px;padding:2px 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word}',
      '.lr-copy{min-height:24px!important;padding:1px 8px!important;font-size:11px!important}',
      '.lr-starters{display:grid;gap:6px}',
      '.lr-starter{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.lr-setup-alert{display:grid;gap:6px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,transparent);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}',
      '.lr-setup-alert strong{font-weight:600}',
      '.lr-section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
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
        noModels: 'No local models were found. Check Local runtimes above, or type a model id.',
        noSave: 'This profile cannot save plugin configuration.',
        runtimes: 'Local runtimes',
        runtimesNote:
          'Local models run on this machine. This page checks the runtimes below on load; '
          + 'install one or connect a detected server.',
        runtimesRescan: 'Rescan',
        runtimesRescanning: 'Rescanning…',
        runtimesUnavailable: 'Runtime information is unavailable right now. Try Rescan.',
        runtimesHostOutdated: 'The running host has not loaded the runtime check yet. Restart the app or reload the plugin, then Rescan.',
        runtimesProbeFailed: 'The runtime check returned no results. Try Rescan.',
        runtimesEmptyAlert: 'No local model is ready yet. Install a local runtime or download a model below, then rescan.',
        runtimesEmptyAlertInstalled: 'A local runtime is installed but no model is ready yet. Start it or download a model below, then rescan.',
        runtimeRescanDone: 'Runtimes refreshed.',
        runtimeRescanFailed: 'Could not check runtimes. Try again.',
        runtimeReady: 'Ready · {count} model(s)',
        runtimeDetected: 'Detected · {count} model(s)',
        runtimeNoModels: 'Running · no models downloaded',
        runtimeDetectedNoModels: 'Detected · no models loaded',
        runtimeInstalled: 'Installed · not running',
        runtimeMissing: 'Not detected',
        runtimeConfiguredDown: 'Configured · not reachable',
        runtimeEndpoint: 'Endpoint: {url}',
        runtimeVersion: 'Version {version}',
        runtimeModels: 'Available models: {models}',
        hintOllama: 'Open the Ollama app or run ollama serve.',
        hintLmStudio: 'In LM Studio, open Developer → Local Server and start the server.',
        hintLlama: 'Run llama-server with a downloaded GGUF model.',
        hintVllm: 'On Linux or WSL2, serve a model with vllm serve <model>.',
        hintCustom: 'Start the server and make sure /v1/models responds.',
        hintNoModelsOllama: 'Ollama is running but has no models yet. Download one:',
        hintNoModelsOther: 'The server is running but has no models loaded. Load or download a model, then rescan.',
        hintInstall: 'Install it, start it, then click Rescan.',
        starterTitle: 'Suggested starter models',
        starterNoteQwen: '~2 GB · quick general chat',
        starterNoteLlama: '~2 GB · lightweight assistant',
        starterNoteGemma: '~3 GB · multimodal (vision)',
        copy: 'Copy',
        copied: 'Copied',
        copyFailed: 'Copy failed',
        installOllama: 'Install Ollama',
        installLmStudio: 'Install LM Studio',
        installLlama: 'Get llama.cpp',
        installVllm: 'Install vLLM',
        installRuntime: 'Install',
        modelsLibrary: 'Model library',
        findModels: 'Find models',
        docs: 'Docs',
        connectBackend: 'Use as backend',
        connecting: 'Adding…',
        connectNote: 'Detected at {url}. Add it as an OpenAI-compatible backend to route rules to it.',
        connected: 'Added as a backend. The plugin reloaded; it is now available in the rules below.',
        connectPending: 'Backend saved. It may take a moment to appear; refresh if needed.',
        backendExists: 'That backend is already configured.',
        connectFailed: 'Could not add the backend: {reason}',
        summary: 'Local runtimes, routing rules, fallback policy, and counters.',
        versionTitle: 'Version information',
        versionRailTitle: 'Latest release',
        versionCheck: 'Check again',
        versionChecking: 'Checking…',
        versionUpToDate: 'Up to date',
        versionAvailable: 'Update available: {version}',
        versionAhead: 'Ahead of npm',
        versionAheadDetail: 'This local copy ({current}) is newer than the latest release ({latest}).',
        versionUnpublished: 'Not published on npm',
        versionUnpublishedDetail: 'There is no release to compare with this build.',
        versionUnreachable: 'Couldn’t check for updates',
        versionUnreachableDetail: 'The npm registry could not be reached. Try again later.',
        versionUnknown: 'Couldn’t compare versions',
        versionUnknownDetail: 'Installed {current}, latest {latest}.',
        versionLastChecked: 'Last checked at {time}',
        versionCurrent: 'Current version',
        versionLatest: 'Latest version',
        versionRelease: 'View release',
        versionLinkedNote: 'This copy is linked from a local folder. Update its git checkout to pick up a new release.',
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
        noModels: '未找到本地模型。请查看上方的“本地运行时”，或直接填写模型 id。',
        noSave: '当前配置档无法保存插件配置。',
        runtimes: '本地运行时',
        runtimesNote: '本地模型运行在这台机器上。页面加载时会检查下列运行时；请安装一个，或连接已检测到的服务器。',
        runtimesRescan: '重新检测',
        runtimesRescanning: '正在检测…',
        runtimesUnavailable: '暂时无法获取运行时信息，请点击“重新检测”。',
        runtimesHostOutdated: '正在运行的主机尚未加载运行时检测。请重启应用或重新加载插件，然后点击“重新检测”。',
        runtimesProbeFailed: '运行时检测未返回结果，请点击“重新检测”。',
        runtimesEmptyAlert: '还没有可用的本地模型。请在下方安装本地运行时或下载模型，然后重新检测。',
        runtimesEmptyAlertInstalled: '已安装本地运行时，但还没有可用模型。请在下方启动运行时或下载模型，然后重新检测。',
        runtimeRescanDone: '运行时已重新检测。',
        runtimeRescanFailed: '无法检测运行时，请重试。',
        runtimeReady: '就绪 · {count} 个模型',
        runtimeDetected: '已检测到 · {count} 个模型',
        runtimeNoModels: '运行中 · 未下载模型',
        runtimeDetectedNoModels: '已检测到 · 未加载模型',
        runtimeInstalled: '已安装 · 未运行',
        runtimeMissing: '未检测到',
        runtimeConfiguredDown: '已配置 · 无法连接',
        runtimeEndpoint: '端点：{url}',
        runtimeVersion: '版本 {version}',
        runtimeModels: '可用模型：{models}',
        hintOllama: '打开 Ollama 应用，或运行 ollama serve。',
        hintLmStudio: '在 LM Studio 中打开 Developer → Local Server 并启动服务器。',
        hintLlama: '用已下载的 GGUF 模型运行 llama-server。',
        hintVllm: '在 Linux 或 WSL2 上，用 vllm serve <model> 启动模型服务。',
        hintCustom: '启动服务器并确认 /v1/models 可以访问。',
        hintNoModelsOllama: 'Ollama 正在运行，但还没有下载模型。可以下载一个：',
        hintNoModelsOther: '服务器正在运行，但还没有加载模型。请加载或下载模型后重新检测。',
        hintInstall: '安装并启动后，点击“重新检测”。',
        starterTitle: '推荐的入门模型',
        starterNoteQwen: '约 2 GB · 快速通用对话',
        starterNoteLlama: '约 2 GB · 轻量助手',
        starterNoteGemma: '约 3 GB · 多模态（视觉）',
        copy: '复制',
        copied: '已复制',
        copyFailed: '复制失败',
        installOllama: '安装 Ollama',
        installLmStudio: '安装 LM Studio',
        installLlama: '获取 llama.cpp',
        installVllm: '安装 vLLM',
        installRuntime: '安装',
        modelsLibrary: '模型库',
        findModels: '查找模型',
        docs: '文档',
        connectBackend: '用作后端',
        connecting: '正在添加…',
        connectNote: '在 {url} 检测到服务。将它添加为 OpenAI 兼容后端后，规则即可路由到它。',
        connected: '已添加为后端。插件已重新加载，现在可在下方规则中选择它。',
        connectPending: '后端已保存，可能需要稍等才会出现；必要时请刷新。',
        backendExists: '该后端已配置。',
        connectFailed: '无法添加后端：{reason}',
        summary: '本地运行时、路由规则、回退策略与计数。',
        versionTitle: '版本信息',
        versionRailTitle: '最新发布',
        versionCheck: '重新检查',
        versionChecking: '正在检查…',
        versionUpToDate: '已是最新版本',
        versionAvailable: '有新版本：{version}',
        versionAhead: '领先于 npm 版本',
        versionAheadDetail: '本地副本（{current}）比最新发布版本（{latest}）更新。',
        versionUnpublished: '尚未发布到 npm',
        versionUnpublishedDetail: '没有可与此构建比较的发布版本。',
        versionUnreachable: '无法检查更新',
        versionUnreachableDetail: '无法连接 npm registry，请稍后重试。',
        versionUnknown: '无法比较版本',
        versionUnknownDetail: '已安装 {current}，最新 {latest}。',
        versionLastChecked: '上次检查于 {time}',
        versionCurrent: '当前版本',
        versionLatest: '最新版本',
        versionRelease: '查看发布',
        versionLinkedNote: '此副本从本地文件夹链接。请更新其 git 检出以获取新版本。',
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

    const INSTALL_LABELS = {
      ollama: 'installOllama',
      lmstudio: 'installLmStudio',
      llamacpp: 'installLlama',
      vllm: 'installVllm',
    }

    const START_HINTS = {
      ollama: 'hintOllama',
      lmstudio: 'hintLmStudio',
      llamacpp: 'hintLlama',
      vllm: 'hintVllm',
    }

    const STARTER_NOTE_KEYS = {
      'qwen2.5:3b': 'starterNoteQwen',
      'llama3.2:3b': 'starterNoteLlama',
      'gemma3:4b': 'starterNoteGemma',
    }

    /** A copyable command line with a short copied confirmation. */
    function CopyCommand({ t, command }) {
      const [copyState, setCopyState] = React.useState('idle')
      const timer = React.useRef(null)
      React.useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current)
      }, [])
      const finish = next => {
        setCopyState(next)
        if (timer.current !== null) clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopyState('idle'), 1600)
      }
      const copy = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
          finish('failed')
          return
        }
        void clipboard.writeText(command).then(() => {
          finish('copied')
        }).catch(() => {
          finish('failed')
        })
      }
      const label = copyState === 'copied' ? t('copied') : copyState === 'failed' ? t('copyFailed') : t('copy')
      return h('span', { className: 'lr-command' },
        h('code', { className: 'lr-code' }, command),
        h('button', { type: 'button', className: 'lr-copy', title: label, 'aria-label': label, onClick: copy },
          h('span', { 'aria-live': 'polite' }, label)),
      )
    }

    /** One runtime row: status, models, install/start guidance, and links. */
    function RuntimeCard({ t, runtime, starterModels, onConnect, connecting }) {
      const models = Array.isArray(runtime.models) ? runtime.models : []
      let statusKey = 'runtimeMissing'
      if (runtime.running) {
        if (models.length > 0) statusKey = runtime.configured ? 'runtimeReady' : 'runtimeDetected'
        else statusKey = runtime.configured ? 'runtimeNoModels' : 'runtimeDetectedNoModels'
      } else if (runtime.installed) {
        statusKey = 'runtimeInstalled'
      } else if (runtime.configured && runtime.id !== 'ollama') {
        statusKey = 'runtimeConfiguredDown'
      }
      const tone = statusKey === 'runtimeReady' ? 'ok'
        : statusKey === 'runtimeDetected' ? 'info'
          : statusKey === 'runtimeNoModels' || statusKey === 'runtimeDetectedNoModels'
            || statusKey === 'runtimeInstalled' ? 'warn'
            : statusKey === 'runtimeConfiguredDown' ? 'error'
              : 'muted'
      const status = statusKey === 'runtimeReady' || statusKey === 'runtimeDetected'
        ? localized(t, statusKey, { count: models.length })
        : t(statusKey)
      const hintKey = START_HINTS[runtime.id] ?? 'hintCustom'
      const details = []

      if (typeof runtime.version === 'string' && runtime.version.length > 0) {
        details.push(h('p', { key: 'version', className: 'lr-note' }, localized(t, 'runtimeVersion', { version: runtime.version })))
      }
      if (runtime.running || runtime.configured) {
        details.push(h('p', { key: 'endpoint', className: 'lr-note' }, localized(t, 'runtimeEndpoint', { url: runtime.endpoint })))
      }
      if (runtime.running) {
        if (models.length > 0) {
          const names = models.map(model => model.name)
          const shown = names.slice(0, 12)
          const suffix = names.length > shown.length ? ` +${names.length - shown.length}` : ''
          details.push(h('p', { key: 'models', className: 'lr-note' },
            localized(t, 'runtimeModels', { models: shown.join(', ') + suffix })))
        } else if (runtime.id === 'ollama') {
          details.push(h('p', { key: 'empty', className: 'lr-note' }, t('hintNoModelsOllama')))
          const starters = Array.isArray(starterModels) ? starterModels : []
          if (starters.length > 0) {
            details.push(h('p', { key: 'starter-title', className: 'lr-note' }, t('starterTitle')))
            details.push(h('div', { key: 'starters', className: 'lr-starters' },
              starters.map(model => {
                const noteKey = STARTER_NOTE_KEYS[model.name]
                return h('div', { key: model.name, className: 'lr-starter' },
                  h(CopyCommand, { t, command: `ollama pull ${model.name}` }),
                  h('span', { className: 'lr-note' }, noteKey === undefined ? model.note : t(noteKey)),
                )
              }),
            ))
          }
        } else {
          details.push(h('p', { key: 'empty', className: 'lr-note' }, t('hintNoModelsOther')))
        }
        if (runtime.connect && !runtime.configured) {
          details.push(h('p', { key: 'connect-note', className: 'lr-note' },
            localized(t, 'connectNote', { url: runtime.connect.baseURL })))
          details.push(h('div', { key: 'connect', className: 'lr-actions' },
            h('button', {
              type: 'button',
              className: 'lr-primary',
              disabled: connecting !== null,
              onClick: () => onConnect(runtime),
            }, connecting === runtime.id ? t('connecting') : t('connectBackend')),
          ))
        }
      } else if (runtime.installed || runtime.configured) {
        details.push(h('p', { key: 'hint', className: 'lr-note' }, t(hintKey)))
        if (typeof runtime.startCommand === 'string' && runtime.startCommand.length > 0) {
          details.push(h('div', { key: 'start', className: 'lr-commands' },
            h(CopyCommand, { t, command: runtime.startCommand })))
        }
      } else {
        details.push(h('p', { key: 'install-hint', className: 'lr-note' }, t('hintInstall')))
        if (typeof runtime.installCommand === 'string' && runtime.installCommand.length > 0) {
          details.push(h('div', { key: 'install-cmd', className: 'lr-commands' },
            h(CopyCommand, { t, command: runtime.installCommand })))
        }
      }

      const links = []
      if (!runtime.installed && typeof runtime.installUrl === 'string') {
        const installLabel = t(INSTALL_LABELS[runtime.id] ?? 'installRuntime')
        links.push(h('a', {
          key: 'install',
          className: 'lr-link',
          href: runtime.installUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': `${installLabel} — ${runtime.label}`,
        }, installLabel))
      }
      if (typeof runtime.modelsUrl === 'string') {
        const modelsLabel = t(runtime.id === 'ollama' ? 'modelsLibrary' : 'findModels')
        links.push(h('a', {
          key: 'models',
          className: 'lr-link',
          href: runtime.modelsUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': `${modelsLabel} — ${runtime.label}`,
        }, modelsLabel))
      }
      if (typeof runtime.docsUrl === 'string') {
        const docsLabel = t('docs')
        links.push(h('a', {
          key: 'docs',
          className: 'lr-link',
          href: runtime.docsUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': `${docsLabel} — ${runtime.label}`,
        }, docsLabel))
      }
      if (links.length > 0) details.push(h('div', { key: 'links', className: 'lr-links' }, ...links))

      return h('div', { className: 'lr-runtime', 'data-runtime': runtime.id },
        h('div', { className: 'lr-runtime__head' },
          h('h4', { className: 'lr-runtime__name' }, runtime.label),
          h('span', { className: `lr-pill lr-pill--${tone}` }, status),
        ),
        h('div', { className: 'lr-runtime__body' }, ...details),
      )
    }

    /** The Local runtimes block: summary alert, rescan, and one card per runtime. */
    function RuntimeSetup({ t, runtimes, starterModels, runtimeKnown, runtimeStatus, rescanning, onRescan, onConnect, connecting }) {
      const ready = runtimes.some(runtime =>
        runtime.running && Array.isArray(runtime.models) && runtime.models.length > 0)
      const anyInstalled = runtimes.some(runtime => runtime.installed === true)
      return h('div', { className: 'lr-block' },
        h('div', { className: 'lr-section-head' },
          h('h3', { className: 'lr-heading' }, t('runtimes')),
          h('button', { type: 'button', disabled: rescanning, onClick: onRescan },
            rescanning ? t('runtimesRescanning') : t('runtimesRescan')),
        ),
        h('p', { className: 'lr-note' }, t('runtimesNote')),
        runtimeStatus === null || runtimeStatus === undefined
          ? null
          : h('div', {
            className: `lr-status lr-status--${runtimeStatus.kind}`,
            role: 'status',
            'aria-live': 'polite',
          }, runtimeStatus.text),
        !runtimeKnown
          ? h('div', { className: 'lr-setup-alert', role: 'status' }, t('runtimesHostOutdated'))
          : runtimes.length === 0
            ? h('div', { className: 'lr-setup-alert', role: 'status' }, t('runtimesProbeFailed'))
            : ready
              ? null
              : h('div', { className: 'lr-setup-alert', role: 'status' },
                t(anyInstalled ? 'runtimesEmptyAlertInstalled' : 'runtimesEmptyAlert')),
        !runtimeKnown || runtimes.length === 0
          ? null
          : h('div', { className: 'lr-runtimes', 'aria-live': 'polite' },
            runtimes.map(runtime => h(RuntimeCard, {
              key: runtime.id,
              t,
              runtime,
              starterModels,
              onConnect,
              connecting,
            }))),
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
      const [rescanning, setRescanning] = React.useState(false)
      const [connecting, setConnecting] = React.useState(null)
      const [runtimeStatus, setRuntimeStatus] = React.useState(null)

      const load = React.useCallback(async (signal, options = {}) => {
        try {
          const result = await fetchJson(STATE_ENDPOINT, { signal })
          if (signal?.aborted) return null
          if (!result.ok) {
            if (options.quiet !== true) {
              setStatus({ kind: 'error', text: result.payload?.reason ?? t('unavailable') })
            }
            return null
          }
          setState(result.payload)
          if (options.syncDraft === true) setDraft(toDraft(result.payload))
          return result.payload
        } catch {
          if (!signal?.aborted && options.quiet !== true) {
            setStatus({ kind: 'error', text: t('unavailable') })
          }
          return null
        }
      }, [t])

      React.useEffect(() => {
        const controller = new AbortController()
        void load(controller.signal, { syncDraft: true })
        // A focus refresh updates the runtime panel and counters without
        // overwriting rule edits the user has not saved yet.
        const onFocus = () => void load(controller.signal, { syncDraft: false })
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
            await load(undefined, { syncDraft: true })
          }
          setStatus({ kind: 'ok', text: t('saved') })
        } catch (error) {
          setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
        } finally {
          setBusy(false)
        }
      }

      const rescan = async () => {
        setRescanning(true)
        setRuntimeStatus(null)
        try {
          const payload = await load(AbortSignal.timeout(8000), { syncDraft: false, quiet: true })
          setRuntimeStatus(payload === null
            ? { kind: 'error', text: t('runtimeRescanFailed') }
            : { kind: 'ok', text: t('runtimeRescanDone') })
        } catch {
          setRuntimeStatus({ kind: 'error', text: t('runtimeRescanFailed') })
        } finally {
          setRescanning(false)
        }
      }

      const connectRuntime = async runtime => {
        const target = runtime.connect
        if (!target) return
        setConnecting(runtime.id)
        setRuntimeStatus(null)
        try {
          const result = await fetchJson(CONFIG_ENDPOINT, {
            method: 'POST',
            body: JSON.stringify({ addBackend: target }),
            signal: AbortSignal.timeout(10000),
          })
          if (!result.ok) {
            const reason = result.payload?.reason
            setRuntimeStatus({
              kind: 'error',
              text: reason === 'backend-exists'
                ? t('backendExists')
                : localized(t, 'connectFailed', { reason: reason ?? String(result.status) }),
            })
            return
          }
          // The config editor restarts the plugin. Poll until the new state
          // lists the backend instead of trusting a single fixed delay.
          let confirmed = false
          for (let attempt = 0; attempt < 8; attempt++) {
            await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 150 : 300))
            const payload = await load(AbortSignal.timeout(5000), { syncDraft: false, quiet: true })
            if (
              payload !== null
              && Array.isArray(payload.backends)
              && payload.backends.some(backend => backend.name === target.name)
            ) {
              confirmed = true
              break
            }
          }
          setRuntimeStatus({ kind: 'ok', text: t(confirmed ? 'connected' : 'connectPending') })
        } catch (error) {
          setRuntimeStatus({ kind: 'error', text: localized(t, 'connectFailed', { reason: error instanceof Error ? error.message : String(error) }) })
        } finally {
          setConnecting(null)
        }
      }

      const runtimeKnown = Array.isArray(state.runtimes)
      const runtimes = runtimeKnown ? state.runtimes : []
      const starterModels = Array.isArray(state.starterModels) ? state.starterModels : []

      return h('div', { className: 'lr-section' },
        h('style', null, CSS),
        h('datalist', { id: 'lr-model-names' }, models.map(model => h('option', { key: model.name, value: model.name }))),

        h(RuntimeSetup, {
          t,
          runtimes,
          starterModels,
          runtimeKnown,
          runtimeStatus,
          rescanning,
          onRescan: () => { void rescan() },
          onConnect: runtime => { void connectRuntime(runtime) },
          connecting,
        }),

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
          h('button', {
            type: 'button',
            disabled: busy,
            onClick: () => {
              setStatus(null)
              void load(undefined, { syncDraft: true })
            },
          }, t('reload')),
          status === null ? null : h('span', { className: `lr-status lr-status--${status.kind}` }, status.text),
        ),
      )
    }

    const VERSION_CSS = [
      '.lr-version{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:720px;margin-top:24px;padding-top:20px;border-top:.5px solid var(--dsw-alias-border-l2)}',
      '.lr-version__head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
      '.lr-version__title{margin:0;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.lr-version__check{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '.lr-version__check:disabled{opacity:.5;cursor:default}',
      '.lr-version__check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.lr-version__panel{display:flex;align-items:center;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2)}',
      '.lr-version__glyph{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:28px;height:28px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}',
      '.lr-version__glyph[data-tone="info"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.lr-version__glyph[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}',
      '.lr-version__glyph[data-tone="error"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}',
      '.lr-version__text{display:grid;gap:2px;min-width:0}',
      '.lr-version__status{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.lr-version__sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.lr-version__facts{display:flex;flex-wrap:wrap;gap:12px 40px;margin:0}',
      '.lr-version__fact{display:grid;gap:2px}',
      '.lr-version__fact dt{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.lr-version__fact dd{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.lr-version__footer{display:grid;gap:6px}',
      '.lr-version__link{justify-self:start;font-size:12px;line-height:18px;color:var(--dsw-alias-brand-primary);text-decoration:none}',
      '.lr-version__note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.lr-version__spinner{box-sizing:border-box;width:14px;height:14px;border:2px solid var(--dsw-alias-state-idle-primary,var(--dsw-alias-border-l2));border-top-color:var(--dsw-alias-label-primary);border-radius:50%;animation:lr-version-spin .8s linear infinite}',
      '@keyframes lr-version-spin{to{transform:rotate(360deg)}}',
      '@media (hover:hover){.lr-version__check:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.lr-version__link:hover{text-decoration:underline}}',
      '@media (prefers-reduced-motion:reduce){.lr-version__spinner{animation:none}}',
      '.lr-version--rail{max-width:none;margin-top:0;padding-top:0;border-top:0;gap:10px}',
    ].join('')

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    /** Local wall-clock time of a check, as 24-hour HH:MM. */
    function formatCheckedAt(milliseconds) {
      const date = new Date(milliseconds)
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    /** Fill `{name}` placeholders in one localized message. */
    function localized(t, key, values) {
      let message = t(key)
      for (const name of Object.keys(values ?? {})) message = message.replace(`{${name}}`, String(values[name]))
      return message
    }

    /** Inline refresh glyph; built when rendered so the module factory never calls h at load time. */
    function RefreshGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.6' }),
        h('path', { d: 'M13.4 2.8v3h-3' }),
      )
    }

    const VERSION_GLYPH_PATHS = {
      ok: [['path', { key: 'check', d: 'M3.2 8.4l3 3 6.6-6.8' }]],
      info: [
        ['path', { key: 'shaft', d: 'M8 2.6v8.2' }],
        ['path', { key: 'head', d: 'M4.8 7.6L8 10.8l3.2-3.2' }],
        ['path', { key: 'base', d: 'M3 13.4h10' }],
      ],
      warn: [
        ['path', { key: 'triangle', d: 'M8 2.4l6 10.4H2z' }],
        ['path', { key: 'mark', d: 'M8 6.2v3.4' }],
        ['circle', { key: 'dot', cx: 8, cy: 11.6, r: 0.6, fill: 'currentColor', stroke: 'none' }],
      ],
      error: [
        ['circle', { key: 'circle', cx: 8, cy: 8, r: 5.6 }],
        ['path', { key: 'x1', d: 'M5.8 5.8l4.4 4.4' }],
        ['path', { key: 'x2', d: 'M10.2 5.8l-4.4 4.4' }],
      ],
    }

    function VersionGlyph({ tone }) {
      const paths = VERSION_GLYPH_PATHS[tone] ?? VERSION_GLYPH_PATHS.warn
      return h('span', { className: 'lr-version__glyph', 'data-tone': tone, 'aria-hidden': 'true' },
        h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          ...paths.map(([type, props]) => h(type, props))),
      )
    }

    /**
     * Version information on the bundle's Plugins page. The Host asks npm for
     * the latest release; this card compares it with the running package and
     * lets the user ask again. A linked local copy is never replaced here.
     */
    function VersionInformation({ t, variant }) {
      const rail = variant === 'rail'
      const [result, setResult] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      const [busy, setBusy] = React.useState(true)
      const sequence = React.useRef(0)

      async function load(refresh) {
        const current = ++sequence.current
        setBusy(true)
        setFailed(false)
        try {
          const response = await fetch(VERSION_ENDPOINT + (refresh ? '?refresh=1' : ''), { headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const value = await response.json()
          if (current !== sequence.current) return
          setResult(value)
        } catch {
          if (current !== sequence.current) return
          setFailed(true)
        } finally {
          if (current === sequence.current) setBusy(false)
        }
      }

      React.useEffect(() => {
        void load(false)
        return () => { sequence.current += 1 }
      }, [])

      let tone = 'ok'
      let title = t('versionChecking')
      let sub = null
      const checkedAt = result !== null && typeof result === 'object' && Number.isFinite(result.checkedAt)
        ? formatCheckedAt(result.checkedAt)
        : null
      if (failed) {
        tone = 'error'
        title = t('versionUnreachable')
        sub = t('versionUnreachableDetail')
      } else if (result !== null && typeof result === 'object') {
        if (result.status === 'update-available') {
          tone = 'info'
          title = localized(t, 'versionAvailable', { version: result.latest })
          sub = checkedAt === null ? null : localized(t, 'versionLastChecked', { time: checkedAt })
        } else if (result.status === 'ahead') {
          tone = 'info'
          title = t('versionAhead')
          sub = localized(t, 'versionAheadDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unpublished') {
          tone = 'warn'
          title = t('versionUnpublished')
          sub = t('versionUnpublishedDetail')
        } else if (result.status === 'unknown') {
          tone = 'warn'
          title = t('versionUnknown')
          sub = localized(t, 'versionUnknownDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unreachable') {
          tone = 'error'
          title = t('versionUnreachable')
          sub = t('versionUnreachableDetail')
        } else {
          title = t('versionUpToDate')
          sub = checkedAt === null ? null : localized(t, 'versionLastChecked', { time: checkedAt })
        }
      }

      const facts = result !== null && typeof result === 'object'
        && (rail ? typeof result.latest === 'string' : typeof result.current === 'string')
        ? h('dl', { className: 'lr-version__facts' },
          rail ? null : h('div', { className: 'lr-version__fact' }, h('dt', null, t('versionCurrent')), h('dd', null, result.current)),
          typeof result.latest === 'string'
            ? h('div', { className: 'lr-version__fact' }, h('dt', null, t('versionLatest')), h('dd', null, result.latest))
            : null,
          )
        : null
      const footer = result !== null && typeof result === 'object' && result.status === 'update-available'
        ? h('div', { className: 'lr-version__footer' },
          typeof result.releaseUrl === 'string'
            ? h('a', { className: 'lr-version__link', href: result.releaseUrl, target: '_blank', rel: 'noopener noreferrer' }, t('versionRelease'))
            : null,
          h('p', { className: 'lr-version__note' }, t('versionLinkedNote')),
          )
        : null

      return h('div', {
        className: rail ? 'lr-version lr-version--rail' : 'lr-version',
        'data-plugin-version-check': busy && result === null ? 'checking' : failed ? 'error' : (result?.status ?? 'unknown'),
      },
        h('style', null, VERSION_CSS),
        h('div', { className: 'lr-version__head' },
          h('h4', { className: 'lr-version__title' }, t(rail ? 'versionRailTitle' : 'versionTitle')),
          h('button', { type: 'button', className: 'lr-version__check', disabled: busy, onClick: () => { void load(true) } },
            h(RefreshGlyph),
            h('span', null, busy ? t('versionChecking') : t('versionCheck')),
          ),
        ),
        h('div', { className: 'lr-version__panel', role: 'status', 'aria-live': 'polite' },
          busy && result === null
            ? h('span', { className: 'lr-version__spinner', 'aria-hidden': 'true' })
            : h(VersionGlyph, { tone }),
          h('div', { className: 'lr-version__text' },
            h('span', { className: 'lr-version__status' }, title),
            sub === null ? null : h('span', { className: 'lr-version__sub' }, sub),
          ),
        ),
        facts,
        footer,
      )
    }

    const VERSION_RAIL_SELECTOR = `[data-plugin-detail="${PACKAGE_NAME}"] [data-package-info]`

    /**
     * The plugin page owns the right-hand version rail but declares no slot inside
     * it. Mount the status card as the rail's last child, after the native version
     * facts, so it stays beside the settings instead of scrolling below the form.
     */
    function VersionRail({ t }) {
      const [mount, setMount] = React.useState(null)
      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return undefined
        const aside = document.querySelector(VERSION_RAIL_SELECTOR)
        if (aside === null || typeof aside.append !== 'function') return undefined
        const container = document.createElement('div')
        container.className = 'lr-version-rail'
        container.setAttribute('data-plugin-version-rail', '')
        aside.append(container)
        setMount(container)
        return () => { container.remove() }
      }, [])
      if (mount === null) return null
      return ReactDOM.createPortal(h(VersionInformation, { t, variant: 'rail' }), mount)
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
        // The same form on My Plugins -> Local router -> Settings.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: PACKAGE_NAME },
          props => props?.view === 'summary' ? h('span', null, t('summary')) : h(RouterSettings, { t }),
        ))
        // Version check beside the settings for this locally linked bundle.
        ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register(
          { name: 'plugins.bundle.settings', id: 'local-router-version', order: 60, label: () => t('versionTitle') },
          props => props?.subject?.pkg?.name === PACKAGE_NAME ? h(VersionRail, { t }) : null,
        ))
      },
    }
  },
})
