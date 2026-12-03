// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MermaidWysiwygEditor } from '@graphsmith/core'
import { MermaidCanvasView, setLocale, getLocale, type MermaidLike } from '../src'
import { ZH, tr } from '../src/i18n'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s, // 测试里的实体 id 只含字母和冒号，原样即可
  }
}

const CODE = 'flowchart TD\n  A[Start] --> B[End]\n'

function makeFakeMermaid(): MermaidLike {
  return {
    initialize() {},
    async render(_id: string, code: string) {
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg"><g class="nodes">',
        ...nodes.map(
          ([, id, label], i) =>
            `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24">` +
            `<div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div>` +
            `</foreignObject></g></g>`,
        ),
        '</g><g class="edgePaths"></g><g class="edgeLabels"></g></svg>',
      ].join('')
      return { svg }
    },
    async parse() {
      return {}
    },
  } as MermaidLike
}

async function flush() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('界面文字中英文切换', () => {
  let editor: MermaidWysiwygEditor
  let container: HTMLElement
  let view: MermaidCanvasView

  beforeEach(async () => {
    setLocale('en')
    editor = new MermaidWysiwygEditor({ code: CODE })
    container = document.createElement('div')
    document.body.appendChild(container)
    view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid(), debounceMs: 0, panZoom: true })
    await flush()
  })

  afterEach(() => {
    view.destroy()
    container.remove()
    setLocale('en')
  })

  const popoverTitles = () =>
    [...container.querySelectorAll<HTMLElement>('.mw-popover-btn')].map((b) => b.title)
  const zoomTitles = () => [...container.querySelectorAll<HTMLElement>('button[title]')].map((b) => b.title)

  async function selectNode() {
    editor.setSelection(['node:A'], 'api')
    await flush()
  }

  it('(a) 不设语言时默认英文，节点工具条提示保持原文', async () => {
    expect(getLocale()).toBe('en')
    await selectNode()
    expect(popoverTitles()).toEqual(['Node shape', 'Colors', 'Duplicate', 'Edit text', 'Delete'])
    expect(zoomTitles()).toEqual(expect.arrayContaining(['Zoom out', 'Zoom in', 'Fit diagram']))
  })

  it('(b) setLocale("zh") 后工具条与缩放控件变成中文', async () => {
    setLocale('zh')
    expect(getLocale()).toBe('zh')
    await selectNode()
    expect(popoverTitles()).toEqual(['节点形状', '颜色', '复制', '编辑文字', '删除'])
  })

  it('(b2) 缩放控件在视图创建时取当前语言', async () => {
    view.destroy()
    container.replaceChildren()
    setLocale('zh')
    view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid(), debounceMs: 0, panZoom: true })
    await flush()
    expect(zoomTitles()).toEqual(expect.arrayContaining(['缩小', '放大', '适应画布']))
  })

  it('(d) 切回 en 恢复英文；已显示的工具条不自动刷新，重新选中后才更新', async () => {
    setLocale('zh')
    await selectNode()
    setLocale('en')
    expect(popoverTitles()).toContain('删除') // 已显示的不刷新
    editor.clearSelection('api')
    await selectNode()
    expect(popoverTitles()).toContain('Delete')
    expect(popoverTitles()).not.toContain('删除')
  })

  it('tr：未登记的 key 回退为原文，占位符英中文都能替换', () => {
    expect(tr('not in table')).toBe('not in table')
    expect(tr('Wrap in {kind}', { kind: 'loop' })).toBe('Wrap in loop')
    setLocale('zh')
    expect(tr('not in table')).toBe('not in table')
    expect(tr('Wrap in {kind}', { kind: 'loop' })).toBe('包裹为 loop')
  })
})

describe('(c) 词表完整性', () => {
  const src = readFileSync(resolve(__dirname, '../src/view.ts'), 'utf-8')
    const keys = [...src.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"))

  it('view.ts 里 tr(...) 的字面量至少提取到一批', () => {
    expect(keys.length).toBeGreaterThan(80)
  })

  it('每个 tr("原文") 在中文词表里都有且不等于原文', () => {
    const missing = [...new Set(keys)].filter((k) => !(k in ZH))
    expect(missing).toEqual([])
    const untranslated = [...new Set(keys)].filter((k) => ZH[k] === k)
    expect(untranslated).toEqual([])
  })

  it('词表里没有多余的键（view.ts 不再使用的条目，MESSAGE_OPS 标签除外）', () => {
    const used = new Set(keys)
    const core = readFileSync(resolve(__dirname, '../../core/src/sequence/parse.ts'), 'utf-8')
    const coreLabels = [...core.matchAll(/label: '([^']+)'/g)].map((m) => m[1])
    const extra = Object.keys(ZH).filter((k) => !used.has(k) && !coreLabels.includes(k))
    expect(extra).toEqual([])
  })

  it('MESSAGE_OPS 的每个 label 在词表里都有中文', () => {
    const core = readFileSync(resolve(__dirname, '../../core/src/sequence/parse.ts'), 'utf-8')
    const labels = [...core.matchAll(/label: '([^']+)'/g)].map((m) => m[1])
    expect(labels.length).toBe(8)
    expect(labels.filter((l) => !(l in ZH))).toEqual([])
  })
})
