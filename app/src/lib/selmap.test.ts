import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickKeys, mapEdgeKey } from './selmap.ts'
import { stateToFlowchart } from './diagrams.ts'
import { generateLangGraphWithMap } from './codegen2.ts'

const identity = (s: string) => s

test('流程图：node: / edge: 原样取出', () => {
  assert.deepEqual(pickKeys(['node:A', 'edge:A->B#0'], false, identity), { nodes: ['A'], edges: ['A->B#0'] })
})

test('状态图：画布里的前缀是 state: / trans:，也要能取出（之前漏了，导致点选没有高亮）', () => {
  const idOf = (s: string) => ({ Idle: 'S2', Working: 'S3', '[*]': 'S1' } as Record<string, string>)[s] ?? s
  const got = pickKeys(['state:Idle', 'trans:Idle->Working#0'], true, idOf)
  assert.deepEqual(got, { nodes: ['S2'], edges: ['S2->S3#0'] })
})

test('状态图：node: / edge: 前缀同样会换成转换后的编号', () => {
  const idOf = (s: string) => 'X' + s
  assert.deepEqual(pickKeys(['node:a', 'edge:a->b#1'], true, idOf), { nodes: ['Xa'], edges: ['Xa->Xb#1'] })
})

test('起止点 [*] 的连线键也能换', () => {
  assert.equal(mapEdgeKey('[*]->Idle#0', (s) => (s === '[*]' ? 'S1' : 'S2')), 'S1->S2#0')
})

test('不认识的前缀、没有冒号的东西被忽略，不抛错', () => {
  assert.deepEqual(pickKeys(['foo:bar', 'nocolon', ''], false, identity), { nodes: [], edges: [] })
})

test('多选：节点和连线同时取出，顺序保持', () => {
  assert.deepEqual(pickKeys(['node:B', 'node:A', 'edge:B->A#0'], false, identity), { nodes: ['B', 'A'], edges: ['B->A#0'] })
})

// ───── 端到端（纯函数层）：状态图 → 流程图 → LangGraph 映射，选中状态后能落到具体代码行 ─────
const CASES: Array<[string, string, string]> = [
  ['英文状态名', 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Working: start\n  Working --> [*]', 'Idle'],
  ['中文状态名（不用 as）', 'stateDiagram-v2\n  [*] --> 等待作答\n  等待作答 --> 评估答案: 提交\n  评估答案 --> [*]', '评估答案'],
]
for (const [name, code, pick] of CASES) {
  test(`状态图选中「${pick}」→ 代码页有对应的行号区间：${name}`, () => {
    const conv = stateToFlowchart(code)
    assert.equal(conv.ok, true)
    if (!conv.ok) return
    const gen = generateLangGraphWithMap(conv.code)
    // 状态名 → 转换后编号：转换后的流程图里按显示文字找
    const idOf = (s: string) => {
      const m = [...conv.code.matchAll(/^\s*(S\d+)\["([^"]*)"\]/gm)].find((x) => x[2] === s)
      return m ? m[1] : s
    }
    const got = pickKeys([`state:${pick}`], true, idOf)
    assert.equal(got.nodes.length, 1)
    const ranges = gen.nodeRanges[got.nodes[0]]
    assert.ok(ranges && ranges.length > 0, `没有行号区间：${JSON.stringify(got)} / 可用 ${Object.keys(gen.nodeRanges).join(',')}`)
    const lines = gen.text.split('\n')
    for (const r of ranges) assert.ok(r.from >= 1 && r.to <= lines.length)
  })
}
