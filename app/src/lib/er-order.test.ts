import test from 'node:test'
import assert from 'node:assert/strict'
import { erToSql } from './diagrams.ts'

/**
 * 回归：ER → SQL 的 O(N²) 优化不能改变输出。
 * 这里把「建表顺序」单独拿出来，与旧算法（反复扫全表直到没有进展）逐项对照。
 */
function oldOrder(names: string[], deps: Map<string, Set<string>>): string[] {
  const done: string[] = []
  const doneSet = new Set<string>()
  for (let progressed = true; progressed; ) {
    progressed = false
    for (const t of names) {
      if (doneSet.has(t)) continue
      if ([...deps.get(t)!].every((p) => doneSet.has(p))) {
        done.push(t)
        doneSet.add(t)
        progressed = true
      }
    }
  }
  for (const t of names) if (!doneSet.has(t)) done.push(t)
  return done
}

function tableOrder(sql: string): string[] {
  return [...sql.matchAll(/CREATE TABLE [`"\[]?([^`"\]\s(]+)/g)].map((m) => m[1])
}

// 简单的可复现伪随机
function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000)
}

test('建表顺序与旧算法一致：随机依赖图（含环、反序链、菱形）', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed)
    const n = 2 + Math.floor(r() * 10)
    const names = Array.from({ length: n }, (_, i) => `T${i}`)
    const deps = new Map<string, Set<string>>(names.map((x) => [x, new Set<string>()]))
    const lines = ['erDiagram']
    for (const x of names) lines.push(`  ${x} {\n    int id PK\n  }`)
    const m = Math.floor(r() * n * 1.5)
    for (let k = 0; k < m; k++) {
      const child = names[Math.floor(r() * n)]
      const parent = names[Math.floor(r() * n)]
      if (child === parent) continue
      // `P ||--o{ C`：C 是子表（持有外键），依赖 P
      lines.push(`  ${parent} ||--o{ ${child} : r${k}`)
      deps.get(child)!.add(parent)
    }
    const res = erToSql(lines.join('\n'), 'sqlite')
    assert.equal(res.ok, true)
    if (!res.ok) continue
    assert.deepEqual(tableOrder(res.sql), oldOrder(names, deps), `seed=${seed}\n${lines.join('\n')}`)
  }
})

test('大输入不再是平方级：1.6 万行关系在 2 秒内完成', () => {
  const lines = ['erDiagram']
  for (let i = 0; i < 16000; i++) lines.push(`  E${i} ||--o{ E${i + 1} : has`)
  const t0 = Date.now()
  const r = erToSql(lines.join('\n'))
  const dt = Date.now() - t0
  assert.equal(r.ok, true)
  assert.ok(dt < 2000, `耗时 ${dt}ms`)
})

test('外键输出不丢：每个子表的 FOREIGN KEY 都在', () => {
  const r = erToSql('erDiagram\n  A ||--o{ B : x\n  A ||--o{ C : y\n  B ||--o{ C : z', 'sqlite')
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal((r.sql.match(/FOREIGN KEY/g) ?? []).length, 3)
})
