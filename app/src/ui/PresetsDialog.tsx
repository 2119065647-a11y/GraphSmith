import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { defaultPresets } from '../lib/presets'
import { MAX_PRESETS, addPreset, movePreset, parsePresetInput, removePreset } from '../lib/presets'

interface Props {
  list: string[]
  onChange: (next: string[]) => void
  onClose: () => void
}

/** 设置连线上的常用条件（如「是」「否」）：增、删、调顺序，一次可以粘贴多个词 */
export function PresetsDialog({ list, onChange, onClose }: Props) {
  const { t, lang } = useI18n()
  const [draft, setDraft] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const add = () => {
    const words = parsePresetInput(draft)
    if (words.length === 0) {
      setErr(t.presetEmpty)
      return
    }
    let cur = list
    const problems: string[] = []
    for (const w of words) {
      const r = addPreset(cur, w)
      if (r.ok) cur = r.list
      else problems.push(r.reason)
    }
    if (cur !== list) onChange(cur)
    setDraft('')
    setErr(problems.length ? problems.slice(0, 2).join('；') : null)
  }

  return (
    <div className="backdrop" data-mw-keep onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={t.presetTitle}>
        <h2>{t.presetTitle}</h2>
        <p className="hint">{t.presetHint}</p>
        {list.length === 0 ? (
          <p className="hint">{t.presetNone}</p>
        ) : (
          <ul className="preset-list">
            {list.map((w, i) => (
              <li key={w}>
                <span className="nm">{w}</span>
                <button className="ghost" disabled={i === 0} onClick={() => onChange(movePreset(list, i, -1))} title={t.presetUp} aria-label={`${t.presetUp}：${w}`}>↑</button>
                <button className="ghost" disabled={i === list.length - 1} onClick={() => onChange(movePreset(list, i, 1))} title={t.presetDown} aria-label={`${t.presetDown}：${w}`}>↓</button>
                <button className="ghost danger" onClick={() => onChange(removePreset(list, w))} title={t.flowDelete} aria-label={`${t.flowDelete}：${w}`}>✕</button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <input
            type="text"
            value={draft}
            placeholder={t.presetPlaceholder}
            aria-label={t.presetPlaceholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            autoFocus
          />
          <button className="accent" onClick={add} disabled={!draft.trim() || list.length >= MAX_PRESETS}>{t.presetAdd}</button>
        </div>
        {err && <div className="toast err" role="alert">{err}</div>}
        <div className="row">
          <button className="ghost" onClick={() => onChange(defaultPresets(lang))}>{t.presetReset}</button>
          <span className="grow" />
          <button onClick={onClose}>{t.close}</button>
        </div>
      </div>
    </div>
  )
}
