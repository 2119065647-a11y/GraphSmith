import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSubflow, expandFlow } from './subflow.ts'
import { parseFlowchart } from './graph.ts'
import type { Flow, Workspace } from './types.ts'

function mk(id: string, code: string, subflows: Record<string, string> = {}): Flow {
  return { id, name: `流程${id}`, code, description: '', subflows, createdAt: 0, updatedAt: 0 }
}
function wsOf(...flows: Flow[]): Workspace {
  return { version: 1, flows, activeId: flows[0].id, trash: [] }
}
const pairs = (code: string) =>
  parseFlowchart(code).edges.map((e) => `${e.from}->${e.to}${e.label ? `:${e.label}` : ''}`)
const ids = (code: string) => parseFlowchart(code).nodes.map((n) => n.id)

// ───── checkSubflow ─────
test('单入口单出口通过', () => {
  const r = checkSubflow('flowchart TD\n A[开始] --> B{判断?}\n B -->|是| C[结束]\n B -->|否| C')
  assert.deepEqual(r, { ok: true, entry: 'A', exit: 'C' })
})

test('多入口', () => {
  const r = checkSubflow('flowchart TD\n A --> B\n C --> B')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems.includes('有 2 个入口：A、C，子图只能有 1 个'))
})

test('多出口', () => {
  const r = checkSubflow('flowchart TD\n A --> B\n A --> C')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems.some((p) => p.includes('有 2 个出口：B、C')))
})

test('有环无入口', () => {
  const r = checkSubflow('flowchart TD\n A --> B\n B --> A')
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.ok(r.problems.some((p) => p.includes('没有入口') && p.includes('环')))
    assert.ok(r.problems.some((p) => p.includes('没有出口')))
  }
})

test('空图', () => {
  for (const code of ['', 'flowchart TD\n']) {
    const r = checkSubflow(code)
    assert.equal(r.ok, false)
    if (!r.ok) assert.ok(r.problems[0].includes('空'))
  }
})

// ───── expandFlow ─────
test('基本替换：连入接入口、出口接连出，原节点消失', () => {
  const ws = wsOf(
    mk('m', 'flowchart LR\n S[开始] --> X[处理] --> E[结束]', { X: 's' }),
    mk('s', 'flowchart TD\n a[一] --> b([二])'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.ok(r.code.startsWith('flowchart LR'))
  assert.deepEqual(ids(r.code).sort(), ['E', 'S', 'X__a', 'X__b'])
  assert.deepEqual(pairs(r.code).sort(), ['S->X__a', 'X__a->X__b', 'X__b->E'])
  assert.ok(r.code.includes('X__b([二])'))
  assert.deepEqual(r.nodeOrigin['X__a'], { flowId: 's', nodeId: 'a' })
  assert.deepEqual(r.nodeOrigin['S'], { flowId: 'm', nodeId: 'S' })
  assert.equal(r.nodeOrigin['X'], undefined)
})

test('子图含判断分支，菱形与标签保留', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S --> X --> E', { X: 's' }),
    mk('s', 'flowchart TD\n A --> B{需求清楚吗}\n B -->|是| C[做]\n B -->|否| D[问]\n D --> B\n C --> F[完]'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.ok(r.code.includes('X__B{需求清楚吗}'))
  const g = parseFlowchart(r.code)
  assert.equal(g.nodes.find((n) => n.id === 'X__B')?.isDecision, true)
  assert.deepEqual(
    pairs(r.code).sort(),
    ['S->X__A', 'X__A->X__B', 'X__B->X__C:是', 'X__B->X__D:否', 'X__C->X__F', 'X__D->X__B', 'X__F->E'].sort(),
  )
})

test('主图与子图有同名节点', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n A[主A] --> X --> B[主B]', { X: 's' }),
    mk('s', 'flowchart TD\n A[子A] --> B[子B]'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  const g = parseFlowchart(r.code)
  assert.equal(g.nodes.length, 4)
  assert.equal(g.nodes.find((n) => n.id === 'A')?.label, '主A')
  assert.equal(g.nodes.find((n) => n.id === 'X__A')?.label, '子A')
})

test('两个节点引用同一张子图，互不冲突', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S --> X --> Y --> E', { X: 's', Y: 's' }),
    mk('s', 'flowchart TD\n a --> b'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(ids(r.code).sort(), ['E', 'S', 'X__a', 'X__b', 'Y__a', 'Y__b'])
  assert.deepEqual(pairs(r.code).sort(), ['S->X__a', 'X__a->X__b', 'X__b->Y__a', 'Y__a->Y__b', 'Y__b->E'])
})

test('三层嵌套：前缀依次叠加，入口出口穿透', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S --> X --> E', { X: 'a' }),
    mk('a', 'flowchart TD\n a1 --> Y --> a2', { Y: 'b' }),
    mk('b', 'flowchart TD\n b1 --> Z', { Z: 'c' }),
    mk('c', 'flowchart TD\n c1[深] --> c2'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(
    ids(r.code).sort(),
    ['E', 'S', 'X__Y__Z__c1', 'X__Y__Z__c2', 'X__Y__b1', 'X__a1', 'X__a2'].sort(),
  )
  assert.deepEqual(
    pairs(r.code).sort(),
    ['S->X__a1', 'X__a1->X__Y__b1', 'X__Y__b1->X__Y__Z__c1', 'X__Y__Z__c1->X__Y__Z__c2', 'X__Y__Z__c2->X__a2', 'X__a2->E'].sort(),
  )
  assert.deepEqual(r.nodeOrigin['X__Y__Z__c1'], { flowId: 'c', nodeId: 'c1' })
})

test('连线标签保留', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S -->|进| X\n X -->|出| E\n X -.->|旁路| F', { X: 's' }),
    mk('s', 'flowchart TD\n a --> b'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(pairs(r.code).sort(), ['S->X__a:进', 'X__a->X__b', 'X__b->E:出', 'X__b->F:旁路'].sort())
  assert.ok(r.code.includes('-.->|旁路|'))
})

test('classDef 合并去重，style 的节点名加前缀', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S --> X\n classDef hot fill:#f00', { X: 's' }),
    mk('s', 'flowchart TD\n a:::hot --> b\n classDef hot fill:#f00\n classDef cold fill:#00f\n style b stroke:#333'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.code.match(/classDef hot/g)?.length, 1)
  assert.equal(r.code.match(/classDef cold/g)?.length, 1)
  assert.ok(r.code.includes('X__a:::hot'))
  assert.ok(r.code.includes('style X__b stroke:#333'))
})

test('子图丢失', () => {
  const ws = wsOf(mk('m', 'flowchart TD\n S --> X', { X: 'nope' }))
  const r = expandFlow(ws, 'm')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems[0].includes('nope') && r.problems[0].includes('不存在'))
})

test('子图不满足单入口单出口时展开失败', () => {
  const ws = wsOf(mk('m', 'flowchart TD\n S --> X', { X: 's' }), mk('s', 'flowchart TD\n a --> b\n c --> b'))
  const r = expandFlow(ws, 'm')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems[0].includes('入口'))
})

test('成环', () => {
  const ws = wsOf(mk('m', 'flowchart TD\n S --> X', { X: 'a' }), mk('a', 'flowchart TD\n a1 --> Y', { Y: 'm' }))
  const r = expandFlow(ws, 'm')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems[0].includes('环'))
  const ws2 = wsOf(mk('m', 'flowchart TD\n S --> X', { X: 'm' }))
  assert.equal(expandFlow(ws2, 'm').ok, false)
})

test('超过最大嵌套深度', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n X --> E', { X: 'a' }),
    mk('a', 'flowchart TD\n a1 --> Y', { Y: 'b' }),
    mk('b', 'flowchart TD\n b1 --> Z', { Z: 'c' }),
    mk('c', 'flowchart TD\n c1 --> W', { W: 'd' }),
    mk('d', 'flowchart TD\n d1 --> d2'),
  )
  const r = expandFlow(ws, 'm')
  assert.equal(r.ok, false)
  if (!r.ok) assert.ok(r.problems[0].includes('嵌套超过'))
})

test('主图不存在', () => {
  assert.equal(expandFlow(wsOf(mk('m', 'flowchart TD\n A --> B')), 'zzz').ok, false)
})

test('没有挂子图时连线不变', () => {
  const ws = wsOf(mk('m', 'flowchart TD\n A[甲] -->|go| B{乙}\n B --> C'))
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(pairs(r.code), ['A->B:go', 'B->C'])
})

test('自检：展开结果再解析，节点数与连线数符合预期', () => {
  const ws = wsOf(
    mk('m', 'flowchart TD\n S --> X\n X --> Y\n Y --> E', { X: 's', Y: 's' }),
    mk('s', 'flowchart TD\n a --> b{选}\n b -->|是| c\n b -->|否| d\n c --> e\n d --> e'),
  )
  const r = expandFlow(ws, 'm')
  assert.ok(r.ok)
  if (!r.ok) return
  const g = parseFlowchart(r.code)
  assert.equal(g.nodes.length, 2 + 5 * 2)
  assert.equal(g.edges.length, 5 * 2 + 3)
  assert.equal(g.nodes.filter((n) => n.isDecision).length, 2)
  assert.equal(Object.keys(r.nodeOrigin).length, g.nodes.length)
})
