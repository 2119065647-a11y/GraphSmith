import { parseFlowchart, type GEdge, type GNode, type ParsedGraph } from './graph.ts'

export type CodegenTarget = 'langgraph' | 'mermaid-json'

/** 把任意文字变成合法的 Python 标识符（中文保留，Python 3 允许） */
export function toIdentifier(text: string, fallback: string, used: Set<string>): string {
  // Python 解析标识符时会做 NFKC 规范化（Ａ 与 A 是同一个名字），所以先规范化再去重；
  // 只保留 XID_Continue 字符（x² 之类 \p{N} 认、Python 不认）
  const clean = (t: string) =>
    t
      .normalize('NFKC')
      .replace(/[^\p{XID_Continue}]+/gu, '_')
      .replace(/^_+|_+$/g, '')
  let s = clean(text.trim())
  if (!s) s = clean(fallback) || 'node'
  if (!/^[\p{XID_Start}_]/u.test(s)) s = `n_${s}`
  if (PY_KEYWORDS.has(s) || RESERVED_NAMES.has(s)) s = `${s}_`
  let name = s
  for (let i = 2; used.has(name); i++) name = `${s}_${i}`
  used.add(name)
  return name
}

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def',
  'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
  'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
])

/** 生成代码自己占用的名字：节点函数不能同名，否则会静默覆盖导入或内置名 */
const RESERVED_NAMES = new Set([
  'State', 'START', 'END', 'StateGraph', 'TypedDict', 'Command', 'interrupt', 'InMemorySaver', 'build_graph',
  'graph', 'app', 'logger', 'logging', 'os', 'sys', 'json', 'urllib', 'http', 'time', 'dict', 'str', 'list',
  'int', 'float', 'bool', 'len', 'print', 'isinstance', 'Exception', 'RuntimeError', 'ValueError', 'TypeError',
  'KeyError', 'IndexError', 'OSError', 'LLM_TIMEOUT', 'TOOL_TIMEOUT', 'HTTP_MAX_RETRIES', 'HTTP_RETRY_BACKOFF',
  'HTTP_MAX_BYTES', 'RECURSION_LIMIT', 'main',
])

/** Python 字符串字面量。JSON.stringify 已转义引号、反斜杠、换行与控制字符；这里再转义 U+007F-U+009F、U+2028/2029 */
export const pyStr = (s: string) =>
  JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** 放进三引号文档字符串或注释前的清理：去掉引号、反斜杠、换行等会破坏字符串或换行的字符 */
export const docText = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\\/g, '/')
    .replace(/"/g, "'")

/** LangGraph 节点名：唯一，且避开保留字符（: |）与保留名（__start__ / __end__）；同名追加序号 */
export function uniqueNodeNames(nodes: Array<{ id: string; label: string }>): Map<string, string> {
  const used = new Set<string>()
  const res = new Map<string, string>()
  for (const n of nodes) {
    let base = (n.label || n.id).replace(/[:|]/g, '_')
    if (base === '__start__' || base === '__end__') base += '_'
    let name = base
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`
    used.add(name)
    res.set(n.id, name)
  }
  return res
}

/** 一个节点各条出边的分支名：空标签用「分支N」，重复的追加序号，保证映射表的键唯一 */
export function branchKeys(edges: GEdge[]): string[] {
  const used = new Set<string>()
  return edges.map((e, i) => {
    const base = e.label || `分支${i + 1}`
    let key = base
    for (let k = 2; used.has(key); k++) key = `${base}_${k}`
    used.add(key)
    return key
  })
}

/**
 * 生成 LangGraph（Python）代码骨架：
 * - 每个节点一个函数，函数体留 TODO，由你填业务逻辑；
 * - 普通连线用 add_edge；
 * - 判断节点（菱形）用 add_conditional_edges，连线标签就是分支名；
 * - 没有入边的节点作为入口，没有出边的节点连到 END。
 */
export function generateLangGraph(code: string): string {
  const g = parseFlowchart(code)
  if (g.nodes.length === 0) return '# 还没有节点：请先画一张流程图\n'

  const used = new Set<string>()
  const fn = new Map<string, string>()
  for (const n of g.nodes) fn.set(n.id, toIdentifier(n.label, n.id, used))

  // LangGraph 要求节点名唯一：同名节点追加序号，后面所有引用都用这个唯一名
  const nodeName = uniqueNodeNames(g.nodes)

  const out = new Map<string, GEdge[]>()
  const incoming = new Set<string>()
  for (const e of g.edges) {
    if (!out.has(e.from)) out.set(e.from, [])
    out.get(e.from)!.push(e)
    incoming.add(e.to)
  }
  const roots = g.nodes.filter((n) => !incoming.has(n.id))
  const entry = roots[0] ?? g.nodes[0]

  const L: string[] = []
  L.push('# 由「流程图工坊」根据流程图自动生成的 LangGraph 骨架，请按业务补全每个节点的逻辑')
  L.push('from typing import TypedDict')
  L.push('')
  L.push('from langgraph.graph import StateGraph, END')
  L.push('')
  L.push('')
  L.push('class State(TypedDict, total=False):')
  L.push('    """各节点之间共享的数据，按需增加字段"""')
  L.push('    input: str')
  L.push('    result: str')
  L.push('    route: str  # 条件分支的选择结果')
  L.push('')

  for (const n of g.nodes) {
    L.push('')
    L.push(`def ${fn.get(n.id)}(state: State) -> dict:`)
    L.push(`    """${docText(n.label)}"""`)
    L.push('    # TODO: 在这里实现该节点的业务逻辑，返回要更新的状态字段')
    L.push('    return {}')
  }

  // 条件分支的路由函数
  const decisions = g.nodes.filter((n) => (out.get(n.id)?.length ?? 0) > 1 || n.isDecision)
  const routeFn = new Map<string, string>()
  for (const n of decisions) {
    if ((out.get(n.id)?.length ?? 0) === 0) continue
    const name = toIdentifier(`route_after_${fn.get(n.id)}`, 'route', used)
    routeFn.set(n.id, name)
    const branches = out.get(n.id)!
    L.push('')
    L.push('')
    L.push(`def ${name}(state: State) -> str:`)
    const keys = branchKeys(branches)
    L.push(`    """「${docText(n.label)}」之后走哪条分支，返回下面分支名之一"""`)
    L.push(`    # 可选分支: ${keys.map((k) => pyStr(k)).join(', ')}`)
    L.push(`    return state.get("route", ${pyStr(keys[0])})`)
  }

  L.push('')
  L.push('')
  L.push('def build_graph():')
  L.push('    graph = StateGraph(State)')
  for (const n of g.nodes) L.push(`    graph.add_node(${pyStr(nodeName.get(n.id)!)}, ${fn.get(n.id)})`)
  L.push('')
  L.push(`    graph.set_entry_point(${pyStr(nodeName.get(entry.id)!)})`)
  // 多个入口：其余没有入边的节点也要从起点出发，否则永远不会执行
  for (const r of roots) {
    if (r.id !== entry.id) L.push(`    graph.add_edge("__start__", ${pyStr(nodeName.get(r.id)!)})  # 额外入口`)
  }

  const label = (id: string) => nodeName.get(id)!
  for (const n of g.nodes) {
    const edges = out.get(n.id) ?? []
    const me = nodeName.get(n.id)!
    if (edges.length === 0) {
      L.push(`    graph.add_edge(${pyStr(me)}, END)`)
    } else if (routeFn.has(n.id)) {
      const keys = branchKeys(edges)
      const mapping = edges.map((e, i) => `${pyStr(keys[i])}: ${pyStr(label(e.to))}`).join(', ')
      L.push(`    graph.add_conditional_edges(${pyStr(me)}, ${routeFn.get(n.id)}, {${mapping}})`)
    } else {
      for (const e of edges) L.push(`    graph.add_edge(${pyStr(me)}, ${pyStr(label(e.to))})`)
    }
  }
  L.push('')
  L.push('    return graph.compile()')
  L.push('')
  L.push('')
  L.push('if __name__ == "__main__":')
  L.push('    app = build_graph()')
  L.push('    print(app.invoke({"input": "你好"}))')
  L.push('')
  return L.join('\n')
}

/** 结构化 JSON：节点 + 连线，方便接入别的程序 */
export function generateJson(code: string): string {
  const g: ParsedGraph = parseFlowchart(code)
  return JSON.stringify(
    {
      direction: g.direction,
      nodes: g.nodes.map((n: GNode) => ({ id: n.id, label: n.label, decision: n.isDecision })),
      edges: g.edges.map((e: GEdge) => ({ from: e.from, to: e.to, label: e.label })),
    },
    null,
    2,
  )
}

export function generateCode(target: CodegenTarget, code: string): string {
  return target === 'langgraph' ? generateLangGraph(code) : generateJson(code)
}
