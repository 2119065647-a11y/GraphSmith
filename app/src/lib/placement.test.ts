import { test } from 'node:test'
import assert from 'node:assert/strict'
import { midpointOf, placeBeside, placeAvoiding } from './placement.ts'

const SIZE = { w: 260, h: 170 }
const VIEW = { w: 2000, h: 1000 }

test('默认放在中点的右侧，垂直居中，并且不盖住中点', () => {
  const p = placeBeside({ x: 500, y: 400 }, SIZE, VIEW)
  assert.equal(p.x, 500 + 14)
  assert.equal(p.y, 400 - 85)
  assert.ok(p.x > 500, '弹框左边缘要在中点右边，不能盖住那条线')
})

test('右边放不下时翻到中点左侧', () => {
  const p = placeBeside({ x: 1900, y: 400 }, SIZE, VIEW)
  assert.equal(p.x, 1900 - 14 - 260)
  assert.ok(p.x + SIZE.w < 1900, '翻到左侧后右边缘仍在中点左边')
})

test('贴着上下边缘时，纵向收进窗口内', () => {
  assert.equal(placeBeside({ x: 500, y: 10 }, SIZE, VIEW).y, 8)
  assert.equal(placeBeside({ x: 500, y: 995 }, SIZE, VIEW).y, 1000 - 170 - 8)
})

test('窗口太窄左右都放不下时，也不能跑出窗口', () => {
  const p = placeBeside({ x: 150, y: 400 }, SIZE, { w: 300, h: 800 })
  assert.ok(p.x >= 8 && p.x + 260 <= 300 - 8 + 0.0001 || p.x === 8, '至少左边缘不出界')
  assert.ok(p.x >= 8)
})

test('窗口比弹框还小：退到左上角留边，不出现负数', () => {
  const p = placeBeside({ x: 50, y: 50 }, SIZE, { w: 200, h: 100 })
  assert.equal(p.x, 8)
  assert.equal(p.y, 8)
})

test('midpointOf：优先用线本身的包围盒，其次用两个节点的中点', () => {
  const edge = { left: 100, top: 200, width: 40, height: 100 }
  const a = { left: 80, top: 150, width: 80, height: 50 }
  const b = { left: 80, top: 350, width: 80, height: 50 }
  assert.deepEqual(midpointOf(edge, a, b), { x: 120, y: 250 })
  // 线的元素还没生成（重画需要时间）→ 用两个节点的中点，仍然在线上
  assert.deepEqual(midpointOf(null, a, b), { x: 120, y: 275 })
  // 线的包围盒是空的（0 宽 0 高）视同没有
  assert.deepEqual(midpointOf({ left: 0, top: 0, width: 0, height: 0 }, a, b), { x: 120, y: 275 })
})

test('midpointOf：什么都没有时返回 null，由调用方决定怎么办', () => {
  assert.equal(midpointOf(null, null, null), null)
  assert.equal(midpointOf(null, { left: 0, top: 0, width: 10, height: 10 }, null), null)
})


// ───────────── 避让整条线：LR 横向布局下，弹框不能压住线 ─────────────
const overlap = (a: { x: number; y: number }, size: { w: number; h: number }, b: { left: number; top: number; width: number; height: number }) =>
  a.x < b.left + b.width && a.x + size.w > b.left && a.y < b.top + b.height && a.y + size.h > b.top

test('避让：横向长线（LR 布局）——弹框放在线的上方或下方，不与线的矩形相交', () => {
  const edge = { left: 300, top: 500, width: 500, height: 40 } // 一条横着的长线
  const p = placeAvoiding(edge, SIZE, VIEW)
  assert.ok(!overlap(p, SIZE, edge), `弹框 ${JSON.stringify(p)} 不应压住线 ${JSON.stringify(edge)}`)
})

test('避让：竖向长线（TD 布局）——弹框放在线的左侧或右侧，不相交', () => {
  const edge = { left: 600, top: 200, width: 30, height: 400 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  assert.ok(!overlap(p, SIZE, edge), JSON.stringify(p))
})

test('避让：线在窗口右下角，上下左右只有一侧放得下，仍然不相交且不出窗口', () => {
  const edge = { left: 1700, top: 800, width: 250, height: 150 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  assert.ok(!overlap(p, SIZE, edge), JSON.stringify(p))
  assert.ok(p.x >= 8 && p.y >= 8 && p.x + SIZE.w <= 2000 - 8 && p.y + SIZE.h <= 1000 - 8, JSON.stringify(p))
})

test('避让：弹框贴着线，距离不超过 40px（不要飘得很远）', () => {
  const edge = { left: 300, top: 500, width: 500, height: 40 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  const gapX = Math.max(0, edge.left - (p.x + SIZE.w), p.x - (edge.left + edge.width))
  const gapY = Math.max(0, edge.top - (p.y + SIZE.h), p.y - (edge.top + edge.height))
  assert.ok(Math.max(gapX, gapY) <= 40, `间距 ${gapX},${gapY}`)
})

test('避让：线的矩形铺满整个窗口，无处可避——退回不出界的位置，不抛错', () => {
  const edge = { left: 0, top: 0, width: 2000, height: 1000 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  assert.ok(p.x >= 8 && p.y >= 8 && p.x + SIZE.w <= 2000 - 8 && p.y + SIZE.h <= 1000 - 8)
})

test('避让：线的框是空的（还没画出来）——用 placeBeside 的结果', () => {
  const p = placeAvoiding(null, SIZE, VIEW, { x: 500, y: 400 })
  assert.deepEqual(p, placeBeside({ x: 500, y: 400 }, SIZE, VIEW))
})

test('避让：笔直的横线，包围盒高度是 0（LR 布局里最常见）——弹框仍然要避开', () => {
  const edge = { left: 956, top: 488, width: 92, height: 0 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  // 弹框的矩形不能包含这条线上的任何一点
  const onLine = (x: number) => p.x <= x && x <= p.x + SIZE.w && p.y <= edge.top && edge.top <= p.y + SIZE.h
  for (let i = 0; i <= 20; i++) assert.ok(!onLine(edge.left + (edge.width * i) / 20), `弹框 ${JSON.stringify(p)} 压住了线上的点 ${i}`)
})

test('避让：笔直的竖线，包围盒宽度是 0（TD 布局）', () => {
  const edge = { left: 885, top: 536, width: 0, height: 92 }
  const p = placeAvoiding(edge, SIZE, VIEW)
  const onLine = (y: number) => p.y <= y && y <= p.y + SIZE.h && p.x <= edge.left && edge.left <= p.x + SIZE.w
  for (let i = 0; i <= 20; i++) assert.ok(!onLine(edge.top + (edge.height * i) / 20), JSON.stringify(p))
})

test('避让：宽高都是 0（线还没画出来）才退回老办法', () => {
  assert.deepEqual(placeAvoiding({ left: 5, top: 5, width: 0, height: 0 }, SIZE, VIEW, { x: 500, y: 400 }), placeBeside({ x: 500, y: 400 }, SIZE, VIEW))
})
