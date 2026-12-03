import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STORAGE_KEY, loadWorkspace, saveWorkspace, createFlow, renameFlow, duplicateFlow, deleteFlow,
  restoreFromTrash, updateFlow, reorderFlows, setActive, setSubflow, clearSubflow, referencesTo,
  findOrphanLinks, exportBackup, importBackup,
} from './store.ts'
import type { Workspace, Flow, KVStorage } from './types.ts'
import { MAX_SUBFLOW_DEPTH } from './types.ts'

/** 确定的 id 生成器与时间 */
const mk = () => {
  let i = 0
  return { genId: () => `id${++i}`, now: () => 1000 }
}
const mem = (init: Record<string, string> = {}): KVStorage & { data: Record<string, string> } => {
  const data = { ...init }
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v },
    removeItem: (k) => { delete data[k] },
  }
}
const flow = (id: string, name = id, subflows: Record<string, string> = {}): Flow => ({
  id, name, code: 'flowchart TD\n A-->B', description: '', subflows, createdAt: 1, updatedAt: 1,
})
const wsOf = (...flows: Flow[]): Workspace => ({ version: 1, flows, activeId: flows[0].id, trash: [] })
const names = (ws: Workspace) => ws.flows.map((f) => f.name)

test('读取：空存储自动建「流程1」', () => {
  const ws = loadWorkspace(mem(), mk())
  assert.deepEqual(names(ws), ['流程1'])
  assert.equal(ws.activeId, ws.flows[0].id)
})

test('读取：坏数据不抛错并修复', () => {
  const bads = ['不是JSON{', '123', 'null', '{"version":2,"flows":[]}', '{"version":1}', '{"version":1,"flows":[]}',
    '{"version":1,"flows":[1,null,{"id":5}],"activeId":"x"}']
  for (const b of bads) {
    const ws = loadWorkspace(mem({ [STORAGE_KEY]: b }), mk())
    assert.deepEqual(names(ws), ['流程1'], b)
    assert.ok(ws.flows.some((f) => f.id === ws.activeId))
  }
})

test('读取：getItem 抛异常也不崩', () => {
  const s: KVStorage = { getItem: () => { throw new Error('x') }, setItem() {}, removeItem() {} }
  assert.equal(loadWorkspace(s, mk()).flows.length, 1)
})

test('读取：activeId 指向不存在的流程时改为第一个；缺字段补默认值', () => {
  const raw = { version: 1, flows: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', code: 'c', subflows: { n1: 'a', n2: 5 } }], activeId: 'zzz', trash: 'bad' }
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: JSON.stringify(raw) }), mk())
  assert.equal(ws.activeId, 'a')
  assert.equal(ws.flows[0].code, '')
  assert.deepEqual(ws.flows[1].subflows, { n1: 'a' })
  assert.deepEqual(ws.trash, [])
})

test('存档：保存后可读回；写满返回 ok:false 且不抛', () => {
  const s = mem()
  const ws = wsOf(flow('a'), flow('b'))
  assert.deepEqual(saveWorkspace(s, ws), { ok: true })
  assert.deepEqual(loadWorkspace(s, mk()), ws)
  const full: KVStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') }, removeItem() {} }
  const r = saveWorkspace(full, ws)
  assert.equal(r.ok, false)
  assert.ok(!r.ok && /存储|空间/.test(r.error))
})

test('新建：名字取不重名的最小序号，并设为当前', () => {
  let ws = wsOf(flow('a', '流程1'), flow('b', '流程3'))
  const o = mk()
  ws = createFlow(ws, o)
  assert.deepEqual(names(ws), ['流程1', '流程3', '流程2'])
  assert.equal(ws.activeId, ws.flows[2].id)
  assert.equal(ws.flows[2].id, 'id1')
  ws = createFlow(ws, o)
  assert.equal(ws.flows[3].name, '流程4')
})

test('重命名：空名拒绝（原样返回）、重名加序号、改成自己的名字不变', () => {
  const ws = wsOf(flow('a', '流程1'), flow('b', '流程2'))
  assert.equal(renameFlow(ws, 'b', '   '), ws)
  assert.deepEqual(names(renameFlow(ws, 'b', '流程1')), ['流程1', '流程1 (2)'])
  const w2 = renameFlow(renameFlow(ws, 'b', '流程1'), 'a', '流程1')
  assert.deepEqual(names(w2), ['流程1', '流程1 (2)'])
  assert.deepEqual(names(renameFlow(wsOf(flow('a', 'x'), flow('b', 'y'), flow('c', 'z')), 'c', ' x ')), ['x', 'y', 'x (2)'])
  assert.deepEqual(names(ws), ['流程1', '流程2'], '不能原地修改')
})

test('复制：名字加「副本」、id 重新生成、链接一并复制、不共享引用', () => {
  const ws = wsOf(flow('a', 'A', { n1: 'b' }), flow('b', 'B'))
  const w2 = duplicateFlow(ws, 'a', mk())
  assert.equal(w2.flows.length, 3)
  const c = w2.flows[2]
  assert.equal(c.name, 'A 副本')
  assert.equal(c.id, 'id1')
  assert.deepEqual(c.subflows, { n1: 'b' })
  c.subflows.n1 = 'x'
  assert.equal(ws.flows[0].subflows.n1, 'b')
  assert.equal(duplicateFlow(w2, 'a', mk()).flows[3].name, 'A 副本 (2)')
})

test('删除：进回收站；删最后一个自动补空流程', () => {
  const ws = wsOf(flow('a', 'A'), flow('b', 'B'))
  const r = deleteFlow(ws, 'a', mk())
  assert.ok(r.ok)
  if (r.ok) {
    assert.deepEqual(names(r.ws), ['B'])
    assert.equal(r.ws.trash[0].flow.id, 'a')
    assert.equal(r.ws.activeId, 'b')
    const r2 = deleteFlow(r.ws, 'b', mk())
    assert.ok(r2.ok)
    if (r2.ok) {
      assert.deepEqual(names(r2.ws), ['流程1'])
      assert.equal(r2.ws.activeId, r2.ws.flows[0].id)
      assert.equal(r2.ws.trash.length, 2)
    }
  }
})

test('删除：被引用的子图被拒绝并列出引用方', () => {
  const ws = wsOf(flow('a', 'A', { n1: 'b', n2: 'b' }), flow('b', 'B'))
  const r = deleteFlow(ws, 'b')
  assert.equal(r.ok, false)
  if (!r.ok) assert.deepEqual(r.usedBy, [{ flowId: 'a', flowName: 'A', nodeId: 'n1' }, { flowId: 'a', flowName: 'A', nodeId: 'n2' }])
  assert.equal(deleteFlow(ws, 'nope').ok, false)
})

test('回收站：最多 20 条，最新在前；可恢复', () => {
  let ws = wsOf(flow('f0', 'F'))
  const o = mk()
  for (let i = 1; i <= 25; i++) {
    ws = { ...ws, flows: [...ws.flows, flow(`f${i}`, `F${i}`)] }
    const r = deleteFlow(ws, `f${i}`, o)
    assert.ok(r.ok)
    if (r.ok) ws = r.ws
  }
  assert.equal(ws.trash.length, 20)
  assert.equal(ws.trash[0].flow.id, 'f25')
  assert.equal(ws.trash[19].flow.id, 'f6')
  const back = restoreFromTrash(ws, 'f25', mk())
  assert.equal(back.trash.length, 19)
  assert.equal(back.activeId, 'f25')
  assert.ok(back.flows.some((f) => f.id === 'f25'))
  assert.equal(restoreFromTrash(ws, 'none'), ws)
})

test('恢复：名字冲突自动加序号', () => {
  const ws: Workspace = { ...wsOf(flow('a', 'X')), trash: [{ flow: flow('t', 'X'), deletedAt: 1 }] }
  assert.deepEqual(names(restoreFromTrash(ws, 't')), ['X', 'X (2)'])
})

test('updateFlow：只更新指定字段并刷新 updatedAt', () => {
  const ws = wsOf(flow('a'))
  const w2 = updateFlow(ws, 'a', { code: 'new', description: 'd' }, { now: () => 999 })
  assert.equal(w2.flows[0].code, 'new')
  assert.equal(w2.flows[0].description, 'd')
  assert.equal(w2.flows[0].updatedAt, 999)
  assert.equal(ws.flows[0].code, 'flowchart TD\n A-->B')
  assert.deepEqual(updateFlow(ws, 'a', { subflows: { n: 'q' } }).flows[0].subflows, { n: 'q' })
})

test('排序与切换当前', () => {
  const ws = wsOf(flow('a'), flow('b'), flow('c'))
  assert.deepEqual(reorderFlows(ws, ['c', 'a', 'b']).flows.map((f) => f.id), ['c', 'a', 'b'])
  assert.deepEqual(reorderFlows(ws, ['c', 'zzz', 'c']).flows.map((f) => f.id), ['c', 'a', 'b'], '未知/重复忽略、漏掉的补在后面')
  assert.equal(setActive(ws, 'b').activeId, 'b')
  assert.equal(setActive(ws, 'nope'), ws)
})

test('子图：正常挂接 / 解除 / 反查', () => {
  let ws = wsOf(flow('a', 'A'), flow('b', 'B'))
  const r = setSubflow(ws, 'a', 'n1', 'b')
  assert.ok(r.ok)
  if (r.ok) ws = r.ws
  assert.deepEqual(ws.flows[0].subflows, { n1: 'b' })
  assert.deepEqual(referencesTo(ws, 'b'), [{ flowId: 'a', flowName: 'A', nodeId: 'n1' }])
  ws = clearSubflow(ws, 'a', 'n1')
  assert.deepEqual(ws.flows[0].subflows, {})
  assert.deepEqual(referencesTo(ws, 'b'), [])
})

test('子图：拒绝自引用', () => {
  const r = setSubflow(wsOf(flow('a')), 'a', 'n', 'a')
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.reason, /自己/)
})

test('子图：拒绝成环（直接与间接）', () => {
  const ab = wsOf(flow('a', 'A', { n: 'b' }), flow('b', 'B'))
  const r1 = setSubflow(ab, 'b', 'm', 'a')
  assert.equal(r1.ok, false)
  if (!r1.ok) assert.match(r1.reason, /环|循环/)
  const abc = wsOf(flow('a', 'A', { n: 'b' }), flow('b', 'B', { n: 'c' }), flow('c', 'C'))
  assert.equal(setSubflow(abc, 'c', 'm', 'a').ok, false)
})

test('子图：拒绝嵌套过深（主图算第 1 层），刚好到上限允许', () => {
  assert.equal(MAX_SUBFLOW_DEPTH, 3)
  const ws = wsOf(flow('a', 'A', { n: 'b' }), flow('b', 'B', { n: 'c' }), flow('c', 'C'), flow('d', 'D'))
  // c 挂 d 会形成 a→b→c→d 共 4 层
  const r = setSubflow(ws, 'c', 'n', 'd')
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.reason, /层/)
  // 把 d 挂到 b：a→b→d 共 3 层，允许
  assert.ok(setSubflow(ws, 'b', 'x', 'd').ok)
  // d 挂 a：d→a→b→c 共 4 层
  assert.equal(setSubflow(ws, 'd', 'n', 'a').ok, false)
})

test('子图：subId 不存在、父流程不存在被拒绝', () => {
  const ws = wsOf(flow('a'))
  assert.equal(setSubflow(ws, 'a', 'n', 'ghost').ok, false)
  assert.equal(setSubflow(ws, 'ghost', 'n', 'a').ok, false)
})

test('孤儿链接', () => {
  const ws = wsOf(flow('a', 'A', { n1: 'b', n2: 'gone' }), flow('b'))
  assert.deepEqual(findOrphanLinks(ws), [{ flowId: 'a', flowName: 'A', nodeId: 'n2', subId: 'gone' }])
})

test('备份：导出再导入（replace）结果一致', () => {
  const ws: Workspace = { ...wsOf(flow('a', 'A', { n: 'b' }), flow('b', 'B')), trash: [{ flow: flow('t', 'T'), deletedAt: 5 }] }
  const r = importBackup(exportBackup(ws), wsOf(flow('other')), 'replace', mk())
  assert.ok(r.ok)
  if (r.ok) {
    assert.deepEqual(r.ws, ws)
    assert.equal(r.droppedLinks, 0)
  }
})

test('备份：merge 重新分配 id，链接同步重映射，丢弃悬空链接并计数', () => {
  const src = wsOf(flow('a', 'A', { n1: 'b', n2: 'ghost' }), flow('b', 'B'))
  const cur = wsOf(flow('a', 'A'), flow('x', '流程1'))
  const r = importBackup(exportBackup(src), cur, 'merge', mk())
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.ws.flows.length, 4)
    assert.deepEqual(r.ws.flows.slice(0, 2), cur.flows)
    const [na, nb] = r.ws.flows.slice(2)
    assert.deepEqual([na.id, nb.id], ['id1', 'id2'])
    assert.deepEqual(na.subflows, { n1: 'id2' })
    assert.equal(r.droppedLinks, 1)
    assert.equal(na.name, 'A (2)', '重名自动加序号')
    assert.deepEqual(findOrphanLinks(r.ws), [])
    assert.equal(r.ws.activeId, 'a')
  }
})

test('备份：replace 时丢弃悬空链接', () => {
  const src = wsOf(flow('a', 'A', { n: 'ghost' }))
  const r = importBackup(exportBackup(src), wsOf(flow('z')), 'replace')
  assert.ok(r.ok && r.droppedLinks === 1 && Object.keys(r.ws.flows[0].subflows).length === 0)
})

test('备份：坏文件返回 ok:false 不抛', () => {
  const cur = wsOf(flow('a'))
  for (const bad of ['', '不是json', '[]', 'null', '{"foo":1}', '{"app":"x"}', JSON.stringify({ format: 'graphsmith-backup', version: 9 }),
    JSON.stringify({ format: 'graphsmith-backup', version: 1, workspace: { version: 1, flows: [] } })]) {
    for (const mode of ['merge', 'replace'] as const) {
      const r = importBackup(bad, cur, mode)
      assert.equal(r.ok, false, bad)
      if (!r.ok) assert.ok(r.error.length > 0)
    }
  }
})
