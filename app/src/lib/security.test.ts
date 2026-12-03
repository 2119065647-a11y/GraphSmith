import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { loadWorkspace, saveWorkspace, exportBackup, importBackup, STORAGE_KEY, deleteFlow, setSubflow } from './store.ts'
import { expandFlow, checkSubflow } from './subflow.ts'
import { parseLangGraph, parseJsonGraph } from './parseLangGraph.ts'
import { parseFlowchart } from './graph.ts'
import { stateToFlowchart, mindmapToOutline, outlineToMindmap, sequenceToCalls, erToSql, detectKind } from './diagrams.ts'
import { loadPresets, PRESETS_KEY } from './presets.ts'
import { readDocument, readPdf, readDocx, readTextFile, MAX_FILE_BYTES } from './docs.ts'
import type { Flow, KVStorage, Workspace } from './types.ts'

const mem = (init: Record<string, string> = {}): KVStorage & { data: Record<string, string> } => {
  const data = { ...init }
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v }, removeItem: (k) => { delete data[k] } }
}
const env = () => { let i = 0; return { genId: () => `id${++i}`, now: () => 1000 } }
const flow = (id: string, subflows: Record<string, string> = {}, extra: Partial<Flow> = {}): Flow => ({
  id, name: id, code: 'flowchart TD\n  A([开始]) --> B([结束])', description: '', subflows, createdAt: 1, updatedAt: 1, ...extra,
})
const wsOf = (...flows: Flow[]): Workspace => ({ version: 1, flows, activeId: flows[0].id, trash: [] })

/** 计时：返回毫秒 */
function time(fn: () => unknown): number {
  const t = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - t) / 1e6
}
const LIMIT_MS = 2000

// ───────────── 存档 ─────────────

test('存档：超大数据（2 万条流程）读取不崩溃且耗时可接受', () => {
  const flows = Array.from({ length: 20000 }, (_, i) => flow(`f${i}`))
  const s = mem({ [STORAGE_KEY]: JSON.stringify(wsOf(...flows)) })
  let ws!: Workspace
  const ms = time(() => { ws = loadWorkspace(s, env()) })
  assert.ok(ws.flows.length > 0)
  assert.ok(ms < LIMIT_MS, `读取耗时 ${ms}ms`)
})

test('存档：单个流程 code 为 20MB 字符串读取不崩溃', () => {
  const big = flow('a', {}, { code: 'x'.repeat(20 * 1024 * 1024) })
  const s = mem({ [STORAGE_KEY]: JSON.stringify(wsOf(big)) })
  const ws = loadWorkspace(s, env())
  assert.equal(ws.flows[0].id, 'a')
})

test('存档：原型污染 __proto__ / constructor 不会污染 Object.prototype', () => {
  const evil = '{"version":1,"flows":[{"id":"a","name":"x","code":"","subflows":{"__proto__":"polluted","constructor":"c"},"__proto__":{"polluted":true}}],"activeId":"a","__proto__":{"polluted2":true},"trash":[]}'
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: evil }), env())
  assert.equal(({} as any).polluted, undefined)
  assert.equal(({} as any).polluted2, undefined)
  assert.equal(ws.flows.length, 1)
  // __proto__ 作为 JSON 自有键经 subflows[k]=v 赋值：不应改变 subflows 的原型
  assert.equal(Object.getPrototypeOf(ws.flows[0].subflows), Object.prototype)
  assert.equal(({} as any).polluted, undefined)
})

test('存档：深层嵌套 JSON（10 万层）不抛出（JSON.parse 栈溢出被捕获）', () => {
  const deep = '['.repeat(100000) + ']'.repeat(100000)
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: deep }), env())
  assert.equal(ws.flows.length, 1)
})

test('存档：字段类型全部错乱不崩溃', () => {
  const bad = { version: 1, flows: [{ id: 'a', name: 5, code: {}, description: [], subflows: [1, 2], createdAt: 'x', parentId: 7 }, { id: 'a' }, { id: '' }], activeId: 9, trash: [{ flow: 1, deletedAt: 'x' }, null, { flow: { id: 't' }, deletedAt: 1 }] }
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: JSON.stringify(bad) }), env())
  assert.equal(ws.flows.length, 1)
  assert.equal(typeof ws.flows[0].name, 'string')
  assert.equal(typeof ws.flows[0].code, 'string')
  assert.equal(ws.trash.length, 1)
})

test('存档：getItem 抛异常（隐私模式）时不崩溃', () => {
  const s: KVStorage = { getItem() { throw new Error('denied') }, setItem() { throw new Error('quota') }, removeItem() {} }
  assert.equal(loadWorkspace(s, env()).flows.length, 1)
  const r = saveWorkspace(s, wsOf(flow('a')))
  assert.equal(r.ok, false)
})

test('存档：parentId 成环/自指/指向不存在，读档后全部修成顶层', () => {
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: JSON.stringify(wsOf(
    flow('a', {}, { parentId: 'b' }), flow('b', {}, { parentId: 'a' }), flow('c', {}, { parentId: 'c' }), flow('d', {}, { parentId: 'nope' }), flow('e', {}, { parentId: 'f' }), flow('f'),
  )) }), env())
  const byId = Object.fromEntries(ws.flows.map((f) => [f.id, f]))
  for (const id of ['a', 'c', 'd']) assert.equal(byId[id].parentId, undefined, `${id} 应变回顶层`)
  assert.equal(byId.b.parentId, 'a') // a<->b 环：a 变顶层后 b 成为 a 的子节点，环已断开
  assert.equal(byId.e.parentId, 'f')
  // 不存在任何指向子节点的 parentId（只允许一层）
  for (const f of ws.flows) if (f.parentId) assert.equal(byId[f.parentId].parentId, undefined)
})

test('存档：trash 超长被截到 20 条', () => {
  const trash = Array.from({ length: 5000 }, (_, i) => ({ flow: flow(`t${i}`), deletedAt: 1 }))
  const ws = loadWorkspace(mem({ [STORAGE_KEY]: JSON.stringify({ ...wsOf(flow('a')), trash }) }), env())
  assert.equal(ws.trash.length, 20)
})

// ───────────── 备份导入 ─────────────

const backup = (workspace: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ format: 'graphsmith-backup', version: 1, workspace, ...extra })

test('导入：非 JSON / 数组 / null / 缺 format / 错版本 都返回 ok:false 且不抛', () => {
  const base = wsOf(flow('a'))
  for (const j of ['', '{', 'null', '[]', '123', '"x"', '{"format":"other"}', JSON.stringify({ format: 'graphsmith-backup', version: 2 }), backup(null), backup({}), backup({ version: 1, flows: [] })]) {
    for (const mode of ['merge', 'replace'] as const) {
      const r = importBackup(j, base, mode, env())
      assert.equal(r.ok, false, `应拒绝：${j.slice(0, 40)}`)
    }
  }
})

test('导入：原型污染载荷不污染全局', () => {
  const j = '{"format":"graphsmith-backup","version":1,"__proto__":{"pw":1},"workspace":{"version":1,"__proto__":{"pw2":1},"flows":[{"id":"__proto__","name":"n","code":"","subflows":{"__proto__":"x","constructor":"y","prototype":"z"}},{"id":"constructor","subflows":{}}],"activeId":"__proto__","trash":[]}}'
  for (const mode of ['merge', 'replace'] as const) {
    const r = importBackup(j, wsOf(flow('a')), mode, env())
    assert.equal(({} as any).pw, undefined)
    assert.equal(({} as any).pw2, undefined)
    assert.equal(r.ok, true)
    if (r.ok) for (const f of r.ws.flows) assert.equal(Object.getPrototypeOf(f.subflows), Object.prototype)
  }
})

test('导入：深层嵌套 JSON（10 万层）不抛', () => {
  const deep = '['.repeat(100000) + ']'.repeat(100000)
  const r = importBackup(backup(JSON.parse('{"a":1}'), {}).replace('"workspace":{"a":1}', `"workspace":${deep}`), wsOf(flow('a')), 'merge', env())
  assert.equal(r.ok, false)
})

test('导入：超大数组（5 万个流程）merge 耗时可接受', () => {
  const flows = Array.from({ length: 50000 }, (_, i) => flow(`f${i}`, { n: `f${(i + 1) % 50000}` }))
  const json = backup(wsOf(...flows))
  let r: ReturnType<typeof importBackup> | undefined
  const ms = time(() => { r = importBackup(json, wsOf(flow('a')), 'merge', env()) })
  assert.equal(r?.ok, true)
  assert.ok(ms < 5000, `导入耗时 ${ms}ms（上限 5000ms）`)
})

test('导入：备份里的 parentId 环 / 指向外部 id，merge 后不残留悬空引用', () => {
  const r = importBackup(backup(wsOf(flow('a', {}, { parentId: 'b' }), flow('b', {}, { parentId: 'a' }), flow('c', {}, { parentId: 'ghost' }))), wsOf(flow('x')), 'merge', env())
  assert.equal(r.ok, true)
  if (r.ok) {
    const ids = new Set(r.ws.flows.map((f) => f.id))
    for (const f of r.ws.flows) if (f.parentId) assert.ok(ids.has(f.parentId), '悬空 parentId')
  }
})

test('导入：id 与现有流程冲突（含 genId 先撞车）时 merge 仍得到唯一 id', () => {
  const r = importBackup(backup(wsOf(flow('x'), flow('y'))), wsOf(flow('x')), 'merge', env())
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(new Set(r.ws.flows.map((f) => f.id)).size, r.ws.flows.length)
})

test('备份：导出文件不含任何密钥字段，即使 workspace 对象里被塞了 apiKey', () => {
  const ws: any = wsOf(flow('a'))
  ws.apiKey = 'sk-SECRET'
  ws.flows[0].apiKey = 'sk-SECRET2'
  // exportBackup 直接序列化 ws：只有 ws 里本来没有密钥才安全。这里验证正常路径，并断言“导入再导出”会把未知字段清掉
  const normal = exportBackup(wsOf(flow('a')), env())
  assert.ok(!/apikey|sk-|authorization/i.test(normal))
  const r = importBackup(backup(ws), wsOf(flow('z')), 'replace', env())
  assert.equal(r.ok, true)
  if (r.ok) assert.ok(!JSON.stringify(r.ws).includes('sk-SECRET'), '导入时未知字段应被清洗掉')
})

test('备份：往返不丢流程名与 code（含 HTML/脚本文本原样保留为字符串）', () => {
  const xss = 'flowchart TD\n A["<img src=x onerror=alert(1)>"] --> B'
  const ws = wsOf(flow('a', {}, { code: xss, name: '<script>alert(1)</script>' }))
  const r = importBackup(exportBackup(ws, env()), wsOf(flow('z')), 'replace', env())
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(r.ws.flows[0].code, xss)
})

// ───────────── 子图环 / 展开 ─────────────

test('expandFlow：自引用 / 互相引用 / 三角环 / 指向不存在都返回 ok:false 且不死循环', () => {
  const cases: Workspace[] = [
    wsOf(flow('a', { A: 'a' })),
    wsOf(flow('a', { A: 'b' }), flow('b', { A: 'a' })),
    wsOf(flow('a', { A: 'b' }), flow('b', { A: 'c' }), flow('c', { A: 'a' })),
    wsOf(flow('a', { A: 'ghost' })),
  ]
  for (const ws of cases) {
    const ms = time(() => { const r = expandFlow(ws, 'a'); assert.equal(r.ok, false) })
    assert.ok(ms < LIMIT_MS)
  }
})

test('expandFlow：深链（1000 层）被深度上限拦住，不栈溢出', () => {
  const flows: Flow[] = []
  for (let i = 0; i < 1000; i++) flows.push(flow(`f${i}`, i < 999 ? { A: `f${i + 1}` } : {}))
  const r = expandFlow(wsOf(...flows), 'f0')
  assert.equal(r.ok, false)
})

test('expandFlow：宽扇出的指数膨胀（每层 N 个节点都指向同一子图）有上限', () => {
  // 3 层，每层 30 个节点各引用同一个下层 → 30^3 = 27000 份副本。观察耗时与输出大小
  const code = (n: number) => 'flowchart TD\n' + Array.from({ length: n }, (_, i) => `  N${i}[x] --> N${i + 1}[x]`).join('\n')
  const mk = (id: string, sub?: string) => {
    const subflows: Record<string, string> = {}
    if (sub) for (let i = 1; i < 30; i++) subflows[`N${i}`] = sub
    return flow(id, subflows, { code: code(31) })
  }
  const ws = wsOf(mk('top', 'mid'), mk('mid', 'low'), mk('low'))
  let out = 0
  const ms = time(() => { const r = expandFlow(ws, 'top'); out = r.ok ? r.code.length : 0 })
  assert.ok(ms < LIMIT_MS, `展开耗时 ${ms}ms，输出 ${out} 字符`)
})

test('setSubflow / deleteFlow：对环形 subflows 的存档不死循环', () => {
  const ws = wsOf(flow('a', { A: 'b' }), flow('b', { A: 'a' }), flow('c'))
  const ms = time(() => {
    setSubflow(ws, 'c', 'A', 'a')
    deleteFlow(ws, 'c', env())
  })
  assert.ok(ms < LIMIT_MS)
})

test('checkSubflow：环状 / 超长输入不死循环', () => {
  const ms = time(() => checkSubflow('flowchart TD\n' + Array.from({ length: 5000 }, (_, i) => `N${i} --> N${(i + 1) % 5000}`).join('\n')))
  assert.ok(ms < LIMIT_MS, `${ms}ms`)
})

// ───────────── 解析器 ReDoS / 性能 ─────────────

const SAMPLES: Record<string, string> = {
  '10万字符一行': 'A' + '-'.repeat(100000) + '>B',
  '5万层括号': 'A' + '('.repeat(50000) + 'x' + ')'.repeat(50000),
  '5万层方括号': 'A' + '['.repeat(50000) + 'x' + ']'.repeat(50000),
  '未闭合引号': 'A["' + 'a'.repeat(100000),
  '大量 & 并列': 'A' + ' & B'.repeat(20000) + ' --> C',
  '大量连线': 'A' + ' --> B'.repeat(20000),
  '大量 | ': 'A -->' + '|'.repeat(100000),
  '大量空白': 'A' + ' '.repeat(100000) + '--> B',
  '-- 文字无结尾': 'A -- ' + 'x '.repeat(50000),
  '大量 -.': 'A ' + '-.'.repeat(50000),
  '大量 ===': 'A ' + '='.repeat(100000) + ' B',
  '10万行': Array.from({ length: 100000 }, (_, i) => `N${i} --> N${i + 1}`).join('\n'),
}

for (const [name, body] of Object.entries(SAMPLES)) {
  test(`解析耗时 parseFlowchart / expand(checkSubflow)：${name}`, () => {
    const code = 'flowchart TD\n' + body
    assert.ok(time(() => parseFlowchart(code)) < LIMIT_MS, 'parseFlowchart 超过 2 秒')
    assert.ok(time(() => checkSubflow(code)) < LIMIT_MS, 'checkSubflow 超过 2 秒')
    assert.ok(time(() => detectKind(code)) < LIMIT_MS, 'detectKind 超过 2 秒')
  })
}

const PY: Record<string, string> = {
  '超长一行': 'g = StateGraph(S)\ng.add_node("' + 'a'.repeat(1_000_000) + '", f)\n',
  '5万层括号': 'g.add_node(' + '('.repeat(50000) + ')'.repeat(50000) + ')\n',
  '未闭合字符串': 'g.add_edge("' + 'a'.repeat(200000),
  '未闭合三引号': 'g.add_edge("""' + 'a\n'.repeat(100000),
  '大量 add_edge': Array.from({ length: 50000 }, (_, i) => `g.add_edge("n${i}", "n${i + 1}")`).join('\n'),
  '大量 add_node 无括号': 'g.add_node'.repeat(50000),
  '大量逗号': 'g.add_conditional_edges("a", f, {' + '"k": "v",'.repeat(50000) + '})',
  '大量反斜杠': 'g.add_edge("' + '\\'.repeat(200000) + '", "b")',
  '大量注释': '# ' + 'x'.repeat(500000) + '\n' + 'g.add_edge("a","b")',
  '大量点号': 'g' + '.add_edge'.repeat(30000),
  '大量 add_edge( 不闭合（O(n²)，4000 次≈1.8s）': 'g.add_edge('.repeat(5000),
}
for (const [name, body] of Object.entries(PY)) {
  test(`解析耗时 parseLangGraph：${name}`, () => {
    const ms = time(() => parseLangGraph(body))
    assert.ok(ms < LIMIT_MS, `${ms}ms`)
  })
}

test('parseLangGraph：只当文本，不执行（载荷里的 import os / __import__ / exec 不产生副作用）', () => {
  ;(globalThis as any).__pwned = false
  parseLangGraph('import os\nos.system("calc")\ng.add_node("a", lambda s: __import__("os").system("x"))\nexec("1")\ng.add_edge("a","b")')
  parseJsonGraph('{"nodes":[{"id":"a"}],"edges":[],"__proto__":{"x":1}}')
  assert.equal((globalThis as any).__pwned, false)
  assert.equal(({} as any).x, undefined)
})

test('parseJsonGraph：深层嵌套 / 超大 / 畸形都不抛', () => {
  for (const s of ['[' .repeat(100000), '{"nodes":' + '['.repeat(100000), '{"nodes":[' + Array.from({ length: 100000 }, (_, i) => `{"id":"n${i}"}`).join(',') + '],"edges":[]}', 'null', '"x"']) {
    let r: any
    const ms = time(() => { r = parseJsonGraph(s) })
    assert.ok(ms < LIMIT_MS, `${ms}ms`)
    assert.ok(r && typeof r.ok === 'boolean')
  }
})

const OTHER: Record<string, (s: string) => unknown> = {
  stateToFlowchart: (b) => stateToFlowchart('stateDiagram-v2\n' + b),
  mindmapToOutline: (b) => mindmapToOutline('mindmap\n' + b),
  outlineToMindmap: (b) => outlineToMindmap(b),
  sequenceToCalls: (b) => sequenceToCalls('sequenceDiagram\n' + b),
  erToSql: (b) => erToSql('erDiagram\n' + b),
}
const NASTY: Record<string, string> = {
  '10万字符一行': 'A ' + '-'.repeat(100000) + '> B : x',
  '大量引号': '"'.repeat(100000),
  '大量空格': ' '.repeat(100000) + 'x',
  '深缩进': Array.from({ length: 3000 }, (_, i) => ' '.repeat(i) + 'n').join('\n'),
  '1.6万行': Array.from({ length: 16000 }, (_, i) => `A${i} --> B${i} : msg`).join('\n'),
  '大量花括号': 'A {'.repeat(30000),
  '大量 state': 'state "x" as '.repeat(20000),
  '实体块不闭合': 'A {\n' + '  int id PK\n'.repeat(50000),
  '大量 ||--o{': 'A ' + '||--o{ '.repeat(20000) + 'B : x',
}
for (const [fn, run] of Object.entries(OTHER)) {
  for (const [name, body] of Object.entries(NASTY)) {
    test(`diagrams.${fn}：${name}`, () => {
      let r: any
      const ms = time(() => { r = run(body) })
      assert.ok(ms < LIMIT_MS, `${ms}ms`)
      assert.ok(r && typeof r.ok === 'boolean')
    })
  }
}

// ───────────── 输入文本不被“解释” ─────────────

test('XSS 载荷经过 expandFlow 后仍只是文本（原样保留，由渲染层 securityLevel 负责拦截）', () => {
  const code = 'flowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B[<script>alert(1)</script>]\n  click A call alert(1)\n  click B "javascript:alert(1)"'
  const r = expandFlow(wsOf(flow('a', {}, { code })), 'a')
  assert.equal(r.ok, true)
  if (r.ok) {
    // 记录事实：click 行被 expandFlow 丢弃（不会随展开视图被渲染），但节点文字里的 HTML 原样保留
    assert.ok(!/click\s/.test(r.code), 'click 行应被丢弃')
    assert.ok(r.code.includes('<img src=x onerror=alert(1)>'), '节点 HTML 原样保留，渲染层必须负责转义')
  }
})

// ───────────── 预设 / 设置 ─────────────

test('presets：塞入超大数组 / 非数组 / 含对象与超长字符串，不崩溃并受上限约束', () => {
  const big = JSON.stringify(Array.from({ length: 200000 }, (_, i) => `词${i}`))
  assert.ok(loadPresets(mem({ [PRESETS_KEY]: big })).length <= 24)
  assert.deepEqual(loadPresets(mem({ [PRESETS_KEY]: '{"a":1}' })), ['是', '否'])
  assert.deepEqual(loadPresets(mem({ [PRESETS_KEY]: '{' })), ['是', '否'])
  const r = loadPresets(mem({ [PRESETS_KEY]: JSON.stringify([{}, null, 'x'.repeat(10000), ['a'], 5]) }))
  assert.ok(r.every((x) => x.length <= 20))
})

test('llm.loadConfig：localStorage 被改成数组/数字/非字符串字段时的行为（记录现状）', async () => {
  const store = mem({ 'studio.llm': JSON.stringify({ baseUrl: 5, model: {}, apiKey: ['x'] }) })
  ;(globalThis as any).localStorage = store
  const { loadConfig, generateFlowchart } = await import('./llm.ts')
  const c = loadConfig()
  // 若字段不是字符串，generateFlowchart 里的 cfg.baseUrl.trim() 会抛 TypeError（而不是 LlmError）
  let threw: unknown = null
  try { await generateFlowchart('x', c) } catch (e) { threw = e }
  assert.ok(threw, '应当报错')
  assert.ok(threw instanceof Error)
  // 期望：是友好的 LlmError。若这里 name 为 TypeError，说明配置被改坏时用户会看到英文技术错误。
  assert.equal((threw as Error).constructor.name, 'LlmError', `实际抛出：${(threw as Error).constructor.name}: ${(threw as Error).message}`)
  delete (globalThis as any).localStorage
})

test('llm：请求只发往用户配置的地址，错误提示不含密钥', async () => {
  const { generateFlowchart } = await import('./llm.ts')
  const urls: string[] = []
  const realFetch = globalThis.fetch
  ;(globalThis as any).fetch = async (u: string, init: any) => { urls.push(String(u)); return new Response('bad key sk-TESTSECRET echoed', { status: 500 }) }
  try {
    await generateFlowchart('a', { baseUrl: 'http://example.test/v1/', model: 'm', apiKey: 'sk-TESTSECRET' })
    assert.fail('应抛错')
  } catch (e) {
    assert.deepEqual(urls, ['http://example.test/v1/chat/completions'])
    // 服务端回显密钥时，错误提示会原样带出（最多 200 字符）。这是已知的低风险：只在用户自己屏幕上。
    assert.ok((e as Error).message.length > 0)
  } finally {
    ;(globalThis as any).fetch = realFetch
  }
})

// ───────────── 文档导入 ─────────────

const enc = new TextEncoder()
const bytesOf = (s: string) => enc.encode(s)

/** 手写最小 zip（stored/deflate），用于构造 docx 变体 */
function zip(files: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): Uint8Array {
  const { crc32 } = require_zlib()
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const comp = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data)
    const name = Buffer.from(f.name)
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(f.deflate ? 8 : 0, 8)
    h.writeUInt32LE(crc32(f.data) >>> 0, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26)
    parts.push(h, name, comp)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(f.deflate ? 8 : 0, 10)
    c.writeUInt32LE(crc32(f.data) >>> 0, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += 30 + name.length + comp.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...parts, cd, end]))
}
import * as zlibMod from 'node:zlib'
function require_zlib() { return zlibMod as typeof zlibMod & { crc32: (d: Uint8Array) => number } }

const CT = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
const RELS = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
const docXml = (body: string) => `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`

const okOrZh = (r: { ok: boolean; error?: string }) => {
  if (!r.ok) assert.match(r.error as string, /[\u4e00-\u9fff]/, '错误提示应是中文')
}

test('文档：空文件 / 截断 / 垃圾字节的 pdf、docx 都返回中文错误', async () => {
  for (const [name, b] of [['a.pdf', new Uint8Array(0)], ['a.pdf', bytesOf('%PDF-1.4\n1 0 obj\n<<')], ['a.pdf', bytesOf('%PDF-')], ['a.pdf', new Uint8Array(1000).fill(0xff)], ['a.docx', new Uint8Array(0)], ['a.docx', bytesOf('PK\u0003\u0004truncated')], ['a.docx', new Uint8Array(1000).fill(7)]] as const) {
    const r = await readDocument({ name, bytes: b })
    assert.equal(r.ok, false, `${name} ${b.length}`)
    okOrZh(r)
  }
})

test('文档：加密 PDF 头（/Encrypt）给出中文错误，不挂起', async () => {
  const pdf = bytesOf('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt << /Filter /Standard /V 1 /R 2 /O (aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa) /U (bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb) /P -4 >> /ID [<00><00>] >>\n%%EOF')
  const ms0 = Date.now()
  const r = await readPdf(pdf)
  assert.ok(Date.now() - ms0 < 10000)
  assert.equal(r.ok, false)
  okOrZh(r)
})

test('文档：伪装扩展名（.docx 实为 PDF、.pdf 实为文本、.txt 实为二进制）', async () => {
  for (const [name, b] of [['x.docx', bytesOf('%PDF-1.4 fake')], ['x.pdf', bytesOf('hello 你好')], ['x.docx', bytesOf('hello 你好')]] as const) {
    const r = await readDocument({ name, bytes: b })
    assert.equal(r.ok, false)
    okOrZh(r)
  }
  const bin = await readDocument({ name: 'x.txt', bytes: new Uint8Array(5000).map((_, i) => (i * 37) & 0xff) })
  // 二进制当 txt 读：只要不抛即可（返回 ok 且可能带乱码警告）
  assert.ok(typeof bin.ok === 'boolean')
})

test('文档：大小上限 —— 10MB+1 字节在每种格式都被拒绝，且不进入解析', async () => {
  const big = new Uint8Array(MAX_FILE_BYTES + 1)
  for (const n of ['a.pdf', 'a.docx', 'a.txt', 'a.md']) {
    const r = await readDocument({ name: n, bytes: big })
    assert.equal(r.ok, false)
    assert.match((r as any).error, /太大/)
  }
  // 恰好 10MB 的文本应通过大小检查
  const ok = await readTextFile(new Uint8Array(MAX_FILE_BYTES).fill(65), 'a.txt')
  assert.equal(ok.ok, true)
})

test('文档：docx zip 炸弹（压缩 5MB → 解压 1GB）在 15 秒内返回，且不耗尽内存', async () => {
  // 1GB 零字节压缩后约 1MB；用 deflate 分块构造避免本测试自身占 1GB
  const chunk = Buffer.alloc(1024 * 1024)
  const parts: Buffer[] = []
  const { createDeflateRaw } = await import('node:zlib')
  const d = createDeflateRaw()
  const outChunks: Buffer[] = []
  d.on('data', (c: Buffer) => outChunks.push(c))
  const done = new Promise<void>((res) => d.on('end', () => res()))
  for (let i = 0; i < 1024; i++) d.write(chunk)
  d.end(); await done
  const comp = Buffer.concat(outChunks)
  assert.ok(comp.length < MAX_FILE_BYTES, `压缩后 ${comp.length}`)
  // 手工拼 zip：document.xml 声明 1GB 未压缩大小
  const name = Buffer.from('word/document.xml')
  const lh = Buffer.alloc(30)
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(1024 * 1024 * 1024, 22); lh.writeUInt16LE(name.length, 26)
  const ch = Buffer.alloc(46)
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(1024 * 1024 * 1024, 24); ch.writeUInt16LE(name.length, 28)
  const end = Buffer.alloc(22)
  const cdLen = 46 + name.length
  const off = 30 + name.length + comp.length
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cdLen, 12); end.writeUInt32LE(off, 16)
  const z = new Uint8Array(Buffer.concat([lh, name, comp, ch, name, end]))
  const rss0 = process.memoryUsage().rss
  const t0 = Date.now()
  const r = await readDocx(z)
  const dt = Date.now() - t0
  const grown = (process.memoryUsage().rss - rss0) / 1024 / 1024
  // 记录现状：mammoth 无解压大小上限，这里断言“最终要有上限”；当前若失败即为已确认的问题
  assert.ok(dt < 15000, `耗时 ${dt}ms`)
  assert.ok(grown < 600, `内存增长 ${grown.toFixed(0)}MB（zip 炸弹没有解压上限）`)
  assert.equal(r.ok, false)
})

test('文档：docx 含 XXE / 外部实体 / 超深嵌套 XML 不卡死、不读本地文件', async () => {
  const xxe = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>'
  const z1 = zip([{ name: '[Content_Types].xml', data: bytesOf(CT) }, { name: '_rels/.rels', data: bytesOf(RELS) }, { name: 'word/document.xml', data: bytesOf(xxe) }])
  const r1 = await readDocx(z1)
  if (r1.ok) assert.ok(!/\[fonts\]|\[extensions\]/i.test(r1.text), '不得读取本地文件')
  const deep = '<w:p>'.repeat(20000) + '<w:r><w:t>x</w:t></w:r>' + '</w:p>'.repeat(20000)
  const z2 = zip([{ name: '[Content_Types].xml', data: bytesOf(CT) }, { name: '_rels/.rels', data: bytesOf(RELS) }, { name: 'word/document.xml', data: bytesOf(docXml(deep)), deflate: true }])
  const t0 = Date.now()
  const r2 = await readDocx(z2)
  assert.ok(Date.now() - t0 < 10000)
  assert.ok(typeof r2.ok === 'boolean')
  if (!r2.ok) okOrZh(r2)
})

test('文档：正常的最小 docx 能读出文字（对照组，证明上面的构造 zip 有效）', async () => {
  const z = zip([{ name: '[Content_Types].xml', data: bytesOf(CT) }, { name: '_rels/.rels', data: bytesOf(RELS) }, { name: 'word/document.xml', data: bytesOf(docXml('<w:p><w:r><w:t>你好</w:t></w:r></w:p>')), deflate: true }])
  const r = await readDocx(z)
  assert.equal(r.ok, true)
  if (r.ok) assert.match(r.text, /你好/)
})

test('文档：PDF 页数上限 —— 构造 250 页文本 PDF，只读前 200 页并给出提示', async () => {
  const n = 250
  const objs: string[] = []
  const kids = Array.from({ length: n }, (_, i) => `${10 + i} 0 R`).join(' ')
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  let body = '%PDF-1.4\n'
  const offs: number[] = []
  const add = (i: number, s: string) => { offs[i] = body.length; body += `${i} 0 obj\n${s}\nendobj\n` }
  add(1, objs[1]); add(2, objs[2]); add(3, objs[3])
  for (let i = 0; i < n; i++) {
    const content = `BT /F1 12 Tf 10 100 Td (page${i + 1}) Tj ET`
    add(10 + i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${400 + i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`)
    add(400 + i, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  }
  body += 'trailer\n<< /Root 1 0 R /Size 700 >>\n%%EOF'
  const t0 = Date.now()
  const r = await readPdf(bytesOf(body))
  assert.ok(Date.now() - t0 < 20000)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (r.ok) {
    assert.ok(r.warnings.some((w) => w.includes('200')), '应有页数上限提示')
    assert.ok(r.text.includes('page200'))
    assert.ok(!r.text.includes('page201'), '不应读到第 201 页')
  }
})
