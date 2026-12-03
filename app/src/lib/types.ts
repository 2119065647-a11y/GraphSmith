/**
 * 各模块共用的数据类型。这是并行开发的“契约”，改动前要先确认不会破坏别的模块。
 */

/** 一张图（一个流程）。`id` 一经创建不再改变，别的流程用它来引用这张图 */
export interface Flow {
  id: string
  name: string
  /** Mermaid 源码（flowchart） */
  code: string
  /** 这张图对应的业务描述 */
  description: string
  /** 节点编号 → 子图编号。主图只存链接，不复制子图内容 */
  subflows: Record<string, string>
  /** 是否作为“子流程”使用（只影响列表里的展示，不影响能否单独打开） */
  isSub?: boolean
  /**
   * 抽屉：这张图属于哪个主节点（主图）的抽屉。没有就是顶层主节点。
   * 只允许一层：抽屉里的子节点自己不能再有抽屉（更深的嵌套用「子流程」链接表达）。
   */
  parentId?: string
  createdAt: number
  updatedAt: number
}

/** 整个存档 */
export interface Workspace {
  version: 1
  flows: Flow[]
  /** 当前打开的流程 id */
  activeId: string
  /** 最近删除（可反悔），最多保留若干条 */
  trash: Array<{ flow: Flow; deletedAt: number }>
}

/** 键值存储接口：浏览器里用 localStorage，测试里用内存对象 */
export interface KVStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 代码里的一段行区间（从 1 开始，含两端） */
export interface LineRange {
  from: number
  to: number
}

/** 带“节点对应哪几行”信息的生成结果，用于点击节点时高亮 */
export interface GeneratedCode {
  text: string
  /** 节点编号 → 该节点相关的所有行区间 */
  nodeRanges: Record<string, LineRange[]>
  /** 连线键（`from->to#序号`）→ 对应行区间 */
  edgeRanges: Record<string, LineRange[]>
}

/** 模板节点的种类。图里用样式类 `:::tpl_xxx` 标记 */
export type TemplateKind = 'llm' | 'condition' | 'tool' | 'retrieval' | 'human' | 'start' | 'end'

export const MAX_SUBFLOW_DEPTH = 3
