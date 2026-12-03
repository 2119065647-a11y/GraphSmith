/**
 * 小弹框（如条件边的输入框）的摆放：只做几何计算，不碰 DOM，方便单独测试。
 * 目标：弹框紧挨着目标点（线的中点），但不盖住它；放不下就翻到另一侧；永远不出窗口。
 */

export interface Point {
  x: number
  y: number
}
export interface Size {
  w: number
  h: number
}
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

const GAP = 14
const MARGIN = 8

/** 弹框左上角的位置：默认在目标点右侧、垂直居中；右边放不下翻到左侧；上下收进窗口 */
export function placeBeside(target: Point, size: Size, view: Size): Point {
  let x = target.x + GAP
  if (x + size.w > view.w - MARGIN) x = target.x - GAP - size.w
  // 左右都放不下（窗口太窄）：贴左边留边，至少不出界
  x = Math.max(MARGIN, Math.min(x, view.w - MARGIN - size.w))
  let y = target.y - size.h / 2
  y = Math.max(MARGIN, Math.min(y, view.h - MARGIN - size.h))
  return { x, y }
}

const usable = (b: Box | null | undefined): b is Box => !!b && b.width > 0 && b.height > 0

/**
 * 一条线的“中点”：优先用线自己的包围盒；线的元素还没生成（重画需要时间）或是空的，
 * 就退而用两端节点中心点的中点（线一定从这里经过）。都没有返回 null。
 */
export function midpointOf(edge: Box | null, from: Box | null, to: Box | null): Point | null {
  if (usable(edge)) return { x: edge.left + edge.width / 2, y: edge.top + edge.height / 2 }
  if (usable(from) && usable(to)) {
    return {
      x: (from.left + from.width / 2 + to.left + to.width / 2) / 2,
      y: (from.top + from.height / 2 + to.top + to.height / 2) / 2,
    }
  }
  return null
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi))

/**
 * 弹框矩形和线的包围盒「重叠多少」。笔直的横线高是 0、竖线宽是 0，按「面积」算永远是 0，
 * 会把明明压在线上的弹框判成没压到。所以这里把线的框向外各扩 1px 再算（等价于给线一点粗细），
 * 返回值既能判断「碰没碰到」（> 0），也能比较「谁压得少」。
 */
const overlapArea = (p: Point, size: Size, b: Box): number => {
  const w = Math.min(p.x + size.w, b.left + b.width + 1) - Math.max(p.x, b.left - 1)
  const h = Math.min(p.y + size.h, b.top + b.height + 1) - Math.max(p.y, b.top - 1)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * 弹框要避开「整条线」，而不只是线的中点。
 * 横向布局（LR）里一条线又长又扁，中点右侧 14px 仍然在这条线的矩形里，弹框会压住线。
 * 做法：围绕线的整个包围盒，依次试 上方、下方、右侧、左侧 四个位置（都紧贴线，间隔 GAP），
 * 取第一个「完全不相交且没出窗口」的；四个都不行（线几乎铺满窗口），取重叠面积最小的。
 * 线的框还不存在（线正在重画）时，退回 anchor 旁边的老办法。
 */
export function placeAvoiding(edge: Box | null, size: Size, view: Size, anchor?: Point): Point {
  // 笔直的横线/竖线，包围盒有一边是 0，但它是真实存在的线（LR/TD 布局里最常见）：
  // 只有两边都是 0（还没画出来）或没有框，才退回老办法
  if (!edge || (edge.width <= 0 && edge.height <= 0)) return placeBeside(anchor ?? { x: view.w / 2, y: view.h / 2 }, size, view)
  const cx = edge.left + edge.width / 2
  const cy = edge.top + edge.height / 2
  // 沿线方向居中对齐；再收进窗口
  const fitX = (x: number) => clamp(x, MARGIN, view.w - MARGIN - size.w)
  const fitY = (y: number) => clamp(y, MARGIN, view.h - MARGIN - size.h)
  const candidates: Point[] = [
    { x: fitX(cx - size.w / 2), y: edge.top - GAP - size.h }, // 上
    { x: fitX(cx - size.w / 2), y: edge.top + edge.height + GAP }, // 下
    { x: edge.left + edge.width + GAP, y: fitY(cy - size.h / 2) }, // 右
    { x: edge.left - GAP - size.w, y: fitY(cy - size.h / 2) }, // 左
  ]
  const inView = (p: Point) => p.x >= MARGIN && p.y >= MARGIN && p.x + size.w <= view.w - MARGIN && p.y + size.h <= view.h - MARGIN
  for (const c of candidates) if (inView(c) && overlapArea(c, size, edge) === 0) return c
  // 都不行：把每个候选收进窗口后，取与线重叠最少的
  let best = { x: fitX(candidates[0].x), y: fitY(candidates[0].y) }
  let bestArea = overlapArea(best, size, edge)
  for (const c of candidates.slice(1)) {
    const q = { x: fitX(c.x), y: fitY(c.y) }
    const a = overlapArea(q, size, edge)
    if (a < bestArea) { best = q; bestArea = a }
  }
  return best
}
