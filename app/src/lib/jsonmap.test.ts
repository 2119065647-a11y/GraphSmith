import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateJsonWithMap } from './jsonmap.ts'
import { generateJson } from './codegen.ts'

const SRC = `flowchart TD
  A([出题]) --> B{情绪识别}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工介入]
  C --> E[评估答案]
  D --> E`

const slice = (text: string, r: { from: number; to: number }) => text.split('\n').slice(r.from - 1, r.to).join('\n')

test('文本与 generateJson 逐字一致（所以高亮的行号对得上真实显示的内容）', () => {
  assert.equal(generateJsonWithMap(SRC).text, generateJson(SRC))
})

test('文本是合法 JSON，且节点、连线数量正确', () => {
  const j = JSON.parse(generateJsonWithMap(SRC).text)
  assert.equal(j.nodes.length, 5)
  assert.equal(j.edges.length, 5)
})

test('节点高亮：自己的条目 + 所有相连的连线', () => {
  const g = generateJsonWithMap(SRC)
  const d = g.nodeRanges['D']
  const texts = d.map((r) => slice(g.text, r))
  assert.ok(texts[0].includes('"id": "D"') && texts[0].includes('人工介入'))
  assert.equal(d.length, 3) // 自己 + B->D + D->E
  assert.ok(texts.some((t) => t.includes('"from": "B"') && t.includes('"to": "D"')))
  assert.ok(texts.some((t) => t.includes('"from": "D"') && t.includes('"to": "E"')))
  // 每个区间取出来都是完整的一个对象
  for (const r of d) assert.match(slice(g.text, r), /^ {4}\{[\s\S]*\},?$/)
})

test('连线高亮：键与画布的 edge:A->B#0 对应', () => {
  const g = generateJsonWithMap(SRC)
  assert.deepEqual(Object.keys(g.edgeRanges), ['A->B#0', 'B->C#0', 'B->D#0', 'C->E#0', 'D->E#0'])
  assert.ok(slice(g.text, g.edgeRanges['B->D#0'][0]).includes('困惑'))
})

test('同一对节点的多条连线按序号区分', () => {
  const g = generateJsonWithMap('flowchart TD\n  A -->|甲| B\n  A -->|乙| B')
  assert.deepEqual(Object.keys(g.edgeRanges), ['A->B#0', 'A->B#1'])
  assert.ok(slice(g.text, g.edgeRanges['A->B#1'][0]).includes('乙'))
})

test('空图也不会出错', () => {
  const g = generateJsonWithMap('flowchart TD')
  assert.deepEqual(JSON.parse(g.text).nodes, [])
  assert.deepEqual(g.nodeRanges, {})
})
