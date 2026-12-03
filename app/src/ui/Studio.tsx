import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import mermaid from 'mermaid'
import type { MermaidWysiwygEditor, ShapeId } from '@graphsmith/core'
import type { MermaidCanvasView, Tool } from '@graphsmith/dom'
import { MermaidCanvas, useMermaidEditor } from '@graphsmith/react'
import { MermaidCodeMirror } from '@graphsmith/codemirror'
import { EXAMPLES, useI18n } from '../i18n'
import { tr, trWhole } from '../lib/msgs'
import { MERMAID_CONFIG } from '../theme'
import { parseFlowchart } from '../lib/graph'
import { generateJson } from '../lib/codegen'
import { generateLangGraphWithMap } from '../lib/codegen2'
import { generateJsonWithMap } from '../lib/jsonmap'
import { BLANKS, detectKind, erToSql, mindmapToOutline, sequenceToCalls, stateToFlowchart, type DiagramKind, type SqlDialect } from '../lib/diagrams'
import { TEMPLATE_KINDS, TEMPLATES, ensureClassDefs, insertTemplateNode } from '../lib/templates'
import { checkSubflow, expandFlow } from '../lib/subflow'
import { childrenOf } from '../lib/store'
import { midpointOf, placeBeside, type Box, placeAvoiding } from '../lib/placement'
import { pickKeys } from '../lib/selmap'
import { LlmError, generateFlowchart, loadConfig, saveConfig, type LlmConfig } from '../lib/llm'
import { downloadBlob, downloadText, renderCleanSvg, svgToPngBlob } from '../lib/exportImage'
import type { LineRange, TemplateKind } from '../lib/types'
import { CodeView } from './highlight'
import { FlowList } from './FlowList'
import { ImportDialog, type ImportResult } from './ImportDialog'
import { SettingsDialog } from './SettingsDialog'
import { PresetsDialog } from './PresetsDialog'
import { loadPresets, savePresets } from '../lib/presets'
import { useWorkspace } from './useWorkspace'

const SHAPES: Array<{ id: ShapeId; key: 'shape_rect' | 'shape_round' | 'shape_stadium' | 'shape_diamond' | 'shape_hexagon' | 'shape_circle' | 'shape_cylinder' | 'shape_subroutine' }> = [
  { id: 'rect', key: 'shape_rect' },
  { id: 'round', key: 'shape_round' },
  { id: 'stadium', key: 'shape_stadium' },
  { id: 'diamond', key: 'shape_diamond' },
  { id: 'hexagon', key: 'shape_hexagon' },
  { id: 'circle', key: 'shape_circle' },
  { id: 'cylinder', key: 'shape_cylinder' },
  { id: 'subroutine', key: 'shape_subroutine' },
]
const TPL_KEY: Record<TemplateKind, 'tplLlm' | 'tplCondition' | 'tplTool' | 'tplRetrieval' | 'tplHuman' | 'tplStart' | 'tplEnd'> = {
  llm: 'tplLlm', condition: 'tplCondition', tool: 'tplTool', retrieval: 'tplRetrieval', human: 'tplHuman', start: 'tplStart', end: 'tplEnd',
}
type Notice = { kind: 'ok' | 'err'; text: string } | null
type Tab = 'mermaid' | 'langgraph' | 'json' | 'outline' | 'calls' | 'sql'

const KIND_LABEL: Record<DiagramKind, 'kindFlowchart' | 'kindState' | 'kindMindmap' | 'kindSequence' | 'kindEr' | 'kindFlowchart'> = {
  flowchart: 'kindFlowchart', state: 'kindState', mindmap: 'kindMindmap', sequence: 'kindSequence', er: 'kindEr', other: 'kindFlowchart',
}

export function Studio() {
  const { t, lang } = useI18n()
  const { ws, active, save, foreignChange, api } = useWorkspace(lang)
  const { editor, code } = useMermaidEditor(active.code)
  const [view, setView] = useState<MermaidCanvasView | null>(null)
  const [tool, setToolState] = useState<Tool>('select')
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [subPickOpen, setSubPickOpen] = useState(false)
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [presets, setPresets] = useState<string[]>(() => loadPresets(window.localStorage, lang))
  // 条件边：连好线之后弹出的小输入框（位置跟着刚连好的那条线）
  const [cond, setCond] = useState<{ edgeId: string; x: number; y: number } | null>(null)
  const [condText, setCondText] = useState('')
  const [condMode, setCondMode] = useState(false)
  const condModeRef = useRef(false)
  condModeRef.current = condMode
  const [tab, setTab] = useState<Tab>('mermaid')
  const [selection, setSelection] = useState<string[]>([])
  const [expanded, setExpanded] = useState(false)
  const [sqlDialect, setSqlDialect] = useState<SqlDialect>('sqlite')
  const [cfg, setCfg] = useState<LlmConfig>(loadConfig)
  const [maxChars, setMaxChars] = useState<number>(() => Number(localStorage.getItem('studio.maxChars')) || 8000)
  const abortRef = useRef<AbortController | null>(null)
  const dirtyRef = useRef(false)
  const loadedFor = useRef<string>(active.id)

  const kind = useMemo(() => detectKind(code), [code])

  // ───────── 流程切换：画布换成对应流程的内容，各流程各自一份「有改动」状态 ─────────
  useEffect(() => {
    if (loadedFor.current === active.id) return
    loadedFor.current = active.id
    setExpanded(false)
    setSelection([])
    editor.setCode(active.code, 'external')
    dirtyRef.current = false
    window.setTimeout(() => view?.fitView(), 120)
  }, [active.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // 画布或源码改动 → 写回当前流程（自动保存由 useWorkspace 延迟落盘）
  useEffect(
    () =>
      editor.on('change', ({ code: next, origin }) => {
        if (origin !== 'external') dirtyRef.current = true
        if (loadedFor.current === active.id) api.update(active.id, { code: next })
      }),
    [editor, active.id, api],
  )

  useEffect(() => {
    if (!view) return
    setStatus(view.renderError)
    return view.on('render', () => setStatus(view.renderError))
  }, [view])

  useEffect(() => editor.on('selectionChange', ({ entityIds }) => setSelection([...entityIds])), [editor])


  // 连线上的「条件」预设：同步给画布，选中线时小工具条里就有「条件」按钮
  useEffect(() => {
    view?.setEdgeLabelPresets(presets)
  }, [view, presets])
  const changePresets = (next: string[]) => {
    setPresets(next)
    const r = savePresets(window.localStorage, next)
    if (!r.ok) flash({ kind: 'err', text: r.error }, 7000)
  }

  // 条件边：处于「条件边」模式时，每连好一条线就在线中点附近弹出输入框，让用户填条件文字
  useEffect(() => {
    if (!view) return
    let disposed = false
    const timers = new Set<number>()
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => { timers.delete(id); if (!disposed) fn() }, ms)
      timers.add(id)
    }
    const off = view.on('connected', ({ edgeId, source, target }) => {
      if (!condModeRef.current || !edgeId) return
      const box = (el: Element | null): Box | null => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, top: r.top, width: r.width, height: r.height }
      }
      // 画布在连线之后会重画、再重新适配窗口，线的位置会移动好几十像素。
      // 弹框是 fixed 定位，不会跟着动，所以不能在固定延迟后就定位，要等线的位置「稳定」再定。
      const q = (id: string) => document.querySelector('.canvas [data-mw-entity="' + id + '"]')
      const place = () => {
        const mid = midpointOf(box(q(edgeId)), box(q('node:' + source)), box(q('node:' + target)))
        const wrap = document.querySelector('.canvas-wrap')?.getBoundingClientRect()
        const anchor = mid ?? { x: wrap ? wrap.left + wrap.width / 2 : 400, y: wrap ? wrap.top + wrap.height / 2 : 300 }
        // 避开整条线（不只是中点）；线的框还没生成时，用两端节点连线的包围盒近似
        const edgeBox = box(q(edgeId)) ?? (() => {
          const a = box(q('node:' + source)); const b = box(q('node:' + target))
          if (!a || !b) return null
          const l = Math.min(a.left + a.width / 2, b.left + b.width / 2); const r = Math.max(a.left + a.width / 2, b.left + b.width / 2)
          const t = Math.min(a.top + a.height / 2, b.top + b.height / 2); const bt = Math.max(a.top + a.height / 2, b.top + b.height / 2)
          return { left: l, top: t, width: r - l, height: bt - t }
        })()
        const pos = placeAvoiding(edgeBox, { w: 260, h: 170 }, { w: window.innerWidth, h: window.innerHeight }, anchor)
        setCondText('')
        setCond({ edgeId, x: pos.x, y: pos.y })
      }
      let last = ''
      let stable = 0
      let tries = 0
      const tick = () => {
        const b = box(q(edgeId))
        const key = b ? [b.left, b.top, b.width, b.height].map(Math.round).join(',') : 'none'
        stable = key === last ? stable + 1 : 0
        last = key
        tries++
        // 连续 3 次采样（约 200ms）位置没变就认为稳定；最多等约 1.5 秒，等不到也照样放
        if ((b && stable >= 3) || tries >= 22) place()
        else later(tick, 70)
      }
      later(tick, 100)
    })
    return () => {
      disposed = true
      timers.forEach((id) => window.clearTimeout(id))
      off()
    }
  }, [view])

  const setTool = (tl: Tool, conditional = false) => {
    view?.setTool(tl)
    setToolState(tl)
    setCondMode(tl === 'connect' && conditional)
    if (tl !== 'connect') setCond(null)
  }
  const applyCond = (text: string) => {
    if (!cond) return
    const label = text.trim().split('|').join('')
    if (label) editor.dispatch({ type: 'setEdgeLabel', edgeId: cond.edgeId, label })
    setCond(null)
  }
  const flash = useCallback((n: Notice, ms = 5000) => {
    setNotice(n)
    if (n && n.kind === 'ok') window.setTimeout(() => setNotice((cur) => (cur === n ? null : cur)), ms)
  }, [])

  // 节点小工具条里的「变成子节点」：只在顶层流程图、且这个节点还没有子流程时出现
  // 用 ref 取最新的数据，这样按钮的行为不会停在旧的状态上
  const latestRef = useRef({ active, api, flash, t })
  latestRef.current = { active, api, flash, t }
  useEffect(() => {
    view?.setNodeActions([
      {
        title: t.promoteBtn,
        glyph: '⤵',
        enabled: (nodeId) => {
          const a = latestRef.current.active
          return !a.parentId && !a.subflows[nodeId] && detectKind(a.code) === 'flowchart'
        },
        onClick: (nodeId) => {
          const { active: a, api: ap, flash: fl, t: tt } = latestRef.current
          ap.flush()
          const r = ap.promote(a.id, nodeId)
          if (!r.ok) fl({ kind: 'err', text: r.reason }, 7000)
          else {
            setNavStack([a.id])
            const name = r.ws.flows.find((f) => f.id === r.childId)?.name ?? ''
            fl({ kind: 'ok', text: tt.promoteOk(name) }, 5000)
          }
        },
      },
    ])
  }, [view, t.promoteBtn])

  const confirmOverwrite = () => !dirtyRef.current || window.confirm(t.dirtyConfirm)
  const loadDiagram = (next: string) => {
    editor.setCode(next, 'external')
    api.update(active.id, { code: next })
    dirtyRef.current = false
    window.setTimeout(() => view?.fitView(), 120)
  }

  // ───────── 生成 / 示例 / 导入 ─────────
  const onGenerate = async () => {
    if (busy) return
    if (!cfg.baseUrl.trim() || !cfg.model.trim()) {
      setSettingsOpen(true)
      flash({ kind: 'err', text: t.needConfig })
      return
    }
    if (!confirmOverwrite()) return
    const ac = new AbortController()
    abortRef.current = ac
    setBusy(true)
    setNotice(null)
    try {
      loadDiagram(await generateFlowchart(active.description, cfg, ac.signal))
      flash({ kind: 'ok', text: t.genOk })
    } catch (e) {
      flash({ kind: 'err', text: e instanceof LlmError ? e.message : String(e) })
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }
  // 点示例：另开一张新流程放示例，不动正在做的图（所以也不需要“覆盖确认”）
  const useExample = (i: number) => {
    const ex = EXAMPLES[lang][i]
    api.flush()
    setNavStack([])
    api.create({ code: ex.code, description: ex.text, name: t[ex.key] })
    setNotice(null)
  }
  const createWithStarter = (k: Exclude<DiagramKind, 'other'>) => {
    api.flush()
    setNavStack([])
    api.create({ code: BLANKS[k] })
    setNewOpen(false)
    flash({ kind: 'ok', text: t.newBlankNote }, 4000)
  }
  const onImportResult = (r: ImportResult) => {
    if (r.kind === 'doc') {
      api.update(active.id, { description: r.text })
      flash({ kind: 'ok', text: t.importDocLoaded(r.name, r.text.length) }, 7000)
      return
    }
    if (!confirmOverwrite()) return
    loadDiagram(r.code)
    const origin = r.origin === 'mermaid' ? '' : `${t.importRules}。`
    flash({ kind: 'ok', text: `${origin}${r.warnings.length ? `${t.importWarnings}：${r.warnings.slice(0, 2).join('；')}` : t.genOk}` }, 7000)
  }

  // ───────── 模板节点 / 子流程 ─────────
  const addTemplate = (k: TemplateKind) => {
    const text = lang === 'zh' ? TEMPLATES[k].defaultText : t[TPL_KEY[k]]
    const r = insertTemplateNode(editor.code, k, text)
    editor.setCode(ensureClassDefs(r.code), 'canvas')
    window.setTimeout(() => view?.fitView(), 120)
  }
  const selectedNodeId = useMemo(() => {
    const n = selection.find((s) => s.startsWith('node:'))
    return n ? n.slice(5) : null
  }, [selection])
  const subOfSelected = selectedNodeId ? active.subflows[selectedNodeId] : undefined
  const subFlow = subOfSelected ? ws.flows.find((f) => f.id === subOfSelected) : undefined
  const candidates = useMemo(() => ws.flows.filter((f) => f.id !== active.id), [ws.flows, active.id])
  const [navStack, setNavStack] = useState<string[]>([])
  // 「从抽屉添加」用的主节点：当前是顶层图，就是它自己的抽屉；当前是抽屉里的子节点，就用同一个主节点的抽屉
  const drawerOwner = active.parentId ?? active.id
  const drawerKids = useMemo(() => childrenOf(ws, drawerOwner).filter((f) => f.id !== active.id), [ws, drawerOwner, active.id])
  /** 把抽屉里的一个子节点放到当前图上：加一个节点，并把这个节点链接到那张子图（同一子节点可以放多次） */
  const placeDrawerChild = (childId: string) => {
    const child = ws.flows.find((f) => f.id === childId)
    if (!child || !isFlow) return
    const chk = checkSubflow(child.code)
    if (!chk.ok) {
      flash({ kind: 'err', text: t.subCheckTitle + '：' + chk.problems.join('；') }, 9000)
      return
    }
    const res = editor.dispatch({ type: 'addNode', shape: 'round', label: child.name })
    const entity = res?.created?.[0]
    if (!entity) return
    const nodeId = entity.replace(/^node:/, '')
    const r = api.link(active.id, nodeId, childId)
    if (!r.ok) {
      editor.dispatch({ type: 'deleteNode', id: nodeId })
      flash({ kind: 'err', text: r.reason }, 8000)
      return
    }
    flash({ kind: 'ok', text: t.drawerPlaced(child.name) }, 4000)
    window.setTimeout(() => view?.fitView(), 150)
  }
  const enterSub = () => {
    if (!subFlow) return
    api.flush()
    setNavStack((s) => [...s, active.id])
    api.select(subFlow.id)
  }
  const goBack = () => {
    const prev = navStack[navStack.length - 1]
    if (!prev) return
    api.flush()
    setNavStack((s) => s.slice(0, -1))
    if (ws.flows.some((f) => f.id === prev)) api.select(prev)
  }
  const linkSub = (subId: string) => {
    if (!selectedNodeId) return
    const sub = ws.flows.find((f) => f.id === subId)
    const chk = sub ? checkSubflow(sub.code) : null
    if (chk && !chk.ok) {
      flash({ kind: 'err', text: `${t.subCheckTitle}：${chk.problems.join('；')}` }, 9000)
      return
    }
    const r = api.link(active.id, selectedNodeId, subId)
    if (!r.ok) flash({ kind: 'err', text: r.reason }, 8000)
    else {
      flash({ kind: 'ok', text: t.subOk })
      setSubPickOpen(false)
    }
  }

  // ───────── 展开视图 / 生成代码 ─────────
  const expandResult = useMemo(() => (expanded ? expandFlow(ws, active.id) : null), [expanded, ws, active.id])
  const effectiveCode = expanded && expandResult?.ok ? expandResult.code : code
  useEffect(() => {
    if (expanded && expandResult && !expandResult.ok) {
      flash({ kind: 'err', text: expandResult.problems.join('；') }, 9000)
      setExpanded(false)
    }
  }, [expanded, expandResult, flash])

  // 选中节点 → 在代码页里高亮相关行
  const graph = useMemo(() => parseFlowchart(effectiveCode), [effectiveCode])
  const hasGraph = graph.nodes.length > 0
  const isFlow = kind === 'flowchart'
  const stateConv = useMemo(() => (kind === 'state' ? stateToFlowchart(code) : null), [kind, code])
  const flowForCode = kind === 'state' ? (stateConv && stateConv.ok ? stateConv.code : '') : effectiveCode
  const lg = useMemo(() => (isFlow || kind === 'state' ? generateLangGraphWithMap(flowForCode) : null), [isFlow, kind, flowForCode])
  const js = useMemo(() => (isFlow || kind === 'state' ? generateJsonWithMap(flowForCode) : null), [isFlow, kind, flowForCode])
  const outline = useMemo(() => (kind === 'mindmap' ? mindmapToOutline(code) : null), [kind, code])
  const calls = useMemo(() => (kind === 'sequence' ? sequenceToCalls(code) : null), [kind, code])
  const sql = useMemo(() => (kind === 'er' ? erToSql(code, sqlDialect) : null), [kind, code, sqlDialect])

  const tabs: Tab[] = useMemo(() => {
    if (isFlow || kind === 'state') return ['mermaid', 'langgraph', 'json']
    if (kind === 'mindmap') return ['mermaid', 'outline']
    if (kind === 'sequence') return ['mermaid', 'calls']
    if (kind === 'er') return ['mermaid', 'sql']
    return ['mermaid']
  }, [isFlow, kind])
  useEffect(() => {
    if (!tabs.includes(tab)) setTab('mermaid')
  }, [tabs, tab])

  const ranges = useCallback(
    (map: { nodeRanges: Record<string, LineRange[]>; edgeRanges: Record<string, LineRange[]> } | null): LineRange[] => {
      if (!map) return []
      // 流程图的画布实体是 node: / edge:，状态图是 state: / trans:（之前只认前两种，状态图点选没有高亮）
      const picked = pickKeys(selection, kind === 'state' && !!stateConv?.ok, (id) => stateNodeId(id))
      const out: LineRange[] = []
      for (const n of picked.nodes) out.push(...(map.nodeRanges[n] ?? []))
      for (const e of picked.edges) out.push(...(map.edgeRanges[e] ?? []))
      return out
    },
    // stateNodeId 每次渲染都会重建，但它只依赖 code / flowForCode，已经间接包含在 stateConv 里
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection, kind, stateConv],
  )
  // 状态图转成流程图后节点编号变成 S1、S2…，而画布里的编号是状态名本身（如 node:等待作答）。
  // 两边唯一稳定的对应是「显示文字」：先取状态的显示名（state "长名" as X 的长名，否则就是名字本身），再按文字找转换后的节点。
  const stateNodeId = (stateId: string): string => {
    const label = labelOfState(code, stateId)
    const g = parseFlowchart(flowForCode)
    return g.nodes.find((n) => n.label === label)?.id ?? stateId
  }
  // 状态图的连线键是 `起点状态->终点状态#序号`，同样要换成转换后的编号
  const stateEdgeKey = (key: string): string => {
    const m = /^(.*)->(.*)#(\d+)$/.exec(key)
    return m ? `${stateNodeId(m[1])}->${stateNodeId(m[2])}#${m[3]}` : key
  }

  const generated: { text: string; hl: LineRange[] } = useMemo(() => {
    if (tab === 'langgraph') return { text: lg?.text ?? '', hl: ranges(lg) }
    if (tab === 'json') return { text: js?.text ?? '', hl: ranges(js) }
    if (tab === 'outline') return { text: outline?.ok ? outline.outline : `# ${outline && !outline.ok ? outline.error : ''}`, hl: [] }
    if (tab === 'calls') return { text: calls?.ok ? calls.markdown : calls && !calls.ok ? calls.error : '', hl: [] }
    if (tab === 'sql') return { text: sql?.ok ? sql.sql : sql && !sql.ok ? `-- ${sql.error}` : '', hl: [] }
    return { text: code, hl: [] }
  }, [tab, lg, js, outline, calls, sql, code, ranges])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(generated.text)
      flash({ kind: 'ok', text: t.copied }, 1800)
    } catch {
      flash({ kind: 'err', text: 'clipboard unavailable' })
    }
  }
  const fileName = tab === 'langgraph' ? 'graph.py' : tab === 'json' ? 'graph.json' : tab === 'outline' ? 'outline.md' : tab === 'calls' ? 'calls.md' : tab === 'sql' ? 'schema.sql' : `${active.name}.mmd`
  const download = () => downloadText(generated.text, fileName, tab === 'json' ? 'application/json' : 'text/plain')
  const exportImage = async () => {
    try {
      const { svg, width, height } = await renderCleanSvg(effectiveCode)
      downloadBlob(await svgToPngBlob(svg, width, height), `${active.name}.png`)
      flash({ kind: 'ok', text: t.imgOk }, 2500)
    } catch (e) {
      flash({ kind: 'err', text: `${t.imgFail}: ${(e as Error).message}` })
    }
  }
  const exportAll = () => {
    api.flush()
    downloadText(api.exportAll(), `flows-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json')
  }
  const importBackup = async (file: File) => {
    try {
      const r = api.importAll(await file.text(), 'merge')
      flash(r.ok ? { kind: 'ok', text: `${t.saved}（${r.droppedLinks ? tr(`${r.droppedLinks} 个失效链接已丢弃`, lang) : 'OK'}）` } : { kind: 'err', text: r.error }, 7000)
    } catch (e) {
      flash({ kind: 'err', text: String(e) })
    }
  }
  const removeFlow = (id: string) => {
    const f = ws.flows.find((x) => x.id === id)
    if (!f || !window.confirm(t.flowDeleteConfirm(f.name))) return
    const r = api.remove(id)
    if (!r.ok) {
      const who = r.usedBy.map((u) => `${u.flowName}`).join('、')
      flash({ kind: 'err', text: `${r.reason}${who ? `（${who}）` : ''}` }, 9000)
    }
  }

  const editable = isFlow && !expanded
  const typeInfo = editor.result.typeInfo

  return (
    <div className="cols">
      {/* 左：流程列表 + 业务描述 */}
      <section className="col col-left" aria-label={t.descTitle}>
        <FlowList
          ws={ws}
          usedCount={(id) => api.usedBy(id).length}
          onSelect={(id) => { api.flush(); setNavStack([]); api.select(id) }}
          onCreate={() => setNewOpen(true)}
          onCreateChild={(parentId, name) => {
            api.flush()
            const r = api.createChild(parentId, name)
            if (!r.ok) flash({ kind: 'err', text: r.reason }, 7000)
          }}
          onRename={api.rename}
          onDuplicate={api.duplicate}
          onDelete={removeFlow}
          onRestore={api.restore}
          onExportOne={() => downloadText(code, `${active.name}.mmd`)}
          onExportAll={exportAll}
          onImportBackup={(f) => void importBackup(f)}
        />
        <div className="col-title">
          <span>{t.descTitle}</span>
          <span className="row">
            <button className="ghost" onClick={() => setImportOpen(true)}>⤓ {t.importTitle}</button>
            <button className="ghost" onClick={() => setSettingsOpen(true)}>⚙ {t.modelSettings}</button>
          </span>
        </div>
        <div className="desc">
          <textarea
            value={active.description}
            onChange={(e) => api.update(active.id, { description: e.target.value })}
            placeholder={t.descPlaceholder}
            aria-label={t.descTitle}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void onGenerate()
            }}
          />
          <div className="row">
            {busy ? (
              <button className="danger grow" onClick={() => abortRef.current?.abort()}>{t.cancel}</button>
            ) : (
              <button className="accent grow" onClick={() => void onGenerate()} disabled={!active.description.trim()}>{t.generate}</button>
            )}
          </div>
          <div className="label">{busy ? t.generating : t.examples}</div>
          <div className="chips">
            {EXAMPLES[lang].map((ex, i) => (
              <button key={ex.key} className="chip" onClick={() => useExample(i)} disabled={busy}>{t[ex.key]}</button>
            ))}
          </div>
        </div>
        {notice && <div className={`toast ${notice.kind}`} role="status">{trWhole(notice.text, lang)}</div>}
        {save.error && (
          <div className="toast err" role="alert">
            {t.saveFailed(save.error)} {t.saveFailedHint}
            <div className="row"><button onClick={exportAll}>{t.flowBackupExport}</button></div>
          </div>
        )}
        {foreignChange && (
          <div className="toast" role="alert">
            {t.foreignMsg}
            <div className="row">
              <button onClick={api.reloadFromDisk}>{t.foreignReload}</button>
              <button onClick={api.dismissForeign}>{t.foreignKeep}</button>
            </div>
          </div>
        )}
      </section>

      {/* 中：画布 */}
      <section className="col col-mid" aria-label={t.canvasTitle}>
        {navStack.length > 0 && (
          <div className="crumbs" aria-label="path">
            <button className="ghost" onClick={goBack}>‹ {t.subBack}</button>
            <span>{[...navStack, active.id].map((id) => ws.flows.find((f) => f.id === id)?.name ?? '?').join(' › ')}</span>
          </div>
        )}
        <div className={`toolbar${editable ? '' : ' disabled'}`} data-mw-keep>
          <button className={tool === 'select' ? 'primary' : ''} onClick={() => setTool('select')}>{t.tbSelect}</button>
          <button className={tool === 'connect' && !condMode ? 'primary' : ''} onClick={() => setTool('connect', false)}>{t.tbEdge}</button>
          <button className={tool === 'connect' && condMode ? 'primary' : ''} onClick={() => setTool('connect', true)} title={t.condPromptHint}>{t.tbCondEdge}</button>
          <button onClick={() => setPresetsOpen(true)} title={t.presetHint}>{t.presetBtn}</button>
          <TypeTools editor={editor} view={view} kind={kind} onTemplate={addTemplate} drawerKids={drawerKids} onPlace={placeDrawerChild} />
          <span className="spacer" />
          <button onClick={() => view?.fitView()} title={t.tbFit}>⤢</button>
          <button className="danger" disabled={!editor.selection.length} onClick={() => editor.deleteEntities(editor.selection)}>{t.tbDelete}</button>
          <button disabled={!editor.canUndo} onClick={() => editor.undo()}>{t.tbUndo}</button>
          <button disabled={!editor.canRedo} onClick={() => editor.redo()}>{t.tbRedo}</button>
        </div>
        {isFlow && (
          <div className="subbar" data-mw-keep>
            <button disabled={!selectedNodeId || expanded} onClick={() => setSubPickOpen(true)} title={selectedNodeId ? '' : t.subSelectNodeFirst}>{t.subLink}</button>
            {subFlow && (
              <>
                <button className="accent" onClick={enterSub}>{t.subEnter}：{subFlow.name}</button>
                <button onClick={() => selectedNodeId && api.unlink(active.id, selectedNodeId)}>{t.subUnlink}</button>
              </>
            )}
            {subOfSelected && !subFlow && <span className="tag-sub warn">{t.subMissing}</span>}
            <span className="spacer" />
            <button className={expanded ? 'primary' : ''} onClick={() => setExpanded((v) => !v)} disabled={Object.keys(active.subflows).length === 0}>
              {expanded ? t.subExpandOff : t.subExpand}
            </button>
          </div>
        )}
        <div className="canvas-wrap">
          {expanded && expandResult?.ok ? (
            <ExpandedView code={expandResult.code} />
          ) : (
            <MermaidCanvas
              key={lang}
              editor={editor}
              mermaid={mermaid}
              mermaidConfig={MERMAID_CONFIG}
              accentColor="#69a3ff"
              panZoom
              readOnly={false}
              onReady={setView}
              className="canvas"
            />
          )}
          {!hasGraph && <div className="empty">{t.emptyGraph}</div>}
        </div>
        <div className="statusbar">
          {status ? <span className="err">✕ {status}</span> : <span className="ok">✓ {t.parseOk}</span>}
          <span className="meta">
            {t[KIND_LABEL[kind]]} · {t.nodesEdges(graph.nodes.length, graph.edges.length)}
            {expanded ? ` · ${t.subExpandOn}` : ''}
          </span>
        </div>
      </section>

      {/* 右：代码 */}
      <section className="col col-right" aria-label={t.codeTitle}>
        <div className="col-title">
          <span className="seg" role="tablist">
            {tabs.map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {k === 'mermaid' ? t.tabMermaid : k === 'langgraph' ? t.tabLangGraph : k === 'json' ? t.tabJson : k === 'outline' ? t.tabOutline : k === 'calls' ? t.tabCalls : t.tabSql}
              </button>
            ))}
          </span>
          <span className="grow" />
          {tab === 'sql' && (
            <select value={sqlDialect} onChange={(e) => setSqlDialect(e.target.value as SqlDialect)} aria-label={t.sqlDialect}>
              <option value="sqlite">SQLite</option>
              <option value="mysql">MySQL</option>
              <option value="postgres">PostgreSQL</option>
            </select>
          )}
        </div>
        {(tab === 'langgraph' || tab === 'json') && kind === 'state' && <div className="note">{t.convertedFromState}</div>}
        {expanded && (tab === 'langgraph' || tab === 'json') && <div className="note">{t.expandedNote}</div>}
        {tab !== 'mermaid' && generated.hl.length > 0 && <div className="note ok">{t.hlHint}</div>}
        <div className="code-area">
          {tab === 'mermaid' ? <CodePane editor={editor} /> : <CodeView text={generated.text} ranges={generated.hl} />}
        </div>
        <div className="actions">
          <button onClick={() => void copy()}>{t.copy}</button>
          <button onClick={download}>{t.downloadCode}</button>
          <button onClick={() => void exportImage()} disabled={!hasGraph}>{t.exportImage}</button>
        </div>
      </section>

      {cond && (
        <div className="cond-pop" style={{ left: cond.x, top: cond.y }} role="dialog" aria-label={t.condPromptTitle} data-mw-keep>
          <h3>{t.condPromptTitle}</h3>
          <input
            type="text"
            autoFocus
            value={condText}
            placeholder={t.condPlaceholder}
            onChange={(e) => setCondText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyCond(condText)
              if (e.key === 'Escape') setCond(null)
            }}
          />
          <span className="hint">{t.condPromptHint}</span>
          <div className="row">
            <span className="grow" />
            <button onClick={() => setCond(null)}>{t.condSkip}</button>
            <button className="accent" onClick={() => applyCond(condText)}>{t.condOk}</button>
          </div>
        </div>
      )}
      {presetsOpen && <PresetsDialog list={presets} onChange={changePresets} onClose={() => setPresetsOpen(false)} />}
      {settingsOpen && (
        <SettingsDialog
          cfg={cfg}
          maxChars={maxChars}
          onClose={() => setSettingsOpen(false)}
          onSave={(c, mc) => {
            setCfg(c)
            saveConfig(c)
            setMaxChars(mc)
            localStorage.setItem('studio.maxChars', String(mc))
            setSettingsOpen(false)
            flash({ kind: 'ok', text: t.saved }, 1800)
          }}
        />
      )}
      {importOpen && <ImportDialog maxChars={maxChars} onClose={() => setImportOpen(false)} onResult={onImportResult} />}
      {newOpen && (
        <div className="backdrop" data-mw-keep onMouseDown={(e) => e.target === e.currentTarget && setNewOpen(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label={t.newFlowTitle}>
            <h2>{t.newFlowTitle}</h2>
            <div className="kinds">
              {(['flowchart', 'state', 'mindmap', 'sequence', 'er'] as const).map((k) => (
                <button key={k} onClick={() => createWithStarter(k)}>{t[KIND_LABEL[k]]}</button>
              ))}
            </div>
            <div className="row"><span className="grow" /><button onClick={() => setNewOpen(false)}>{t.close}</button></div>
          </div>
        </div>
      )}
      {subPickOpen && (
        <div className="backdrop" data-mw-keep onMouseDown={(e) => e.target === e.currentTarget && setSubPickOpen(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label={t.subPick}>
            <h2>{t.subPick}</h2>
            {candidates.length === 0 ? (
              <p className="hint">{t.subNoCandidate}</p>
            ) : (
              <ul className="sec-list">
                {candidates.map((f) => (
                  <li key={f.id}><button onClick={() => linkSub(f.id)}>{f.name}</button></li>
                ))}
              </ul>
            )}
            <div className="row"><span className="grow" /><button onClick={() => setSubPickOpen(false)}>{t.close}</button></div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 从状态图源码里取回某个状态的显示名（用于把画布选中项对应到转换后的流程图节点） */
function labelOfState(code: string, id: string): string {
  const m = new RegExp(`state\\s+"([^"]+)"\\s+as\\s+${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).exec(code)
  return m ? m[1] : id
}

function ExpandedView({ code }: { code: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    mermaid.initialize({ startOnLoad: false, ...MERMAID_CONFIG })
    mermaid
      .render(`exp-${Date.now()}`, code)
      .then(({ svg }) => {
        if (alive && ref.current) {
          ref.current.innerHTML = svg
          setErr(null)
        }
      })
      .catch((e: unknown) => alive && setErr(String(e)))
    return () => {
      alive = false
    }
  }, [code])
  return (
    <div className="canvas expanded">
      {err ? <div className="toast err">{err}</div> : <div ref={ref} className="expanded-svg" />}
    </div>
  )
}

function TypeTools({ editor, view, kind, onTemplate, drawerKids, onPlace }: { editor: MermaidWysiwygEditor; view: MermaidCanvasView | null; kind: DiagramKind; onTemplate: (k: TemplateKind) => void; drawerKids: Array<{ id: string; name: string }>; onPlace: (id: string) => void }) {
  const { t } = useI18n()
  const typeId = editor.result.typeInfo?.id
  const soon = (created?: string[]) => {
    const id = created?.[0]
    if (id) window.setTimeout(() => view?.editEntityLabel(id), 350)
  }
  if (typeId === 'flowchart') {
    const dir = editor.result.flowchart?.direction ?? 'TD'
    return (
      <>
        <select value="" title={t.tbNodeTitle} onChange={(e) => e.target.value && view?.addNode(e.target.value as ShapeId)}>
          <option value="">{t.tbNode}</option>
          {SHAPES.map((s) => <option key={s.id} value={s.id}>{t[s.key]}</option>)}
        </select>
        <select value="" title={t.drawerGroup} disabled={drawerKids.length === 0} onChange={(e) => { if (e.target.value) onPlace(e.target.value); e.currentTarget.value = '' }}>
          <option value="">{t.drawerGroup}{drawerKids.length ? ` (${drawerKids.length})` : ''}</option>
          {drawerKids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <select value="" title={t.tplTitleTip} onChange={(e) => { if (e.target.value) onTemplate(e.target.value as TemplateKind); e.currentTarget.value = '' }}>
          <option value="">{t.tplTitle}</option>
          {TEMPLATE_KINDS.map((k) => <option key={k} value={k}>{t[TPL_KEY[k]]}</option>)}
        </select>
        <select value={dir === 'TB' ? 'TD' : dir} title={t.tbDirection} onChange={(e) => editor.dispatch({ type: 'setDirection', direction: e.target.value })}>
          {['TD', 'LR', 'BT', 'RL'].map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </>
    )
  }
  if (typeId === 'state') return <button onClick={() => soon(editor.dispatch({ type: 'st.addState', label: t.stateNew })?.created)}>{t.addState}</button>
  if (typeId === 'er') return <button onClick={() => soon(editor.dispatch({ type: 'er.addEntity' })?.created)}>{t.addEntity}</button>
  if (editor.result.lineItems) return <button onClick={() => soon(editor.dispatch({ type: 'li.addItem' })?.created)}>{t.addItem}</button>
  void kind
  return null
}

function CodePane({ editor }: { editor: MermaidWysiwygEditor }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const cm = new MermaidCodeMirror(ref.current, editor)
    return () => cm.destroy()
  }, [editor])
  return <div className="codepane" ref={ref} />
}

void generateJson
