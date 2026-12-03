/**
 * 多流程存档与子图引用的纯逻辑。不依赖浏览器：存储通过 KVStorage 注入，
 * id 与时间也可注入，便于在 node 里确定性地测试。所有流程操作都返回新对象，不原地修改。
 */
import type { Flow, KVStorage, Workspace } from './types.ts'
import { MAX_SUBFLOW_DEPTH } from './types.ts'

export const STORAGE_KEY = 'studio.workspace'
export const MAX_TRASH = 20
const BACKUP_FORMAT = 'graphsmith-backup'

/** 可注入的依赖：id 生成器与当前时间 */
export interface Env {
  genId?: () => string
  now?: () => number
  /** 界面语言：决定新建流程的默认名（流程N / Flow N）和副本后缀。已存的名字不会被改动 */
  lang?: 'zh' | 'en'
}

export interface LinkRef {
  flowId: string
  flowName: string
  nodeId: string
}
export type SaveResult = { ok: true } | { ok: false; error: string }
export type DeleteResult = { ok: true; ws: Workspace } | { ok: false; reason: string; usedBy: LinkRef[] }
export type LinkResult = { ok: true; ws: Workspace } | { ok: false; reason: string }
export type ImportResult = { ok: true; ws: Workspace; droppedLinks: number } | { ok: false; error: string }

/** 默认 id：优先 crypto.randomUUID，否则用时间戳加随机数 */
export function defaultGenId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}
const idOf = (env?: Env) => (env?.genId ?? defaultGenId)
const nowOf = (env?: Env) => (env?.now ?? Date.now)

/** 取一个不与 taken 重名的名字：先用 base，重名则 base (2)、base (3)… */
function uniqueName(base: string, taken: string[] | Set<string>): string {
  const has = (x: string) => (taken instanceof Set ? taken.has(x) : taken.includes(x))
  if (!has(base)) return base
  for (let n = 2; ; n++) {
    const c = `${base} (${n})`
    if (!has(c)) return c
  }
}

/** 取最小的不重名「流程N」 */
function nextDefaultName(flows: Flow[], lang: 'zh' | 'en' = 'zh'): string {
  const taken = new Set(flows.map((f) => f.name))
  const base = lang === 'en' ? 'Flow ' : '流程'
  for (let n = 1; ; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`
}

const BLANK_FLOWCHART = 'flowchart TD'

function emptyFlow(name: string, env?: Env): Flow {
  const t = nowOf(env)()
  // 默认就是空白流程图：空字符串没有图类型，页面里「添加节点」「从抽屉添加」等流程图专属控件会整个不出现
  return { id: idOf(env)(), name, code: BLANK_FLOWCHART, description: '', subflows: {}, createdAt: t, updatedAt: t }
}

function freshWorkspace(env?: Env): Workspace {
  const f = emptyFlow(env?.lang === 'en' ? 'Flow 1' : '流程1', env)
  return { version: 1, flows: [f], activeId: f.id, trash: [] }
}

// ───────────── 数据清洗（读档与导入共用） ─────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 把任意值尽量修成合法 Flow；缺 id 则判为无效 */
function sanitizeFlow(raw: unknown): Flow | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || raw.id === '') return null
  const subflows: Record<string, string> = {}
  if (isObj(raw.subflows)) {
    for (const [k, v] of Object.entries(raw.subflows)) if (typeof v === 'string' && v !== '') subflows[k] = v
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const f: Flow = {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name : '未命名流程',
    code: typeof raw.code === 'string' ? raw.code : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    subflows,
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
  }
  if (typeof raw.isSub === 'boolean') f.isSub = raw.isSub
  if (typeof raw.parentId === 'string' && raw.parentId !== '') f.parentId = raw.parentId
  return f
}

/** 清洗整个存档；没有任何可用流程时返回 null */
function sanitizeWorkspace(raw: unknown): Workspace | null {
  if (!isObj(raw) || raw.version !== 1 || !Array.isArray(raw.flows)) return null
  const seen = new Set<string>()
  const flows: Flow[] = []
  for (const r of raw.flows) {
    const f = sanitizeFlow(r)
    if (f && !seen.has(f.id)) {
      seen.add(f.id)
      flows.push(f)
    }
  }
  if (flows.length === 0) return null
  repairParents(flows)
  const trash: Workspace['trash'] = []
  if (Array.isArray(raw.trash)) {
    for (const t of raw.trash) {
      if (!isObj(t)) continue
      const f = sanitizeFlow(t.flow)
      if (f && typeof t.deletedAt === 'number') trash.push({ flow: f, deletedAt: t.deletedAt })
    }
  }
  const activeId = typeof raw.activeId === 'string' && seen.has(raw.activeId) ? raw.activeId : flows[0].id
  return { version: 1, flows, activeId, trash: trash.slice(0, MAX_TRASH) }
}

/**
 * 修复抽屉关系：parentId 只能指向「存在的顶层流程」。
 * 指向不存在的、指向自己、指向另一个子节点（会形成第二层）的，一律变回顶层。原地修改。
 */
function repairParents(flows: Flow[]): void {
  const byId = new Map(flows.map((f) => [f.id, f]))
  // 先收集“合法的顶层”：本身没有 parentId，或 parentId 非法的
  const isValidParent = (id: string, self: string) => {
    const p = byId.get(id)
    return !!p && id !== self && !p.parentId
  }
  for (const f of flows) {
    if (f.parentId && !isValidParent(f.parentId, f.id)) delete f.parentId
  }
  // 再扫一遍：上一步删掉某些 parentId 之后，可能有人指向了刚刚变成顶层以外的子节点
  for (const f of flows) {
    if (f.parentId) {
      const p = byId.get(f.parentId)
      if (!p || p.parentId) delete f.parentId
    }
  }
}

/** 某主节点抽屉里的子节点（按在列表中的顺序） */
export function childrenOf(ws: Workspace, parentId: string): Flow[] {
  return ws.flows.filter((f) => f.parentId === parentId)
}

export type DrawerResult = { ok: true; ws: Workspace; id: string } | { ok: false; reason: string }

/** 在主节点的抽屉里新建一个子节点（空图），并切换过去。只允许一层抽屉 */
export function createDrawerChild(ws: Workspace, parentId: string, name: string, env?: Env): DrawerResult {
  const parent = ws.flows.find((f) => f.id === parentId)
  if (!parent) return { ok: false, reason: '要放进的主节点不存在' }
  if (parent.parentId) return { ok: false, reason: '抽屉只有一层：子节点里不能再建抽屉，更深的结构请用「子流程」链接' }
  const clean = name.trim()
  if (!clean) return { ok: false, reason: '子节点名字不能为空' }
  const siblings = childrenOf(ws, parentId).map((f) => f.name)
  const f = emptyFlow(uniqueName(clean, siblings), env)
  f.parentId = parentId
  f.isSub = true
  // 子节点紧跟在它主节点的最后一个子节点（没有就是主节点本身）后面，列表里保持成组
  const last = lastIndexOfGroup(ws.flows, parentId)
  const flows = [...ws.flows.slice(0, last + 1), f, ...ws.flows.slice(last + 1)]
  return { ok: true, ws: { ...ws, flows, activeId: f.id }, id: f.id }
}

function lastIndexOfGroup(flows: Flow[], parentId: string): number {
  let last = flows.findIndex((f) => f.id === parentId)
  flows.forEach((f, i) => {
    if (f.parentId === parentId) last = Math.max(last, i)
  })
  return last
}

/** 把一张已有的顶层流程放进某主节点的抽屉。放进自己、放进子节点、自己带着抽屉时都拒绝 */
export function moveToDrawer(ws: Workspace, flowId: string, parentId: string): DrawerResult {
  const f = ws.flows.find((x) => x.id === flowId)
  const p = ws.flows.find((x) => x.id === parentId)
  if (!f || !p) return { ok: false, reason: '流程不存在' }
  if (flowId === parentId) return { ok: false, reason: '不能把流程放进自己的抽屉' }
  if (p.parentId) return { ok: false, reason: '抽屉只有一层：不能放进子节点里' }
  if (childrenOf(ws, flowId).length > 0) return { ok: false, reason: '这个流程自己带着抽屉，放进别人的抽屉会变成两层，请先清空它的抽屉' }
  const without = ws.flows.filter((x) => x.id !== flowId)
  const moved: Flow = { ...f, parentId, isSub: true }
  const last = lastIndexOfGroup(without, parentId)
  const flows = [...without.slice(0, last + 1), moved, ...without.slice(last + 1)]
  return { ok: true, ws: { ...ws, flows }, id: flowId }
}

// ───────────── 存档读写 ─────────────

/** 读取存档。任何坏数据都修复成可用状态，永不抛错 */
export function loadWorkspace(storage: KVStorage, env?: Env): Workspace {
  try {
    const text = storage.getItem(STORAGE_KEY)
    if (text) {
      const ws = sanitizeWorkspace(JSON.parse(text))
      if (ws) return ws
    }
  } catch {
    // 读取或解析失败：落到下面的新建
  }
  return freshWorkspace(env)
}

/** 写入存档。失败（如存储已满）返回 ok:false，不抛 */
export function saveWorkspace(storage: KVStorage, ws: Workspace): SaveResult {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(ws))
    return { ok: true }
  } catch {
    return { ok: false, error: '保存失败：浏览器存储空间已满或不可用，请先导出备份并清理不用的流程' }
  }
}

// ───────────── 流程操作 ─────────────

const replaceFlow = (ws: Workspace, id: string, fn: (f: Flow) => Flow): Workspace => ({
  ...ws,
  flows: ws.flows.map((f) => (f.id === id ? fn(f) : f)),
})

/** 新建空流程（名字「流程N」），并设为当前流程 */
export function createFlow(ws: Workspace, env?: Env): Workspace {
  const f = emptyFlow(nextDefaultName(ws.flows, env?.lang), env)
  return { ...ws, flows: [...ws.flows, f], activeId: f.id }
}

/** 重命名。名字为空（去掉首尾空白后）则原样返回；重名自动加序号 */
export function renameFlow(ws: Workspace, flowId: string, name: string): Workspace {
  const trimmed = name.trim()
  if (trimmed === '' || !ws.flows.some((f) => f.id === flowId)) return ws
  const taken = ws.flows.filter((f) => f.id !== flowId).map((f) => f.name)
  const finalName = uniqueName(trimmed, taken)
  return replaceFlow(ws, flowId, (f) => (f.name === finalName ? f : { ...f, name: finalName }))
}

/**
 * 复制流程：名字加「副本」，id 重新生成；复制出的流程设为当前。
 * - 复制主节点：抽屉里的子节点一起复制，副本子节点的 parentId 指向新主节点，
 *   且新主图里指向这些子节点的链接，改成指向复制出来的子节点（这样改副本不会动原件）。
 * - 复制抽屉里的子节点：副本留在同一个抽屉里。
 */
export function duplicateFlow(ws: Workspace, flowId: string, env?: Env): Workspace {
  const src = ws.flows.find((f) => f.id === flowId)
  if (!src) return ws
  const t = nowOf(env)()
  const genId = idOf(env)
  const copy: Flow = {
    ...src,
    id: genId(),
    name: uniqueName(env?.lang === 'en' ? `${src.name} copy` : `${src.name} 副本`, ws.flows.map((f) => f.name)),
    subflows: { ...src.subflows },
    createdAt: t,
    updatedAt: t,
  }
  const kids = src.parentId ? [] : childrenOf(ws, src.id)
  const kidCopies: Flow[] = []
  const idMap = new Map<string, string>()
  for (const k of kids) {
    const nk: Flow = { ...k, id: genId(), parentId: copy.id, subflows: { ...k.subflows }, createdAt: t, updatedAt: t }
    idMap.set(k.id, nk.id)
    kidCopies.push(nk)
  }
  // 抽屉子节点之间、以及主图对它们的链接，统一改指向副本
  for (const f of [copy, ...kidCopies]) {
    for (const [node, sub] of Object.entries(f.subflows)) {
      const mapped = idMap.get(sub)
      if (mapped) f.subflows[node] = mapped
    }
  }
  const flows = [...ws.flows]
  const at = src.parentId ? lastIndexOfGroup(flows, src.parentId) : flows.length - 1
  flows.splice(at + 1, 0, copy, ...kidCopies)
  return { ...ws, flows, activeId: copy.id }
}

/**
 * 删除流程：放入回收站（最多 MAX_TRASH 条）。
 * - 被别的流程引用时拒绝；
 * - 删除主节点时，它抽屉里的子节点一起进回收站（不留孤儿）；若这些子节点被「抽屉以外」的流程引用，同样拒绝。
 */
export function deleteFlow(ws: Workspace, flowId: string, env?: Env): DeleteResult {
  const target = ws.flows.find((f) => f.id === flowId)
  if (!target) return { ok: false, reason: '要删除的流程不存在', usedBy: [] }
  const group = new Set<string>([flowId, ...(target.parentId ? [] : childrenOf(ws, flowId).map((f) => f.id))])
  const usedBy: LinkRef[] = []
  for (const id of group) usedBy.push(...referencesTo(ws, id).filter((r) => !group.has(r.flowId)))
  if (usedBy.length > 0) {
    return { ok: false, reason: `「${target.name}」正被其它流程当作子图使用，请先解除这些引用`, usedBy }
  }
  const idx = ws.flows.findIndex((f) => f.id === flowId)
  const removed = ws.flows.filter((f) => group.has(f.id))
  let flows = ws.flows.filter((f) => !group.has(f.id))
  let activeId = ws.activeId
  if (flows.length === 0) {
    const f = emptyFlow(env?.lang === 'en' ? 'Flow 1' : '流程1', env)
    flows = [f]
    activeId = f.id
  } else if (group.has(activeId)) {
    activeId = flows[Math.min(idx, flows.length - 1)].id
  }
  const at = nowOf(env)()
  // 主节点排在最前面，恢复时先恢复主节点，子节点才有地方挂
  const entries = removed.map((flow) => ({ flow, deletedAt: at }))
  const trash = [...entries, ...ws.trash].slice(0, MAX_TRASH)
  return { ok: true, ws: { ...ws, flows, activeId, trash } }
}

/**
 * 从回收站恢复，并设为当前流程。重名自动加序号；找不到则原样返回。
 * - 恢复主节点：回收站里属于它的抽屉子节点一起回来；
 * - 单独恢复子节点：它的主节点还在就回到原抽屉，不在了就变成顶层流程。
 */
export function restoreFromTrash(ws: Workspace, flowId: string, env?: Env): Workspace {
  const entry = ws.trash.find((t) => t.flow.id === flowId)
  if (!entry) return ws
  const isFirst = !entry.flow.parentId
  const alsoBack = isFirst ? ws.trash.filter((t) => t.flow.parentId === flowId) : []
  const take = [entry, ...alsoBack]
  const flows = [...ws.flows]
  const idMap = new Map<string, string>()
  const restored: Flow[] = []
  for (const e of take) {
    const clash = flows.some((f) => f.id === e.flow.id) || restored.some((f) => f.id === e.flow.id)
    const id = clash ? idOf(env)() : e.flow.id
    idMap.set(e.flow.id, id)
    const taken = [...flows, ...restored].filter((f) => f.parentId === e.flow.parentId || e === entry).map((f) => f.name)
    restored.push({ ...e.flow, id, subflows: { ...e.flow.subflows }, name: uniqueName(e.flow.name, taken) })
  }
  const first = restored[0]
  for (const f of restored) {
    if (f.parentId) {
      const pid = idMap.get(f.parentId) ?? f.parentId
      const parent = [...flows, ...restored].find((x) => x.id === pid)
      if (parent && !parent.parentId) f.parentId = pid
      else delete f.parentId
    }
    for (const [node, sub] of Object.entries(f.subflows)) {
      const mapped = idMap.get(sub)
      if (mapped) f.subflows[node] = mapped
    }
  }
  const gone = new Set(take.map((t) => t))
  return {
    ...ws,
    flows: [...flows, ...restored],
    activeId: first.id,
    trash: ws.trash.filter((t) => !gone.has(t)),
  }
}

/** 更新 code / description / subflows，并刷新 updatedAt */
export function updateFlow(
  ws: Workspace,
  flowId: string,
  patch: Partial<Pick<Flow, 'code' | 'description' | 'subflows'>>,
  env?: Env,
): Workspace {
  if (!ws.flows.some((f) => f.id === flowId)) return ws
  const t = nowOf(env)()
  return replaceFlow(ws, flowId, (f) => ({
    ...f,
    ...(patch.code !== undefined ? { code: patch.code } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.subflows !== undefined ? { subflows: { ...patch.subflows } } : {}),
    updatedAt: t,
  }))
}

/** 按给定 id 顺序重排；未知、重复的 id 忽略，漏掉的按原顺序补在最后 */
export function reorderFlows(ws: Workspace, orderedIds: string[]): Workspace {
  const byId = new Map(ws.flows.map((f) => [f.id, f]))
  const used = new Set<string>()
  const flows: Flow[] = []
  for (const id of orderedIds) {
    const f = byId.get(id)
    if (f && !used.has(id)) {
      used.add(id)
      flows.push(f)
    }
  }
  for (const f of ws.flows) if (!used.has(f.id)) flows.push(f)
  return { ...ws, flows }
}

/** 切换当前流程；id 不存在则原样返回 */
export function setActive(ws: Workspace, flowId: string): Workspace {
  if (!ws.flows.some((f) => f.id === flowId) || ws.activeId === flowId) return ws
  return { ...ws, activeId: flowId }
}

// ───────────── 子图引用 ─────────────

/** 所有引用了 subId 的 {流程, 节点} */
export function referencesTo(ws: Workspace, subId: string): LinkRef[] {
  const out: LinkRef[] = []
  for (const f of ws.flows) {
    for (const [nodeId, target] of Object.entries(f.subflows)) {
      if (target === subId) out.push({ flowId: f.id, flowName: f.name, nodeId })
    }
  }
  return out
}

/** 指向不存在的子图的链接 */
export function findOrphanLinks(ws: Workspace): Array<LinkRef & { subId: string }> {
  const ids = new Set(ws.flows.map((f) => f.id))
  const out: Array<LinkRef & { subId: string }> = []
  for (const f of ws.flows) {
    for (const [nodeId, subId] of Object.entries(f.subflows)) {
      if (!ids.has(subId)) out.push({ flowId: f.id, flowName: f.name, nodeId, subId })
    }
  }
  return out
}

/** 从 start 往下（子图方向）能走到的所有流程 id（含自己），容忍已有的环 */
function reachable(byId: Map<string, Flow>, start: string): Set<string> {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const id = stack.pop() as string
    if (seen.has(id)) continue
    seen.add(id)
    for (const sub of Object.values(byId.get(id)?.subflows ?? {})) stack.push(sub)
  }
  return seen
}

/** 以 id 为主图，向下最深的层数（自己算 1 层） */
function depthDown(byId: Map<string, Flow>, id: string, path: Set<string>): number {
  if (path.has(id)) return 0
  path.add(id)
  let best = 0
  for (const sub of Object.values(byId.get(id)?.subflows ?? {})) {
    if (byId.has(sub)) best = Math.max(best, depthDown(byId, sub, path))
  }
  path.delete(id)
  return best + 1
}

/** 到 id 为止，向上最深的层数（自己算 1 层） */
function depthUp(parents: Map<string, string[]>, id: string, path: Set<string>): number {
  if (path.has(id)) return 0
  path.add(id)
  let best = 0
  for (const p of parents.get(id) ?? []) best = Math.max(best, depthUp(parents, p, path))
  path.delete(id)
  return best + 1
}

/** 给 flowId 的 nodeId 节点挂子图 subId。自引用、成环、过深、子图不存在都会拒绝 */
export function setSubflow(ws: Workspace, flowId: string, nodeId: string, subId: string): LinkResult {
  const byId = new Map(ws.flows.map((f) => [f.id, f]))
  if (!byId.has(flowId)) return { ok: false, reason: '当前流程不存在' }
  if (!byId.has(subId)) return { ok: false, reason: '要挂接的子图不存在' }
  if (flowId === subId) return { ok: false, reason: '流程不能把自己当作子图' }
  if (reachable(byId, subId).has(flowId)) {
    return { ok: false, reason: '不能这样挂接：会形成循环引用（子图里又引用了当前流程）' }
  }
  // 先去掉该节点原有的链接再算深度，避免被旧链接干扰
  const old = byId.get(flowId) as Flow
  const rest = { ...old.subflows }
  delete rest[nodeId]
  const probe = new Map(byId)
  probe.set(flowId, { ...old, subflows: { ...rest, [nodeId]: subId } })
  const parents = new Map<string, string[]>()
  for (const f of probe.values()) {
    for (const sub of Object.values(f.subflows)) parents.set(sub, [...(parents.get(sub) ?? []), f.id])
  }
  const depth = depthUp(parents, flowId, new Set()) + depthDown(probe, subId, new Set())
  if (depth > MAX_SUBFLOW_DEPTH) {
    return { ok: false, reason: `嵌套层数过深：最多 ${MAX_SUBFLOW_DEPTH} 层（主图算第 1 层），这样挂接会达到 ${depth} 层` }
  }
  return { ok: true, ws: replaceFlow(ws, flowId, (f) => ({ ...f, subflows: { ...rest, [nodeId]: subId } })) }
}

/** 解除节点的子图链接 */
export function clearSubflow(ws: Workspace, flowId: string, nodeId: string): Workspace {
  const f = ws.flows.find((x) => x.id === flowId)
  if (!f || !(nodeId in f.subflows)) return ws
  return replaceFlow(ws, flowId, (x) => {
    const subflows = { ...x.subflows }
    delete subflows[nodeId]
    return { ...x, subflows }
  })
}

// ───────────── 备份 ─────────────

/** 导出为 JSON 字符串 */
export function exportBackup(ws: Workspace, env?: Env): string {
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: nowOf(env)(), workspace: ws }, null, 2)
}

/** 去掉指向 ids 之外的链接，返回新流程列表与丢弃数 */
function dropOrphans(flows: Flow[], ids: Set<string>): { flows: Flow[]; dropped: number } {
  let dropped = 0
  const out = flows.map((f) => {
    const subflows: Record<string, string> = {}
    for (const [k, v] of Object.entries(f.subflows)) {
      if (ids.has(v)) subflows[k] = v
      else dropped++
    }
    return { ...f, subflows }
  })
  return { flows: out, dropped }
}

/**
 * 导入备份。merge：导入的流程重新分配 id 后追加，链接同步重映射；
 * replace：整体替换。坏文件返回 ok:false；指向不存在流程的链接会被丢弃并计数。
 */
export function importBackup(json: string, ws: Workspace, mode: 'merge' | 'replace', env?: Env): ImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return { ok: false, error: '备份文件不是有效的 JSON，无法导入' }
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) return { ok: false, error: '这不是本工具导出的备份文件' }
  if (raw.version !== 1) return { ok: false, error: '备份文件版本不受支持，无法导入' }
  const imported = sanitizeWorkspace(raw.workspace)
  if (!imported) return { ok: false, error: '备份文件里没有可用的流程' }

  if (mode === 'replace') {
    const { flows, dropped } = dropOrphans(imported.flows, new Set(imported.flows.map((f) => f.id)))
    return { ok: true, ws: { ...imported, flows }, droppedLinks: dropped }
  }

  const genId = idOf(env)
  const used = new Set(ws.flows.map((f) => f.id))
  const idMap = new Map<string, string>()
  for (const f of imported.flows) {
    let nid = genId()
    while (used.has(nid)) nid = genId()
    used.add(nid)
    idMap.set(f.id, nid)
  }
  let dropped = 0
  const taken = new Set(ws.flows.map((f) => f.name))
  const added: Flow[] = imported.flows.map((f) => {
    const subflows: Record<string, string> = {}
    for (const [k, v] of Object.entries(f.subflows)) {
      const mapped = idMap.get(v)
      if (mapped) subflows[k] = mapped
      else dropped++
    }
    const name = uniqueName(f.name, taken)
    taken.add(name)
    const out: Flow = { ...f, id: idMap.get(f.id) as string, name, subflows }
    if (f.parentId) {
      const mapped = idMap.get(f.parentId)
      if (mapped) out.parentId = mapped
      else delete out.parentId
    }
    return out
  })
  return { ok: true, ws: { ...ws, flows: [...ws.flows, ...added] }, droppedLinks: dropped }
}
