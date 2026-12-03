// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@graphsmith/core'
import { MermaidCanvasView, setLocale, type MermaidLike } from '../src'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = { escape: (s: string) => s }
}

const CODE = 'flowchart TD\n  A[判断] --> B[甲]\n  A --> C[乙]\n'

/** 最小假 mermaid：每个节点一个 g.node，每条边一个 path，足够让视图把实体对应上 */
function fakeMermaid(): MermaidLike {
  return {
    initialize() {},
    async render(_id: string, code: string) {
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      const edges = [...code.matchAll(/^\s*(\w+)(?:\[[^\]]*\])?\s*-->\s*(?:\|[^|]*\|\s*)?(\w+)/gm)]
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg"><g class="nodes">',
        ...nodes.map(([, id, label], i) =>
          `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div></foreignObject></g></g>`),
        '</g><g class="edgePaths">',
        ...edges.map(([, s, t], i) => `<path class="flowchart-link" id="L_${s}_${t}_${i}" d="M0 0L10 10"/>`),
        '</g><g class="edgeLabels">',
        ...edges.map(() => '<g class="edgeLabel"><g class="label"></g></g>'),
        '</g></svg>',
      ].join('')
      return { svg }
    },
    async parse() {
      return {}
    },
  } as MermaidLike
}

const flush = () => new Promise((r) => setTimeout(r, 60))

async function mount(presets?: string[], code: string = CODE) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const editor = new MermaidWysiwygEditor({ code })
  const view = new MermaidCanvasView({ editor, container: host, mermaid: fakeMermaid(), edgeLabelPresets: presets })
  await flush()
  return { host, editor, view }
}

const cellLabels = (_host: HTMLElement) => [...document.querySelectorAll('.mw-popover-cell')].map((c) => c.getAttribute('title') ?? '')
const actionTitles = (host: HTMLElement) => [...document.querySelectorAll('.mw-popover button')].map((b) => b.getAttribute('title'))

afterEach(() => {
  document.body.innerHTML = ''
  setLocale('en')
})

describe('边上的「条件」预设', () => {
  it('没有配置预设时，边的小工具条里没有「条件」按钮（行为和以前完全一致）', async () => {
    const { host, editor } = await mount()
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    expect(actionTitles(host)).not.toContain('Condition')
  })

  it('配置了预设：边的小工具条里出现「条件」按钮；节点的工具条里没有', async () => {
    const { host, editor } = await mount(['是', '否'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    expect(actionTitles(host)).toContain('Condition')
    editor.setSelection(['node:A'], 'api')
    await flush()
    expect(actionTitles(host)).not.toContain('Condition')
  })

  it('点开面板，列出所有预设；点其中一个，这条线的文字被设成它', async () => {
    const { host, editor } = await mount(['是', '否'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    const cells = [...document.querySelectorAll('.mw-popover-cell')]
    expect(cellLabels(host)).toEqual(expect.arrayContaining(['是', '否']))
    ;(document.querySelector('.mw-popover-cell[title="否"]') as HTMLElement).click()
    await flush()
    expect(editor.code).toContain('A[判断] -->|否| B[甲]')
    expect(editor.code).toContain('A --> C[乙]') // 另一条线没被动
  })

  it('当前线的文字等于某个预设时，那个预设显示为选中', async () => {
    const { editor } = await mount(['是', '否'], 'flowchart TD\n  A[判断] -->|是| B[甲]\n')
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    const on = [...document.querySelectorAll('.mw-popover-cell')].filter((c) => c.classList.contains('selected'))
    expect(on.map((c) => c.getAttribute('title'))).toEqual(['是'])
  })

  it('每个预设只显示一遍文字：格子里不再同时有大字和同内容的小标签', async () => {
    const { editor } = await mount(['是', '否'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    for (const w of ['是', '否']) {
      const cell = document.querySelector('.mw-popover-cell[title="' + w + '"]') as HTMLElement
      expect(cell.textContent).toBe(w) // 恰好一遍，不是「是是」
      expect(cell.querySelector('.mw-cell-label')).toBeNull()
    }
  })

  it('「清除条件」单独占一整行，文字写在格子里，不再另挂一个会溢出面板的小标签', async () => {
    const { editor } = await mount(['是', '否'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    const clear = document.querySelector('.mw-popover-cell[title="Clear condition"]') as HTMLElement
    expect(clear.querySelector('.mw-cell-label')).toBeNull()
    expect(clear.textContent).toContain('Clear condition')
    const yes = document.querySelector('.mw-popover-cell[title="是"]') as HTMLElement
    expect(clear.parentElement).not.toBe(yes.parentElement) // 不和「是/否」挤在同一个三列网格里
    expect(clear.parentElement!.children.length).toBe(1)
  })

  it('面板里有「清除条件」，点它把线上的文字去掉', async () => {
    const { editor } = await mount(['是', '否'], 'flowchart TD\n  A[判断] -->|是| B[甲]\n')
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    ;(document.querySelector('.mw-popover-cell[title="Clear condition"]') as HTMLElement).click()
    await flush()
    expect(editor.code).toContain('A[判断] --> B[甲]')
    expect(editor.code).not.toContain('|是|')
  })

  it('预设里的竖线、空白项、重复项会被清理，不会写坏语法', async () => {
    const { host, editor } = await mount(['  ', 'a|b', '是', '是', ''])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    const texts = cellLabels(host).filter((x) => x !== 'Clear condition' && x !== '清除条件')
    expect(texts).toEqual(['ab', '是'])
  })

  it('中文界面下，按钮提示和「清除条件」都是中文', async () => {
    setLocale('zh')
    const { host, editor } = await mount(['是'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    expect(actionTitles(host)).toContain('条件')
    ;(document.querySelector('.mw-popover button[title="条件"]') as HTMLElement).click()
    await flush()
    expect(document.querySelector('.mw-popover-cell[title="清除条件"]')).not.toBeNull()
  })

  it('运行中可以更换预设：setEdgeLabelPresets 之后再选中边，面板是新的', async () => {
    const { host, editor, view } = await mount(['是'])
    view.setEdgeLabelPresets(['通过', '失败'])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Condition"]') as HTMLElement).click()
    await flush()
    const texts = cellLabels(host)
    expect(texts).toEqual(expect.arrayContaining(['通过', '失败']))
    expect(texts).not.toContain('是')
  })
})
