/**
 * 模板节点：图里用 Mermaid 样式类 `:::tpl_xxx` 标记节点种类，
 * 例如 `A[问模型]:::tpl_llm`，或单独一行 `class A tpl_llm`。
 *
 * 实测结论（graph.ts 的 parseFlowchart）：
 * - `A[文字]:::tpl_llm` 单独成行：能识别出节点；
 * - `A[文字]:::tpl_llm --> B`：读完节点后 `:::` 没被去掉，整行连线丢失；
 * - `A:::tpl_llm --> B`：节点 id 被读成 `A:::tpl_llm`，错误。
 * 所以解析前要先用 stripTemplateMarks 去掉 `:::xxx`（不改 graph.ts）。
 */
import { parseFlowchart } from './graph.ts'
import type { TemplateKind } from './types.ts'

export interface TemplateDef {
  kind: TemplateKind
  nameZh: string
  nameEn: string
  defaultText: string
  /** Mermaid 形状的开闭符号 */
  open: string
  close: string
  /** 样式类名，如 tpl_llm */
  className: string
  /** 完整的 classDef 行（不含缩进） */
  classDef: string
}

const def = (
  kind: TemplateKind,
  nameZh: string,
  nameEn: string,
  defaultText: string,
  open: string,
  close: string,
  fill: string,
  stroke: string,
  color: string,
): TemplateDef => ({
  kind,
  nameZh,
  nameEn,
  defaultText,
  open,
  close,
  className: `tpl_${kind}`,
  classDef: `classDef tpl_${kind} fill:${fill},stroke:${stroke},color:${color},stroke-width:1.5px`,
})

/** 深色背景下可读：深色填充 + 亮色描边 + 浅色文字 */
export const TEMPLATES: Record<TemplateKind, TemplateDef> = {
  llm: def('llm', 'LLM 处理', 'LLM', 'LLM 处理', '[', ']', '#2e1f5e', '#a78bfa', '#ede9fe'),
  condition: def('condition', '条件判断', 'Condition', '条件判断', '{', '}', '#5a3a0a', '#fbbf24', '#fef3c7'),
  tool: def('tool', '工具调用', 'Tool', '工具调用', '[[', ']]', '#0b3b4a', '#22d3ee', '#cffafe'),
  retrieval: def('retrieval', '检索 RAG', 'Retrieval', '检索资料', '[(', ')]', '#0f3d2a', '#34d399', '#d1fae5'),
  human: def('human', '人工介入', 'Human', '人工介入', '>', ']', '#5a1d3a', '#f472b6', '#fce7f3'),
  start: def('start', '开始', 'Start', '开始', '([', '])', '#14452a', '#4ade80', '#dcfce7'),
  end: def('end', '结束', 'End', '结束', '([', '])', '#5a1a1a', '#f87171', '#fee2e2'),
}

export const TEMPLATE_KINDS = Object.keys(TEMPLATES) as TemplateKind[]

const isKind = (s: string): s is TemplateKind => (TEMPLATE_KINDS as string[]).includes(s)

const SHAPES: Array<[string, string]> = [
  ['(((', ')))'], ['((', '))'], ['([', '])'], ['[[', ']]'], ['[(', ')]'],
  ['{{', '}}'], ['{', '}'], ['[', ']'], ['(', ')'], ['>', ']'],
]

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 去掉所有 `:::样式`，让 graph.ts 能正确解析连线 */
export function stripTemplateMarks(code: string): string {
  return code.replace(/:::[\w-]+/g, '')
}

/** 跳过 from 位置开始的形状括号（引号内允许括号），返回形状结束后的位置；没有形状返回 from，括号不配对返回 -1 */
function afterShape(line: string, from: number): number {
  const rest = line.slice(from)
  for (const [open, close] of SHAPES) {
    if (!rest.startsWith(open)) continue
    let inQuote = false
    for (let i = open.length; i < rest.length; i++) {
      if (rest[i] === '"') inQuote = !inQuote
      if (!inQuote && rest.startsWith(close, i)) return from + i + close.length
    }
    return -1
  }
  return from
}

/** 识别节点的模板种类；没有标记或种类未知返回 null */
export function detectTemplate(code: string, nodeId: string): TemplateKind | null {
  const idRe = new RegExp(`(?:^|[\\s&;])${escapeRe(nodeId)}(?=[\\s\\[\\]{}()>:]|$)`, 'g')
  for (const raw of code.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/%%.*$/, '')
    // 写法一：行内标记
    idRe.lastIndex = 0
    for (let m = idRe.exec(line); m; m = idRe.exec(line)) {
      const end = afterShape(line, m.index + m[0].length)
      if (end < 0) continue
      const mark = /^:::tpl_(\w+)/.exec(line.slice(end))
      if (mark && isKind(mark[1])) return mark[1]
    }
    // 写法二：class A,B tpl_xxx
    const c = /^\s*class\s+(\S+)\s+tpl_(\w+)\s*;?\s*$/.exec(line)
    if (c && isKind(c[2]) && c[1].split(',').map((s) => s.trim()).includes(nodeId)) return c[2]
  }
  return null
}

/** 源码里出现过的模板种类 */
function usedKinds(code: string): TemplateKind[] {
  const found = new Set<TemplateKind>()
  for (const m of code.matchAll(/(?::::|^[ \t]*class[ \t]+\S+[ \t]+)tpl_(\w+)/gm)) {
    if (isKind(m[1])) found.add(m[1])
  }
  return TEMPLATE_KINDS.filter((k) => found.has(k))
}

/** 保证用到的模板类型都有 classDef（已有则不重复添加；没用到的不添加） */
export function ensureClassDefs(code: string): string {
  const missing = usedKinds(code).filter((k) => !new RegExp(`^\\s*classDef\\s+tpl_${k}\\b`, 'm').test(code))
  if (missing.length === 0) return code
  const base = code.replace(/\s+$/, '')
  return `${base}\n${missing.map((k) => `  ${TEMPLATES[k].classDef}`).join('\n')}\n`
}

/** 文字含括号、引号等特殊字符时加引号 */
function quoteLabel(text: string): string {
  if (/^[\p{L}\p{N}_ ?!,.，。？！:：]*$/u.test(text)) return text
  return `"${text.replace(/"/g, '&quot;')}"`
}

/** 追加一个模板节点，返回新源码和新节点 id（不与已有节点重名） */
export function insertTemplateNode(
  code: string,
  kind: TemplateKind,
  text?: string,
): { code: string; id: string } {
  const t = TEMPLATES[kind]
  const body = /\S/.test(code) ? code.replace(/\s+$/, '') : 'flowchart TD'

  const used = new Set(parseFlowchart(stripTemplateMarks(body)).nodes.map((n) => n.id))
  for (const m of body.matchAll(/^[ \t]*class[ \t]+(\S+)[ \t]+\S+/gm)) for (const s of m[1].split(',')) used.add(s.trim())
  let id = ''
  for (let i = 0; i < 26 && !id; i++) {
    const c = String.fromCharCode(65 + i)
    if (!used.has(c)) id = c
  }
  for (let i = 1; !id; i++) if (!used.has(`N${i}`)) id = `N${i}`

  const label = quoteLabel((text ?? t.defaultText).trim() || t.defaultText)
  const line = `  ${id}${t.open}${label}${t.close}:::${t.className}`
  return { code: ensureClassDefs(`${body}\n${line}\n`), id }
}
