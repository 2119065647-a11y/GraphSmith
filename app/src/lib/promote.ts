import type { Workspace } from './types.ts'
import { createDrawerChild, updateFlow, setSubflow } from './store.ts'
import type { Env } from './store.ts'
import { parseFlowchart } from './graph.ts'
import { detectKind } from './diagrams.ts'

/** 新子节点的初始内容：开始 → 结束。满足「单入口单出口」，所以建出来立刻就能被展开、被导出 */
export const SKELETON_CODE = 'flowchart TD\n  S([开始]) --> E([结束])'

export type PromoteResult = { ok: true; ws: Workspace; childId: string } | { ok: false; reason: string }

/**
 * 把主图里的某个节点「变成子节点」：
 * 1. 在这张图的抽屉里新建一张子图，名字取自节点上的文字，内容是「开始 → 结束」骨架；
 * 2. 把这个节点链接到那张子图（主图的源码一个字都不改，节点原样留在图上）；
 * 3. 切换到新子图，用户可以直接往里面画。
 *
 * 只能在顶层主图上做（抽屉只有一层），只支持流程图，同一个节点不能重复建。
 */
export function promoteNodeToChild(ws: Workspace, flowId: string, nodeId: string, env?: Env): PromoteResult {
  const flow = ws.flows.find((f) => f.id === flowId)
  if (!flow) return { ok: false, reason: '当前流程不存在' }
  if (flow.parentId) return { ok: false, reason: '抽屉只有一层：子节点里的节点不能再变成子节点，更深的结构请用「子流程」链接' }
  if (detectKind(flow.code) !== 'flowchart') return { ok: false, reason: '只有流程图里的节点才能变成子节点' }
  const node = parseFlowchart(flow.code).nodes.find((n) => n.id === nodeId)
  if (!node) return { ok: false, reason: `找不到节点「${nodeId}」，可能刚被删除了` }
  if (flow.subflows[nodeId]) return { ok: false, reason: '这个节点已经有子流程了，直接点「进入子流程」就行' }

  const name = (node.label || node.id).trim() || node.id
  const made = createDrawerChild(ws, flowId, name, env)
  if (!made.ok) return made
  let next = updateFlow(made.ws, made.id, { code: SKELETON_CODE }, env)
  const linked = setSubflow(next, flowId, nodeId, made.id)
  if (!linked.ok) return { ok: false, reason: linked.reason }
  next = { ...linked.ws, activeId: made.id }
  return { ok: true, ws: next, childId: made.id }
}
