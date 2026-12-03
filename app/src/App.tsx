import { useEffect, useState } from 'react'
import { setLocale } from '@graphsmith/dom'
import { DICTS, LangContext, initialLang, saveLang, type Lang } from './i18n'
import { Studio } from './ui/Studio'
export default function App() {
  // 语言要在子组件创建画布之前就同步给核心包：画布右下角的缩放按钮是创建时取文字的，
  // 放在 useEffect 里会比子组件晚一步，导致缩放按钮永远是“上一种语言”（实测过）
  const [lang, setLangState] = useState<Lang>(() => {
    const l = initialLang()
    setLocale(l)
    return l
  })
  const t = DICTS[lang]
  const setLang = (l: Lang) => {
    saveLang(l)
    setLocale(l)
    setLangState(l)
  }
  useEffect(() => {
    saveLang(lang)
  }, [lang])

  return (
    <LangContext.Provider value={{ lang, t }}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="logo" />
            <h1>{t.appName}</h1>
            <span className="tag">{t.tagline}</span>
          </div>
          <div className="controls">
            <span className="seg" role="group" aria-label={t.language}>
              <button className={lang === 'zh' ? 'on' : ''} onClick={() => setLang('zh')}>中文</button>
              <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
            </span>
          </div>
        </header>
        <Studio />
      </div>
    </LangContext.Provider>
  )
}
