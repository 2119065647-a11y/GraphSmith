/**
 * 子图校验与展开（纯函数）。
 * 主图只存“节点 → 子图”的链接；展示、导出时用 expandFlow 把子图当前内容接进主图。
 * 为了保留节点形状（菱形、圆角等），这里自带一份轻量解析，直接从 Mermaid 原文取回节点写法。
 */
import { MAX_SUBFLOW_DEPTH } from './types.ts'
import type { Workspace } from './types.ts'

export type SubflowCheck = { ok: true; entry: string; exit: string } | { ok: false; problems: string[] }

export type ExpandResult =
  | { ok: true; code: string; nodeOrigin: Record<string, { flowId: string; nodeId: string }> }
  | { ok: false; problems: string[] }

// ───────────────────────── 解析 ─────────────────────────

interface RawEdge {
  from: string
  to: string
  label: string
  /** 规范化后的连线符号：--> / --- / -.-> / ==> / --x / --o */
  arrow: string
}

type ExtraLine =
  | { kind: 'classDef'; name: string; text: string }
  | { kind: 'style'; id: string; rest: string }
  | { kind: 'class'; ids: string[]; cls: string }

interface RawGraph {
  direction: string
  /** 节点编号 → 形状写法（如 `{需求清楚吗}`、`([结束])`，可带 `:::样式`）；没写过形状则为空串 */
  nodes: Map<string, string>
  edges: RawEdge[]
  extras: ExtraLine[]
}

const OPEN_CLOSE: Array<[string, string]> = [
  ['(((', ')))'],
  ['((', '))'],
  ['([', '])'],
  ['[[', ']]'],
  ['[(', ')]'],
  ['{{', '}}'],
  ['{', '}'],
  ['[', ']'],
  ['(', ')'],
  ['>', ']'],
]

interface Tok {
  id: string
  shape: string
  rest: string
}

/** 读出一个节点（含完整形状写法），与 graph.ts 的规则保持一致 */
function readNode(src: string): Tok | null {
  const m = /^\s*([^\s\[\]{}()<>|&;"'`,-][^\s\[\]{}()<>|&;"'`,]*?)(?=\s|\[|\{|\(|>|$|-|=|~|&)/u.exec(src)
  if (!m) return null
  const id = m[1]
  let rest = src.slice(m[0].length)
  let shape = ''
  for (const [open, close] of OPEN_CLOSE) {
    if (!rest.startsWith(open)) continue
    let inQuote = false
    let end = -1
    for (let i = open.length; i < rest.length; i++) {
      if (rest[i] === '"') inQuote = !inQuote
      if (!inQuote && rest.startsWith(close, i)) {
        end = i
        break
      }
    }
    if (end < 0) return null
    shape = rest.slice(0, end + close.length)
    rest = rest.slice(end + close.length)
    break
  }
  const cls = /^:::[\w-]+/.exec(rest)
  if (cls) {
    shape += cls[0]
    rest = rest.slice(cls[0].length)
  }
  return { id, shape, rest }
}

const EDGE_RE =
  /^\s*(?:(?:--|==|-\.)\s*([^-=>|][^>]*?)\s*(?:-->|==>|-\.->|---|--x|--o)|(?:<?-{2,}>?|<?={2,}>?|-\.+->?|-{2,}[xo]))\s*(?:\|([^|]*)\|)?/u

function cleanLabel(raw: string): string {
  let s = raw.trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1)
  return s.replace(/<br\s*\/?>/gi, ' ').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').trim()
}

function normalizeArrow(matched: string): string {
  const s = matched.replace(/\|[^|]*\|/, '').trim()
  if (s.includes('==')) return '==>'
  if (s.includes('-.')) return '-.->'
  if (/x$/.test(s)) return '--x'
  if (/o$/.test(s)) return '--o'
  if (s.endsWith('>')) return '-->'
  return '---'
}

function parseRaw(code: string): RawGraph {
  const g: RawGraph = { direction: 'TD', nodes: new Map(), edges: [], extras: [] }
  const touch = (t: Tok) => {
    // 后写的形状覆盖先写的；只写编号时不清掉已有形状
    if (!g.nodes.has(t.id) || t.shape) g.nodes.set(t.id, t.shape || g.nodes.get(t.id) || '')
  }
  for (const rawLine of code.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/%%.*$/, '').trim()
    if (!line) continue
    const head = /^(?:flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/i.exec(line)
    if (head) {
      g.direction = head[1].toUpperCase()
      continue
    }
    if (/^(flowchart|graph)\b/i.test(line)) continue
    const cd = /^classDef\s+(\S+)\s+/i.exec(line)
    if (cd) {
      g.extras.push({ kind: 'classDef', name: cd[1], text: line })
      continue
    }
    const st = /^style\s+(\S+)\s+(.*)$/i.exec(line)
    if (st) {
      g.extras.push({ kind: 'style', id: st[1], rest: st[2] })
      continue
    }
    const cl = /^class\s+(\S+)\s+(\S+)\s*$/i.exec(line)
    if (cl) {
      g.extras.push({ kind: 'class', ids: cl[1].split(','), cls: cl[2] })
      continue
    }
    if (/^(subgraph|end|linkStyle|click|direction|accTitle|accDescr)\b/i.test(line)) continue

    let rest = line
    let prev: Tok[] | null = null
    let label = ''
    let arrow = '-->'
    for (let guard = 0; guard < 200 && rest.trim(); guard++) {
      const group: Tok[] = []
      let cur = rest
      for (;;) {
        const n = readNode(cur)
        if (!n) break
        touch(n)
        group.push(n)
        cur = n.rest
        const amp = /^\s*&\s*/.exec(cur)
        if (!amp) break
        cur = cur.slice(amp[0].length)
      }
      if (group.length === 0) break
      if (prev) for (const a of prev) for (const b of group) g.edges.push({ from: a.id, to: b.id, label, arrow })
      const m = EDGE_RE.exec(cur)
      if (!m) break
      label = cleanLabel(m[1] ?? m[2] ?? '')
      arrow = normalizeArrow(m[0])
      prev = group
      rest = cur.slice(m[0].length)
    }
  }
  return g
}

// ───────────────────────── 校验 ─────────────────────────

/** 校验一张图能否做子图：有且只有 1 个入口（无入边）和 1 个出口（无出边） */
export function checkSubflow(code: string): SubflowCheck {
  const g = parseRaw(code)
  if (g.nodes.size === 0) return { ok: false, problems: ['这张图是空的，没有任何节点，不能做子图'] }
  const hasIn = new Set(g.edges.map((e) => e.to))
  const hasOut = new Set(g.edges.map((e) => e.from))
  const all = [...g.nodes.keys()]
  const entries = all.filter((id) => !hasIn.has(id))
  const exits = all.filter((id) => !hasOut.has(id))
  const problems: string[] = []
  if (entries.length === 0) problems.push('没有入口：每个节点都有连入的线，图里存在环，子图需要一个没有入边的起点')
  else if (entries.length > 1) problems.push(`有 ${entries.length} 个入口：${entries.join('、')}，子图只能有 1 个`)
  if (exits.length === 0) problems.push('没有出口：每个节点都有连出的线，图里存在环，子图需要一个没有出边的终点')
  else if (exits.length > 1) problems.push(`有 ${exits.length} 个出口：${exits.join('、')}，子图只能有 1 个`)
  if (problems.length) return { ok: false, problems }
  return { ok: true, entry: entries[0], exit: exits[0] }
}

// ───────────────────────── 展开 ─────────────────────────

interface Expanded {
  /** 展开后的节点：编号 → 写法 */
  nodes: Map<string, string>
  edges: RawEdge[]
  extras: ExtraLine[]
  origin: Record<string, { flowId: string; nodeId: string }>
  /** 作为子图时，展开后的入口/出口编号（主图为空串） */
  entry: string
  exit: string
  direction: string
}

class ExpandError extends Error {
  problems: string[]
  constructor(problems: string[]) {
    super(problems.join('；'))
    this.problems = problems
  }
}

function expandInner(
  ws: Workspace,
  flowId: string,
  prefix: string,
  depth: number,
  stack: string[],
  isRoot: boolean,
): Expanded {
  const flow = ws.flows.find((f) => f.id === flowId)
  if (!flow) throw new ExpandError([`找不到流程「${flowId}」，它可能已被删除`])
  const name = flow.name || flow.id
  const g = parseRaw(flow.code)

  let entry = ''
  let exit = ''
  if (!isRoot) {
    const chk = checkSubflow(flow.code)
    if (!chk.ok) throw new ExpandError(chk.problems.map((p) => `子图「${name}」不能用：${p}`))
    entry = chk.entry
    exit = chk.exit
  }

  const out: Expanded = { nodes: new Map(), edges: [], extras: [], origin: {}, entry: '', exit: '', direction: g.direction }
  const replaced = new Map<string, Expanded>()
  const nextStack = [...stack, flowId]
  for (const [nodeId, subId] of Object.entries(flow.subflows ?? {})) {
    if (!g.nodes.has(nodeId)) continue // 链接指向已不存在的节点，忽略
    if (nextStack.includes(subId)) {
      const chain = [...nextStack, subId].map((id) => ws.flows.find((f) => f.id === id)?.name || id).join(' → ')
      throw new ExpandError([`子图引用形成了环：${chain}`])
    }
    if (depth + 1 > MAX_SUBFLOW_DEPTH) {
      throw new ExpandError([
        `子图嵌套超过 ${MAX_SUBFLOW_DEPTH} 层：流程「${name}」的节点「${nodeId}」不能再展开子图`,
      ])
    }
    if (!ws.flows.some((f) => f.id === subId)) {
      throw new ExpandError([`流程「${name}」的节点「${nodeId}」引用的子图「${subId}」不存在，它可能已被删除`])
    }
    replaced.set(nodeId, expandInner(ws, subId, `${prefix}${nodeId}__`, depth + 1, nextStack, false))
  }

  for (const [id, shape] of g.nodes) {
    if (replaced.has(id)) continue
    out.nodes.set(prefix + id, shape)
    out.origin[prefix + id] = { flowId, nodeId: id }
  }
  for (const sub of replaced.values()) {
    for (const [id, shape] of sub.nodes) out.nodes.set(id, shape)
    Object.assign(out.origin, sub.origin)
    out.edges.push(...sub.edges)
    out.extras.push(...sub.extras)
  }
  const outOf = (id: string) => (replaced.has(id) ? replaced.get(id)!.exit : prefix + id)
  const inOf = (id: string) => (replaced.has(id) ? replaced.get(id)!.entry : prefix + id)
  for (const e of g.edges) out.edges.push({ ...e, from: outOf(e.from), to: inOf(e.to) })

  for (const x of g.extras) {
    if (x.kind === 'classDef') out.extras.push(x)
    else if (x.kind === 'style') {
      if (!replaced.has(x.id)) out.extras.push({ ...x, id: prefix + x.id })
    } else {
      const ids = x.ids.filter((i) => !replaced.has(i)).map((i) => prefix + i)
      if (ids.length) out.extras.push({ ...x, ids })
    }
  }
  if (!isRoot) {
    out.entry = replaced.has(entry) ? replaced.get(entry)!.entry : prefix + entry
    out.exit = replaced.has(exit) ? replaced.get(exit)!.exit : prefix + exit
  }
  return out
}

function fmtLabel(label: string): string {
  if (!label) return ''
  return /[|()\[\]{}<>"]/.test(label) ? `|"${label.replace(/"/g, '&quot;')}"|` : `|${label}|`
}

/** 把主图里挂了子图的节点展开成子图的当前内容，返回合法的 Mermaid flowchart 源码 */
export function expandFlow(ws: Workspace, flowId: string): ExpandResult {
  let ex: Expanded
  try {
    ex = expandInner(ws, flowId, '', 0, [], true)
  } catch (e) {
    if (e instanceof ExpandError) return { ok: false, problems: e.problems }
    throw e
  }
  const lines: string[] = [`flowchart ${ex.direction}`]
  for (const [id, shape] of ex.nodes) lines.push(`  ${id}${shape}`)
  for (const e of ex.edges) lines.push(`  ${e.from} ${e.arrow}${fmtLabel(e.label)} ${e.to}`)
  // classDef 同名只保留第一条，避免重复
  const seen = new Set<string>()
  for (const x of ex.extras) {
    if (x.kind === 'classDef') {
      if (seen.has(x.name)) continue
      seen.add(x.name)
      lines.push(`  ${x.text}`)
    } else if (x.kind === 'style') {
      lines.push(`  style ${x.id} ${x.rest}`)
    } else {
      lines.push(`  class ${x.ids.join(',')} ${x.cls}`)
    }
  }
  return { ok: true, code: lines.join('\n') + '\n', nodeOrigin: ex.origin }
}
