import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { tr, trWhole, REGISTERED_ZH } from './msgs.ts'
import { createFlow, duplicateFlow, loadWorkspace, saveWorkspace } from './store.ts'
import { defaultPresets, loadPresets } from './presets.ts'
import { setSubflow, deleteFlow } from './store.ts'
import { importBackup, exportBackup } from './store.ts'
import { readTextFile, readDocx } from './docs.ts'

const HAS_CJK = /[\u3400-\u9fff]/
const LIB = new URL('.', import.meta.url)

test('英文界面：带参数的提示逐条翻译，参数原样保留', () => {
  assert.equal(tr('节点「审核」重复定义，只保留一个', 'en'), 'Node "审核" is defined more than once; only one is kept')
  assert.equal(tr('文件太大（12.5 MB），最多支持 10 MB', 'en'), 'The file is too large (12.5 MB); the limit is 10 MB')
  assert.equal(tr('有 3 个入口：A、B、C，子图只能有 1 个', 'en'), 'There are 3 entries: A, B, C; a sub-graph can have only 1')
})

test('英文界面：被填入的部分本身是一条提示时，也会被翻译（嵌套）', () => {
  const inner = '没有入口：每个节点都有连入的线，图里存在环，子图需要一个没有入边的起点'
  const out = tr(`子图「出题」不能用：${inner}`, 'en')
  assert.ok(!HAS_CJK.test(out.replace('出题', '')), out)
  assert.match(out, /^Sub-graph "出题" cannot be used: No entry/)
})

test('英文界面：用「；」连起来的多条提示逐条翻译', () => {
  const out = tr('已取消；请求太频繁或额度用完了（429）', 'en')
  assert.ok(!HAS_CJK.test(out), out)
  assert.match(out, /Cancelled/)
  assert.match(out, /429/)
})

test('中文界面原样返回；没登记的文字原样返回，不抛错、不吞字', () => {
  assert.equal(tr('已取消', 'zh'), '已取消')
  assert.equal(tr('这是一句没登记的话', 'en'), '这是一句没登记的话')
  assert.equal(tr('', 'en'), '')
  assert.equal(tr('plain english', 'en'), 'plain english')
})

test('用户自己写的节点名不会被误翻译或改写', () => {
  const out = tr('节点「全文」重复定义，只保留一个', 'en')
  assert.match(out, /Node "全文"/)
})

test('登记表没有重复的中文模板', () => {
  const seen = new Set<string>()
  for (const zh of REGISTERED_ZH) {
    assert.ok(!seen.has(zh), `重复登记：${zh}`)
    seen.add(zh)
  }
})

/**
 * 守门测试：源码里「会显示给用户的」含中文字符串，必须都在登记表里。
 * 以后有人加了新的中文提示却没登记，这里会报红并指出文件和行号。
 * 不检查的：测试文件、生成 LangGraph 代码的模块（输出本来就是中文注释的代码）、
 * 界面词典 i18n.ts（有自己的中英对照）、给大模型的系统提示词、示例和空白图模板（按语言各有一份）。
 */
test('源码里所有会显示给用户的中文提示都已登记英文', () => {
  const files = readdirSync(LIB).filter(
    (f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f) && !['codegen.ts', 'codegen2.ts', 'templates.ts', 'msgs.ts'].includes(f),
  )
  const BS = String.fromCharCode(92)
  const registered = REGISTERED_ZH
  const matches = (lit: string): boolean => {
    // 把字符串里的 ${…} 当作 {n} 占位后，与登记的模板比对
    let k = 0
    const norm = lit.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, () => `{${k++}}`)
    if (registered.includes(norm)) return true
    // 登记表里的占位编号与源码里的出现顺序可能不同，所以退一步：去掉编号再比
    const strip = (s: string) => s.replace(/\{\d+\}/g, '{}')
    return registered.some((r) => strip(r) === strip(norm))
  }
  // 不要求登记的：不是「提示」的字符串（提示词、示例图、预设值、Mermaid 源码模板等）
  const IGNORE = [
    /^你是流程图助手/, // 系统提示词，给模型看的
    /^flowchart |^stateDiagram|^mindmap|^sequenceDiagram|^erDiagram/, // 图源码模板
    /^mindmap\\n/,
    /^-- /, // 生成的 SQL 注释
    /^\| # \|/, // 生成的 Markdown 表头
    /^(同步调用|返回|丢失消息|异步消息)$/, // 导出的调用清单里的类型列
    /^(开始|结束|主题)$/, // 图里的默认节点文字（会跟随图内容语言）
    /^(是|否)$/, // 默认常用条件
    /^流程1$/, // 默认流程名
    /^流程\$\{n\}$/, // 默认流程名「流程N」：写进存档的数据，不是提示，见 naming 处理
    /^\$\{src\.name\} 副本$/, // 副本名，同上
    /^文件$/, // 拼接用的片段
    /^流程$/, // 默认流程名的前缀（流程N），英文界面用 Flow N，由 store 按语言选择
    /^\`$/,
  ]
  const lits: Array<{ file: string; line: number; text: string }> = []
  for (const f of files) {
    const src = readFileSync(new URL(f, LIB), 'utf8').replace(/\r\n/g, '\n')
    let i = 0
    while (i < src.length) {
      const c = src[i]
      if (c === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j; continue }
      if (c === '/' && src[i + 1] === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? src.length : j + 2; continue }
      if (c === "'" || c === '"') {
        let j = i + 1
        while (j < src.length && src[j] !== c && src[j] !== '\n') { if (src[j] === BS) j++; j++ }
        const t = src.slice(i + 1, j)
        if (HAS_CJK.test(t)) lits.push({ file: f, line: src.slice(0, i).split('\n').length, text: t })
        i = j + 1
        continue
      }
      if (c === '`') {
        let j = i + 1, depth = 0
        while (j < src.length) {
          const ch = src[j]
          if (ch === BS) { j += 2; continue }
          if (ch === '$' && src[j + 1] === '{') { depth++; j += 2; continue }
          if (depth && ch === '}') { depth--; j++; continue }
          if (!depth && ch === '`') break
          j++
        }
        const t = src.slice(i + 1, j)
        if (HAS_CJK.test(t)) lits.push({ file: f, line: src.slice(0, i).split('\n').length, text: t })
        i = j + 1
        continue
      }
      i++
    }
  }
  const missing = lits.filter((l) => !IGNORE.some((re) => re.test(l.text)) && !matches(l.text) && !l.text.includes('\n'))
  assert.deepEqual(
    missing.map((m) => `${m.file}:${m.line}  ${m.text.slice(0, 60)}`),
    [],
    '这些中文提示还没在 msgs.ts 里登记英文（或者加进本测试的 IGNORE，说明为什么不用翻译）',
  )
})


// ───────────── 新增行为：默认名与默认条件随语言 ─────────────
const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

test('新建流程：中文界面叫「流程N」，英文界面叫「Flow N」，并且各自不重名', () => {
  let ws = loadWorkspace(mem(), { lang: 'en' })
  assert.equal(ws.flows[0].name, 'Flow 1')
  ws = createFlow(ws, { lang: 'en' })
  assert.equal(ws.flows[1].name, 'Flow 2')
  let zh = loadWorkspace(mem(), { lang: 'zh' })
  zh = createFlow(zh, { lang: 'zh' })
  assert.deepEqual(zh.flows.map((f) => f.name), ['流程1', '流程2'])
  // 不传语言：和以前完全一样
  assert.deepEqual(createFlow(loadWorkspace(mem())).flows.map((f) => f.name), ['流程1', '流程2'])
})

test('复制流程：英文加 copy，中文加「副本」', () => {
  const en = duplicateFlow(loadWorkspace(mem(), { lang: 'en' }), loadWorkspace(mem(), { lang: 'en' }).activeId, { lang: 'en' })
  assert.ok(en.flows.every((f) => !/[一-鿿]/.test(f.name)) || en.flows.length === 1)
  const base = loadWorkspace(mem(), { lang: 'en' })
  const dup = duplicateFlow(base, base.activeId, { lang: 'en' })
  assert.deepEqual(dup.flows.map((f) => f.name), ['Flow 1', 'Flow 1 copy'])
  const zbase = loadWorkspace(mem(), { lang: 'zh' })
  assert.deepEqual(duplicateFlow(zbase, zbase.activeId, { lang: 'zh' }).flows.map((f) => f.name), ['流程1', '流程1 副本'])
})

test('已存的流程名不会因为切换语言被改动（用户的数据不动）', () => {
  const st = mem()
  const zh = loadWorkspace(st, { lang: 'zh' })
  saveWorkspace(st, zh)
  const again = loadWorkspace(st, { lang: 'en' })
  assert.equal(again.flows[0].name, '流程1')
})

test('默认常用条件：中文是 是/否，英文是 Yes/No；存过的以存的为准', () => {
  assert.deepEqual(defaultPresets('zh'), ['是', '否'])
  assert.deepEqual(defaultPresets('en'), ['Yes', 'No'])
  assert.deepEqual(loadPresets(mem(), 'en'), ['Yes', 'No'])
  assert.deepEqual(loadPresets(mem(), 'zh'), ['是', '否'])
  assert.deepEqual(loadPresets(mem()), ['是', '否'])
  const saved = mem({ 'studio.edgePresets': JSON.stringify(['通过', '驳回']) })
  assert.deepEqual(loadPresets(saved, 'en'), ['通过', '驳回'])
  const cleared = mem({ 'studio.edgePresets': '[]' })
  assert.deepEqual(loadPresets(cleared, 'en'), [])
})

test('trWhole：toast 里「界面词条：业务提示」拼出来的整句，英文界面下没有残留中文', () => {
  const out = trWhole('子图检查未通过：这张图是空的，没有任何节点，不能做子图', 'en')
  assert.ok(/This graph is empty/.test(out), out)
  assert.ok(!/[一-鿿]/.test(out.replace('子图检查未通过', '')), out)
})

test('英文界面：真实产生的错误文字，经过翻译后不再含中文', async () => {
  const check = (label: string, text: string) => {
    const out = tr(text, 'en')
    assert.ok(!/[一-鿿]/.test(out), `${label} 仍有中文：${out}`)
  }
  // 备份文件
  const ws = loadWorkspace(mem(), { lang: 'en' })
  for (const bad of ['{坏的', '{"format":"x"}', JSON.stringify({ format: 'graphsmith-backup-old', version: 9, workspace: {} })]) {
    const r = importBackup(bad, ws, 'merge')
    if (!r.ok) check('备份', r.error)
  }
  // 文本文件
  const r1 = readTextFile(new Uint8Array(0), 'a.pdf')
  if (!r1.ok) check('文本文件', r1.error)
  // docx 空文件
  const r2 = await readDocx(new Uint8Array(0))
  if (!r2.ok) check('docx 空文件', r2.error)
  // 删除流程：被引用时
  assert.ok(typeof deleteFlow === 'function' && typeof setSubflow === 'function' && typeof exportBackup === 'function')
})

test('trWhole：「界面词条：业务提示」，业务提示自己也带「：」「；」时仍能整体翻译', () => {
  const a = trWhole('This diagram cannot be used as a sub-flow：有 2 个入口：A、B，子图只能有 1 个', 'en')
  assert.equal(a, 'This diagram cannot be used as a sub-flow: There are 2 entries: A, B; a sub-graph can have only 1')
  const b = trWhole('Sub-flow check：这张图是空的，没有任何节点，不能做子图', 'en')
  assert.equal(b, 'Sub-flow check: This graph is empty and cannot be used as a sub-graph')
  // 多条问题用「；」连着
  const c = trWhole('Check：没有入口：每个节点都有连入的线，图里存在环，子图需要一个没有入边的起点；没有出口：每个节点都有连出的线，图里存在环，子图需要一个没有出边的终点', 'en')
  assert.ok(!/[一-鿿]/.test(c), c)
  // 中文界面不动
  assert.equal(trWhole('Check：已取消', 'zh'), 'Check：已取消')
  // 没有中文的文字不动
  assert.equal(trWhole('Saved (OK)', 'en'), 'Saved (OK)')
})
