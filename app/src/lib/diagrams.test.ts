import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  detectKind,
  stateToFlowchart,
  mindmapToOutline,
  outlineToMindmap,
  sequenceToCalls,
  erToSql,
  STARTERS,
  BLANKS,
  type SqlDialect,
} from './diagrams.ts'
import { parseFlowchart } from './graph.ts'
import { generateLangGraphWithMap } from './codegen2.ts'

// ───────────── detectKind ─────────────

test('detectKind：各类图头', () => {
  assert.equal(detectKind('flowchart TD\n A-->B'), 'flowchart')
  assert.equal(detectKind('graph LR\n A-->B'), 'flowchart')
  assert.equal(detectKind('stateDiagram\n A-->B'), 'state')
  assert.equal(detectKind('stateDiagram-v2\n A-->B'), 'state')
  assert.equal(detectKind('mindmap\n  root'), 'mindmap')
  assert.equal(detectKind('sequenceDiagram\n A->>B: hi'), 'sequence')
  assert.equal(detectKind('erDiagram\n A ||--o{ B : x'), 'er')
  assert.equal(detectKind('pie title x\n "a": 1'), 'other')
  assert.equal(detectKind(''), 'other')
})

test('detectKind：跳过空行、注释和前置配置块', () => {
  assert.equal(detectKind('\n\n%% 注释\n  \nmindmap\n  root'), 'mindmap')
  assert.equal(detectKind('---\ntitle: 测试\nconfig:\n  theme: dark\n---\n%% c\nerDiagram\n A ||--|| B : x'), 'er')
  assert.equal(detectKind('%%{init: {"theme":"dark"}}%%\nsequenceDiagram'), 'sequence')
  assert.equal(detectKind('---\n只有配置没有结束'), 'other')
})

// ───────────── stateToFlowchart ─────────────

const mustState = (code: string) => {
  const r = stateToFlowchart(code)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) throw new Error('unreachable')
  return r
}

test('状态图：基本转换、开始/结束节点只生成一个、事件变连线标签', () => {
  const r = mustState(`stateDiagram-v2
  [*] --> 出题中
  出题中 --> 等待作答 : 题目已发出
  等待作答 --> 已评分 : 提交答案
  等待作答 --> [*]
  已评分 --> [*]`)
  assert.match(r.code, /^flowchart TD/)
  const g = parseFlowchart(r.code)
  // 4 个状态 + 开始 + 结束
  assert.equal(g.nodes.length, 5)
  assert.equal(g.edges.length, 5)
  assert.deepEqual(g.nodes.map((n) => n.label), ['开始', '出题中', '等待作答', '已评分', '结束'])
  assert.deepEqual(
    g.edges.map((e) => `${e.from}->${e.to}:${e.label}`),
    ['S1->S2:', 'S2->S3:题目已发出', 'S3->S4:提交答案', 'S3->S5:', 'S4->S5:'],
  )
  assert.deepEqual(r.warnings, [])
  assert.match(r.code, /S1\(\["开始"\]\)/)
})

test('状态图：整张图没有中文时用 Start/End', () => {
  const r = mustState('stateDiagram-v2\n  [*] --> Idle\n  Idle --> [*]')
  const g = parseFlowchart(r.code)
  assert.deepEqual(g.nodes.map((n) => n.label), ['Start', 'Idle', 'End'])
})

test('状态图：state "长名字" as X、direction、choice、note', () => {
  const r = mustState(`stateDiagram-v2
  direction LR
  state "等待学生作答" as W
  state ok <<choice>>
  [*] --> W
  W --> ok
  ok --> 已评分 : 正确
  ok --> W : 错误
  note right of W : 这是备注
  note left of 已评分
    多行备注 --> 不该被解析
  end note`)
  assert.match(r.code, /^flowchart LR/)
  const g = parseFlowchart(r.code)
  assert.deepEqual(g.nodes.map((n) => n.label), ['等待学生作答', 'ok', '开始', '已评分']) // 按第一次出现的顺序编号
  assert.equal(g.nodes[1].isDecision, true)
  assert.equal(g.edges.length, 4)
  assert.equal(g.edges[2].label, '正确')
  assert.equal(g.edges[3].label, '错误')
})

test('状态图：X : 描述 —— 约定：描述被丢弃，节点只显示状态名，并给出 warning', () => {
  const r = mustState('stateDiagram-v2\n  Idle : 空闲中\n  Idle : 第二行描述\n  [*] --> Idle')
  const g = parseFlowchart(r.code)
  assert.deepEqual(g.nodes.map((n) => n.label), ['Idle', 'Start'].sort((a, b) => 0) && ['Idle', 'Start'])
  assert.equal(r.warnings.filter((w) => w.includes('Idle') && w.includes('描述')).length, 1)
})

test('状态图：复合状态与并发被展开并给出 warning，不崩溃', () => {
  const r = mustState(`stateDiagram-v2
  [*] --> 作答
  state 作答 {
    [*] --> 读题
    读题 --> 写答案
    写答案 --> [*]
    --
    计时 --> 超时
  }
  作答 --> 已评分`)
  const g = parseFlowchart(r.code)
  const labels = g.nodes.map((n) => n.label)
  for (const l of ['作答', '读题', '写答案', '计时', '超时', '已评分']) assert.ok(labels.includes(l), l)
  assert.ok(r.warnings.some((w) => w.includes('复合状态')))
  assert.ok(r.warnings.some((w) => w.includes('并发')))
  // 开始→作答，作答→读题（内部 [*]），读题→写答案，计时→超时，作答→已评分
  assert.equal(g.edges.length, 5)
  assert.ok(g.edges.some((e) => g.nodes.find((n) => n.id === e.from)?.label === '作答' && g.nodes.find((n) => n.id === e.to)?.label === '读题'))
})

test('状态图：双引号、方括号会被替换，输出仍可解析', () => {
  const r = mustState('stateDiagram-v2\n  state "说 \\"你好\\" [重试]" as X\n  [*] --> X : 选 "A"|[B]')
  const g = parseFlowchart(r.code)
  assert.equal(g.nodes.length, 2)
  assert.equal(g.nodes[1].label.includes('"'), false)
  assert.equal(g.nodes[1].label.includes('['), false)
  assert.equal(g.edges.length, 1)
  assert.equal(g.edges[0].label.includes('"'), false)
})

test('状态图：错误输入', () => {
  const a = stateToFlowchart('flowchart TD\n A-->B')
  assert.equal(a.ok, false)
  if (!a.ok) assert.match(a.error, /状态图/)
  const b = stateToFlowchart('stateDiagram-v2\n')
  assert.equal(b.ok, false)
  if (!b.ok) assert.match(b.error, /没有/)
})

test('状态图：转换结果可用于 LangGraph 导出，且包含各状态名', () => {
  const r = mustState(STARTERS.state.zh)
  const out = generateLangGraphWithMap(r.code)
  for (const name of ['出题中', '等待作答', '人工介入', '已评分']) assert.ok(out.text.includes(name), name)
  const e = mustState(STARTERS.state.en)
  const out2 = generateLangGraphWithMap(e.code)
  assert.ok(out2.text.length > 50)
})

// ───────────── 思维导图 ─────────────

const mustOutline = (code: string) => {
  const r = mindmapToOutline(code)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) throw new Error('unreachable')
  return r.outline
}

test('mindmapToOutline：去掉各种形状符号，忽略图标行', () => {
  const outline = mustOutline(`mindmap
  root((学生答题助手))
    a[出题]
      (按知识点)
      ((难度自适应))
      ::icon(fa fa-book)
    ))作答((
      {{限时}}
      id1(提交)
    单独一个词
      带 空格 的普通文字`)
  assert.equal(
    outline,
    [
      '# 学生答题助手',
      '- 出题',
      '  - 按知识点',
      '  - 难度自适应',
      '- 作答',
      '  - 限时',
      '  - 提交',
      '- 单独一个词',
      '  - 带 空格 的普通文字',
    ].join('\n'),
  )
})

test('mindmapToOutline：根节点的几种写法', () => {
  assert.equal(mustOutline('mindmap\n  root[甲]\n    x'), '# 甲\n- x')
  assert.equal(mustOutline('mindmap\n  root(乙)\n    x'), '# 乙\n- x')
  assert.equal(mustOutline('mindmap\n  丙\n    x'), '# 丙\n- x')
  assert.equal(mustOutline('mindmap\n\t丁\n\t\tx'), '# 丁\n- x')
})

test('mindmapToOutline：缩进不是整齐的两格时按相对缩进解析', () => {
  assert.equal(mustOutline('mindmap\n  root\n      a\n          a1\n      b'), '# root\n- a\n  - a1\n- b')
})

test('mindmapToOutline：错误输入', () => {
  const e1 = mindmapToOutline('')
  assert.equal(e1.ok, false)
  const e2 = mindmapToOutline('flowchart TD\n A-->B')
  assert.equal(e2.ok, false)
  if (!e2.ok) assert.match(e2.error, /思维导图/)
  const e3 = mindmapToOutline('mindmap\n')
  assert.equal(e3.ok, false)
  if (!e3.ok) assert.match(e3.error, /没有/)
  const e4 = mindmapToOutline('mindmap\n  根1\n  根2')
  assert.equal(e4.ok, false)
  if (!e4.ok) assert.match(e4.error, /多个根/)
})

test('outlineToMindmap：标题 + 列表混合', () => {
  const r = outlineToMindmap(`# 需求脑图
## 出题
- 按知识点
  - 难度自适应
## 作答
1. 限时
2. 提交`)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) return
  assert.equal(
    r.code,
    ['mindmap', '  root((需求脑图))', '    出题', '      按知识点', '        难度自适应', '    作答', '      限时', '      提交'].join('\n'),
  )
})

test('outlineToMindmap：纯缩进文本、* 列表、四空格缩进、Tab', () => {
  const a = outlineToMindmap('根\n    甲\n        甲1\n    乙')
  assert.equal(a.ok, true)
  if (a.ok) assert.deepEqual(mustOutline(a.code).split('\n'), ['# 根', '- 甲', '  - 甲1', '- 乙'])
  const b = outlineToMindmap('* 根\n\t* 甲\n\t\t* 甲1')
  assert.equal(b.ok, true)
  if (b.ok) assert.equal(mustOutline(b.code), '# 根\n- 甲\n  - 甲1')
})

test('outlineToMindmap：含冒号、括号、引号的文字用引号包起来，且往返不变', () => {
  const outline = ['# 根: 总览(2026)', '- 登录: 账号[密码]', '  - 说明 {a}; #标签', '- 普通中文'].join('\n')
  const r = outlineToMindmap(outline)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) return
  assert.ok(r.code.includes('"登录: 账号[密码]"'))
  assert.ok(r.code.includes('    普通中文'))
  assert.equal(mustOutline(r.code), outline)
})

test('outlineToMindmap：文字里的英文双引号被替换为单引号（约定）', () => {
  const r = outlineToMindmap('# 根\n- 他说"好"')
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(mustOutline(r.code), "# 根\n- 他说'好'")
})

test('往返：outline → mindmap → outline 文字与层级一致（含深层级）', () => {
  const outline = [
    '# 学生答题助手',
    '- 出题',
    '  - 按知识点出题',
    '    - 难度自适应',
    '      - 初级',
    '  - 题库',
    '- 作答',
    '- 评分',
    '  - 自动评分',
    '  - 老师复核',
  ].join('\n')
  const m = outlineToMindmap(outline)
  assert.equal(m.ok, true)
  if (!m.ok) return
  assert.equal(mustOutline(m.code), outline)
  assert.equal(detectKind(m.code), 'mindmap')
})

test('outlineToMindmap：错误处理（空输入、跳级、多根、缩进开头）固定为中文 error，不自动修正', () => {
  const empty = outlineToMindmap('  \n\n')
  assert.equal(empty.ok, false)
  if (!empty.ok) assert.match(empty.error, /空/)

  const skip = outlineToMindmap('# 根\n#### 跳级')
  assert.equal(skip.ok, false)
  if (!skip.ok) assert.match(skip.error, /第 2 行.*跳级/)

  const skip2 = outlineToMindmap('根\n  甲\n        乙很深')
  // 缩进 0 → 2 → 8：相对缩进只比上一级多一层，不算跳级
  assert.equal(skip2.ok, true)

  const skip3 = outlineToMindmap('# 根\n- 甲\n#### 乙')
  assert.equal(skip3.ok, false)

  const multi = outlineToMindmap('- 甲\n- 乙')
  assert.equal(multi.ok, false)
  if (!multi.ok) assert.match(multi.error, /多个根/)

  const first = outlineToMindmap('  缩进开头')
  assert.equal(first.ok, false)
  if (!first.ok) assert.match(first.error, /第 1 行/)
})

// ───────────── 时序图 ─────────────

const mustSeq = (code: string) => {
  const r = sequenceToCalls(code)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) throw new Error('unreachable')
  return r
}

test('sequenceToCalls：参与者别名、箭头类型映射', () => {
  const r = mustSeq(`sequenceDiagram
  autonumber
  participant S as 学生
  actor T as 老师
  participant API
  S->>API: 提交答案
  API-->>S: 评分结果
  S->API: 同步无头
  API-->S: 返回无头
  S-xAPI: 丢失
  S--xAPI: 虚线丢失
  S-)API: 异步
  S--)API: 虚线异步
  Note over S,API: 备注
  activate API
  deactivate API`)
  assert.deepEqual(r.participants, ['学生', '老师', 'API'])
  assert.equal(r.calls.length, 8)
  assert.deepEqual(r.calls[0], { index: 1, from: '学生', to: 'API', message: '提交答案', arrow: '->>', context: '' })
  const types = r.markdown.split('\n').slice(2).map((l) => l.split('|')[5].trim())
  assert.deepEqual(types, ['同步调用', '返回', '同步调用', '返回', '丢失消息', '丢失消息', '异步消息', '异步消息'])
  const lines = r.markdown.split('\n')
  assert.equal(lines[0], '| # | 调用方 | 被调用方 | 消息 | 类型 | 条件 |')
  assert.equal(lines[1], '| --- | --- | --- | --- | --- | --- |')
  assert.equal(lines[2], '| 1 | 学生 | API | 提交答案 | 同步调用 | - |')
})

test('sequenceToCalls：片段上下文与嵌套', () => {
  const r = mustSeq(`sequenceDiagram
  A->>B: 开始
  alt 已登录
    A->>B: 取数据
    loop 每分钟
      B->>C: 轮询
    end
  else 未登录
    A->>B: 跳登录
  end
  opt 有缓存
    B-->>A: 命中
  end
  par 并行一
    A->>B: x
  and 并行二
    A->>C: y
  end
  critical 建立连接
    A->>B: z
  option 失败
    A->>B: w
  end
  break 出错
    A-xB: 终止
  end
  rect rgb(0,0,0)
    A->>B: 高亮内
  end
  A->>B: 结束`)
  const ctx = r.calls.map((c) => c.context)
  assert.deepEqual(ctx, [
    '',
    'alt 已登录',
    'alt 已登录 > loop 每分钟',
    'alt 已登录 / else 未登录',
    'opt 有缓存',
    'par 并行一',
    'par 并行一 / and 并行二',
    'critical 建立连接',
    'critical 建立连接 / option 失败',
    'break 出错',
    '',
    '',
  ])
  assert.equal(r.calls[12 - 1].message, '结束')
})

test('sequenceToCalls：隐式参与者、激活简写、消息里的竖线', () => {
  const r = mustSeq('sequenceDiagram\n  A->>+B: 调用 a|b\n  B-->>-A: 返回')
  assert.deepEqual(r.participants, ['A', 'B'])
  assert.equal(r.calls[0].to, 'B')
  assert.equal(r.calls[1].from, 'B')
  assert.ok(r.markdown.includes('调用 a\\|b'))
})

test('sequenceToCalls：错误输入', () => {
  const a = sequenceToCalls('sequenceDiagram\n  participant A\n  Note over A: x')
  assert.equal(a.ok, false)
  if (!a.ok) assert.match(a.error, /没有.*消息/)
  const b = sequenceToCalls('flowchart TD\n A-->B')
  assert.equal(b.ok, false)
  if (!b.ok) assert.match(b.error, /时序图/)
})

// ───────────── ER → SQL ─────────────

const mustSql = (code: string, d: SqlDialect = 'sqlite') => {
  const r = erToSql(code, d)
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) throw new Error('unreachable')
  return r
}

test('erToSql：一对多外键、自动主键、属性注释', () => {
  const r = mustSql(`erDiagram
  CUSTOMER ||--o{ ORDERS : places
  CUSTOMER {
    string name "姓名"
  }
  ORDERS {
    int total
  }`)
  assert.ok(r.sql.indexOf('CREATE TABLE CUSTOMER') < r.sql.indexOf('CREATE TABLE ORDERS'))
  assert.match(r.sql, /id INTEGER PRIMARY KEY/)
  assert.match(r.sql, /name TEXT, -- 姓名|name TEXT -- 姓名/)
  assert.match(r.sql, /CUSTOMER_id INTEGER NOT NULL/)
  assert.match(r.sql, /FOREIGN KEY \(CUSTOMER_id\) REFERENCES CUSTOMER \(id\)/)
})

test('erToSql：多对多生成中间表，联合主键', () => {
  const r = mustSql(`erDiagram
  STUDENT }o--o{ COURSE : takes
  STUDENT { int sid PK }
  COURSE { int cid PK }`)
  assert.match(r.sql, /CREATE TABLE STUDENT_COURSE/)
  assert.match(r.sql, /PRIMARY KEY \(STUDENT_id, COURSE_id\)/)
  assert.match(r.sql, /FOREIGN KEY \(STUDENT_id\) REFERENCES STUDENT \(sid\)/)
  assert.match(r.sql, /FOREIGN KEY \(COURSE_id\) REFERENCES COURSE \(cid\)/)
})

test('erToSql：一对一外键放在“零或一”一侧；拿不准放右侧并 warning', () => {
  const a = mustSql('erDiagram\n  USER ||--o| PROFILE : has')
  const profile = a.sql.slice(a.sql.indexOf('CREATE TABLE PROFILE'))
  assert.match(profile, /USER_id INTEGER NOT NULL UNIQUE/)
  assert.equal(a.warnings.length, 0)
  const b = mustSql('erDiagram\n  A ||--|| B : x')
  assert.match(b.sql.slice(b.sql.indexOf('CREATE TABLE B')), /A_id/)
  assert.ok(b.warnings.some((w) => w.includes('一对一')))
})

test('erToSql：基数符号、虚线、可选父端允许 NULL', () => {
  const r = mustSql('erDiagram\n  P |o..|{ C : x\n  Q }|--|| R : y')
  // P 零或一，C 一或多 → C 持有外键，可空
  const c = r.sql.slice(r.sql.indexOf('CREATE TABLE C'))
  assert.match(c, /P_id INTEGER,|P_id INTEGER\b(?! NOT NULL)/)
  // Q 一或多，R 恰好一 → Q 持有外键，不可空
  const q = r.sql.slice(r.sql.indexOf('CREATE TABLE Q'))
  assert.match(q, /R_id INTEGER NOT NULL/)
})

test('erToSql：主键 / 外键 / 唯一键组合，复用已声明的外键列', () => {
  const r = mustSql(`erDiagram
  STUDENT ||--o{ ENROLLMENT : 选课
  ENROLLMENT {
    int student_id PK, FK
    int course_id PK, FK
    string email UK
  }
  STUDENT { int id PK }`)
  assert.match(r.sql, /PRIMARY KEY \(student_id, course_id\)/)
  assert.match(r.sql, /email TEXT UNIQUE/)
  assert.equal((r.sql.match(/student_id/g) ?? []).length >= 2, true)
  assert.equal(r.sql.includes('STUDENT_id'), false)
  assert.match(r.sql, /FOREIGN KEY \(student_id\) REFERENCES STUDENT \(id\)/)
})

test('erToSql：中文、连字符、空格的名字按方言加引号', () => {
  const src = `erDiagram
  "LINE-ITEM" }o--|| "收货地址" : 送到
  "收货地址" { string "city name" }
  "LINE-ITEM" { int 数量 }`
  const s = mustSql(src, 'sqlite').sql
  assert.match(s, /CREATE TABLE "收货地址"/)
  assert.match(s, /CREATE TABLE "LINE-ITEM"/)
  assert.match(s, /"city name" TEXT/)
  assert.match(s, /"收货地址_id"/)
  const m = mustSql(src, 'mysql').sql
  assert.match(m, /CREATE TABLE `LINE-ITEM`/)
  assert.match(m, /`city name` VARCHAR\(255\)/)
  const p = mustSql(src, 'postgres').sql
  assert.match(p, /CREATE TABLE "LINE-ITEM"/)
})

test('erToSql：关键字表名（如 ORDER）会被加引号', () => {
  const r = mustSql('erDiagram\n  ORDER { int n }')
  assert.match(r.sql, /CREATE TABLE "ORDER"/)
})

test('erToSql：三种方言的主键与类型', () => {
  const src = `erDiagram
  T { string s
      text t
      int i
      float f
      double d
      decimal m
      date dt
      datetime ts
      boolean b }`
  const sq = mustSql(src, 'sqlite').sql
  assert.match(sq, /id INTEGER PRIMARY KEY/)
  assert.match(sq, /s TEXT/)
  assert.match(sq, /b INTEGER/)
  const my = mustSql(src, 'mysql').sql
  assert.match(my, /id INT AUTO_INCREMENT PRIMARY KEY/)
  assert.match(my, /s VARCHAR\(255\)/)
  assert.match(my, /t TEXT/)
  assert.match(my, /d DOUBLE/)
  assert.match(my, /m DECIMAL\(10,2\)/)
  assert.match(my, /ts DATETIME/)
  assert.match(my, /b BOOLEAN/)
  const pg = mustSql(src, 'postgres').sql
  assert.match(pg, /id SERIAL PRIMARY KEY/)
  assert.match(pg, /d DOUBLE PRECISION/)
  assert.match(pg, /m NUMERIC\(10,2\)/)
  assert.match(pg, /ts TIMESTAMP/)
  assert.match(pg, /b BOOLEAN/)
})

test('erToSql：不认识的类型原样输出并 warning', () => {
  const r = mustSql('erDiagram\n  T { geometry g }')
  assert.match(r.sql, /g geometry/)
  assert.ok(r.warnings.some((w) => w.includes('geometry')))
})

test('erToSql：有环时 sqlite 保持内联并警告；mysql/postgres 用 ALTER TABLE', () => {
  const src = 'erDiagram\n  A ||--o{ B : x\n  B ||--o{ A : y'
  const sq = mustSql(src, 'sqlite')
  assert.ok(sq.warnings.some((w) => w.includes('循环')))
  assert.equal(sq.sql.includes('ALTER TABLE'), false)
  for (const d of ['mysql', 'postgres'] as const) {
    const r = mustSql(src, d)
    assert.ok(r.warnings.some((w) => w.includes('循环')))
    assert.match(r.sql, /ALTER TABLE .* ADD CONSTRAINT/)
  }
})

test('erToSql：自引用不算循环', () => {
  const r = mustSql('erDiagram\n  EMP ||--o{ EMP : manages')
  assert.equal(r.warnings.some((w) => w.includes('循环')), false)
  assert.match(r.sql, /EMP_id INTEGER,/) // 自引用外键允许为空
})

test('erToSql：错误输入', () => {
  const a = erToSql('erDiagram\n')
  assert.equal(a.ok, false)
  if (!a.ok) assert.match(a.error, /没有/)
  const b = erToSql('mindmap\n  x')
  assert.equal(b.ok, false)
})

// ───────────── 真实执行 sqlite 版 SQL ─────────────

let DatabaseSync: (new (path: string) => any) | null = null
try {
  // @ts-ignore 实验性模块，旧版 Node 没有
  DatabaseSync = (await import('node:sqlite')).DatabaseSync
} catch {
  DatabaseSync = null
}

test('真实执行：STARTERS.er 的 sqlite SQL 能在内存库里建表，外键正确', { skip: DatabaseSync ? false : 'node:sqlite 不可用' }, () => {
  for (const lang of ['zh', 'en'] as const) {
    const r = mustSql(STARTERS.er[lang])
    const db = new DatabaseSync!(':memory:')
    db.exec('PRAGMA foreign_keys = ON;')
    db.exec(r.sql)
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x: any) => x.name)
    assert.deepEqual(tables, ['COURSE', 'ENROLLMENT', 'STUDENT'])
    const fks = db.prepare('PRAGMA foreign_key_list(ENROLLMENT)').all().map((x: any) => `${x.from}->${x.table}.${x.to}`).sort()
    assert.deepEqual(fks, ['course_id->COURSE.id', 'student_id->STUDENT.id'])
    // 外键真的生效
    assert.throws(() => db.exec("INSERT INTO ENROLLMENT (student_id, course_id) VALUES (99, 99)"))
    db.close()
  }
})

test('真实执行：复杂 ER（多对多、一对一、中文/连字符名、自引用）全部建表成功', { skip: DatabaseSync ? false : 'node:sqlite 不可用' }, () => {
  const r = mustSql(`erDiagram
  "学生" }o--o{ "课程" : 选修
  "LINE-ITEM" }o--|| "收货地址" : 送到
  USER ||--o| PROFILE : has
  EMP ||--o{ EMP : manages
  ORDER ||--|{ "LINE-ITEM" : contains
  "收货地址" { string "city name" "城市"
               int 邮编 }
  ORDER { int n }`)
  const db = new DatabaseSync!(':memory:')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec(r.sql)
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x: any) => x.name)
  assert.equal(tables.length, 9) // 学生 课程 学生_课程 LINE-ITEM 收货地址 USER PROFILE EMP ORDER
  for (const t of ['学生_课程', 'LINE-ITEM', '收货地址', 'ORDER', 'PROFILE', 'EMP']) assert.ok(tables.includes(t), t)
  const fkCount = (t: string) => db.prepare(`PRAGMA foreign_key_list("${t}")`).all().length
  assert.equal(fkCount('学生_课程'), 2)
  assert.equal(fkCount('LINE-ITEM'), 2)
  assert.equal(fkCount('PROFILE'), 1)
  assert.equal(fkCount('EMP'), 1)
  db.close()
})

test('真实执行：有环的 sqlite SQL 也能建表', { skip: DatabaseSync ? false : 'node:sqlite 不可用' }, () => {
  const r = mustSql('erDiagram\n  A ||--o{ B : x\n  B ||--o{ A : y')
  const db = new DatabaseSync!(':memory:')
  db.exec(r.sql)
  assert.equal(db.prepare("SELECT count(*) c FROM sqlite_master WHERE type='table'").get().c, 2)
  db.close()
})

// ───────────── STARTERS ─────────────

test('STARTERS：每种图的中英文示例都能被识别并成功转换', () => {
  for (const lang of ['zh', 'en'] as const) {
    assert.equal(detectKind(STARTERS.flowchart[lang]), 'flowchart')
    const g = parseFlowchart(STARTERS.flowchart[lang])
    assert.ok(g.nodes.length >= 4)
    assert.ok(g.nodes.some((n) => n.isDecision))

    assert.equal(detectKind(STARTERS.state[lang]), 'state')
    const s = mustState(STARTERS.state[lang])
    assert.equal(s.warnings.length, 0)
    assert.equal(parseFlowchart(s.code).nodes.length, 6) // 4 状态 + 开始 + 结束

    assert.equal(detectKind(STARTERS.mindmap[lang]), 'mindmap')
    const o = mustOutline(STARTERS.mindmap[lang])
    assert.ok(o.startsWith('# '))
    const back = outlineToMindmap(o)
    assert.equal(back.ok, true)
    if (back.ok) assert.equal(mustOutline(back.code), o)

    assert.equal(detectKind(STARTERS.sequence[lang]), 'sequence')
    const q = mustSeq(STARTERS.sequence[lang])
    assert.equal(q.participants.length, 4)
    assert.ok(q.calls.length >= 5)

    assert.equal(detectKind(STARTERS.er[lang]), 'er')
    for (const d of ['sqlite', 'mysql', 'postgres'] as const) {
      const e = mustSql(STARTERS.er[lang], d)
      assert.equal((e.sql.match(/CREATE TABLE/g) ?? []).length, 3)
      assert.equal(e.warnings.length, 0, e.warnings.join(';'))
    }
  }
})

test('STARTERS：中英文内容确实不同，且状态图示例含指定的状态', () => {
  for (const k of ['flowchart', 'state', 'mindmap', 'sequence', 'er'] as const) {
    assert.notEqual(STARTERS[k].zh, STARTERS[k].en)
  }
  for (const n of ['出题中', '等待作答', '人工介入', '已评分']) assert.ok(STARTERS.state.zh.includes(n))
  assert.ok(/[\u4e00-\u9fff]/.test(STARTERS.mindmap.zh))
  assert.equal(/[\u4e00-\u9fff]/.test(STARTERS.sequence.en), false)
  assert.equal(/[\u4e00-\u9fff]/.test(STARTERS.state.en), false)
})

test('BLANKS：每种空白骨架都不含示例内容，且 detectKind 能认出类型', () => {
  const names = Object.keys(BLANKS)
  assert.deepEqual(names.sort(), ['er', 'flowchart', 'mindmap', 'sequence', 'state'])
  for (const k of names) {
    const code = (BLANKS as Record<string, string>)[k]
    assert.equal(detectKind(code), k, k + ' 空白骨架要能被识别')
    assert.ok(code.split('\n').length <= 2, k + ' 空白骨架不应包含示例内容')
    assert.ok(!/出题|学生|订单/.test(code), k + ' 空白骨架里不应出现示例文字')
  }
})
