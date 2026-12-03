import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KVStorage, Workspace } from './types.ts'
import { createFlow, loadWorkspace, updateFlow, childrenOf, deleteFlow, duplicateFlow } from './store.ts'
import { promoteNodeToChild, SKELETON_CODE } from './promote.ts'
import { checkSubflow, expandFlow } from './subflow.ts'
import { parseFlowchart } from './graph.ts'

let n = 0
const env = () => ({ genId: () => `id${++n}`, now: () => 1000 + n })
const mem = (): KVStorage => {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}
const MAIN = 'flowchart TD\n  A[出题] --> B{情绪识别}\n  B -->|专注| C[学生作答]\n  B -->|困惑| D[人工介入]\n  C --> E[评估答案]\n  D --> E'
const setup = (): { ws: Workspace; main: string } => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e)
  const main = ws.flows[0].id
  ws = updateFlow(ws, main, { code: MAIN }, e)
  return { ws, main }
}

test('骨架：开始→结束，满足单入口单出口，所以一定能当子流程用', () => {
  const r = checkSubflow(SKELETON_CODE)
  assert.ok(r.ok, r.ok ? '' : r.problems.join())
  const g = parseFlowchart(SKELETON_CODE)
  assert.equal(g.nodes.length, 2)
  assert.equal(g.edges.length, 1)
})

test('把主图里的「人工介入」变成子节点：抽屉里多一张同名图，节点链接到它，主图文字原样不动', () => {
  const { ws, main } = setup()
  const r = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(r.ok, r.ok ? '' : r.reason)
  if (!r.ok) return
  const kids = childrenOf(r.ws, main)
  assert.deepEqual(kids.map((k) => k.name), ['人工介入'])
  assert.equal(kids[0].code, SKELETON_CODE)
  assert.equal(kids[0].parentId, main)
  assert.equal(r.ws.flows.find((f) => f.id === main)!.subflows['D'], kids[0].id)
  assert.equal(r.ws.flows.find((f) => f.id === main)!.code, MAIN, '主图源码一个字都不能变')
  assert.equal(r.childId, kids[0].id)
})

test('切换到新建的子节点（用户马上要往里面画）', () => {
  const { ws, main } = setup()
  const r = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(r.ok)
  if (r.ok) assert.equal(r.ws.activeId, r.childId)
})

test('子节点能真的被展开进主图：连线接到子图的入口和出口', () => {
  const { ws, main } = setup()
  const r = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(r.ok)
  if (!r.ok) return
  const ex = expandFlow(r.ws, main)
  assert.ok(ex.ok, ex.ok ? '' : ex.problems.join())
  if (!ex.ok) return
  const g = parseFlowchart(ex.code)
  const label = (id: string) => g.nodes.find((x) => x.id === id)?.label
  const pairs = g.edges.map((e) => `${label(e.from)}>${label(e.to)}${e.label ? ':' + e.label : ''}`)
  assert.ok(pairs.includes('情绪识别>开始:困惑'), '主图里原来连向「人工介入」的线，现在接到子图的开始')
  assert.ok(pairs.includes('结束>评估答案'), '子图的结束接到原来「人工介入」连出去的线')
})

test('同名子节点已经在抽屉里：自动加序号，不覆盖', () => {
  const { ws, main } = setup()
  const a = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const b = promoteNodeToChild(a.ws, main, 'D', env())
  // 同一个节点已经有子流程了：不能重复建
  assert.equal(b.ok, false)
  if (!b.ok) assert.match(b.reason, /已经|已有|子流程/)
})

test('两个节点文字相同（例如两个「审核」）：各建各的，抽屉里自动加序号', () => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e)
  const main = ws.flows[0].id
  ws = updateFlow(ws, main, { code: 'flowchart TD\n  A[审核] --> B[审核]' }, e)
  const a = promoteNodeToChild(ws, main, 'A', e)
  assert.ok(a.ok)
  if (!a.ok) return
  const b = promoteNodeToChild(a.ws, main, 'B', e)
  assert.ok(b.ok)
  if (!b.ok) return
  assert.deepEqual(childrenOf(b.ws, main).map((k) => k.name), ['审核', '审核 (2)'])
})

test('节点文字里的括号、引号、竖线等特殊字符，子节点名字照样能用', () => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e)
  const main = ws.flows[0].id
  ws = updateFlow(ws, main, { code: 'flowchart TD\n  A["检查(含权限)"] --> B["通过?"]' }, e)
  const r = promoteNodeToChild(ws, main, 'A', e)
  assert.ok(r.ok, r.ok ? '' : r.reason)
  if (r.ok) assert.equal(childrenOf(r.ws, main)[0].name, '检查(含权限)')
})

test('节点没有文字（只有编号）：用编号当名字', () => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e)
  const main = ws.flows[0].id
  ws = updateFlow(ws, main, { code: 'flowchart TD\n  X --> Y' }, e)
  const r = promoteNodeToChild(ws, main, 'X', e)
  assert.ok(r.ok)
  if (r.ok) assert.equal(childrenOf(r.ws, main)[0].name, 'X')
})

test('只在顶层主图上做：已经在抽屉里的子节点，不能再往下建（抽屉只有一层）', () => {
  const { ws, main } = setup()
  const a = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(a.ok)
  if (!a.ok) return
  // 在子节点（骨架图）里再把「开始」变成子节点
  const r = promoteNodeToChild(a.ws, a.childId, 'S', env())
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.reason, /一层|抽屉/)
})

test('不存在的流程、不存在的节点：明确拒绝，不抛错', () => {
  const { ws, main } = setup()
  const r1 = promoteNodeToChild(ws, 'nope', 'D', env())
  assert.equal(r1.ok, false)
  const r2 = promoteNodeToChild(ws, main, 'ZZZ', env())
  assert.equal(r2.ok, false)
  if (!r2.ok) assert.match(r2.reason, /找不到|不存在/)
})

test('不是流程图（例如思维导图）：拒绝并说明', () => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e)
  const main = ws.flows[0].id
  ws = updateFlow(ws, main, { code: 'mindmap\n  root((主题))\n    甲' }, e)
  const r = promoteNodeToChild(ws, main, 'root', e)
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.reason, /流程图/)
})

test('变成子节点之后：删掉主图会连子节点一起进回收站；复制主图连子节点一起复制且链接指向副本', () => {
  const { ws, main } = setup()
  const a = promoteNodeToChild(ws, main, 'D', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const dup = duplicateFlow(a.ws, main, env())
  const copy = dup.flows.find((f) => f.id === dup.activeId)!
  const copyKid = childrenOf(dup, copy.id)[0]
  assert.equal(copy.subflows['D'], copyKid.id)
  assert.notEqual(copyKid.id, a.childId)
  const del = deleteFlow(a.ws, main, env())
  assert.ok(del.ok)
  if (del.ok) assert.equal(del.ws.trash.length, 2)
})
