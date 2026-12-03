import { useEffect, useRef } from 'react'
import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers, type DecorationSet } from '@codemirror/view'
import type { LineRange } from '../lib/types'

/**
 * 只读代码面板：支持按“行区间”高亮，并自动滚动到第一处高亮。
 * 用于 LangGraph / JSON / SQL 等生成出来的代码。
 */
const setRanges = StateEffect.define<LineRange[]>()
const lineMark = Decoration.line({ class: 'hl-line' })

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setRanges)) continue
      const doc = tr.state.doc
      const marks = []
      const seen = new Set<number>()
      for (const r of e.value) {
        for (let n = Math.max(1, r.from); n <= Math.min(doc.lines, r.to); n++) {
          if (seen.has(n)) continue
          seen.add(n)
          marks.push(lineMark.range(doc.line(n).from))
        }
      }
      marks.sort((a, b) => a.from - b.from)
      deco = Decoration.set(marks)
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--fg)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { font: '13px/1.6 var(--mono)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--dimmer)', borderRight: '1px solid var(--border)' },
  '.cm-content': { caretColor: 'var(--blue)' },
  '.hl-line': { backgroundColor: 'color-mix(in srgb, var(--blue) 24%, transparent)', boxShadow: 'inset 3px 0 0 var(--blue)' },
})

export function CodeView({ text, ranges }: { text: string; ranges: LineRange[] }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)

  useEffect(() => {
    if (!host.current) return
    const extensions: Extension[] = [lineNumbers(), EditorState.readOnly.of(true), EditorView.editable.of(false), field, theme]
    const v = new EditorView({ state: EditorState.create({ doc: text, extensions }), parent: host.current })
    view.current = v
    return () => {
      v.destroy()
      view.current = null
    }
    // 视图只创建一次，文字与高亮由下面两个 effect 更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const v = view.current
    if (!v) return
    if (v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } })
  }, [text])

  const key = JSON.stringify(ranges)
  useEffect(() => {
    const v = view.current
    if (!v) return
    v.dispatch({ effects: setRanges.of(ranges) })
    const first = ranges.length ? Math.min(...ranges.map((r) => r.from)) : 0
    if (first >= 1 && first <= v.state.doc.lines) {
      v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(first).from, { y: 'center' }) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, text])

  return <div className="codepane" ref={host} />
}
