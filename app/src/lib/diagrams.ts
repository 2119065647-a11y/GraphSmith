/**
 * 多种 Mermaid 图的纯逻辑转换（不依赖浏览器，可直接用 node 测试）：
 * - 状态图 → 流程图（复用现有的流程图解析和 LangGraph 导出）
 * - 思维导图 ↔ Markdown 大纲
 * - 时序图 → 调用清单（Markdown 表格）
 * - ER 图 → 建表 SQL（sqlite / mysql / postgres）
 * - 新建图时的起始模板 STARTERS
 */

export type DiagramKind = 'flowchart' | 'state' | 'mindmap' | 'sequence' | 'er' | 'other'

// ───────────────────────── 公共：拆出图头和正文 ─────────────────────────

interface Split {
  /** 第一条有效行（图头），没有时为 null */
  header: string | null
  /** 图头之后的原始行（保留缩进） */
  body: string[]
  /** 开头的 --- 配置块没有闭合 */
  broken: boolean
}

/** 跳过空行、%% 注释行、开头的 --- ... --- 前置配置块，找到图头 */
function splitDiagram(code: string): Split {
  const lines = String(code ?? '').replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (i < lines.length && lines[i].trim() === '---') {
    let j = i + 1
    while (j < lines.length && lines[j].trim() !== '---') j++
    if (j >= lines.length) return { header: null, body: [], broken: true }
    i = j + 1
  }
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t || t.startsWith('%%')) continue
    return { header: t, body: lines.slice(i + 1), broken: false }
  }
  return { header: null, body: [], broken: false }
}

function kindOfHeader(h: string | null): DiagramKind {
  if (!h) return 'other'
  if (/^(graph|flowchart)\b/i.test(h)) return 'flowchart'
  if (/^stateDiagram(-v2)?\b/.test(h)) return 'state'
  if (/^mindmap\b/.test(h)) return 'mindmap'
  if (/^sequenceDiagram\b/.test(h)) return 'sequence'
  if (/^erDiagram\b/.test(h)) return 'er'
  return 'other'
}

/** 看第一条有效行判断图的类型 */
export function detectKind(code: string): DiagramKind {
  const s = splitDiagram(code)
  if (s.broken) return 'other'
  return kindOfHeader(s.header)
}

const HAS_CJK = /[\u3400-\u9fff]/

// ───────────────────────── 1) 状态图 → 流程图 ─────────────────────────

interface SNode {
  id: string
  key: string
  label: string
  kind: 'rect' | 'choice' | 'start' | 'end'
}

/** 流程图节点文字里不能直接出现的字符：双引号换成单引号，方括号换成圆括号 */
function safeText(s: string): string {
  return s.replace(/"/g, "'").replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim()
}
/** 连线标签里还要去掉竖线 */
function safeEdgeText(s: string): string {
  return safeText(s).replace(/\|/g, '/')
}

/**
 * 状态图转流程图。约定：
 * - 节点 id 按“第一次出现的顺序”编号 S1、S2…（`state ... as`、`state X <<choice>>` 这类声明也算出现）；
 * - 顶层 `[*] --> X` 生成唯一的“开始”节点，`X --> [*]` 生成唯一的“结束”节点；整张图的状态名/事件里没有中文时用 Start/End；
 * - `X : 描述` 的描述被丢弃，节点只显示状态名，并给出一条 warning（每个状态一次）；
 * - 复合状态 `state X { ... }` 展开为扁平结构：内部 `[*] --> Y` 变成“复合状态节点 --> Y”，内部 `Y --> [*]` 被丢弃；
 * - 并发分隔 `--` 被忽略，各区域之间不连线；note（单行和多行）被忽略；
 * - `<<fork>>`/`<<join>>` 按普通节点处理（有 warning），`<<choice>>` 画成菱形。
 */
export function stateToFlowchart(
  code: string,
): { ok: true; code: string; warnings: string[] } | { ok: false; error: string } {
  const sp = splitDiagram(code)
  if (!sp.header) return { ok: false, error: '内容为空：请先写一张状态图（第一行为 stateDiagram-v2）' }
  if (kindOfHeader(sp.header) !== 'state') return { ok: false, error: '这不是状态图：第一行应为 stateDiagram 或 stateDiagram-v2' }

  const warnings: string[] = []
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w)
  }
  const nodes: SNode[] = []
  const byKey = new Map<string, SNode>()
  const edges: Array<{ from: SNode; to: SNode; label: string }> = []
  const descWarned = new Set<string>()
  let direction = 'TD'
  const comp: string[] = []
  let inNote = false

  const START = '\u0000start'
  const END = '\u0000end'
  const get = (key: string): SNode => {
    let n = byKey.get(key)
    if (!n) {
      const kind = key === START ? 'start' : key === END ? 'end' : 'rect'
      n = { id: `S${nodes.length + 1}`, key, label: key, kind }
      nodes.push(n)
      byKey.set(key, n)
    }
    return n
  }

  const IGNORE = /^(classDef|class|style|click|accTitle|accDescr|title|scale|hide|link|links)\b/i
  const TRANS = /^((?:(?!-->)[^\s:])+)\s*-->\s*([^\s:]+)\s*(?::\s*(.*))?$/

  for (const raw of sp.body) {
    const line = raw.trim()
    if (!line || line.startsWith('%%')) continue
    if (inNote) {
      if (/^end\s+note\b/i.test(line)) inNote = false
      continue
    }
    if (/^note\b/i.test(line)) {
      if (!line.includes(':')) inNote = true
      continue
    }
    let m = /^direction\s+(TB|TD|BT|RL|LR)\b/i.exec(line)
    if (m) {
      if (comp.length === 0) direction = m[1].toUpperCase()
      continue
    }
    if (line === '}') {
      comp.pop()
      continue
    }
    if (line === '--' || line === '---') {
      warn('并发分隔符 -- 已忽略：并发区域里的状态被放进同一张图，区域之间不连线')
      continue
    }
    m = /^state\s+"([^"]*)"\s+as\s+(\S+?)\s*(\{)?$/.exec(line)
    if (m) {
      const n = get(m[2])
      n.label = m[1]
      if (m[3]) {
        comp.push(m[2])
        warn(`复合状态 ${m[2]} 已展开为扁平结构：内部状态与外部状态放在同一张图里，内部的 [*] 起点改为从复合状态节点出发，内部指向 [*] 的结束转移被丢弃`)
      }
      continue
    }
    m = /^state\s+(\S+?)\s*<<(choice|fork|join)>>\s*$/i.exec(line)
    if (m) {
      const n = get(m[1])
      if (m[2].toLowerCase() === 'choice') n.kind = 'choice'
      else warn(`状态 ${m[1]} 是 <<${m[2].toLowerCase()}>>，流程图里按普通节点处理`)
      continue
    }
    m = /^state\s+(\S+?)\s*\{$/.exec(line)
    if (m) {
      get(m[1])
      comp.push(m[1])
      warn(`复合状态 ${m[1]} 已展开为扁平结构：内部状态与外部状态放在同一张图里，内部的 [*] 起点改为从复合状态节点出发，内部指向 [*] 的结束转移被丢弃`)
      continue
    }
    m = /^state\s+(\S+)$/.exec(line)
    if (m) {
      get(m[1])
      continue
    }
    m = TRANS.exec(line)
    if (m) {
      const [, a, b, ev] = m
      const parent = comp.length ? comp[comp.length - 1] : null
      let from: SNode | null
      let to: SNode | null
      if (a === '[*]') from = parent ? get(parent) : get(START)
      else from = get(a)
      if (b === '[*]') to = parent ? null : get(END)
      else to = get(b)
      if (!from) continue
      if (!to) continue // 复合状态内部的结束转移：丢弃（已在复合状态的 warning 中说明）
      edges.push({ from, to, label: ev ? safeEdgeText(ev) : '' })
      continue
    }
    m = /^([^\s:]+)\s*:\s*(.*)$/.exec(line)
    if (m) {
      get(m[1])
      if (!descWarned.has(m[1])) {
        descWarned.add(m[1])
        warn(`状态 ${m[1]} 的描述已丢弃（流程图节点只显示状态名）`)
      }
      continue
    }
    if (/^[^\s:]+$/.test(line) && line !== '[*]') {
      get(line)
      continue
    }
    if (IGNORE.test(line)) continue
    warn(`无法识别的行已忽略：${line}`)
  }

  if (nodes.length === 0) return { ok: false, error: '状态图里没有找到任何状态或转移' }

  const sample = nodes.filter((n) => n.kind === 'rect' || n.kind === 'choice').map((n) => n.label).concat(edges.map((e) => e.label))
  const zh = sample.some((s) => HAS_CJK.test(s))
  const out = [`flowchart ${direction}`]
  for (const n of nodes) {
    if (n.kind === 'start') n.label = zh ? '开始' : 'Start'
    if (n.kind === 'end') n.label = zh ? '结束' : 'End'
    const t = safeText(n.label) || safeText(n.key)
    if (n.kind === 'start' || n.kind === 'end') out.push(`  ${n.id}(["${t}"])`)
    else if (n.kind === 'choice') out.push(`  ${n.id}{"${t}"}`)
    else out.push(`  ${n.id}["${t}"]`)
  }
  for (const e of edges) out.push(`  ${e.from.id} -->${e.label ? `|${e.label}|` : ''} ${e.to.id}`)
  return { ok: true, code: out.join('\n'), warnings }
}

// ───────────────────────── 2) 思维导图 ↔ 大纲 ─────────────────────────

/** 行首缩进宽度：空格算 1，Tab 算 2 */
function indentOf(s: string): number {
  let w = 0
  for (const c of s) {
    if (c === ' ') w += 1
    else if (c === '\t') w += 2
    else break
  }
  return w
}

const unquote = (s: string) => {
  const t = s.trim()
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t
}

const SHAPE_RE = /^([^\s()[\]{}"]*)(?:\(\(|\)\)|\{\{|\[|\()(.*?)(?:\)\)|\(\(|\}\}|\]|\))$/

/** 去掉思维导图节点的 id 和形状符号，只留文字 */
function mindText(s: string): string {
  const t = s.trim()
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) return unquote(t)
  const m = SHAPE_RE.exec(t)
  if (m && m[2].trim()) return unquote(m[2])
  return t
}

/**
 * 思维导图 → Markdown 大纲。约定：
 * - 层级按“相对缩进”判断（比上一级缩进更深就是子节点），所以缩进宽度不必是 2 的倍数；
 * - 根节点输出 `# 文字`，其余 `- 文字` 并按层级缩进两个空格；
 * - `::icon(...)`、`:::类名` 行被忽略；多个根节点报错。
 */
export function mindmapToOutline(code: string): { ok: true; outline: string } | { ok: false; error: string } {
  const sp = splitDiagram(code)
  if (!sp.header) return { ok: false, error: '内容为空：请先写一张思维导图（第一行为 mindmap）' }
  if (kindOfHeader(sp.header) !== 'mindmap') return { ok: false, error: '这不是思维导图：第一行应为 mindmap' }

  const stack: number[] = []
  const out: string[] = []
  for (let i = 0; i < sp.body.length; i++) {
    const raw = sp.body[i]
    const line = raw.trim()
    if (!line || line.startsWith('%%')) continue
    if (line.startsWith('::')) continue // ::icon(...) 与 :::class
    const ind = indentOf(raw)
    while (stack.length && stack[stack.length - 1] >= ind) stack.pop()
    const depth = stack.length
    if (depth === 0 && out.length > 0) return { ok: false, error: `思维导图里有多个根节点（第 ${i + 2} 行附近）：只能有一个根，其余节点要比根缩进更深` }
    stack.push(ind)
    const text = mindText(line)
    if (!text) continue
    out.push(depth === 0 ? `# ${text}` : `${'  '.repeat(depth - 1)}- ${text}`)
  }
  if (out.length === 0) return { ok: false, error: '思维导图里没有任何节点' }
  return { ok: true, outline: out.join('\n') }
}

/** 文字里含这些字符时，在思维导图里需要用引号包起来 */
const MIND_SPECIAL = /[:()[\]{}"'`#;|<>\\%,]/

/**
 * Markdown 大纲 / 缩进文本 → 思维导图。约定：
 * - 读 `#`/`##` 标题（深度 = 标题级数 - 1）、`-` `*` `+` `1.` 列表、纯缩进文本；标题下的列表算标题的子级；
 * - 缩进统一输出为两个空格；根节点写成 root((文字))；
 * - 文字含冒号、括号、井号等特殊字符时写成 `nX["文字"]`；文字里的英文双引号替换为单引号；
 * - 出错时返回中文 error，不自动修正：空输入、第一行带缩进、层级跳级（比上一行深两级以上）、多个根节点。
 */
export function outlineToMindmap(text: string): { ok: true; code: string } | { ok: false; error: string } {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const nodes: Array<{ depth: number; text: string }> = []
  const listStack: number[] = []
  let base = 0
  let prevDepth = -1
  let first = true
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim() || raw.trim().startsWith('```')) continue
    const ln = i + 1
    let depth: number
    let t: string
    const h = /^(#{1,6})\s+(.*)$/.exec(raw.trim())
    if (h && indentOf(raw) === 0) {
      depth = h[1].length - 1
      t = h[2].replace(/\s+#+\s*$/, '')
      listStack.length = 0
      base = h[1].length
    } else {
      const ind = indentOf(raw)
      if (first && ind > 0) return { ok: false, error: `第 ${ln} 行：第一行是根节点，不能有缩进` }
      const lm = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw)
      t = lm ? lm[1] : raw.trim()
      while (listStack.length && listStack[listStack.length - 1] >= ind) listStack.pop()
      depth = base + listStack.length
      listStack.push(ind)
    }
    t = t.replace(/"/g, "'").replace(/\s+/g, ' ').trim()
    if (!t) continue
    if (first) {
      if (depth !== 0) return { ok: false, error: `第 ${ln} 行：第一行必须是根节点（一级标题或不缩进的文字）` }
      first = false
    } else {
      if (depth === 0) return { ok: false, error: `大纲里有多个根节点（第 ${ln} 行）：只能有一个根，其余内容要放在根的下面` }
      if (depth > prevDepth + 1) return { ok: false, error: `第 ${ln} 行：层级跳级（上一行是第 ${prevDepth + 1} 级，这一行直接到第 ${depth + 1} 级）` }
    }
    nodes.push({ depth, text: t })
    prevDepth = depth
  }
  if (nodes.length === 0) return { ok: false, error: '大纲为空：请至少写一个根节点' }

  const out = ['mindmap']
  let seq = 0
  for (const n of nodes) {
    const pad = '  '.repeat(n.depth + 1)
    const special = MIND_SPECIAL.test(n.text)
    if (n.depth === 0) out.push(`${pad}root((${special ? `"${n.text}"` : n.text}))`)
    else if (special) out.push(`${pad}n${++seq}["${n.text}"]`)
    else out.push(`${pad}${n.text}`)
  }
  return { ok: true, code: out.join('\n') }
}

// ───────────────────────── 3) 时序图 → 调用清单 ─────────────────────────

export interface SeqCall {
  index: number
  from: string
  to: string
  message: string
  arrow: string
  context: string
}

const ARROWS = ['-->>', '->>', '-->', '->', '--x', '-x', '--)', '-)']
const ARROW_TYPE: Record<string, string> = {
  '->>': '同步调用',
  '->': '同步调用',
  '-->>': '返回',
  '-->': '返回',
  '-x': '丢失消息',
  '--x': '丢失消息',
  '-)': '异步消息',
  '--)': '异步消息',
}
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MSG_RE = new RegExp(`^([^\\s:]+?)\\s*(${ARROWS.map(escRe).join('|')})\\s*([+-]?)\\s*([^\\s:]+)\\s*:\\s*(.*)$`)

/**
 * 时序图 → 调用清单。约定：
 * - 箭头类型：`->>` `->` 同步调用；`-->>` `-->` 返回；`-x` `--x` 丢失消息；`-)` `--)` 异步消息；
 * - alt/opt/loop/par/critical/break 片段写入 context（嵌套用 " > "，else/and/option 分支用 " / " 追加）；rect、box 不算条件；
 * - Note、autonumber、activate、deactivate、title、link 等被忽略；`+`/`-` 激活简写会被去掉；
 * - 没有在 participant 中声明的角色按出现顺序补进参与者列表；表格里参与者显示别名。
 * - 不支持：双向箭头 <<->>、`participant A@{...}` 的配置对象（这些行会被忽略）。
 */
export function sequenceToCalls(
  code: string,
):
  | { ok: true; participants: string[]; calls: SeqCall[]; markdown: string }
  | { ok: false; error: string } {
  const sp = splitDiagram(code)
  if (!sp.header) return { ok: false, error: '内容为空：请先写一张时序图（第一行为 sequenceDiagram）' }
  if (kindOfHeader(sp.header) !== 'sequence') return { ok: false, error: '这不是时序图：第一行应为 sequenceDiagram' }

  const order: string[] = []
  const names = new Map<string, string>()
  const declare = (id: string, alias?: string) => {
    if (!names.has(id)) {
      names.set(id, id)
      order.push(id)
    }
    if (alias) names.set(id, alias.replace(/<br\s*\/?>/gi, ' ').trim())
  }
  const stack: Array<{ show: boolean; head: string; branch: string }> = []
  const calls: SeqCall[] = []
  const ctx = () =>
    stack
      .filter((s) => s.show)
      .map((s) => s.head + (s.branch ? ` / ${s.branch}` : ''))
      .join(' > ')

  for (const raw of sp.body) {
    const line = raw.trim()
    if (!line || line.startsWith('%%')) continue
    let m = /^(?:create\s+)?(?:participant|actor)\s+(\S+?)(?:\s+as\s+(.+))?$/.exec(line)
    if (m && !/@\{/.test(m[1])) {
      declare(m[1], m[2])
      continue
    }
    if (/^(autonumber|activate|deactivate|title|link|links|destroy)\b/i.test(line) || /^note\b/i.test(line)) continue
    m = /^(alt|opt|loop|par|critical|break|rect|box)(?:\s+(.*))?$/.exec(line)
    if (m) {
      const show = !(m[1] === 'rect' || m[1] === 'box')
      stack.push({ show, head: `${m[1]} ${(m[2] ?? '').trim()}`.trim(), branch: '' })
      continue
    }
    m = /^(else|and|option)(?:\s+(.*))?$/.exec(line)
    if (m) {
      const top = stack[stack.length - 1]
      if (top) top.branch = `${m[1]} ${(m[2] ?? '').trim()}`.trim()
      continue
    }
    if (line === 'end') {
      stack.pop()
      continue
    }
    m = MSG_RE.exec(line)
    if (m) {
      const [, a, arrow, , b, msg] = m
      declare(a)
      declare(b)
      calls.push({
        index: calls.length + 1,
        from: a,
        to: b,
        message: msg.replace(/<br\s*\/?>/gi, ' ').trim(),
        arrow,
        context: ctx(),
      })
    }
  }
  if (calls.length === 0) return { ok: false, error: '时序图里没有找到任何消息：请用 A->>B: 消息 这样的写法' }

  for (const c of calls) {
    c.from = names.get(c.from) ?? c.from
    c.to = names.get(c.to) ?? c.to
  }
  const participants = order.map((id) => names.get(id) ?? id)
  const cell = (s: string) => (s ? s.replace(/\|/g, '\\|') : '-')
  const md = ['| # | 调用方 | 被调用方 | 消息 | 类型 | 条件 |', '| --- | --- | --- | --- | --- | --- |']
  for (const c of calls) {
    md.push(`| ${c.index} | ${cell(c.from)} | ${cell(c.to)} | ${cell(c.message)} | ${ARROW_TYPE[c.arrow]} | ${cell(c.context)} |`)
  }
  return { ok: true, participants, calls, markdown: md.join('\n') }
}

// ───────────────────────── 4) ER 图 → 建表 SQL ─────────────────────────

export type SqlDialect = 'sqlite' | 'mysql' | 'postgres'

interface Col {
  name: string
  type: string
  sqlType: string
  pk: boolean
  fk: boolean
  uk: boolean
  comment: string
  notNull: boolean
  unique: boolean
  auto: boolean
  generated: boolean
}
interface Ent {
  name: string
  cols: Col[]
}
interface Fk {
  child: string
  col: string
  parent: string
  parentCol: string
  deferred: boolean
}

const RESERVED = new Set(
  'ORDER GROUP USER TABLE SELECT INSERT UPDATE DELETE FROM WHERE INDEX KEY PRIMARY FOREIGN REFERENCES CHECK DEFAULT LIMIT JOIN UNIQUE COLUMN CONSTRAINT AND OR NOT NULL IN IS AS BY ON TO VALUES CREATE DROP ALTER DESC ASC LIKE CASE WHEN THEN ELSE END UNION ALL DISTINCT HAVING SET'.split(' '),
)

function quoteName(name: string, d: SqlDialect): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED.has(name.toUpperCase())) return name
  return d === 'mysql' ? '`' + name.replace(/`/g, '``') + '`' : '"' + name.replace(/"/g, '""') + '"'
}

const IDX: Record<SqlDialect, number> = { sqlite: 0, mysql: 1, postgres: 2 }

function mapType(raw: string, d: SqlDialect): { sql: string; known: boolean } {
  const m = /^([A-Za-z_]+)\s*(?:\(([^)]*)\))?$/.exec(raw.trim())
  if (!m) return { sql: raw.trim(), known: false }
  const base = m[1].toLowerCase()
  const arg = m[2]?.trim()
  const T = (a: string, b: string, c: string) => ({ sql: [a, b, c][IDX[d]], known: true })
  switch (base) {
    case 'string':
      return T('TEXT', 'VARCHAR(255)', 'VARCHAR(255)')
    case 'varchar':
      return T('TEXT', `VARCHAR(${arg ?? 255})`, `VARCHAR(${arg ?? 255})`)
    case 'char':
      return T('TEXT', `CHAR(${arg ?? 1})`, `CHAR(${arg ?? 1})`)
    case 'text':
      return T('TEXT', 'TEXT', 'TEXT')
    case 'int':
    case 'integer':
      return T('INTEGER', 'INT', 'INTEGER')
    case 'bigint':
      return T('INTEGER', 'BIGINT', 'BIGINT')
    case 'smallint':
      return T('INTEGER', 'SMALLINT', 'SMALLINT')
    case 'float':
      return T('REAL', 'FLOAT', 'REAL')
    case 'double':
      return T('REAL', 'DOUBLE', 'DOUBLE PRECISION')
    case 'decimal':
    case 'numeric':
      return T('NUMERIC', `DECIMAL(${arg ?? '10,2'})`, `NUMERIC(${arg ?? '10,2'})`)
    case 'date':
      return T('TEXT', 'DATE', 'DATE')
    case 'datetime':
    case 'timestamp':
      return T('TEXT', 'DATETIME', 'TIMESTAMP')
    case 'time':
      return T('TEXT', 'TIME', 'TIME')
    case 'boolean':
    case 'bool':
      return T('INTEGER', 'BOOLEAN', 'BOOLEAN')
    case 'uuid':
      return T('TEXT', 'CHAR(36)', 'UUID')
    case 'json':
      return T('TEXT', 'JSON', 'JSONB')
    default:
      return { sql: raw.trim(), known: false }
  }
}

const CARD = '(?:\\|\\||\\|o|o\\||\\}o|o\\{|\\}\\||\\|\\{)'
const REL_RE = new RegExp(`^("[^"]+"|\\S+)\\s+(${CARD})(--|\\.\\.)(${CARD})\\s+("[^"]+"|\\S+?)(?:\\s*:\\s*(.*))?$`)
const ENT_RE = /^("[^"]+"|[^\s{"]+)(?:\s*\[[^\]]*\])?\s*\{(.*)$/

const cardInfo = (tok: string) => ({ many: /[{}]/.test(tok), optional: tok.includes('o') })

/**
 * ER 图 → 建表 SQL。约定：
 * - 基数符号：`||` 恰好一个；`|o` `o|` 零或一；`}o` `o{` 零或多；`}|` `|{` 一或多。符号靠近哪个实体，就描述哪个实体的数量；
 * - 一对多：外键列 `<一方表名>_id` 放在“多”的一方，一方可选（o）时外键可空，否则 NOT NULL；自引用关系的外键一律可空；
 * - 一对一：外键放在“零或一”的一侧并加 UNIQUE；两侧都可选或都必选时拿不准，放在右侧并 warning；
 * - 多对多：中间表 `A_B`，两列外键联合主键；
 * - 实体里已写了同名（不分大小写）的外键列时直接复用，不再新增；
 * - 没写主键时自动加 id（sqlite: INTEGER PRIMARY KEY；mysql: INT AUTO_INCREMENT；postgres: SERIAL）；已声明的主键不加自增；
 * - 多个 PK 属性视为联合主键；外键只引用被引用表的第一个主键列；
 * - 表按依赖顺序输出；有环时 sqlite 保持内联外键（SQLite 允许引用稍后创建的表），mysql/postgres 用 ALTER TABLE 补外键，并 warning；
 * - 线型（实线/虚线）不影响 SQL；属性注释写成 `-- 注释`；
 * - 不支持：实体别名 `ENT["别名"]` 只保留实体名、一行多个属性、CHECK/默认值。
 */
export function erToSql(
  code: string,
  dialect: SqlDialect = 'sqlite',
): { ok: true; sql: string; warnings: string[] } | { ok: false; error: string } {
  const sp = splitDiagram(code)
  if (!sp.header) return { ok: false, error: '内容为空：请先写一张 ER 图（第一行为 erDiagram）' }
  if (kindOfHeader(sp.header) !== 'er') return { ok: false, error: '这不是 ER 图：第一行应为 erDiagram' }
  const d = dialect
  const warnings: string[] = []
  const warnSeen = new Set<string>()
  const warn = (w: string) => {
    if (!warnSeen.has(w)) {
      warnSeen.add(w)
      warnings.push(w)
    }
  }

  const ents = new Map<string, Ent>()
  const ent = (name: string): Ent => {
    let e = ents.get(name)
    if (!e) {
      e = { name, cols: [] }
      ents.set(name, e)
    }
    return e
  }
  const rels: Array<{ a: string; b: string; ca: ReturnType<typeof cardInfo>; cb: ReturnType<typeof cardInfo>; label: string }> = []
  const newCol = (name: string, type: string): Col => ({
    name, type, sqlType: '', pk: false, fk: false, uk: false, comment: '', notNull: false, unique: false, auto: false, generated: false,
  })

  // ── 解析 ──
  let cur: Ent | null = null
  const addAttr = (text: string) => {
    const tokens = text.match(/"[^"]*"|[^\s,]+|,/g) ?? []
    if (tokens.length === 0) return
    if (tokens.length < 2) {
      warn(`实体 ${cur!.name} 里无法识别的属性行已忽略：${text.trim()}`)
      return
    }
    const col = newCol(unquote(tokens[1] as string), tokens[0] as string)
    for (const t of tokens.slice(2)) {
      if (t.startsWith('"')) col.comment = unquote(t).replace(/\s+/g, ' ')
      else if (/^pk$/i.test(t)) col.pk = true
      else if (/^fk$/i.test(t)) col.fk = true
      else if (/^uk$/i.test(t)) col.uk = true
    }
    if (!cur!.cols.some((c) => c.name === col.name)) cur!.cols.push(col)
  }
  const feed = (rest: string) => {
    const noQuote = rest.replace(/"[^"]*"/g, '""').trim()
    const closed = noQuote.endsWith('}')
    let t = rest.trim()
    if (closed) t = t.slice(0, t.lastIndexOf('}'))
    if (t.trim()) addAttr(t)
    if (closed) cur = null
  }

  for (const raw of sp.body) {
    const line = raw.trim()
    if (!line || line.startsWith('%%')) continue
    if (cur) {
      feed(line)
      continue
    }
    let m = REL_RE.exec(line)
    if (m) {
      const a = unquote(m[1])
      const b = unquote(m[5])
      ent(a)
      ent(b)
      rels.push({ a, b, ca: cardInfo(m[2]), cb: cardInfo(m[4]), label: unquote(m[6] ?? '') })
      continue
    }
    m = ENT_RE.exec(line)
    if (m) {
      cur = ent(unquote(m[1]))
      feed(m[2])
      continue
    }
    if (/^(direction|title|style|classDef|class|accTitle|accDescr)\b/i.test(line)) continue
    if (/^("[^"]+"|[^\s{}"]+)$/.test(line)) {
      ent(unquote(line))
      continue
    }
    warn(`无法识别的行已忽略：${line}`)
  }
  if (ents.size === 0) return { ok: false, error: 'ER 图里没有找到任何实体或关系' }

  // ── 主键与类型 ──
  const intType = mapType('int', d).sql
  for (const e of ents.values()) {
    if (!e.cols.some((c) => c.pk)) {
      const idCol = e.cols.find((c) => c.name.toLowerCase() === 'id')
      if (idCol) {
        idCol.pk = true
        warn(`表 ${e.name} 没有标主键，已把已有的 id 列当作主键`)
      } else {
        const c = newCol('id', 'int')
        c.pk = true
        c.auto = true
        e.cols.unshift(c)
      }
    }
    for (const c of e.cols) {
      if (c.auto) c.sqlType = intType
      else {
        const t = mapType(c.type, d)
        c.sqlType = t.sql
        if (!t.known) warn(`表 ${e.name} 的列 ${c.name} 的类型 ${c.type} 无法识别，已原样输出`)
      }
      if (c.uk) c.unique = true
    }
  }
  const pkOf = (e: Ent): Col => {
    const pks = e.cols.filter((c) => c.pk)
    if (pks.length > 1) warn(`表 ${e.name} 是联合主键，被引用时只引用第一个主键列 ${pks[0].name}`)
    return pks[0]
  }

  // ── 关系 → 外键 / 中间表 ──
  const fks: Fk[] = []
  const junctions: Ent[] = []
  const fkNote = new Map<string, string>()
  const addFk = (childName: string, parentName: string, nullable: boolean, unique: boolean, label: string) => {
    const child = ents.get(childName)!
    const parent = ents.get(parentName)!
    const pk = pkOf(parent)
    let colName = `${parent.name}_id`
    let col = child.cols.find((c) => c.name.toLowerCase() === colName.toLowerCase())
    if (col?.generated) {
      let k = 2
      while (child.cols.some((c) => c.name.toLowerCase() === `${parent.name}_${k}_id`.toLowerCase())) k++
      colName = `${parent.name}_${k}_id`
      warn(`表 ${child.name} 与 ${parent.name} 之间有多条关系，额外的外键列命名为 ${colName}`)
      col = undefined
    }
    if (!col) {
      col = newCol(colName, 'int')
      col.sqlType = pk.sqlType
      col.generated = true
      col.notNull = !nullable
      col.unique = unique
      col.comment = label
      child.cols.push(col)
    }
    col.fk = true
    fks.push({ child: child.name, col: col.name, parent: parent.name, parentCol: pk.name, deferred: false })
  }
  for (const r of rels) {
    if (r.ca.many && r.cb.many) {
      const a = ents.get(r.a)!
      const b = ents.get(r.b)!
      const pa = pkOf(a)
      const pb = pkOf(b)
      let name = `${a.name}_${b.name}`
      while (ents.has(name) || junctions.some((j) => j.name === name)) name += '_link'
      const same = a.name === b.name
      const ca = newCol(same ? `${a.name}_id_1` : `${a.name}_id`, 'int')
      const cb = newCol(same ? `${b.name}_id_2` : `${b.name}_id`, 'int')
      for (const [c, p] of [[ca, pa], [cb, pb]] as Array<[Col, Col]>) {
        c.sqlType = p.sqlType
        c.pk = true
        c.fk = true
        c.notNull = true
        c.generated = true
      }
      const j: Ent = { name, cols: [ca, cb] }
      junctions.push(j)
      fks.push({ child: name, col: ca.name, parent: a.name, parentCol: pa.name, deferred: false })
      fks.push({ child: name, col: cb.name, parent: b.name, parentCol: pb.name, deferred: false })
    } else if (r.ca.many || r.cb.many) {
      // “多”的一方持有外键，指向“一”的一方
      const [child, parent, pc] = r.ca.many ? [r.a, r.b, r.cb] : [r.b, r.a, r.ca]
      addFk(child, parent, child === parent ? true : pc.optional, false, r.label)
    } else {
      // 一对一
      let child: string
      let parent: string
      let pOpt: boolean
      if (r.cb.optional !== r.ca.optional) {
        if (r.cb.optional) [child, parent, pOpt] = [r.b, r.a, r.ca.optional]
        else [child, parent, pOpt] = [r.a, r.b, r.cb.optional]
      } else {
        ;[child, parent, pOpt] = [r.b, r.a, r.ca.optional]
        warn(`一对一关系 ${r.a} 与 ${r.b} 两侧的“零或一”情况相同，无法判断外键放哪边，已放在右侧 ${r.b}`)
      }
      addFk(child, parent, child === parent ? true : pOpt, true, r.label)
    }
  }
  const fkKeys = new Set(fks.map((f) => `${f.child} ${f.col}`))
  for (const c of ents.values()) {
    for (const col of c.cols) {
      if (col.fk && !fkKeys.has(`${c.name} ${col.name}`)) {
        warn(`表 ${c.name} 的列 ${col.name} 标了 FK，但没有对应的关系线，已按普通列生成`)
      }
    }
  }
  void fkNote

  // ── 按依赖排序 ──
  const all = [...ents.values(), ...junctions]
  const deps = new Map<string, Set<string>>()
  for (const t of all) deps.set(t.name, new Set())
  for (const f of fks) if (f.child !== f.parent) deps.get(f.child)!.add(f.parent)
  const done: Ent[] = []
  const doneSet = new Set<string>()
  {
    // Kahn 算法，O(表数 + 依赖数)。为保持输出顺序与原实现一致（同一批里按原顺序、
    // 一张表被放行后，原来「同一轮后面」的表也会马上被放行），用「按原下标取最小」的就绪堆等价替代：
    // 这里用就绪标记 + 指针扫描，每张表最多被检查常数次。
    const index = new Map<string, number>()
    all.forEach((t, i) => index.set(t.name, i))
    const waiting = new Map<string, number>()
    const dependents = new Map<string, string[]>()
    for (const t of all) {
      waiting.set(t.name, deps.get(t.name)!.size)
      for (const p of deps.get(t.name)!) {
        let l = dependents.get(p)
        if (!l) dependents.set(p, (l = []))
        l.push(t.name)
      }
    }
    const ready = new Array<boolean>(all.length).fill(false)
    all.forEach((t, i) => { if (waiting.get(t.name) === 0) ready[i] = true })
    // 原实现的一轮是「从头到尾扫一遍，扫到时已就绪的就放行」，放行会立刻让后面的表就绪。
    // 所以下一张放行的表，总是「当前扫描位置之后最近的就绪表」；扫到尾再回到开头。
    let pos = 0
    let placed = 0
    let idle = 0
    while (placed < all.length && idle <= all.length) {
      if (pos >= all.length) pos = 0
      const t = all[pos]
      if (ready[pos] && !doneSet.has(t.name)) {
        done.push(t)
        doneSet.add(t.name)
        placed++
        idle = 0
        for (const c of dependents.get(t.name) ?? []) {
          const left = (waiting.get(c) as number) - 1
          waiting.set(c, left)
          if (left === 0) ready[index.get(c) as number] = true
        }
      } else idle++
      pos++
    }
  }
  const left = all.filter((t) => !doneSet.has(t.name))
  if (left.length) {
    const names = left.map((t) => t.name).join('、')
    warn(
      d === 'sqlite'
        ? `表之间存在循环外键依赖（${names}）：SQLite 允许外键引用稍后创建的表，已保持内联外键`
        : `表之间存在循环外键依赖（${names}）：已先建表，再用 ALTER TABLE 补上外键`,
    )
    if (d !== 'sqlite') {
      const l = new Set(left.map((t) => t.name))
      for (const f of fks) if (f.child !== f.parent && l.has(f.child) && l.has(f.parent)) f.deferred = true
    }
    done.push(...left)
  }

  // ── 输出 ──
  const q = (n: string) => quoteName(n, d)
  const out: string[] = [`-- 由 Mermaid ER 图生成（方言：${d}）`]
  // 按子表建索引：原来每张表都扫一遍全部外键，N 张表 × N 条外键是 O(N²)
  const fksByChild = new Map<string, Fk[]>()
  for (const f of fks) {
    let l = fksByChild.get(f.child)
    if (!l) fksByChild.set(f.child, (l = []))
    l.push(f)
  }
  for (const t of done) {
    const pks = t.cols.filter((c) => c.pk)
    const composite = pks.length > 1
    const items: Array<{ text: string; comment: string }> = []
    for (const c of t.cols) {
      let def = `${q(c.name)} ${c.sqlType}`
      if (c.auto) {
        def = d === 'mysql' ? `${q(c.name)} INT AUTO_INCREMENT PRIMARY KEY` : d === 'postgres' ? `${q(c.name)} SERIAL PRIMARY KEY` : `${q(c.name)} INTEGER PRIMARY KEY`
      } else {
        if (c.pk && !composite) def += ' PRIMARY KEY'
        else if (c.notNull || (c.pk && composite)) def += ' NOT NULL'
        if (c.unique) def += ' UNIQUE'
      }
      items.push({ text: def, comment: c.comment })
    }
    if (composite) items.push({ text: `PRIMARY KEY (${pks.map((c) => q(c.name)).join(', ')})`, comment: '' })
    for (const f of fksByChild.get(t.name) ?? []) {
      if (!f.deferred) {
        items.push({ text: `FOREIGN KEY (${q(f.col)}) REFERENCES ${q(f.parent)} (${q(f.parentCol)})`, comment: '' })
      }
    }
    out.push('', `CREATE TABLE ${q(t.name)} (`)
    items.forEach((it, i) => {
      out.push(`  ${it.text}${i < items.length - 1 ? ',' : ''}${it.comment ? ` -- ${it.comment}` : ''}`)
    })
    out.push(');')
  }
  const deferred = fks.filter((f) => f.deferred)
  if (deferred.length) {
    out.push('', '-- 循环依赖的外键')
    for (const f of deferred) {
      out.push(
        `ALTER TABLE ${q(f.child)} ADD CONSTRAINT ${q(`fk_${f.child}_${f.col}`)} FOREIGN KEY (${q(f.col)}) REFERENCES ${q(f.parent)} (${q(f.parentCol)});`,
      )
    }
  }
  return { ok: true, sql: out.join('\n') + '\n', warnings }
}

// ───────────────────────── 5) 起始模板 ─────────────────────────

export const STARTERS: Record<'flowchart' | 'state' | 'mindmap' | 'sequence' | 'er', { zh: string; en: string }> = {
  flowchart: {
    zh: `flowchart TD
  A[出题] --> B{学生是否作答?}
  B -->|是| C[评分]
  B -->|否| D[提醒作答]
  D --> B
  C --> E([结束])`,
    en: `flowchart TD
  A[Ask question] --> B{Student answered?}
  B -->|yes| C[Grade]
  B -->|no| D[Send reminder]
  D --> B
  C --> E([Done])`,
  },
  state: {
    zh: `stateDiagram-v2
  [*] --> 出题中
  出题中 --> 等待作答 : 题目已发出
  等待作答 --> 已评分 : 提交答案
  等待作答 --> 人工介入 : 学生求助
  人工介入 --> 等待作答 : 老师回复
  已评分 --> [*]`,
    en: `stateDiagram-v2
  [*] --> Generating
  Generating --> WaitingAnswer : question sent
  WaitingAnswer --> Graded : answer submitted
  WaitingAnswer --> HumanReview : student asks for help
  HumanReview --> WaitingAnswer : teacher replied
  Graded --> [*]`,
  },
  mindmap: {
    zh: `mindmap
  root((学生答题助手))
    出题
      按知识点出题
      难度自适应
    作答
      限时作答
      中途求助
    评分
      自动评分
      老师复核`,
    en: `mindmap
  root((Answer Assistant))
    Questions
      By topic
      Adaptive difficulty
    Answering
      Timed answers
      Ask for help
    Grading
      Auto grading
      Teacher review`,
  },
  sequence: {
    zh: `sequenceDiagram
  actor S as 学生
  participant A as 助手
  participant T as 老师
  participant API as 后端接口
  S->>A: 提交答案
  A->>API: 请求评分
  API-->>A: 返回分数
  alt 分数低于 60
    A->>T: 请求人工复核
    T-->>A: 复核意见
  end
  A-->>S: 展示结果`,
    en: `sequenceDiagram
  actor S as Student
  participant A as Assistant
  participant T as Teacher
  participant API as Backend API
  S->>A: Submit answer
  A->>API: Request grading
  API-->>A: Return score
  alt score below 60
    A->>T: Request manual review
    T-->>A: Review comments
  end
  A-->>S: Show result`,
  },
  er: {
    zh: `erDiagram
  STUDENT ||--o{ ENROLLMENT : 选课
  COURSE ||--o{ ENROLLMENT : 被选
  STUDENT {
    int id PK
    string name "姓名"
    string email UK "邮箱"
  }
  COURSE {
    int id PK
    string title "课程名"
    int credit "学分"
  }
  ENROLLMENT {
    int student_id PK, FK
    int course_id PK, FK
    float score "成绩"
    date enrolled_at "选课日期"
  }`,
    en: `erDiagram
  STUDENT ||--o{ ENROLLMENT : enrolls
  COURSE ||--o{ ENROLLMENT : has
  STUDENT {
    int id PK
    string name "full name"
    string email UK "email address"
  }
  COURSE {
    int id PK
    string title "course title"
    int credit "credits"
  }
  ENROLLMENT {
    int student_id PK, FK
    int course_id PK, FK
    float score "grade"
    date enrolled_at "enrollment date"
  }`,
  },
}

/**
 * 「新建」用的空白骨架：只有该类型的开头一行（和必要的最小声明），没有任何示例内容。
 * 空白图让 Mermaid 渲染不出东西，页面会提示「还没有内容」，这是预期的；detectKind 仍能认出类型。
 */
export const BLANKS: Record<'flowchart' | 'state' | 'mindmap' | 'sequence' | 'er', string> = {
  flowchart: 'flowchart TD',
  state: 'stateDiagram-v2',
  mindmap: 'mindmap\n  root((主题))',
  sequence: 'sequenceDiagram',
  er: 'erDiagram',
}
