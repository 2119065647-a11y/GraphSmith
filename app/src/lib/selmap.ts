/**
 * 画布选中的实体 id → 代码页里要高亮的「节点键 / 连线键」。纯函数，不碰 DOM，方便测试。
 *
 * 不同图类型，画布里的实体 id 前缀不一样：
 *   流程图   node:A            edge:A->B#0
 *   状态图   state:等待作答    trans:等待作答->评估答案#0     （起止点是 [*]）
 * 代码页（LangGraph / JSON）是由「转换成流程图后」的结果生成的，节点编号是 S1、S2…，
 * 所以状态图要先经 idOf 把状态名换成转换后的编号。
 */

export interface PickedKeys {
  nodes: string[]
  edges: string[]
}

export type StateIdOf = (stateId: string) => string

const EDGE_RE = /^(.*)->(.*)#(\d+)$/

/** 一条连线键 `起点->终点#序号`，两端各自换成转换后的编号 */
export function mapEdgeKey(key: string, idOf: StateIdOf): string {
  const m = EDGE_RE.exec(key)
  return m ? `${idOf(m[1])}->${idOf(m[2])}#${m[3]}` : key
}

/**
 * @param selection 画布当前选中的实体 id 列表
 * @param isState  当前是否状态图（需要把状态名换成转换后的编号）
 */
export function pickKeys(selection: readonly string[], isState: boolean, idOf: StateIdOf): PickedKeys {
  const nodes: string[] = []
  const edges: string[] = []
  for (const id of selection) {
    const colon = id.indexOf(':')
    if (colon < 0) continue
    const prefix = id.slice(0, colon)
    const rest = id.slice(colon + 1)
    if (prefix === 'node') nodes.push(isState ? idOf(rest) : rest)
    else if (prefix === 'edge') edges.push(isState ? mapEdgeKey(rest, idOf) : rest)
    // 状态图在画布里用 state: / trans: 前缀
    else if (prefix === 'state') nodes.push(idOf(rest))
    else if (prefix === 'trans') edges.push(mapEdgeKey(rest, idOf))
  }
  return { nodes, edges }
}
