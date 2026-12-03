// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@graphsmith/core'

/**
 * 「connected」事件的契约：流程图里连好一条边时，connect 操作要返回新边的编号
 * （视图据此发出 connected 事件，宿主页面用它弹出「填条件」输入框）。
 * 视图的拖线手势依赖真实 SVG 命中，这里只验证事件载荷的来源——编辑器 dispatch 返回的 created。
 */
describe('连线后返回新边编号', () => {
  it('connect 返回 created: edge:A->B#0，且之后可以用 setEdgeLabel 写入条件', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[甲]\n  B[乙]\n' })
    const res = ed.dispatch({ type: 'connect', source: 'A', target: 'B' })
    expect(res?.created?.[0]).toBe('edge:A->B#0')
    ed.dispatch({ type: 'setEdgeLabel', edgeId: res!.created![0], label: '专注' })
    expect(ed.code).toContain('A -->|专注| B')
  })

  it('同一对节点再连一条，编号序号递增，条件互不覆盖', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[甲]\n  B[乙]\n' })
    const r1 = ed.dispatch({ type: 'connect', source: 'A', target: 'B' })
    const r2 = ed.dispatch({ type: 'connect', source: 'A', target: 'B' })
    expect(r1!.created![0]).toBe('edge:A->B#0')
    expect(r2!.created![0]).toBe('edge:A->B#1')
    ed.dispatch({ type: 'setEdgeLabel', edgeId: r2!.created![0], label: '否' })
    expect(ed.code).toMatch(/A --> B\n[\s\S]*A -->\|否\| B/)
  })

  it('条件里的竖线会被去掉，不会破坏语法', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[甲]\n  B[乙]\n' })
    const r = ed.dispatch({ type: 'connect', source: 'A', target: 'B' })
    ed.dispatch({ type: 'setEdgeLabel', edgeId: r!.created![0], label: 'a|b' })
    expect(ed.code).toContain('A -->|ab| B')
  })
})
