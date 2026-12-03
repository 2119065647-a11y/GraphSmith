import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { PRESETS, type LlmConfig } from '../lib/llm'
import { tr } from '../lib/msgs'

interface Props {
  cfg: LlmConfig
  maxChars: number
  onClose: () => void
  onSave: (c: LlmConfig, maxChars: number) => void
}

export function SettingsDialog({ cfg, maxChars, onClose, onSave }: Props) {
  const { t, lang } = useI18n()
  const [draft, setDraft] = useState(cfg)
  const [mc, setMc] = useState(String(maxChars))
  const [preset, setPreset] = useState(() => PRESETS.find((p) => p.baseUrl === cfg.baseUrl)?.id ?? 'custom')
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  const mcNum = Math.min(200000, Math.max(500, Math.floor(Number(mc)) || 8000))

  return (
    <div className="backdrop" data-mw-keep onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={t.modelSettings}>
        <h2>{t.modelSettings}</h2>
        <label className="field">
          <span className="label">{t.preset}</span>
          <select
            value={preset}
            onChange={(e) => {
              const p = PRESETS.find((x) => x.id === e.target.value)!
              setPreset(p.id)
              if (p.id !== 'custom') setDraft({ ...draft, baseUrl: p.baseUrl, model: p.model })
            }}
          >
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{tr(p.name, lang)}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="label">{t.baseUrl}</span>
          <input type="text" value={draft.baseUrl} placeholder="https://…/v1" onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">{t.modelName}</span>
          <input type="text" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">{t.apiKey}</span>
          <input type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} />
        </label>
        <p className="hint">{t.apiKeyHint}</p>
        <label className="field">
          <span className="label">{t.maxCharsLabel}</span>
          <input type="text" inputMode="numeric" value={mc} onChange={(e) => setMc(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
        <div className="row">
          <span className="grow" />
          <button onClick={onClose}>{t.close}</button>
          <button className="accent" onClick={() => onSave({ baseUrl: draft.baseUrl.trim(), model: draft.model.trim(), apiKey: draft.apiKey.trim() }, mcNum)}>{t.save}</button>
        </div>
      </div>
    </div>
  )
}
