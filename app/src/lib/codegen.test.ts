import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateLangGraph, generateJson, toIdentifier } from './codegen.ts'

const FLOW = `flowchart TD
  A[出题] --> B{情绪识别?}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工介入]
  C --> E([评估答案])
  D --> E`

test('标识符：中文保留、特殊字符转下划线、重名加序号、关键字加后缀', () => {
  const used = new Set<string>()
  assert.equal(toIdentifier('学生作答', 'x', used), '学生作答')
  assert.equal(toIdentifier('学生作答', 'x', used), '学生作答_2')
  assert.equal(toIdentifier('情绪识别?', 'x', used), '情绪识别')
  assert.equal(toIdentifier('class', 'x', used), 'class_')
  assert.equal(toIdentifier('123 go', 'x', used), 'n_123_go')
  assert.equal(toIdentifier('???', 'fallback', used), 'fallback')
})

test('LangGraph：节点、入口、条件分支、结束', () => {
  const py = generateLangGraph(FLOW)
  assert.match(py, /def 出题\(state: State\) -> dict:/)
  assert.match(py, /graph\.add_node\("出题", 出题\)/)
  assert.match(py, /graph\.set_entry_point\("出题"\)/)
  assert.match(py, /graph\.add_edge\("出题", "情绪识别\?"\)/)
  assert.match(py, /graph\.add_conditional_edges\("情绪识别\?", route_after_情绪识别, \{"专注": "学生作答", "困惑": "人工介入"\}\)/)
  assert.match(py, /graph\.add_edge\("评估答案", END\)/)
  assert.match(py, /return graph\.compile\(\)/)
})

test('LangGraph：生成的 Python 不含明显语法残缺（括号与引号配平）', () => {
  const py = generateLangGraph(FLOW)
  const count = (c: string) => py.split(c).length - 1
  assert.equal(count('('), count(')'))
  assert.equal(count('{'), count('}'))
  assert.equal(count('"') % 2, 0)
})

test('LangGraph：空图给出提示而不是报错', () => {
  assert.match(generateLangGraph('flowchart TD'), /还没有节点/)
})

test('JSON：结构完整', () => {
  const j = JSON.parse(generateJson(FLOW))
  assert.equal(j.direction, 'TD')
  assert.equal(j.nodes.length, 5)
  assert.equal(j.edges.length, 5)
  assert.deepEqual(j.edges[1], { from: 'B', to: 'C', label: '专注' })
  assert.equal(j.nodes[1].decision, true)
})

test('LangGraph：显示名重复的节点，节点名自动加序号避免冲突', () => {
  const py = generateLangGraph('flowchart TD\n  A[检查] --> B[检查]\n  B --> C[完成]')
  assert.match(py, /graph\.add_node\("检查", 检查\)/)
  assert.match(py, /graph\.add_node\("检查_2", 检查_2\)/)
  assert.match(py, /graph\.add_edge\("检查", "检查_2"\)/)
  assert.match(py, /graph\.add_edge\("检查_2", "完成"\)/)
})
