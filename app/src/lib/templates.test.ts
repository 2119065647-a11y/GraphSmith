import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFlowchart } from './graph.ts'
import {
  TEMPLATES,
  TEMPLATE_KINDS,
  detectTemplate,
  ensureClassDefs,
  insertTemplateNode,
  stripTemplateMarks,
} from './templates.ts'

test('模板定义：七种齐全，类名、形状、颜色都有', () => {
  assert.deepEqual([...TEMPLATE_KINDS].sort(), ['condition', 'end', 'human', 'llm', 'retrieval', 'start', 'tool'])
  const colors = new Set<string>()
  for (const k of TEMPLATE_KINDS) {
    const t = TEMPLATES[k]
    assert.equal(t.className, `tpl_${k}`)
    assert.ok(t.nameZh && t.nameEn && t.defaultText)
    assert.match(t.classDef, new RegExp(`^classDef tpl_${k} fill:#[0-9a-f]{6},stroke:#[0-9a-f]{6},color:#[0-9a-f]{6}`, 'i'))
    colors.add(t.classDef.split(' ')[2])
  }
  assert.equal(colors.size, 7, '各类型填充色互不相同')
  assert.deepEqual([TEMPLATES.start.open, TEMPLATES.start.close], ['([', '])'])
  assert.deepEqual([TEMPLATES.end.open, TEMPLATES.end.close], ['([', '])'])
  assert.deepEqual([TEMPLATES.condition.open, TEMPLATES.condition.close], ['{', '}'])
})

test('detectTemplate：行内 :::tpl_xxx 与单独的 class 写法', () => {
  const code = `flowchart TD
  S([开始]):::tpl_start --> A["问模型 [x]"]:::tpl_llm
  A --> B{够了吗?}:::tpl_condition
  B -->|是| C[调接口]
  B -->|否| D[查资料]
  C --> E[普通]
  class C tpl_tool
  class D,E tpl_retrieval`
  assert.equal(detectTemplate(code, 'S'), 'start')
  assert.equal(detectTemplate(code, 'A'), 'llm')
  assert.equal(detectTemplate(code, 'B'), 'condition')
  assert.equal(detectTemplate(code, 'C'), 'tool')
  assert.equal(detectTemplate(code, 'D'), 'retrieval')
  assert.equal(detectTemplate(code, 'E'), 'retrieval')
  assert.equal(detectTemplate(code, 'Z'), null)
  assert.equal(detectTemplate('flowchart TD\n  A[x]:::tpl_bogus\n  A2[y]:::tpl_llm', 'A'), null)
  assert.equal(detectTemplate('flowchart TD\n  AB[x]:::tpl_llm', 'A'), null, 'id 前缀相同不能误判')
  assert.equal(detectTemplate('flowchart TD\n  A:::tpl_human --> B', 'A'), 'human')
})

test('带 :::tpl 的行：graph.ts 已修复直接解析，stripTemplateMarks 作为保险仍然可用', () => {
  // 早先实测 parseFlowchart 直接吃带 ::: 的行会丢边；graph.ts 现已修复（见 graph.test.ts），这里两条路径都要通
  const raw = 'flowchart TD\n  A[问模型]:::tpl_llm --> B[结束]:::tpl_end'
  assert.deepEqual(parseFlowchart(raw).edges.map((e) => `${e.from}->${e.to}`), ['A->B'])
  const g = parseFlowchart(stripTemplateMarks(raw))
  assert.deepEqual(g.edges.map((e) => `${e.from}->${e.to}`), ['A->B'])
  assert.deepEqual(g.nodes.map((n) => n.label), ['问模型', '结束'])
  const g2 = parseFlowchart(stripTemplateMarks('flowchart TD\n  A:::tpl_llm --> B'))
  assert.deepEqual(g2.nodes.map((n) => n.id), ['A', 'B'])
})

test('ensureClassDefs：只补用到的类型，且幂等', () => {
  const code = 'flowchart TD\n  A[x]:::tpl_llm --> B[y]\n  class B tpl_tool'
  const once = ensureClassDefs(code)
  assert.match(once, /^ *classDef tpl_llm /m)
  assert.match(once, /^\s*classDef tpl_tool /m)
  assert.doesNotMatch(once, /classDef tpl_human/)
  assert.equal(ensureClassDefs(once), once)
  assert.equal(once.split('classDef tpl_llm').length, 2)
  // 没有模板标记时原样返回
  assert.equal(ensureClassDefs('flowchart TD\n  A --> B'), 'flowchart TD\n  A --> B')
  // 已有用户自己写的 classDef 不重复添加
  const own = 'flowchart TD\n  A[x]:::tpl_llm\n  classDef tpl_llm fill:#000'
  assert.equal(ensureClassDefs(own), own)
})

test('insertTemplateNode：追加节点、id 不重名、可被解析和识别', () => {
  let code = 'flowchart TD\n  A[开始] --> B[结束]'
  const r1 = insertTemplateNode(code, 'llm')
  assert.equal(r1.id, 'C')
  assert.equal(detectTemplate(r1.code, r1.id), 'llm')
  assert.match(r1.code, /C\[LLM 处理\]:::tpl_llm/)
  assert.match(r1.code, /classDef tpl_llm /)
  const r2 = insertTemplateNode(r1.code, 'condition', '是否通过?')
  assert.equal(r2.id, 'D')
  assert.match(r2.code, /D\{是否通过\?\}:::tpl_condition/)
  const g = parseFlowchart(stripTemplateMarks(r2.code))
  assert.deepEqual(g.nodes.map((n) => n.id), ['A', 'B', 'C', 'D'])
  assert.equal(g.nodes[3].isDecision, true)
  assert.equal(g.edges.length, 1)
  // 起止圆角
  assert.match(insertTemplateNode('flowchart TD\n  A --> B', 'end').code, /C\(\[结束\]\):::tpl_end/)
  // 26 个字母用完后继续，且不撞已有 id
  const ids = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}[x]`).join('\n  ')
  const r3 = insertTemplateNode(`flowchart TD\n  ${ids}`, 'tool')
  assert.equal(r3.id, 'N1')
  // 含特殊字符的文字加引号，仍能解析
  const r4 = insertTemplateNode('flowchart TD\n  A --> B', 'tool', '调用 [接口] "x"')
  assert.equal(parseFlowchart(stripTemplateMarks(r4.code)).nodes.find((n) => n.id === r4.id)?.label, '调用 [接口] "x"')
  // 空源码：补 flowchart 头
  assert.match(insertTemplateNode('', 'start').code, /^flowchart TD\n/)
})
