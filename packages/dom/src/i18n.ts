/**
 * 界面文字的中英文切换。
 *
 * 英文是默认语言：不调用 setLocale 时，tr(key) 原样返回 key，行为与引入本模块前完全一致。
 * 词表以英文原文为键、中文为值，view.ts 里只需把字面量包成 tr('原文')。
 * 只翻译显示给用户看的文字；mermaid 语法关键字、枚举值、data-* 值、代码内容不要走 tr。
 *
 * tr() 在每次创建工具条/弹层时调用，因此切换语言后"下一次弹出"才是新语言，
 * 已经显示出来的工具条不会自动刷新。
 */

export type Locale = 'en' | 'zh'

// 语言存在全局对象上，而不是模块里的局部变量：开发服务器热更新会把这个模块丢掉重新执行，
// 局部变量会被重置成英文，而宿主页面还停在中文（工具条就莫名变回英文）。读写都走全局，重新加载后自然还在。
const KEY = '__graphsmithLocale'
const store = globalThis as unknown as { [KEY]?: string }

export function setLocale(l: Locale): void {
  store[KEY] = l === 'zh' ? 'zh' : 'en'
}

export function getLocale(): Locale {
  return store[KEY] === 'zh' ? 'zh' : 'en'
}

/** 英文原文 -> 中文。找不到时回退到英文原文，不会报错 */
export const ZH: Readonly<Record<string, string>> = {
  // 通用
  'Delete': '删除',
  'Edit text': '编辑文字',
  'Condition': '条件',
  'Clear condition': '清除条件',
  'Edge condition': '连线条件',
  'Duplicate': '复制',
  'Rename': '重命名',
  'Reverse direction': '反转方向',
  'Add note': '添加备注',
  'Note': '备注',
  'Note left': '左侧备注',
  'Note right': '右侧备注',
  'Note over': '上方备注',
  'Default': '默认',
  'default': '默认',
  'None': '无',

  // 缩放控件
  'Zoom out': '缩小',
  'Zoom in': '放大',
  'Fit diagram': '适应画布',
  'render error: {message}': '渲染错误：{message}',

  // 流程图：节点
  'Node shape': '节点形状',
  'Rectangle': '矩形',
  'Rounded': '圆角矩形',
  'Stadium': '胶囊形',
  'Diamond': '菱形',
  'Hexagon': '六边形',
  'Circle': '圆形',
  'Cylinder': '圆柱形',
  'Subroutine': '子程序',
  'Colors': '颜色',
  'Fill': '填充',
  'Border': '边框',
  'Text': '文字',
  'Rename subgraph': '重命名子图',

  // 流程图：连线
  'Arrow': '箭头',
  'No arrow': '无箭头',
  'Double point': '双向箭头',
  'Cross': '叉形',
  'Double cross': '双向叉形',
  'Dot': '圆点',
  'Double dot': '双向圆点',
  'Stroke': '线条样式',
  'Solid': '实线',
  'Dotted': '虚线',
  'Thick': '粗线',
  'Invisible': '隐藏',
  'Edge color': '连线颜色',
  'Animate edge': '连线动画',
  'No animation': '无动画',
  'Slow': '慢速',
  'Fast': '快速',
  'Slow flow': '慢速流动',
  'Fast flow': '快速流动',
  'Edge curve': '连线曲线',
  'Edge curve (diagram-wide)': '连线曲线（整张图）',
  'Natural': '自然',
  'Natural spline': '自然样条',
  'Linear': '直线',
  'Straight segments': '直线段',
  'Default (curved)': '默认（曲线）',

  // 状态图
  'State type': '状态类型',
  'Move to composite': '移入复合状态',

  // 类图
  'Add member': '添加成员',
  'Annotation': '注解',
  'Remove annotation': '移除注解',
  'Rename class': '重命名类',
  'Relation type': '关系类型',
  'inheritance': '继承',
  'composition': '组合',
  'aggregation': '聚合',
  'association': '关联',
  'link (solid)': '连接（实线）',
  'dependency': '依赖',
  'realization': '实现',
  'link (dashed)': '连接（虚线）',
  'Cardinality (e.g. 1, 0..1, 1..*, *)': '基数（如 1、0..1、1..*、*）',

  // ER 图
  'Add attribute': '添加属性',
  'Rename entity': '重命名实体',
  'Source cardinality': '源端基数',
  'Target cardinality': '目标端基数',
  '{name} cardinality': '{name} 基数',
  'Make identifying (solid)': '设为标识关系（实线）',
  'Make non-identifying (dashed)': '设为非标识关系（虚线）',

  // 饼图 / 甘特图 / 行项目
  'Edit value': '编辑数值',
  'Edit label': '编辑标签',
  'Rename task': '重命名任务',
  'Edit schedule (id, start, duration)': '编辑排期（ID、开始、时长）',
  'Edit line': '编辑行',

  // 时序图
  'Participant type': '参与者类型',
  'Message type': '消息类型',
  'Wrap in fragment': '包裹为片段',
  'Fragment': '片段',
  'Wrap in {kind}': '包裹为 {kind}',
  'Self message': '自身消息',
  'Click to insert here · drag to another participant to connect': '点击在此插入 · 拖到其他参与者可连线',
  // core 的 MESSAGE_OPS 标签（view.ts 以 tr(m.label) 调用）
  'solid line': '实线',
  'solid arrow': '实线箭头',
  'dotted line': '虚线',
  'dotted arrow': '虚线箭头',
  'solid cross': '实线叉形',
  'dotted cross': '虚线叉形',
  'solid async': '实线异步',
  'dotted async': '虚线异步',
}

/**
 * 翻译。params 用于替换 {name} 形式的占位符，英文与中文走同一套替换逻辑。
 */
export function tr(key: string, params?: Record<string, string | number>): string {
  const text = getLocale() === 'zh' ? (ZH[key] ?? key) : key
  if (!params) return text
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m))
}
