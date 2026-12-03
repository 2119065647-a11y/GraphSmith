// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@graphsmith/core'
import { MermaidCanvasView, setLocale, type MermaidLike } from '../src'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = { escape: (s: string) => s }
}

const CODE = 'flowchart TD\n  A[判断] --> B[甲]\n'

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
const titles = () => [...document.querySelectorAll('.mw-popover button')].map((b) => b.getAttribute('title'))

async function mount(nodeActions?: Array<{ title: string; glyph?: string; onClick: (id: string) => void }>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const view = new MermaidCanvasView({ editor, container: host, mermaid: fakeMermaid(), nodeActions })
  await flush()
  return { host, editor, view }
}

afterEach(() => {
  document.body.innerHTML = ''
  setLocale('en')
})

describe('节点小工具条的宿主自定义按钮', () => {
  it('不配置时，节点工具条和以前完全一样：没有多余按钮', async () => {
    const { editor } = await mount()
    editor.setSelection(['node:A'], 'api')
    await flush()
    expect(titles()).toEqual(['Node shape', 'Colors', 'Duplicate', 'Edit text', 'Delete'])
  })

  it('配置后：节点工具条里多出这个按钮，并且排在「编辑文字」前面', async () => {
    const { editor } = await mount([{ title: 'Make child', onClick: () => {} }])
    editor.setSelection(['node:A'], 'api')
    await flush()
    const t = titles()
    expect(t).toContain('Make child')
    expect(t.indexOf('Make child')).toBeLessThan(t.indexOf('Edit text'))
  })

  it('点按钮：回调拿到的是被选中节点的编号（不带 node: 前缀）', async () => {
    const fn = vi.fn()
    const { editor } = await mount([{ title: 'Make child', onClick: fn }])
    editor.setSelection(['node:B'], 'api')
    await flush()
    ;(document.querySelector('.mw-popover button[title="Make child"]') as HTMLElement).click()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('B')
  })

  it('连线（边）被选中时，不出现节点的自定义按钮', async () => {
    const { editor } = await mount([{ title: 'Make child', onClick: () => {} }])
    editor.setSelection(['edge:A->B#0'], 'api')
    await flush()
    expect(titles()).not.toContain('Make child')
  })

  it('运行中可以更换：setNodeActions 之后再选中节点，按钮是新的', async () => {
    const { editor, view } = await mount([{ title: 'Old', onClick: () => {} }])
    view.setNodeActions([{ title: 'New', onClick: () => {} }])
    editor.setSelection(['node:A'], 'api')
    await flush()
    expect(titles()).toContain('New')
    expect(titles()).not.toContain('Old')
  })

  it('宿主回调抛错不能把画布弄崩：下次点击仍然工作', async () => {
    let n = 0
    const { editor } = await mount([{ title: 'Boom', onClick: () => { n++; if (n === 1) throw new Error('宿主出错') } }])
    editor.setSelection(['node:A'], 'api')
    await flush()
    const click = () => (document.querySelector('.mw-popover button[title="Boom"]') as HTMLElement).click()
    expect(click).not.toThrow()
    editor.setSelection(['node:B'], 'api')
    await flush()
    expect(click).not.toThrow()
    expect(n).toBe(2)
  })

  it('只显示当前能用的按钮：enabled 返回 false 的不出现', async () => {
    const { editor } = await mount([
      { title: 'Hidden', onClick: () => {}, enabled: (id: string) => id !== 'A' },
      { title: 'Always', onClick: () => {} },
    ] as never)
    editor.setSelection(['node:A'], 'api')
    await flush()
    expect(titles()).not.toContain('Hidden')
    expect(titles()).toContain('Always')
    editor.setSelection(['node:B'], 'api')
    await flush()
    expect(titles()).toContain('Hidden')
  })

  it('图标：没有给 glyph 时用默认的文字符号，给了就用给的', async () => {
    const { editor } = await mount([
      { title: 'A1', onClick: () => {} },
      { title: 'A2', glyph: '⤵', onClick: () => {} },
    ])
    editor.setSelection(['node:A'], 'api')
    await flush()
    const g = (t: string) => (document.querySelector(`.mw-popover button[title="${t}"]`) as HTMLElement).textContent
    expect(g('A1')).toBeTruthy()
    expect(g('A2')).toContain('⤵')
  })
})
