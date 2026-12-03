import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KVStorage } from './types.ts'
import { DEFAULT_PRESETS, PRESETS_KEY, MAX_PRESETS, MAX_PRESET_LEN, cleanPresetList, loadPresets, savePresets, addPreset, removePreset, movePreset, parsePresetInput } from './presets.ts'

const mem = (init?: Record<string, string>): KVStorage => {
  const m = new Map<string, string>(Object.entries(init ?? {}))
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}

test('第一次用：给「是 / 否」两个默认词', () => {
  assert.deepEqual(DEFAULT_PRESETS, ['是', '否'])
  assert.deepEqual(loadPresets(mem()), ['是', '否'])
})

test('清理：去竖线、去首尾空白、丢空项、去重、保持顺序', () => {
  assert.deepEqual(cleanPresetList(['  是 ', '', '   ', 'a|b', '是', '否', 'ab']), ['是', 'ab', '否'])
})

test('清理：超长的词被截断；条数超上限只留前面的', () => {
  const long = '长'.repeat(MAX_PRESET_LEN + 20)
  assert.equal(cleanPresetList([long])[0].length, MAX_PRESET_LEN)
  const many = Array.from({ length: MAX_PRESETS + 10 }, (_, i) => `词${i}`)
  assert.equal(cleanPresetList(many).length, MAX_PRESETS)
})

test('清理：非字符串、null、数字不会让它崩溃', () => {
  assert.deepEqual(cleanPresetList([1, null, undefined, { a: 1 }, '好'] as unknown[] as string[]), ['1', '好'])
})

test('保存后读回一致，且读回时同样会清理（存档被手改过也不怕）', () => {
  const s = mem()
  assert.ok(savePresets(s, ['通过', '失败']).ok)
  assert.deepEqual(loadPresets(s), ['通过', '失败'])
  s.setItem(PRESETS_KEY, JSON.stringify(['  甲 ', 'a|b', '甲', 5]))
  assert.deepEqual(loadPresets(s), ['甲', 'ab', '5'])
})

test('读到坏数据：不是 JSON、不是数组 → 回到默认，不抛错', () => {
  assert.deepEqual(loadPresets(mem({ [PRESETS_KEY]: '{坏的' })), DEFAULT_PRESETS)
  assert.deepEqual(loadPresets(mem({ [PRESETS_KEY]: '{"a":1}' })), DEFAULT_PRESETS)
})

test('用户明确清空成 []：要尊重，不能又变回默认', () => {
  const s = mem()
  assert.ok(savePresets(s, []).ok)
  assert.deepEqual(loadPresets(s), [])
})

test('保存失败（存储写满）：返回 ok:false 和中文原因，不抛', () => {
  const full: KVStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') }, removeItem: () => {} }
  const r = savePresets(full, ['是'])
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.error, /保存|存储/)
})

test('addPreset：新增到末尾；重复、空、超上限都要给出明确的结果而不是静默', () => {
  assert.deepEqual(addPreset(['是'], '否'), { ok: true, list: ['是', '否'] })
  const dup = addPreset(['是'], ' 是 ')
  assert.equal(dup.ok, false)
  if (!dup.ok) assert.match(dup.reason, /已有|重复/)
  const empty = addPreset(['是'], '  |  ')
  assert.equal(empty.ok, false)
  if (!empty.ok) assert.match(empty.reason, /空/)
  const full = addPreset(Array.from({ length: MAX_PRESETS }, (_, i) => `词${i}`), '新')
  assert.equal(full.ok, false)
  if (!full.ok) assert.match(full.reason, /最多/)
})

test('addPreset：条件里的竖线会被去掉（会破坏 Mermaid 语法）', () => {
  assert.deepEqual(addPreset([], 'a|b'), { ok: true, list: ['ab'] })
})

test('removePreset / movePreset', () => {
  assert.deepEqual(removePreset(['是', '否', '再看'], '否'), ['是', '再看'])
  assert.deepEqual(removePreset(['是'], '没有的'), ['是'])
  assert.deepEqual(movePreset(['甲', '乙', '丙'], 2, -1), ['甲', '丙', '乙'])
  assert.deepEqual(movePreset(['甲', '乙', '丙'], 0, -1), ['甲', '乙', '丙'], '已经在最前，不动')
  assert.deepEqual(movePreset(['甲', '乙', '丙'], 2, 1), ['甲', '乙', '丙'], '已经在最后，不动')
})

test('parsePresetInput：一次粘贴多个词（逗号、顿号、换行、空格都能分）', () => {
  assert.deepEqual(parsePresetInput('是，否、再看\n通过 失败'), ['是', '否', '再看', '通过', '失败'])
  assert.deepEqual(parsePresetInput('  '), [])
})
