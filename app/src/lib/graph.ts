/**
 * 流程图的轻量解析：只关心“有哪些节点、哪些连线”，用来导出代码。
 * 与编辑器内核的解析器相互独立，所以可以脱离浏览器直接测试。
 * 只支持 flowchart / graph；不认识的行（subgraph、classDef、样式等）会被跳过。
 */

export interface GNode {
  id: string
  label: string
  /** 判断节点（菱形）通常对应条件分支 */
  isDecision: boolean
}

export interface GEdge {
  from: string
  to: string
  label: string
}

export interface ParsedGraph {
  direction: string
  nodes: GNode[]
  edges: GEdge[]
}

const OPEN_CLOSE: Array<[string, string, boolean]> = [
  ['(((', ')))', false],
  ['((', '))', false],
  ['([', '])', false],
  ['[[', ']]', false],
  ['[(', ')]', false],
  ['{{', '}}', false],
  ['{', '}', true],
  ['[', ']', false],
  ['(', ')', false],
  ['>', ']', false],
]

/** 去掉标签两侧的引号，并还原 Mermaid 里常见的 HTML 转义 */
function cleanLabel(raw: string): string {
  let s = raw.trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1)
  return s.replace(/<br\s*\/?>/gi, ' ').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').trim()
}

interface NodeToken {
  id: string
  label: string | null
  isDecision: boolean
  rest: string
}

/** 从字符串开头读出一个节点：`A`、`A[文字]`、`B{判断?}` 等，并返回剩余部分 */
function readNode(src: string): NodeToken | null {
  const m = /^\s*([^\s\[\]{}()<>|&;"'`,-][^\s\[\]{}()<>|&;"'`,]*?)(?=\s|\[|\{|\(|>|$|-|=|~|&|:)/u.exec(src)
  if (!m) return null
  const id = m[1]
  let rest = src.slice(m[0].length)
  for (const [open, close, decision] of OPEN_CLOSE) {
    if (!rest.startsWith(open)) continue
    // 引号内允许出现括号，所以按“引号配对”找结束符
    let i = open.length
    let inQuote = false
    let end = -1
    for (; i < rest.length; i++) {
      const c = rest[i]
      if (c === '"') inQuote = !inQuote
      if (!inQuote && rest.startsWith(close, i)) {
        end = i
        break
      }
    }
    if (end < 0) return null
    const label = cleanLabel(rest.slice(open.length, end))
    // 节点后面可能跟着 :::样式类（如模板节点 :::tpl_llm），读完形状后要去掉，否则会吃掉后面的连线
    return { id, label, isDecision: decision, rest: rest.slice(end + close.length).replace(/^:::[\w-]+/, '') }
  }
  // 去掉可能跟在节点后面的 :::样式
  rest = rest.replace(/^:::[\w-]+/, '')
  return { id, label: null, isDecision: false, rest }
}

/** 连线符号：--> / --- / -.-> / ==> / --x / --o，可带 |标签| 或 -- 文字 --> */
const EDGE_RE = /^\s*(?:(?:--|==|-\.)\s*([^-=>|][^>]*?)\s*(?:-->|==>|-\.->|---|--x|--o)|(?:<?-{2,}>?|<?={2,}>?|-\.+->?|-{2,}[xo]))\s*(?:\|([^|]*)\|)?/u

function readEdge(src: string): { label: string; rest: string } | null {
  const m = EDGE_RE.exec(src)
  if (!m) return null
  const label = cleanLabel(m[1] ?? m[2] ?? '')
  return { label, rest: src.slice(m[0].length) }
}

export function parseFlowchart(code: string): ParsedGraph {
  const lines = code.replace(/\r\n?/g, '\n').split('\n')
  const nodes = new Map<string, GNode>()
  const edges: GEdge[] = []
  let direction = 'TD'

  const touch = (t: NodeToken) => {
    const prev = nodes.get(t.id)
    if (!prev) {
      nodes.set(t.id, { id: t.id, label: t.label ?? t.id, isDecision: t.isDecision })
    } else if (t.label !== null) {
      prev.label = t.label
      prev.isDecision = t.isDecision || prev.isDecision
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, '').trim()
    if (!line) continue
    const head = /^(?:flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/i.exec(line)
    if (head) {
      direction = head[1].toUpperCase()
      continue
    }
    if (/^(flowchart|graph)\b/i.test(line)) continue
    if (/^(subgraph|end|classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/i.test(line)) continue

    // 一行里可能有多个 `&` 并列节点和连续链：A --> B & C --> D
    let rest = line
    let prev: NodeToken[] | null = null
    let pendingLabel = ''
    for (let guard = 0; guard < 200 && rest.trim(); guard++) {
      const group: NodeToken[] = []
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
      if (prev) {
        for (const a of prev) for (const b of group) edges.push({ from: a.id, to: b.id, label: pendingLabel })
      }
      const e = readEdge(cur)
      if (!e) break
      pendingLabel = e.label
      prev = group
      rest = e.rest
    }
  }

  return { direction, nodes: [...nodes.values()], edges }
}
