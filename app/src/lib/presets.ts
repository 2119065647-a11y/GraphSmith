import type { KVStorage } from './types.ts'

/**
 * 连线上的「条件」预设（如「是」「否」）：用户自己维护，选中一条线时点一下就把线上的文字设成它。
 * 只存在本机的浏览器里。全部是纯函数，传入存储对象，可以直接用 node 测试。
 */

export const PRESETS_KEY = 'studio.edgePresets'
export const DEFAULT_PRESETS: readonly string[] = ['是', '否']
/** 按界面语言给出默认的条件词。新建时定下，之后存进浏览器，不再跟着语言切换（用户可能已经改过） */
export function defaultPresets(lang: 'zh' | 'en'): string[] {
  return lang === 'en' ? ['Yes', 'No'] : [...DEFAULT_PRESETS]
}
export const MAX_PRESETS = 24
export const MAX_PRESET_LEN = 20

export type SaveResult = { ok: true } | { ok: false; error: string }
export type AddResult = { ok: true; list: string[] } | { ok: false; reason: string }

/** 单个词的规范化：竖线会破坏 Mermaid 的 |文字| 语法，要去掉；再去首尾空白、截断过长的 */
function cleanOne(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  if (typeof raw === 'object') return ''
  return String(raw).split('|').join('').trim().slice(0, MAX_PRESET_LEN)
}

/** 清理一整组：丢空项、去重、保持顺序、限制条数 */
export function cleanPresetList(list: unknown[]): string[] {
  const out: string[] = []
  for (const raw of list) {
    const v = cleanOne(raw)
    if (v && !out.includes(v)) out.push(v)
    if (out.length >= MAX_PRESETS) break
  }
  return out
}

/** 读取。没存过给默认；存过（哪怕是空数组，表示用户主动清空）就尊重；坏数据回到默认，永不抛错 */
export function loadPresets(storage: KVStorage, lang: 'zh' | 'en' = 'zh'): string[] {
  try {
    const text = storage.getItem(PRESETS_KEY)
    if (text === null) return defaultPresets(lang)
    const data: unknown = JSON.parse(text)
    if (Array.isArray(data)) return cleanPresetList(data)
  } catch {
    /* 读取或解析失败：回到默认 */
  }
  return defaultPresets(lang)
}

export function savePresets(storage: KVStorage, list: string[]): SaveResult {
  try {
    storage.setItem(PRESETS_KEY, JSON.stringify(cleanPresetList(list)))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `保存失败（浏览器存储不可用或已满）：${(e as Error).message}` }
  }
}

/** 新增一个词到末尾。重复、空、超过上限都明确说明原因，不静默 */
export function addPreset(list: string[], raw: string): AddResult {
  const v = cleanOne(raw)
  if (!v) return { ok: false, reason: '条件文字不能为空' }
  if (list.includes(v)) return { ok: false, reason: `「${v}」已有，不用重复添加` }
  if (list.length >= MAX_PRESETS) return { ok: false, reason: `最多 ${MAX_PRESETS} 个常用条件，请先删掉不用的` }
  return { ok: true, list: [...list, v] }
}

export function removePreset(list: string[], value: string): string[] {
  return list.filter((x) => x !== value)
}

/** 把第 index 项向前（-1）或向后（+1）挪一位；已经在边上就原样返回 */
export function movePreset(list: string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list]
  const next = [...list]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** 一次粘贴多个词：逗号、顿号、分号、换行、空白都能分隔 */
export function parsePresetInput(text: string): string[] {
  return text.split(/[\s,，、;；]+/).filter((x) => x.trim() !== '')
}
