import { parseFlowchart } from './graph.ts'
import type { GeneratedCode, LineRange } from './types.ts'

/**
 * 导出 JSON 的同时记下「节点/连线对应哪几行」，用于点击画布节点时高亮 JSON 页。
 * 文本格式与 JSON.stringify(obj, null, 2) 完全一致（测试里逐字比对）。
 */
export function generateJsonWithMap(code: string): GeneratedCode {
  const g = parseFlowchart(code)
  const lines: string[] = []
  const nodeOwn: Record<string, LineRange> = {}
  const edgeOwn: Array<{ key: string; from: string; to: string; range: LineRange }> = []

  lines.push('{')
  lines.push(`  "direction": ${JSON.stringify(g.direction)},`)
  lines.push('  "nodes": [')
  g.nodes.forEach((n, i) => {
    const from = lines.length + 1
    lines.push('    {')
    lines.push(`      "id": ${JSON.stringify(n.id)},`)
    lines.push(`      "label": ${JSON.stringify(n.label)},`)
    lines.push(`      "decision": ${n.isDecision}`)
    lines.push(i < g.nodes.length - 1 ? '    },' : '    }')
    nodeOwn[n.id] = { from, to: lines.length }
  })
  lines.push('  ],')
  lines.push('  "edges": [')
  const occ = new Map<string, number>()
  g.edges.forEach((e, i) => {
    const base = `${e.from}->${e.to}`
    const k = occ.get(base) ?? 0
    occ.set(base, k + 1)
    const from = lines.length + 1
    lines.push('    {')
    lines.push(`      "from": ${JSON.stringify(e.from)},`)
    lines.push(`      "to": ${JSON.stringify(e.to)},`)
    lines.push(`      "label": ${JSON.stringify(e.label)}`)
    lines.push(i < g.edges.length - 1 ? '    },' : '    }')
    edgeOwn.push({ key: `${base}#${k}`, from: e.from, to: e.to, range: { from, to: lines.length } })
  })
  lines.push('  ]')
  lines.push('}')

  const nodeRanges: Record<string, LineRange[]> = {}
  for (const n of g.nodes) {
    nodeRanges[n.id] = [
      nodeOwn[n.id],
      ...edgeOwn.filter((e) => e.from === n.id || e.to === n.id).map((e) => e.range),
    ]
  }
  const edgeRanges: Record<string, LineRange[]> = {}
  for (const e of edgeOwn) edgeRanges[e.key] = [e.range]
  return { text: lines.join('\n'), nodeRanges, edgeRanges }
}
