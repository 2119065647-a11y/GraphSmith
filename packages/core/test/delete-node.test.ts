import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const ids = (ed: MermaidWysiwygEditor) => ed.result.flowchart?.nodes.map((n) => n.id) ?? []

/**
 * 回归：节点单独占一行声明、又被连线连着时，删除该节点会抛 `Overlapping text edits`，节点删不掉。
 * 根因：被删除的相邻几行里，有一行是文件最后一行时，deleteLineEdit 改为「吃掉它前面那个换行」，
 * 而前一行自己的删除又要吃掉后面的换行，两个删除范围重叠了 1 个字符。
 */
describe('删除节点：相邻多行同时被删', () => {
  it('节点分行声明 + 一条连线（最小复现）', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  n1[N1]\n  n2[N2]\n  n1 --> n2' })
    expect(() => ed.dispatch({ type: 'deleteNode', id: 'n2' })).not.toThrow()
    expect(ids(ed)).toEqual(['n1'])
    // n2 自己的声明行，和 `n1 --> n2` 这条整行连线（它连着被删的节点），都应当去掉
    expect(ed.code).toBe('flowchart TD\n  n1[N1]\n')
  })

  it('链式分行：删中间节点，上下两条连线和自己的声明行一起去掉', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[甲]\n  B[乙]\n  C[丙]\n  A --> B\n  B --> C' })
    expect(() => ed.dispatch({ type: 'deleteNode', id: 'B' })).not.toThrow()
    expect(ids(ed)).toEqual(['A', 'C'])
    expect(ed.code).not.toContain('B')
  })

  it('文件末尾有换行时同样正确', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  n1[N1]\n  n2[N2]\n  n1 --> n2\n' })
    expect(() => ed.dispatch({ type: 'deleteNode', id: 'n2' })).not.toThrow()
    expect(ids(ed)).toEqual(['n1'])
  })

  it('删完之后可以撤销，源码恢复成删除前', () => {
    const before = 'flowchart TD\n  n1[N1]\n  n2[N2]\n  n1 --> n2'
    const ed = new MermaidWysiwygEditor({ code: before })
    ed.dispatch({ type: 'deleteNode', id: 'n2' })
    ed.undo()
    expect(ed.code).toBe(before)
    expect(ids(ed)).toEqual(['n1', 'n2'])
  })

  it('用户常见的图：判断节点分行 + 两条分支，逐个删除都能成功', () => {
    for (const target of ['A', 'B', 'C']) {
      const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A{情绪识别}\n  B[学生作答]\n  C[人工介入]\n  A -->|专注| B\n  A -->|困惑| C' })
      expect(() => ed.dispatch({ type: 'deleteNode', id: target })).not.toThrow()
      expect(ids(ed)).not.toContain(target)
    }
  })

  it('和以前一样的情况不受影响：内联声明、没有连线的节点', () => {
    const a = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[N1] --> B[N2]' })
    a.dispatch({ type: 'deleteNode', id: 'B' })
    expect(ids(a)).toEqual(['A'])
    const b = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[N1]\n  B[N2]' })
    b.dispatch({ type: 'deleteNode', id: 'B' })
    expect(ids(b)).toEqual(['A'])
  })

  it('不会误删别的内容：被删节点之外的连线、节点样式都还在', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[甲]\n  B[乙]\n  C[丙]\n  A --> B\n  A --> C\n  B --> C' })
    ed.dispatch({ type: 'deleteNode', id: 'B' })
    expect(ids(ed)).toEqual(['A', 'C'])
    const edges = ed.result.flowchart!.edges.map((e) => `${e.source}>${e.target}`)
    expect(edges).toEqual(['A>C'])
  })
})
