import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse } from '../src'

/**
 * 回归：状态图的标识符正则是 `[\w-]+`，JavaScript 里这只匹配 ASCII。
 * 中文（以及日文、韩文、西里尔文等）状态名整行都解析不出来，画布上没有任何可选中的状态，
 * 编辑操作（重命名、删除、加连线）也都找不到目标。Mermaid 自己支持 Unicode 状态名。
 */
describe('状态图：非 ASCII 的状态名', () => {
  it('中文状态名：状态和转移都能解析出来', () => {
    const g = parse('stateDiagram-v2\n  [*] --> 等待作答\n  等待作答 --> 评估答案: 提交\n  评估答案 --> [*]').state!
    expect(g.states.map((s) => s.id).sort()).toEqual(['评估答案', '等待作答'].sort())
    expect(g.transitions).toHaveLength(3)
    expect(g.transitions[1].source).toBe('等待作答')
    expect(g.transitions[1].target).toBe('评估答案')
    expect(g.transitions[1].label).toBe('提交')
  })

  it('其它文字：日文、韩文、西里尔文、带重音的拉丁文', () => {
    for (const [a, b] of [['待機', '処理'], ['대기', '처리'], ['Ожидание', 'Обработка'], ['état', 'été']]) {
      const g = parse(`stateDiagram-v2\n  ${a} --> ${b}`).state!
      expect(g.states.map((s) => s.id).sort(), `${a}/${b}`).toEqual([a, b].sort())
    }
  })

  it('中英文混用、带连字符：Wait-等待 --> Done', () => {
    const g = parse('stateDiagram-v2\n  Wait-等待 --> Done').state!
    expect(g.states.map((s) => s.id).sort()).toEqual(['Done', 'Wait-等待'])
  })

  it('三种声明写法也支持中文 id：state "显示名" as 编号 / state 编号 / 编号: 描述', () => {
    const g = parse('stateDiagram-v2\n  state "长名字" as 状态甲\n  state 状态乙\n  状态丙: 一段描述\n  状态甲 --> 状态乙\n  状态乙 --> 状态丙').state!
    expect(g.states.map((s) => s.id).sort()).toEqual(['状态乙', '状态丙', '状态甲'].sort())
    expect(g.states.find((s) => s.id === '状态甲')!.label).toBe('长名字')
    expect(g.states.find((s) => s.id === '状态丙')!.label).toBe('一段描述')
  })

  it('编辑：对中文状态做连线、改显示名、删除，都能作用到正确的状态', () => {
    const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n  [*] --> 甲\n  甲 --> 乙' })
    const ids = () => ed.result.state!.states.map((s) => s.id).sort()
    expect(ids()).toEqual(['乙', '甲'])
    // 加一条连线：乙 --> 甲
    ed.dispatch({ type: 'st.connect', source: '乙', target: '甲', label: '回退' })
    expect(ed.result.state!.transitions.some((t) => t.source === '乙' && t.target === '甲' && t.label === '回退')).toBe(true)
    // 改显示名：甲 的描述
    ed.dispatch({ type: 'st.setStateLabel', id: '甲', label: '第一步' })
    expect(ed.result.state!.states.find((s) => s.id === '甲')!.label).toBe('第一步')
    // 删除状态乙：它的状态和连到它的线都没了
    ed.dispatch({ type: 'st.deleteState', id: '乙' })
    expect(ids()).toEqual(['甲'])
    expect(ed.code).not.toContain('乙')
  })

  it('撤销之后源码回到删除前', () => {
    const before = 'stateDiagram-v2\n  [*] --> 甲\n  甲 --> 乙'
    const ed = new MermaidWysiwygEditor({ code: before })
    ed.dispatch({ type: 'st.deleteState', id: '乙' })
    ed.undo()
    expect(ed.code).toBe(before)
  })

  it('以前就支持的 ASCII 写法完全不变', () => {
    const g = parse('stateDiagram-v2\n  [*] --> Still\n  Still --> Moving: go\n  Moving --> [*]').state!
    expect(g.states.map((s) => s.id).sort()).toEqual(['Moving', 'Still'])
    expect(g.transitions.map((t) => `${t.source}>${t.target}`)).toEqual(['[*]>Still', 'Still>Moving', 'Moving>[*]'])
  })

  it('不是标识符的东西仍然不被当成状态：纯标点、空白', () => {
    const g = parse('stateDiagram-v2\n  甲 --> 乙\n  ,,, --> 丙').state!
    expect(g.states.map((s) => s.id)).not.toContain(',,,')
  })
})
