import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLangGraph, parseJsonGraph } from './parseLangGraph.ts'
import { generateLangGraph, generateJson } from './codegen.ts'
import { parseFlowchart } from './graph.ts'

/** 把 Mermaid 解析成“显示文字集合”和“连线集合（起点文字→终点文字|标签）” */
function summarize(code: string) {
  const g = parseFlowchart(code)
  const text = new Map(g.nodes.map((n) => [n.id, n.label]))
  const labels = g.nodes.map((n) => n.label).sort()
  const edges = g.edges.map((e) => `${text.get(e.from)}→${text.get(e.to)}|${e.label}`).sort()
  return { labels, edges, decisions: g.nodes.filter((n) => n.isDecision).map((n) => n.label).sort() }
}

function mustParse(py: string) {
  const r = parseLangGraph(py)
  assert.ok(r.ok, JSON.stringify(r))
  return r
}

// ---------- 基础识别 ----------

test('识别 add_node / add_edge / START / END：END 不画成节点', () => {
  const r = mustParse(`
g = StateGraph(State)
g.add_node("出题", f1)
g.add_node('评估', f2)
g.add_edge(START, "出题")
g.add_edge("出题", '评估')
g.add_edge("评估", END)
`)
  assert.equal(r.origin, 'rules')
  assert.match(r.code, /^flowchart TD/)
  const s = summarize(r.code)
  assert.deepEqual(s.labels, ['出题', '评估'])
  assert.deepEqual(s.edges, ['出题→评估|'])
  assert.deepEqual(r.warnings, [])
})

test('Mermaid 节点 id 为 N1、N2…', () => {
  const r = mustParse('g.add_node("甲", a)\ng.add_node("乙", b)\ng.add_edge("甲", "乙")')
  assert.ok(r.code.includes('N1'))
  assert.ok(r.code.includes('N2'))
  assert.deepEqual(parseFlowchart(r.code).nodes.map((n) => n.id), ['N1', 'N2'])
})

test('add_node(函数) 取函数名；set_entry_point 不画成节点', () => {
  const r = mustParse(`
def fetch(state): ...
def save(state): ...
g.add_node(fetch)
g.add_node(save)
g.set_entry_point("fetch")
g.add_edge("fetch", "save")
g.set_finish_point("save")
`)
  const s = summarize(r.code)
  assert.deepEqual(s.labels, ['fetch', 'save'])
  assert.deepEqual(s.edges, ['fetch→save|'])
})

test('一行多个调用、跨行调用、链式调用', () => {
  const r = mustParse(`g.add_node("a", f); g.add_node("b", f); g.add_edge("a",
    "b")
g.add_node("c", f).add_edge("b", "c")`)
  const s = summarize(r.code)
  assert.deepEqual(s.labels, ['a', 'b', 'c'])
  assert.deepEqual(s.edges, ['a→b|', 'b→c|'])
})

test('add_edge 列表形式（多个起点汇合）', () => {
  const r = mustParse('g.add_node("a", f)\ng.add_node("b", f)\ng.add_node("c", f)\ng.add_edge(["a", "b"], "c")')
  assert.deepEqual(summarize(r.code).edges, ['a→c|', 'b→c|'])
})

// ---------- 条件分支 ----------

test('add_conditional_edges：判断节点画成菱形，分支名作连线标签', () => {
  const r = mustParse(`
g.add_node("判断", f)
g.add_node("通过", f)
g.add_node("驳回", f)
g.add_conditional_edges("判断", route, {"ok": "通过", '不行': '驳回'})
`)
  const s = summarize(r.code)
  assert.deepEqual(s.decisions, ['判断'])
  assert.deepEqual(s.edges, ['判断→通过|ok', '判断→驳回|不行'])
  assert.match(r.code, /N1\{/)
})

test('分支映射到 END：不画结束节点，并给出提示', () => {
  const r = mustParse(`
g.add_node("a", f)
g.add_node("b", f)
g.add_conditional_edges("a", route, {"继续": "b", "结束": END})
`)
  const s = summarize(r.code)
  assert.deepEqual(s.labels, ['a', 'b'])
  assert.deepEqual(s.edges, ['a→b|继续'])
  assert.ok(r.warnings.some((w) => w.includes('结束')))
})

test('add_conditional_edges 不带映射：目标未知，给 warning', () => {
  const r = mustParse('g.add_node("a", f)\ng.add_conditional_edges("a", route)')
  assert.deepEqual(summarize(r.code).decisions, ['a'])
  assert.deepEqual(summarize(r.code).edges, [])
  assert.ok(r.warnings.some((w) => w.includes('目标') && w.includes('a')))
})

test('add_conditional_edges 映射写成列表时分支名即目标名', () => {
  const r = mustParse(`g.add_node("a", f)
g.add_node("b", f)
g.add_node("c", f)
g.add_conditional_edges("a", route, ["b", "c"])`)
  assert.deepEqual(summarize(r.code).edges, ['a→b|b', 'a→c|c'])
})

test('add_sequence 忽略并给 warning', () => {
  const r = mustParse('g.add_node("a", f)\ng.add_sequence([f, h])')
  assert.ok(r.warnings.some((w) => w.includes('add_sequence')))
})

// ---------- 健壮性 ----------

test('注释和 docstring 里的调用不算；字符串里的 # 不被当成注释', () => {
  const r = mustParse(`
# g.add_node("注释里", f)
def f(state):
    """示例: g.add_node("文档里", f)"""
    return {}
g.add_node("带#号", f)  # 行尾注释 g.add_node("也不算", f)
`)
  assert.deepEqual(summarize(r.code).labels, ['带#号'])
})

test('节点文字含引号和方括号时生成合法的 Mermaid', () => {
  const r = mustParse(`g.add_node('说"你好"[测试]', f)
g.add_node("普通", f)
g.add_edge('说"你好"[测试]', "普通")`)
  const g = parseFlowchart(r.code)
  assert.equal(g.nodes.length, 2)
  assert.equal(g.edges.length, 1)
  assert.ok(!g.nodes[0].label.includes('"'))
  assert.ok(g.nodes[0].label.includes('你好'))
  // 每行里的双引号必须成对
  for (const line of r.code.split('\n')) assert.equal(line.split('"').length % 2, 1, line)
})

test('引用了没有 add_node 的名字：自动补节点并提示；重复 add_node 提示', () => {
  const r = mustParse('g.add_node("a", f)\ng.add_node("a", f)\ng.add_edge("a", "幽灵")')
  assert.deepEqual(summarize(r.code).labels, ['a', '幽灵'])
  assert.ok(r.warnings.some((w) => w.includes('幽灵')))
  assert.ok(r.warnings.some((w) => w.includes('重复')))
})

test('没有任何 LangGraph 调用时返回 ok:false', () => {
  const r = parseLangGraph('print("hello")')
  assert.ok(!r.ok)
  assert.match(r.error, /LangGraph/)
  assert.ok(!parseLangGraph('   ').ok)
})

test('只做文本解析：不会执行导入的代码', () => {
  const g = globalThis as any
  delete g.__pwned
  mustParse('globalThis.__pwned = 1\nopen("x", "w")\ng.add_node("a", f)')
  assert.equal(g.__pwned, undefined)
})

// ---------- 往返：流程图 → generateLangGraph → parseLangGraph → parseFlowchart ----------

/** 按 generateLangGraph 实际生成的节点名（同名加 _2）计算期望结果 */
function expectedFromOriginal(flow: string, py: string) {
  const g = parseFlowchart(flow)
  const names = [...py.matchAll(/graph\.add_node\("((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string)
  assert.equal(names.length, g.nodes.length)
  const nameOf = new Map(g.nodes.map((n, i) => [n.id, names[i]]))
  return {
    labels: [...names].sort(),
    edges: g.edges.map((e) => `${nameOf.get(e.from)}→${nameOf.get(e.to)}|${e.label}`).sort(),
    decisions: g.nodes.filter((n) => n.isDecision && g.edges.some((e) => e.from === n.id)).map((n) => nameOf.get(n.id)!).sort(),
  }
}

const ROUND_TRIP: Record<string, string> = {
  '含中文与判断分支': `flowchart TD
  A[出题] --> B{情绪识别?}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工介入]
  C --> E([评估答案])
  D --> E`,
  '同名节点': `flowchart TD
  A[检查] --> B[检查]
  B --> C[完成]`,
  '一条链': `flowchart LR
  A[开始] --> B[读取] --> C[处理] --> D[保存]`,
  '带回环的判断': `flowchart TD
  A[提交] --> B{通过?}
  B -->|是| C[归档]
  B -->|否| A`,
}

for (const [name, flow] of Object.entries(ROUND_TRIP)) {
  test(`往返：${name}`, () => {
    const py = generateLangGraph(flow)
    const r = mustParse(py)
    const got = summarize(r.code)
    const want = expectedFromOriginal(flow, py)
    assert.deepEqual(got.labels, want.labels)
    assert.deepEqual(got.edges, want.edges)
    assert.deepEqual(got.decisions, want.decisions)
  })
}

test('往返：无标签的分叉，generateLangGraph 会补「分支N」标签并当作条件分支', () => {
  const flow = 'flowchart TD\n  A[入口] --> B[左]\n  A --> C[右]'
  const s = summarize(mustParse(generateLangGraph(flow)).code)
  assert.deepEqual(s.edges, ['入口→右|分支2', '入口→左|分支1'])
  assert.deepEqual(s.decisions, ['入口'])
})

// ---------- JSON ----------

test('JSON：往返还原（含方向和判断节点）', () => {
  const flow = ROUND_TRIP['含中文与判断分支'].replace('TD', 'LR')
  const r = parseJsonGraph(generateJson(flow))
  assert.ok(r.ok, JSON.stringify(r))
  assert.match(r.code, /^flowchart LR/)
  const got = summarize(r.code)
  const want = summarize(flow)
  assert.deepEqual(got, want)
})

test('JSON：坏 JSON、结构不对、连线指向不存在的节点', () => {
  const bad = parseJsonGraph('{不是 json')
  assert.ok(!bad.ok)
  assert.match(bad.error, /JSON/)
  assert.ok(!parseJsonGraph('[1,2]').ok)
  assert.ok(!parseJsonGraph('{"nodes": []}').ok)
  const r = parseJsonGraph(
    JSON.stringify({ nodes: [{ id: 'a', label: '甲' }], edges: [{ from: 'a', to: 'zzz', label: '' }] }),
  )
  assert.ok(r.ok)
  assert.deepEqual(summarize(r.code).edges, [])
  assert.ok(r.warnings.length > 0)
})
