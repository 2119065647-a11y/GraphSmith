import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { tr } from '../lib/msgs'
import { MAX_FILE_BYTES, clipForModel, readDocument, splitSections, type Section } from '../lib/docs'
import { parseJsonGraph, parseLangGraph } from '../lib/parseLangGraph'

export type ImportResult =
  | { kind: 'doc'; text: string; name: string }
  | { kind: 'diagram'; code: string; origin: 'rules' | 'json' | 'mermaid'; warnings: string[] }

interface Props {
  maxChars: number
  onClose: () => void
  onResult: (r: ImportResult) => void
}

type Tab = 'doc' | 'code' | 'mmd'

/** 一个「导入」入口，三种来源：文档、代码、Mermaid。所有解析都在浏览器本机完成。 */
export function ImportDialog({ maxChars, onClose, onResult }: Props) {
  const { t, lang } = useI18n()
  const [tab, setTab] = useState<Tab>('doc')
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [pending, setPending] = useState<{ name: string; text: string; sections: Section[] } | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)

  const handleFile = async (file: File) => {
    setErr(null)
    setWarnings([])
    if (file.size > MAX_FILE_BYTES) {
      setErr(tr(`文件太大（${(file.size / 1024 / 1024).toFixed(1)} MB），最多支持 ${MAX_FILE_BYTES / 1024 / 1024} MB`, lang))
      return
    }
    setBusy(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const r = await readDocument({ name: file.name, bytes })
      if (!r.ok) {
        setErr(tr(r.error, lang))
        return
      }
      const isMd = /\.(md|markdown)$/i.test(file.name)
      if (r.text.length > maxChars) {
        const sections = splitSections(r.text, isMd ? 'md' : 'txt')
        setPending({ name: file.name, text: r.text, sections })
        setPicked(new Set(sections.map((_, i) => i)))
        setWarnings(r.warnings.map((w) => tr(w, lang)))
        return
      }
      onResult({ kind: 'doc', text: r.text, name: file.name })
      setWarnings(r.warnings.map((w) => tr(w, lang)))
      onClose()
    } catch (e) {
      setErr(tr(`读取失败：${(e as Error).message}`, lang))
    } finally {
      setBusy(false)
    }
  }

  const useSelected = () => {
    if (!pending) return
    const joined = pending.sections.filter((_, i) => picked.has(i)).map((s) => (s.title ? `${s.title}\n${s.text}` : s.text)).join('\n\n')
    const clipped = clipForModel(joined, maxChars)
    if (!clipped.text.trim()) {
      setErr(tr('请至少勾选一个有内容的章节', lang))
      return
    }
    onResult({ kind: 'doc', text: clipped.text, name: pending.name })
    onClose()
  }

  const parseCode = () => {
    setErr(null)
    const src = text.trim()
    if (!src) return
    // JSON 以 { 开头；其余当作 LangGraph(Python)
    const r = src.startsWith('{') ? parseJsonGraph(src) : parseLangGraph(src)
    if (!r.ok) {
      setErr(tr(r.error, lang))
      return
    }
    onResult({ kind: 'diagram', code: r.code, origin: r.origin, warnings: r.warnings })
    onClose()
  }

  const parseMmd = () => {
    setErr(null)
    const src = text.trim()
    if (!/^\s*(flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/im.test(src)) {
      setErr(t.importMmdOnly)
      return
    }
    onResult({ kind: 'diagram', code: src, origin: 'mermaid', warnings: [] })
    onClose()
  }

  const selectedChars = pending ? pending.sections.filter((_, i) => picked.has(i)).reduce((n, s) => n + s.chars, 0) : 0

  return (
    <div className="backdrop" data-mw-keep onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-modal="true" aria-label={t.importTitle}>
        <h2>{t.importTitle}</h2>
        <div className="seg" role="tablist">
          {(['doc', 'code', 'mmd'] as Tab[]).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setErr(null); setPending(null) }}>
              {k === 'doc' ? t.importDoc : k === 'code' ? t.importCodeKind : t.importMmd}
            </button>
          ))}
        </div>

        {tab === 'doc' && !pending && (
          <div
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files?.[0]
              if (f) void handleFile(f)
            }}
            onClick={() => fileRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
          >
            <div>{busy ? '…' : t.importDrop}</div>
            <div className="hint">{t.importFormats}</div>
            <input ref={fileRef} type="file" hidden accept=".md,.markdown,.txt,.pdf,.docx" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = '' }} />
          </div>
        )}

        {tab === 'doc' && pending && (
          <div className="sections">
            <p className="hint">{t.importLong(pending.text.length, maxChars)}</p>
            <div className="row">
              <button className="ghost" onClick={() => setPicked(new Set(pending.sections.map((_, i) => i)))}>{t.importSelectAll}</button>
              <span className="grow" />
              <span className="hint">{selectedChars} / {maxChars}</span>
            </div>
            <ul className="sec-list">
              {pending.sections.map((s, i) => (
                <li key={i}>
                  <label>
                    <input
                      type="checkbox"
                      checked={picked.has(i)}
                      onChange={() => setPicked((cur) => { const n = new Set(cur); n.has(i) ? n.delete(i) : n.add(i); return n })}
                    />
                    <span className="nm">{s.title || `#${i + 1}`}</span>
                    <span className="hint">{s.chars}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="row">
              <span className="grow" />
              <button onClick={() => setPending(null)}>{t.close}</button>
              <button className="accent" onClick={useSelected}>{t.importUseSelected}</button>
            </div>
          </div>
        )}

        {tab !== 'doc' && (
          <>
            <p className="hint">{tab === 'code' ? t.importCodeHint : t.importHint}</p>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={tab === 'code' ? t.importCodePlaceholder : t.importMmdPlaceholder}
              spellCheck={false}
              autoFocus
            />
            <div className="row">
              <span className="grow" />
              <button onClick={onClose}>{t.close}</button>
              <button className="accent" disabled={!text.trim()} onClick={tab === 'code' ? parseCode : parseMmd}>{t.importDo}</button>
            </div>
          </>
        )}

        {err && <div className="toast err" role="alert">{err}</div>}
        {warnings.length > 0 && (
          <div className="toast">
            <strong>{t.importWarnings}</strong>
            <ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </div>
        )}
        {tab === 'doc' && !pending && (
          <div className="row">
            <span className="grow" />
            <button onClick={onClose}>{t.close}</button>
          </div>
        )}
      </div>
    </div>
  )
}
