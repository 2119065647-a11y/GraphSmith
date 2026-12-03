import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KVStorage, Workspace } from './types.ts'
import {
  createFlow,
  createDrawerChild,
  childrenOf,
  deleteFlow,
  duplicateFlow,
  exportBackup,
  importBackup,
  loadWorkspace,
  saveWorkspace,
  setSubflow,
  updateFlow,
  restoreFromTrash,
  moveToDrawer,
  STORAGE_KEY,
} from './store.ts'

let n = 0
const env = () => ({ genId: () => `id${++n}`, now: () => 1000 + n })
const mem = (): KVStorage => {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}
const base = (): Workspace => {
  n = 0
  const e = env()
  let ws = loadWorkspace(mem(), e) // 流程1
  ws = createFlow(ws, e) // 流程2
  return ws
}
const nameOf = (ws: Workspace, id: string) => ws.flows.find((f) => f.id === id)?.name

test('在主节点抽屉里新建子节点：属于该主节点，并成为当前流程', () => {
  const ws = base()
  const main = ws.flows[0].id
  const r = createDrawerChild(ws, main, '出题', env())
  assert.ok(r.ok)
  if (!r.ok) return
  const child = r.ws.flows.find((f) => f.id === r.id)!
  assert.equal(child.parentId, main)
  assert.equal(child.name, '出题')
  assert.equal(r.ws.activeId, r.id)
  assert.deepEqual(childrenOf(r.ws, main).map((f) => f.name), ['出题'])
  assert.deepEqual(childrenOf(r.ws, ws.flows[1].id), [])
})

test('抽屉只有一层：不能在子节点下再建抽屉子节点', () => {
  let ws = base()
  const main = ws.flows[0].id
  const r1 = createDrawerChild(ws, main, '甲', env())
  assert.ok(r1.ok)
  if (!r1.ok) return
  ws = r1.ws
  const r2 = createDrawerChild(ws, r1.id, '乙', env())
  assert.equal(r2.ok, false)
  if (!r2.ok) assert.match(r2.reason, /一层|抽屉/)
})

test('同一主节点抽屉里子节点重名自动加序号；空名字被拒绝', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '审核', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const b = createDrawerChild(a.ws, main, '审核', env())
  assert.ok(b.ok)
  if (!b.ok) return
  assert.deepEqual(childrenOf(b.ws, main).map((f) => f.name), ['审核', '审核 (2)'])
  assert.equal(createDrawerChild(ws, main, '   ', env()).ok, false)
})

test('父级不存在时拒绝新建', () => {
  const ws = base()
  const r = createDrawerChild(ws, 'nope', '甲', env())
  assert.equal(r.ok, false)
})

test('删除有抽屉的主节点：连同抽屉一起进回收站，可整体恢复', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const b = createDrawerChild(a.ws, main, '乙', env())
  assert.ok(b.ok)
  if (!b.ok) return
  ws = b.ws
  const d = deleteFlow(ws, main, env())
  assert.ok(d.ok)
  if (!d.ok) return
  assert.equal(d.ws.flows.some((f) => f.parentId === main), false, '抽屉里的子节点不能留在外面变成孤儿')
  assert.equal(d.ws.flows.some((f) => f.id === main), false)
  assert.equal(d.ws.trash.length, 3)
  const back = restoreFromTrash(d.ws, main, env())
  assert.deepEqual(childrenOf(back, main).map((f) => f.name), ['甲', '乙'])
})

test('删除被引用的抽屉子节点被拒绝；删除不被引用的子节点正常', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const link = setSubflow(a.ws, main, 'N1', a.id)
  assert.ok(link.ok)
  if (!link.ok) return
  const refused = deleteFlow(link.ws, a.id, env())
  assert.equal(refused.ok, false)
  const ok = deleteFlow(a.ws, a.id, env())
  assert.ok(ok.ok)
})

test('删除主节点时，若它的抽屉子节点被「别的主节点」引用，要拒绝', () => {
  let ws = base()
  const [m1, m2] = [ws.flows[0].id, ws.flows[1].id]
  const a = createDrawerChild(ws, m1, '共用件', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const link = setSubflow(a.ws, m2, 'X', a.id)
  assert.ok(link.ok)
  if (!link.ok) return
  const d = deleteFlow(link.ws, m1, env())
  assert.equal(d.ok, false)
  if (!d.ok) {
    assert.ok(d.usedBy.some((u) => u.flowId === m2))
  }
})

test('复制主节点：抽屉一起复制，子节点的 parentId 指向新主节点，主图里的链接指向新子节点', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  ws = updateFlow(a.ws, a.id, { code: 'flowchart TD\n  S([入]) --> T([出])' }, env())
  const link = setSubflow(ws, main, 'N1', a.id)
  assert.ok(link.ok)
  if (!link.ok) return
  ws = link.ws
  const dup = duplicateFlow(ws, main, env())
  const copy = dup.flows.find((f) => f.id === dup.activeId)!
  assert.notEqual(copy.id, main)
  const kids = childrenOf(dup, copy.id)
  assert.equal(kids.length, 1)
  assert.equal(kids[0].code, 'flowchart TD\n  S([入]) --> T([出])')
  assert.equal(copy.subflows['N1'], kids[0].id, '链接要改指向复制出来的子节点，而不是原来的')
  assert.notEqual(kids[0].id, a.id)
  // 原来的没被动
  assert.equal(dup.flows.find((f) => f.id === main)!.subflows['N1'], a.id)
})

test('复制抽屉里的子节点：副本留在同一个抽屉里', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const dup = duplicateFlow(a.ws, a.id, env())
  assert.equal(dup.flows.find((f) => f.id === dup.activeId)!.parentId, main)
})

test('备份往返：抽屉关系保留；merge 时 parentId 同步重映射', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const json = exportBackup(a.ws, env())
  const r = importBackup(json, a.ws, 'merge', env())
  assert.ok(r.ok)
  if (!r.ok) return
  const added = r.ws.flows.slice(a.ws.flows.length)
  const childCopy = added.find((f) => f.name.startsWith('甲'))!
  const mainCopy = added.find((f) => f.parentId === undefined && f.name.startsWith('流程1'))!
  assert.equal(childCopy.parentId, mainCopy.id)
  assert.notEqual(childCopy.parentId, main)
})

test('备份 replace：parentId 保持不变', () => {
  let ws = base()
  const main = ws.flows[0].id
  const a = createDrawerChild(ws, main, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  const r = importBackup(exportBackup(a.ws, env()), ws, 'replace', env())
  assert.ok(r.ok)
  if (r.ok) assert.equal(childrenOf(r.ws, main).length, 1)
})

test('读档修复：parentId 指向不存在的流程、指向另一个子节点、指向自己，都变回顶层', () => {
  const s = mem()
  const flow = (id: string, parentId?: string) => ({ id, name: id, code: '', description: '', subflows: {}, createdAt: 1, updatedAt: 1, ...(parentId ? { parentId } : {}) })
  s.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      activeId: 'a',
      trash: [],
      flows: [flow('a'), flow('b', 'a'), flow('c', 'ghost'), flow('d', 'b'), flow('e', 'e')],
    }),
  )
  const ws = loadWorkspace(s, env())
  const p = (id: string) => ws.flows.find((f) => f.id === id)?.parentId
  assert.equal(p('b'), 'a', '正常的抽屉关系保留')
  assert.equal(p('c'), undefined, '指向不存在的主节点 → 变顶层')
  assert.equal(p('d'), undefined, '指向的是子节点（会形成第二层）→ 变顶层')
  assert.equal(p('e'), undefined, '指向自己 → 变顶层')
})

test('保存后读回：parentId 不丢', () => {
  const s = mem()
  let ws = base()
  const a = createDrawerChild(ws, ws.flows[0].id, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  assert.ok(saveWorkspace(s, a.ws).ok)
  const back = loadWorkspace(s, env())
  assert.equal(back.flows.find((f) => f.name === '甲')?.parentId, back.flows[0].id)
})

test('把已有的顶层流程放进某主节点的抽屉；放进自己、放进别的子节点、本身有抽屉的主节点都要拒绝', () => {
  let ws = base()
  const [m1, m2] = [ws.flows[0].id, ws.flows[1].id]
  const ok = moveToDrawer(ws, m2, m1)
  assert.ok(ok.ok)
  if (ok.ok) assert.equal(childrenOf(ok.ws, m1)[0].id, m2)
  assert.equal(moveToDrawer(ws, m1, m1).ok, false)
  // m1 已有抽屉子节点时，不能再被塞进别人的抽屉（会变成两层）
  const a = createDrawerChild(ws, m1, '甲', env())
  assert.ok(a.ok)
  if (!a.ok) return
  assert.equal(moveToDrawer(a.ws, m1, m2).ok, false)
})

test('首次打开和新建出来的流程默认是空白流程图（有图类型），而不是空字符串', () => {
  n = 0
  const e = env()
  const ws = loadWorkspace(mem(), e)
  assert.equal(ws.flows[0].code, 'flowchart TD', '首次打开的流程要有图类型，否则工具栏里「添加节点」等流程图专属控件不会出现')
  const next = createFlow(ws, e)
  assert.equal(next.flows[1].code, 'flowchart TD')
  const kid = createDrawerChild(next, ws.flows[0].id, '甲', e)
  assert.ok(kid.ok)
  if (kid.ok) assert.equal(kid.ws.flows.find((f) => f.id === kid.id)!.code, 'flowchart TD')
})

test('删光所有流程后自动补的那一张也是空白流程图', () => {
  n = 0
  const e = env()
  const ws = loadWorkspace(mem(), e)
  const d = deleteFlow(ws, ws.flows[0].id, e)
  assert.ok(d.ok)
  if (d.ok) assert.equal(d.ws.flows[0].code, 'flowchart TD')
})
