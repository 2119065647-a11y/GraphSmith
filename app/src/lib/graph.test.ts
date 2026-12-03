import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFlowchart } from './graph.ts'

const ids = (g: ReturnType<typeof parseFlowchart>) => g.nodes.map((n) => n.id)
const pairs = (g: ReturnType<typeof parseFlowchart>) => g.edges.map((e) => `${e.from}->${e.to}${e.label ? `:${e.label}` : ''}`)

test('基本链路与方向', () => {
  const g = parseFlowchart('flowchart LR\n  A[开始] --> B[结束]')
  assert.equal(g.direction, 'LR')
  assert.deepEqual(ids(g), ['A', 'B'])
  assert.deepEqual(pairs(g), ['A->B'])
  assert.equal(g.nodes[0].label, '开始')
})

test('中文节点与中文连线标签', () => {
  const g = parseFlowchart(`flowchart TD
  A[出题] --> B{情绪识别?}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工介入]
  C --> E([评估答案])
  D --> E`)
  assert.deepEqual(ids(g), ['A', 'B', 'C', 'D', 'E'])
  assert.deepEqual(pairs(g), ['A->B', 'B->C:专注', 'B->D:困惑', 'C->E', 'D->E'])
  assert.equal(g.nodes.find((n) => n.id === 'B')?.isDecision, true)
  assert.equal(g.nodes.find((n) => n.id === 'E')?.label, '评估答案')
})

test('同一个节点后面补充标签会覆盖，不产生重复节点', () => {
  const g = parseFlowchart('flowchart TD\n  A --> B\n  A[先出题]\n  B[再作答]')
  assert.equal(g.nodes.length, 2)
  assert.equal(g.nodes[0].label, '先出题')
  assert.equal(g.nodes[1].label, '再作答')
})

test('一行里的链式写法与 & 并列', () => {
  const g = parseFlowchart('flowchart TD\n  A --> B & C --> D')
  assert.deepEqual(pairs(g), ['A->B', 'A->C', 'B->D', 'C->D'])
})

test('虚线、粗线、-- 文字 --> 写法', () => {
  const g = parseFlowchart('flowchart TD\n  A -.-> B\n  B ==> C\n  C -- 通过 --> D\n  D --- E')
  assert.deepEqual(pairs(g), ['A->B', 'B->C', 'C->D:通过', 'D->E'])
})

test('数据库圆柱、六边形、双括号等形状', () => {
  const g = parseFlowchart('flowchart LR\n  S[服务] --> DB[(数据库)]\n  S --> H{{发货}}\n  S --> C((圆))')
  assert.equal(g.nodes.find((n) => n.id === 'DB')?.label, '数据库')
  assert.equal(g.nodes.find((n) => n.id === 'H')?.label, '发货')
  assert.equal(g.nodes.find((n) => n.id === 'C')?.label, '圆')
})

test('带引号的标签允许含括号和特殊字符', () => {
  const g = parseFlowchart('flowchart TD\n  A["检查(含权限)"] --> B["通过?"]')
  assert.equal(g.nodes[0].label, '检查(含权限)')
  assert.equal(g.nodes[1].label, '通过?')
})

test('注释、subgraph、classDef、style 等行被忽略，不影响节点', () => {
  const g = parseFlowchart(`flowchart TD
  %% 这是注释
  subgraph one [分组]
    A[甲] --> B[乙]
  end
  classDef store fill:#334155
  class B store
  style A fill:#fff`)
  assert.deepEqual(ids(g), ['A', 'B'])
  assert.deepEqual(pairs(g), ['A->B'])
})

test('英文示例（订单流程）完整解析', () => {
  const g = parseFlowchart(`flowchart TD
  A[Customer order] --> B{In stock?}
  B -->|yes| C[Reserve items]
  B -->|no| D[Backorder]
  C --> E([Charge payment])
  D --> E
  E --> F{{Ship}}`)
  assert.equal(g.nodes.length, 6)
  assert.equal(g.edges.length, 6)
  assert.deepEqual(pairs(g).slice(0, 3), ['A->B', 'B->C:yes', 'B->D:no'])
})

test('windows 换行与空输入', () => {
  assert.deepEqual(pairs(parseFlowchart('flowchart TD\r\n  A --> B\r\n')), ['A->B'])
  const empty = parseFlowchart('')
  assert.equal(empty.nodes.length, 0)
  assert.equal(empty.edges.length, 0)
})

test('节点后面带 :::样式类时，不影响后面的连线（模板节点）', () => {
  const a = parseFlowchart('flowchart TD\n  A[问模型]:::tpl_llm --> B[结束]:::tpl_end')
  assert.deepEqual(ids(a), ['A', 'B'])
  assert.deepEqual(pairs(a), ['A->B'])
  assert.equal(a.nodes[0].label, '问模型')
  const b = parseFlowchart('flowchart TD\n  A:::x --> B')
  assert.deepEqual(ids(b), ['A', 'B'])
  assert.deepEqual(pairs(b), ['A->B'])
  const c = parseFlowchart('flowchart TD\n  A{判断}:::tpl_condition -->|是| B[甲]:::k')
  assert.deepEqual(pairs(c), ['A->B:是'])
  assert.equal(c.nodes[0].isDecision, true)
})
