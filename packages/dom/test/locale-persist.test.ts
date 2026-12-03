// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * 语言状态要「活过模块重新加载」：开发服务器热更新 i18n.ts 时模块会被重新执行，
 * 如果语言只是模块里的一个局部变量，就会被重置回英文，而宿主页面还停在中文。
 */
afterEach(() => {
  delete (globalThis as { __graphsmithLocale?: string }).__graphsmithLocale
  vi.resetModules()
})

describe('语言状态在模块重新加载后保持不变', () => {
  it('设成中文 → 重新加载模块 → 仍是中文，工具条文字仍是中文', async () => {
    vi.resetModules()
    const a = await import('../src/i18n')
    a.setLocale('zh')
    expect(a.tr('Delete')).toBe('删除')
    vi.resetModules() // 模拟热更新：模块被丢掉重新执行
    const b = await import('../src/i18n')
    expect(b.getLocale()).toBe('zh')
    expect(b.tr('Delete')).toBe('删除')
  })

  it('没设置过时默认仍是英文，行为与引入本功能前一致', async () => {
    vi.resetModules()
    const m = await import('../src/i18n')
    expect(m.getLocale()).toBe('en')
    expect(m.tr('Delete')).toBe('Delete')
  })

  it('切回英文也能保持', async () => {
    vi.resetModules()
    const a = await import('../src/i18n')
    a.setLocale('zh')
    a.setLocale('en')
    vi.resetModules()
    const b = await import('../src/i18n')
    expect(b.getLocale()).toBe('en')
  })

  it('全局里被写进了奇怪的值：回到英文，不抛错', async () => {
    ;(globalThis as { __graphsmithLocale?: string }).__graphsmithLocale = 'fr'
    vi.resetModules()
    const m = await import('../src/i18n')
    expect(m.getLocale()).toBe('en')
  })
})
