/**
 * 把 LangGraph（Python）代码或本工具导出的 JSON 还原成 Mermaid 流程图。
 * 只做文本解析，绝不执行导入的代码；是 codegen.ts 里 generateLangGraph / generateJson 的反向。
 *
 * 约定（测试里固定）：
 * - END / START 不画成普通节点：连到 END 的节点就是终点，START 出来的边不画；
 * - 分支映射到 END 的条件边被省略，并给出提示；
 * - Mermaid 节点 id 依次为 N1、N2……，节点文字一律加双引号包裹。
 */

export type ParseGraphResult =
  | { ok: true; code: string; warnings: string[]; origin: 'rules' | 'json' }
  | { ok: false; error: string }

interface OutNode {
  label: string
  decision: boolean
}
interface OutEdge {
  from: number
  to: number
  label: string
}

// ---------------------------------------------------------------- Mermaid 输出

function mermaidText(s: string): string {
  return s.replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim()
}

function emitMermaid(direction: string, nodes: OutNode[], edges: OutEdge[]): string {
  const lines = [`flowchart ${direction}`]
  nodes.forEach((n, i) => {
    const text = mermaidText(n.label) || `N${i + 1}`
    lines.push(`  N${i + 1}${n.decision ? '{' : '['}"${text}"${n.decision ? '}' : ']'}`)
  })
  for (const e of edges) {
    // 连线标签放在 |…| 里，不能再含竖线
    const label = mermaidText(e.label).replace(/\|/g, '／')
    lines.push(`  N${e.from + 1} -->${label ? `|"${label}"|` : ''} N${e.to + 1}`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- Python 文本扫描

/**
 * 生成两份等长文本：
 * clean —— 去掉注释，字符串原样保留；
 * shape —— 在 clean 基础上把字符串内容也抹掉（保留引号），用来安全地找括号和逗号。
 * 这样注释、docstring、字符串里长得像调用的文字都不会被误认。
 */
function maskPython(src: string): { clean: string; shape: string } {
  let clean = ''
  let shape = ''
  const n = src.length
  let i = 0
  while (i < n) {
    const c = src[i]
    if (c === '#') {
      while (i < n && src[i] !== '\n') {
        clean += ' '
        shape += ' '
        i++
      }
      continue
    }
    if (c === '"' || c === "'") {
      const triple = src.startsWith(c.repeat(3), i)
      const q = triple ? c.repeat(3) : c
      clean += q
      shape += q
      i += q.length
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          clean += src[i] + src[i + 1]
          shape += '\u0001\u0001'
          i += 2
          continue
        }
        if (src.startsWith(q, i)) break
        if (!triple && src[i] === '\n') break // 未闭合的单行字符串，到行尾为止
        clean += src[i]
        shape += src[i] === '\n' ? '\n' : '\u0001'
        i++
      }
      if (src.startsWith(q, i)) {
        clean += q
        shape += q
        i += q.length
      }
      continue
    }
    clean += c
    shape += c
    i++
  }
  return { clean, shape }
}

interface Piece {
  shape: string
  clean: string
}

/**
 * 一次扫描配好所有括号：closeOf[i] 是「左括号 i 的配对右括号位置」，没配上是 -1。
 * 以前每遇到一个 `add_edge(` 就从头扫到文件尾找右括号，N 个未闭合的调用就是 N 次整文件扫描（O(n²)）。
 * 括号的配对规则与旧实现一致：按「深度」配，不区分括号种类。
 */
function buildBracketMap(shape: string): Int32Array {
  const closeOf = new Int32Array(shape.length).fill(-1)
  const stack: number[] = []
  for (let i = 0; i < shape.length; i++) {
    const c = shape[i]
    if (c === '(' || c === '[' || c === '{') stack.push(i)
    else if (c === ')' || c === ']' || c === '}') {
      const open = stack.pop()
      if (open !== undefined) closeOf[open] = i
    }
  }
  return closeOf
}

/** 按最外层的分隔符切开 */
function splitTop(p: Piece, sep: string): Piece[] {
  const out: Piece[] = []
  let depth = 0
  let last = 0
  for (let i = 0; i < p.shape.length; i++) {
    const c = p.shape[i]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === sep && depth === 0) {
      out.push({ shape: p.shape.slice(last, i), clean: p.clean.slice(last, i) })
      last = i + 1
    }
  }
  out.push({ shape: p.shape.slice(last), clean: p.clean.slice(last) })
  return out.filter((x) => x.shape.trim() !== '')
}

function unescapePy(s: string): string {
  return s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/gs, (_m, g: string) => {
    if (g[0] === 'u' || g[0] === 'x') return String.fromCharCode(parseInt(g.slice(1), 16))
    switch (g) {
      case 'n': return '\n'
      case 't': return '\t'
      case 'r': return '\r'
      default: return g // \" \' \\ 等
    }
  })
}

type Value =
  | { kind: 'str'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'list'; items: Piece[] }
  | { kind: 'dict'; items: Piece[] }
  | { kind: 'other'; value: string }

function readValue(p: Piece): Value {
  const t = p.clean.trim()
  const ts = p.shape.trim()
  const str = /^[rRbBuU]{0,2}("""|'''|"|')([\s\S]*)\1$/.exec(t)
  if (str && ts.endsWith(str[1])) {
    // 确认整段只是一个字符串：shape 里去掉引号后不应再有引号
    const inner = ts.replace(/^[rRbBuU]{0,2}("""|'''|"|')/, '').slice(0, -str[1].length)
    if (!inner.includes(str[1][0])) return { kind: 'str', value: unescapePy(str[2]) }
  }
  if (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(t)) return { kind: 'name', value: t.split('.').pop()! }
  const open = ts[0]
  const close = ts[ts.length - 1]
  if ((open === '[' && close === ']') || (open === '(' && close === ')')) {
    return { kind: 'list', items: splitTop({ shape: ts.slice(1, -1), clean: t.slice(1, -1) }, ',') }
  }
  if (open === '{' && close === '}') {
    return { kind: 'dict', items: splitTop({ shape: ts.slice(1, -1), clean: t.slice(1, -1) }, ',') }
  }
  return { kind: 'other', value: t }
}

interface Call {
  fn: string
  args: Piece[]
  /** 关键字参数 */
  kwargs: Map<string, Piece>
}

const CALL_NAMES = [
  'add_node',
  'add_edge',
  'set_entry_point',
  'set_finish_point',
  'add_conditional_edges',
  'add_sequence',
]

function findCalls(src: string): Call[] {
  const { clean, shape } = maskPython(src)
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(${CALL_NAMES.join('|')})\\s*\\(`, 'gu')
  const calls: Call[] = []
  const closeOf = buildBracketMap(shape)
  for (let m = re.exec(shape); m; m = re.exec(shape)) {
    // 排除函数定义 def add_node(
    if (/\bdef\s+$/.test(shape.slice(Math.max(0, m.index - 10), m.index))) continue
    const start = m.index + m[0].length
    // m[0] 以 ( 结尾，它在 start - 1
    const end = closeOf[start - 1]
    if (end < 0) continue
    const parts = splitTop({ shape: shape.slice(start, end), clean: clean.slice(start, end) }, ',')
    const args: Piece[] = []
    const kwargs = new Map<string, Piece>()
    for (const p of parts) {
      const kw = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(p.shape)
      if (kw) kwargs.set(kw[1], { shape: p.shape.slice(kw[0].length), clean: p.clean.slice(kw[0].length) })
      else args.push(p)
    }
    calls.push({ fn: m[1], args, kwargs })
  }
  return calls
}

// ---------------------------------------------------------------- LangGraph → Mermaid

type Ref = { kind: 'start' } | { kind: 'end' } | { kind: 'node'; name: string } | { kind: 'unknown'; text: string }

function toRef(v: Value | undefined): Ref {
  if (!v) return { kind: 'unknown', text: '' }
  if (v.kind === 'str') {
    if (v.value === '__start__') return { kind: 'start' }
    if (v.value === '__end__') return { kind: 'end' }
    return { kind: 'node', name: v.value }
  }
  if (v.kind === 'name') {
    if (v.value === 'START') return { kind: 'start' }
    if (v.value === 'END') return { kind: 'end' }
    return { kind: 'node', name: v.value }
  }
  return { kind: 'unknown', text: v.kind === 'other' ? v.value : '' }
}

export function parseLangGraph(py: string): ParseGraphResult {
  if (typeof py !== 'string' || !py.trim()) {
    return { ok: false, error: '没有内容可以解析：请粘贴 LangGraph（Python）代码' }
  }
  const calls = findCalls(py)
  const warnings: string[] = []
  const nodes: OutNode[] = []
  const index = new Map<string, number>()
  const edges: OutEdge[] = []
  const decisionNames = new Set<string>()

  const ensure = (name: string, declared: boolean): number => {
    let i = index.get(name)
    if (i === undefined) {
      i = nodes.length
      index.set(name, i)
      nodes.push({ label: name, decision: false })
      if (!declared) warnings.push(`「${name}」没有用 add_node 定义，已按节点名自动补上`)
    }
    return i
  }

  let recognized = 0
  const declared = new Set<string>()

  // 第一遍：先登记所有 add_node，保证节点顺序与代码里的定义顺序一致
  for (const c of calls) {
    if (c.fn !== 'add_node') continue
    recognized++
    const a0 = c.args[0] ? readValue(c.args[0]) : c.kwargs.get('node') ? readValue(c.kwargs.get('node')!) : undefined
    const a1 = c.args[1] ? readValue(c.args[1]) : undefined
    let name: string | null = null
    if (a0?.kind === 'str') name = a0.value
    else if (a0?.kind === 'name') name = a0.value // add_node(函数)：用函数名
    else if (c.kwargs.get('name')) {
      const k = readValue(c.kwargs.get('name')!)
      if (k.kind === 'str') name = k.value
    }
    if (name === null || (a0?.kind === 'other' && !a1)) {
      warnings.push('有一个 add_node 的节点名无法识别（不是字符串或函数名），已跳过')
      continue
    }
    if (declared.has(name)) {
      warnings.push(`节点「${name}」重复定义，只保留一个`)
      continue
    }
    declared.add(name)
    ensure(name, true)
  }

  const addEdge = (from: string, to: string, label: string) => {
    edges.push({ from: ensure(from, declared.has(from)), to: ensure(to, declared.has(to)), label })
  }

  for (const c of calls) {
    switch (c.fn) {
      case 'add_node':
        break
      case 'set_entry_point':
      case 'set_finish_point': {
        recognized++
        const r = toRef(c.args[0] ? readValue(c.args[0]) : undefined)
        if (r.kind === 'node') ensure(r.name, declared.has(r.name))
        break
      }
      case 'add_edge': {
        recognized++
        const a0 = c.args[0] ? readValue(c.args[0]) : undefined
        const a1 = c.args[1] ? readValue(c.args[1]) : undefined
        const srcs: Ref[] = a0?.kind === 'list' ? a0.items.map((p) => toRef(readValue(p))) : [toRef(a0)]
        const dst = toRef(a1)
        if (dst.kind === 'unknown') {
          warnings.push('有一条 add_edge 的终点无法识别，已跳过')
          break
        }
        for (const s of srcs) {
          if (s.kind === 'unknown') {
            warnings.push('有一条 add_edge 的起点无法识别，已跳过')
            continue
          }
          // START 出发、连到 END 都不画线
          if (s.kind === 'node' && dst.kind === 'node') addEdge(s.name, dst.name, '')
          else if (s.kind === 'node') ensure(s.name, declared.has(s.name))
          else if (dst.kind === 'node') ensure(dst.name, declared.has(dst.name))
        }
        break
      }
      case 'add_conditional_edges': {
        recognized++
        const src = toRef(c.args[0] ? readValue(c.args[0]) : c.kwargs.get('source') ? readValue(c.kwargs.get('source')!) : undefined)
        if (src.kind !== 'node') {
          warnings.push('有一个 add_conditional_edges 的起点无法识别，已跳过')
          break
        }
        const from = ensure(src.name, declared.has(src.name))
        decisionNames.add(src.name)
        nodes[from].decision = true
        const mapPiece = c.args[2] ?? c.kwargs.get('path_map')
        const map = mapPiece ? readValue(mapPiece) : undefined
        if (map?.kind === 'dict') {
          for (const item of map.items) {
            const kv = splitTop(item, ':')
            if (kv.length < 2) continue
            const kPiece = kv[0]
            const vPiece: Piece = {
              shape: item.shape.slice(kPiece.shape.length + 1),
              clean: item.clean.slice(kPiece.clean.length + 1),
            }
            const kVal = readValue(kPiece)
            const label = kVal.kind === 'str' || kVal.kind === 'name' || kVal.kind === 'other' ? kVal.value : ''
            const target = toRef(readValue(vPiece))
            if (target.kind === 'node') addEdge(src.name, target.name, label)
            else if (target.kind === 'end') warnings.push(`「${src.name}」的分支「${label}」指向 END，已省略（表示流程在这里结束）`)
            else warnings.push(`「${src.name}」的分支「${label}」目标无法识别，已跳过`)
          }
        } else if (map?.kind === 'list') {
          // 写成列表时，分支名就是目标节点名
          for (const p of map.items) {
            const t = toRef(readValue(p))
            if (t.kind === 'node') addEdge(src.name, t.name, t.name)
          }
        } else {
          warnings.push(`「${src.name}」的 add_conditional_edges 没有分支映射字典，目标节点未知，没有画出分支连线`)
        }
        break
      }
      case 'add_sequence':
        recognized++
        warnings.push('add_sequence 暂不支持，已忽略；请改用 add_edge，或手动补充连线')
        break
    }
  }

  if (recognized === 0 || nodes.length === 0) {
    return { ok: false, error: '没有找到 LangGraph 的 add_node / add_edge / add_conditional_edges 调用，无法还原流程图' }
  }
  return { ok: true, code: emitMermaid('TD', nodes, edges), warnings, origin: 'rules' }
}

// ---------------------------------------------------------------- JSON → Mermaid

/** 导入本工具导出的 JSON：{direction, nodes:[{id,label,decision}], edges:[{from,to,label}]} */
export function parseJsonGraph(json: string): ParseGraphResult {
  let data: any
  try {
    data = JSON.parse(json)
  } catch {
    return { ok: false, error: '不是有效的 JSON，请检查格式是否完整' }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.nodes)) {
    return { ok: false, error: 'JSON 结构不对：需要包含 nodes 数组（可选 edges 数组和 direction）' }
  }
  if (data.nodes.length === 0) return { ok: false, error: 'JSON 里没有节点' }
  const warnings: string[] = []
  const nodes: OutNode[] = []
  const index = new Map<string, number>()
  for (const raw of data.nodes) {
    const id = raw && (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id) : null
    if (id === null) {
      warnings.push('有一个节点缺少 id，已跳过')
      continue
    }
    if (index.has(id)) {
      warnings.push(`节点 id「${id}」重复，只保留第一个`)
      continue
    }
    index.set(id, nodes.length)
    nodes.push({ label: typeof raw.label === 'string' && raw.label.trim() ? raw.label : id, decision: raw.decision === true })
  }
  if (nodes.length === 0) return { ok: false, error: 'JSON 里没有可用的节点' }
  const edges: OutEdge[] = []
  for (const e of Array.isArray(data.edges) ? data.edges : []) {
    const from = index.get(String(e?.from))
    const to = index.get(String(e?.to))
    if (from === undefined || to === undefined) {
      warnings.push(`连线「${String(e?.from)} → ${String(e?.to)}」指向不存在的节点，已跳过`)
      continue
    }
    edges.push({ from, to, label: typeof e.label === 'string' ? e.label : '' })
  }
  const dir = typeof data.direction === 'string' ? data.direction.toUpperCase() : 'TD'
  const direction = ['TD', 'TB', 'BT', 'RL', 'LR'].includes(dir) ? dir : 'TD'
  return { ok: true, code: emitMermaid(direction, nodes, edges), warnings, origin: 'json' }
}
