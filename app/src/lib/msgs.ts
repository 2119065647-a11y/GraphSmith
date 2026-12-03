/**
 * 提示文字的中英翻译层。
 *
 * 业务代码（store / docs / llm / diagrams …）里的提示是中文原文，数据层不关心界面语言。
 * 在「显示给用户之前」调用 tr()：中文界面原样返回，英文界面按下面的表翻译。
 *
 * 表里每一行是 [中文模板, 英文模板]，{0} {1} … 对应中文里被动态填入的部分
 * （节点名、数字、别的提示等）。被填入的部分如果本身也是一条提示，会被递归翻译。
 * msgs.test.ts 会扫描源码里所有含中文的字符串，没登记的会报红，不会悄悄漏掉。
 */

export type MsgLang = 'zh' | 'en'

const T: Array<[string, string]> = [
  // ── 状态图 ──
  ['内容为空：请先写一张状态图（第一行为 stateDiagram-v2）', 'Empty: write a state diagram first (first line: stateDiagram-v2)'],
  ['这不是状态图：第一行应为 stateDiagram 或 stateDiagram-v2', 'Not a state diagram: the first line should be stateDiagram or stateDiagram-v2'],
  ['并发分隔符 -- 已忽略：并发区域里的状态被放进同一张图，区域之间不连线', 'Concurrency separator -- ignored: states of all regions go into one graph, with no links between regions'],
  [
    '复合状态 {0} 已展开为扁平结构：内部状态与外部状态放在同一张图里，内部的 [*] 起点改为从复合状态节点出发，内部指向 [*] 的结束转移被丢弃',
    'Composite state {0} was flattened: inner and outer states share one graph, the inner [*] start now leaves from the composite state node, and transitions into the inner [*] are dropped',
  ],
  ['状态 {0} 是 <<{1}>>，流程图里按普通节点处理', 'State {0} is <<{1}>>; treated as a normal node in the flowchart'],
  ['状态 {0} 的描述已丢弃（流程图节点只显示状态名）', 'Description of state {0} dropped (flowchart nodes show only the state name)'],
  ['无法识别的行已忽略：{0}', 'Unrecognized line ignored: {0}'],
  ['状态图里没有找到任何状态或转移', 'No states or transitions found in the state diagram'],
  // ── 思维导图 / 大纲 ──
  ['内容为空：请先写一张思维导图（第一行为 mindmap）', 'Empty: write a mind map first (first line: mindmap)'],
  ['这不是思维导图：第一行应为 mindmap', 'Not a mind map: the first line should be mindmap'],
  ['思维导图里有多个根节点（第 {0} 行附近）：只能有一个根，其余节点要比根缩进更深', 'The mind map has more than one root (near line {0}): only one root is allowed, all other nodes must be indented deeper'],
  ['思维导图里没有任何节点', 'The mind map has no nodes'],
  ['第 {0} 行：第一行是根节点，不能有缩进', 'Line {0}: the first line is the root and cannot be indented'],
  ['第 {0} 行：第一行必须是根节点（一级标题或不缩进的文字）', 'Line {0}: the first line must be the root (a top-level heading or unindented text)'],
  ['大纲里有多个根节点（第 {0} 行）：只能有一个根，其余内容要放在根的下面', 'The outline has more than one root (line {0}): only one root is allowed, put everything else under it'],
  ['第 {0} 行：层级跳级（上一行是第 {1} 级，这一行直接到第 {2} 级）', 'Line {0}: level skipped (previous line is level {1}, this line jumps to level {2})'],
  ['大纲为空：请至少写一个根节点', 'The outline is empty: write at least a root node'],
  // ── 时序图 ──
  ['内容为空：请先写一张时序图（第一行为 sequenceDiagram）', 'Empty: write a sequence diagram first (first line: sequenceDiagram)'],
  ['这不是时序图：第一行应为 sequenceDiagram', 'Not a sequence diagram: the first line should be sequenceDiagram'],
  ['时序图里没有找到任何消息：请用 A->>B: 消息 这样的写法', 'No messages found in the sequence diagram: write them like A->>B: message'],
  // ── ER 图 ──
  ['内容为空：请先写一张 ER 图（第一行为 erDiagram）', 'Empty: write an ER diagram first (first line: erDiagram)'],
  ['这不是 ER 图：第一行应为 erDiagram', 'Not an ER diagram: the first line should be erDiagram'],
  ['实体 {0} 里无法识别的属性行已忽略：{1}', 'Unrecognized attribute line in entity {0} ignored: {1}'],
  ['ER 图里没有找到任何实体或关系', 'No entities or relationships found in the ER diagram'],
  ['表 {0} 没有标主键，已把已有的 id 列当作主键', 'Table {0} has no primary key; the existing id column is used as the primary key'],
  ['表 {0} 的列 {1} 的类型 {2} 无法识别，已原样输出', 'Type {2} of column {1} in table {0} is not recognized and was written as is'],
  ['表 {0} 是联合主键，被引用时只引用第一个主键列 {1}', 'Table {0} has a composite primary key; references use only the first key column {1}'],
  ['表 {0} 与 {1} 之间有多条关系，额外的外键列命名为 {2}', 'There are several relationships between {0} and {1}; the extra foreign key column is named {2}'],
  ['一对一关系 {0} 与 {1} 两侧的“零或一”情况相同，无法判断外键放哪边，已放在右侧 {2}', 'In the one-to-one relationship {0} / {1} both sides are "zero or one", so the foreign key side is ambiguous; it was placed on the right side {2}'],
  ['表 {0} 的列 {1} 标了 FK，但没有对应的关系线，已按普通列生成', 'Column {1} of table {0} is marked FK but has no relationship line; generated as a normal column'],
  ['表之间存在循环外键依赖（{0}）：SQLite 允许外键引用稍后创建的表，已保持内联外键', 'Tables have circular foreign key dependencies ({0}): SQLite allows references to tables created later, so inline foreign keys are kept'],
  ['表之间存在循环外键依赖（{0}）：已先建表，再用 ALTER TABLE 补上外键', 'Tables have circular foreign key dependencies ({0}): tables are created first, then foreign keys are added with ALTER TABLE'],
  // ── 文档导入 ──
  ['文件没有可用的文字', 'The file has no usable text'],
  ['文件太大（{0}MB），最多支持 {1}MB', 'The file is too large ({0}MB); the limit is {1}MB'],
  ['文件太大（{0} MB），最多支持 {1} MB', 'The file is too large ({0} MB); the limit is {1} MB'],
  ['不是文本文件：{0}，这里只读取 .md、.markdown、.txt', 'Not a text file: {0}. Only .md, .markdown and .txt are read here'],
  ['文件可能不是 UTF-8 编码，且当前环境无法按 GBK 解码，内容里可能有乱码', 'The file may not be UTF-8 and this browser cannot decode GBK, so the text may be garbled'],
  ['文件编码无法确定（UTF-8 和 GBK 都出现大量乱码），已按 UTF-8 显示，请检查内容是否正常', 'The file encoding is unclear (both UTF-8 and GBK produce many garbled characters); shown as UTF-8, please check the content'],
  ['开头部分', 'Beginning'],
  ['全文', 'Whole document'],
  ['第 {0} 段', 'Part {0}'],
  ['这份 PDF 没有可提取的文字（可能是扫描件），暂不支持 OCR', 'This PDF has no extractable text (it may be a scan); OCR is not supported yet'],
  ['无法读取这份 PDF：文件是空的', 'Cannot read this PDF: the file is empty'],
  ['这份 PDF 共 {0} 页，只读取了前 {1} 页', 'This PDF has {0} pages; only the first {1} were read'],
  ['这份 PDF 已加密，需要密码才能读取，暂不支持', 'This PDF is encrypted and needs a password; not supported yet'],
  ['无法读取这份 PDF，文件可能已损坏', 'Cannot read this PDF; the file may be damaged'],
  ['这份 Word 文档内部文件数量异常（{0} 个），已拒绝读取', 'This Word document has an abnormal number of inner files ({0}); refused'],
  ['这份 Word 文档解压后超过 {0}MB，疑似压缩炸弹，已拒绝读取', 'This Word document expands to more than {0} MB and looks like a zip bomb; refused'],
  ['无法读取这份 Word 文档：文件是空的', 'Cannot read this Word document: the file is empty'],
  ['这份 Word 文档没有可用的文字', 'This Word document has no usable text'],
  ['无法读取这份 Word 文档，文件可能已损坏，或不是 .docx 格式（旧版 .doc 不支持）', 'Cannot read this Word document; it may be damaged or not a .docx file (the old .doc format is not supported)'],
  ['不支持的文件格式「{0}」，目前支持：{1}', 'Unsupported file format "{0}". Supported: {1}'],
  ['读取失败：{0}', 'Read failed: {0}'],
  ['请至少勾选一个有内容的章节', 'Tick at least one section that has content'],
  // ── 图片导出 ──
  ['SVG 加载失败', 'Failed to load the SVG'],
  ['生成 PNG 失败', 'Failed to create the PNG'],
  // ── 模型 ──
  ['Ollama（本地，免费）', 'Ollama (local, free)'],
  ['LM Studio（本地，免费）', 'LM Studio (local, free)'],
  ['自定义（OpenAI 兼容）', 'Custom (OpenAI-compatible)'],
  ['模型没有返回流程图（缺少 flowchart 开头）', 'The model did not return a flowchart (no flowchart header)'],
  ['返回的流程图里没有连线', 'The returned flowchart has no links'],
  ['请先写一段业务描述', 'Write a business description first'],
  ['请先在「模型设置」里填写接口地址', 'Fill in the API address in Model settings first'],
  ['请先在「模型设置」里填写模型名', 'Fill in the model name in Model settings first'],
  ['已取消', 'Cancelled'],
  ['连不上模型服务（{0}）。本地模型请确认已经启动；云服务请检查地址和网络。', 'Cannot reach the model service ({0}). For a local model, make sure it is running; for a cloud service, check the address and network.'],
  ['密钥无效或没有权限（401/403），请检查「模型设置」里的密钥', 'The key is invalid or has no permission (401/403). Check the key in Model settings'],
  ['接口或模型不存在（404）：{0}', 'The endpoint or model does not exist (404): {0}'],
  ['请检查地址和模型名', 'Check the address and model name'],
  ['请求太频繁或额度用完了（429）', 'Too many requests or quota used up (429)'],
  ['模型服务返回错误 {0}：{1}', 'The model service returned an error {0}: {1}'],
  ['模型没有返回内容', 'The model returned nothing'],
  ['{0}。模型原始回复：{1}', '{0}. Raw model reply: {1}'],
  // ── 代码 / JSON 导入 ──
  ['没有内容可以解析：请粘贴 LangGraph（Python）代码', 'Nothing to parse: paste LangGraph (Python) code'],
  ['「{0}」没有用 add_node 定义，已按节点名自动补上', '"{0}" is not defined with add_node; added automatically by name'],
  ['有一个 add_node 的节点名无法识别（不是字符串或函数名），已跳过', 'An add_node call has a node name that cannot be recognized (not a string or function name); skipped'],
  ['节点「{0}」重复定义，只保留一个', 'Node "{0}" is defined more than once; only one is kept'],
  ['有一条 add_edge 的终点无法识别，已跳过', 'An add_edge call has an unrecognized end node; skipped'],
  ['有一条 add_edge 的起点无法识别，已跳过', 'An add_edge call has an unrecognized start node; skipped'],
  ['有一个 add_conditional_edges 的起点无法识别，已跳过', 'An add_conditional_edges call has an unrecognized start node; skipped'],
  ['「{0}」的分支「{1}」指向 END，已省略（表示流程在这里结束）', 'Branch "{1}" of "{0}" points to END; omitted (the flow ends there)'],
  ['「{0}」的分支「{1}」目标无法识别，已跳过', 'Branch "{1}" of "{0}" has an unrecognized target; skipped'],
  ['「{0}」的 add_conditional_edges 没有分支映射字典，目标节点未知，没有画出分支连线', 'add_conditional_edges of "{0}" has no branch mapping dict, so targets are unknown and no branch links were drawn'],
  ['add_sequence 暂不支持，已忽略；请改用 add_edge，或手动补充连线', 'add_sequence is not supported yet and was ignored; use add_edge or add the links by hand'],
  ['没有找到 LangGraph 的 add_node / add_edge / add_conditional_edges 调用，无法还原流程图', 'No LangGraph add_node / add_edge / add_conditional_edges calls found; cannot rebuild the flowchart'],
  ['不是有效的 JSON，请检查格式是否完整', 'Not valid JSON; check that it is complete'],
  ['JSON 结构不对：需要包含 nodes 数组（可选 edges 数组和 direction）', 'Wrong JSON structure: it needs a nodes array (optional edges array and direction)'],
  ['JSON 里没有节点', 'The JSON has no nodes'],
  ['有一个节点缺少 id，已跳过', 'A node has no id; skipped'],
  ['节点 id「{0}」重复，只保留第一个', 'Node id "{0}" is duplicated; only the first is kept'],
  ['JSON 里没有可用的节点', 'The JSON has no usable nodes'],
  ['连线「{0} → {1}」指向不存在的节点，已跳过', 'Link "{0} → {1}" points to a node that does not exist; skipped'],
  // ── 常用条件 ──
  ['保存失败（浏览器存储不可用或已满）：{0}', 'Save failed (browser storage is unavailable or full): {0}'],
  ['条件文字不能为空', 'The condition text cannot be empty'],
  ['「{0}」已有，不用重复添加', '"{0}" is already there'],
  ['最多 {0} 个常用条件，请先删掉不用的', 'At most {0} common conditions; delete some first'],
  // ── 变成子节点 / 抽屉 / 存档 ──
  ['当前流程不存在', 'The current flow does not exist'],
  ['抽屉只有一层：子节点里的节点不能再变成子节点，更深的结构请用「子流程」链接', 'The drawer has only one level: a node inside a child cannot become a child again. Use sub-flow links for deeper structure'],
  ['只有流程图里的节点才能变成子节点', 'Only nodes of a flowchart can become child nodes'],
  ['找不到节点「{0}」，可能刚被删除了', 'Node "{0}" was not found; it may have just been deleted'],
  ['这个节点已经有子流程了，直接点「进入子流程」就行', 'This node already has a sub-flow; just click Enter sub-flow'],
  ['未命名流程', 'Untitled flow'],
  ['要放进的主节点不存在', 'The target main node does not exist'],
  ['抽屉只有一层：子节点里不能再建抽屉，更深的结构请用「子流程」链接', 'The drawer has only one level: a child cannot have its own drawer. Use sub-flow links for deeper structure'],
  ['子节点名字不能为空', 'The child node name cannot be empty'],
  ['流程不存在', 'The flow does not exist'],
  ['不能把流程放进自己的抽屉', 'A flow cannot be put into its own drawer'],
  ['抽屉只有一层：不能放进子节点里', 'The drawer has only one level: it cannot be put inside a child'],
  ['这个流程自己带着抽屉，放进别人的抽屉会变成两层，请先清空它的抽屉', 'This flow has its own drawer; putting it into another drawer would make two levels. Empty its drawer first'],
  ['保存失败：浏览器存储空间已满或不可用，请先导出备份并清理不用的流程', 'Save failed: browser storage is full or unavailable. Export a backup and clear unused flows first'],
  ['要删除的流程不存在', 'The flow to delete does not exist'],
  ['「{0}」正被其它流程当作子图使用，请先解除这些引用', '"{0}" is used as a sub-graph by other flows; remove those references first'],
  ['要挂接的子图不存在', 'The sub-graph to attach does not exist'],
  ['流程不能把自己当作子图', 'A flow cannot be its own sub-graph'],
  ['不能这样挂接：会形成循环引用（子图里又引用了当前流程）', 'Cannot attach this way: it would create a circular reference (the sub-graph refers back to the current flow)'],
  ['嵌套层数过深：最多 {0} 层（主图算第 1 层），这样挂接会达到 {1} 层', 'Nesting is too deep: at most {0} levels (the main graph is level 1); this would reach {1}'],
  ['备份文件不是有效的 JSON，无法导入', 'The backup file is not valid JSON and cannot be imported'],
  ['这不是本工具导出的备份文件', 'This is not a backup exported by this tool'],
  ['备份文件版本不受支持，无法导入', 'This backup version is not supported'],
  ['备份文件里没有可用的流程', 'The backup contains no usable flows'],
  ['{0} 个失效链接已丢弃', '{0} broken links were dropped'],
  // ── 子流程检查 / 展开 ──
  ['这张图是空的，没有任何节点，不能做子图', 'This graph is empty and cannot be used as a sub-graph'],
  ['没有入口：每个节点都有连入的线，图里存在环，子图需要一个没有入边的起点', 'No entry: every node has an incoming link (there is a cycle); a sub-graph needs one start node with no incoming links'],
  ['有 {0} 个入口：{1}，子图只能有 1 个', 'There are {0} entries: {1}; a sub-graph can have only 1'],
  ['没有出口：每个节点都有连出的线，图里存在环，子图需要一个没有出边的终点', 'No exit: every node has an outgoing link (there is a cycle); a sub-graph needs one end node with no outgoing links'],
  ['有 {0} 个出口：{1}，子图只能有 1 个', 'There are {0} exits: {1}; a sub-graph can have only 1'],
  ['找不到流程「{0}」，它可能已被删除', 'Flow "{0}" was not found; it may have been deleted'],
  ['子图「{0}」不能用：{1}', 'Sub-graph "{0}" cannot be used: {1}'],
  ['子图引用形成了环：{0}', 'Sub-graph references form a cycle: {0}'],
  ['子图嵌套超过 {0} 层：流程「{1}」的节点「{2}」不能再展开子图', 'Sub-graphs are nested more than {0} levels: node "{2}" of flow "{1}" cannot expand a sub-graph'],
  ['流程「{0}」的节点「{1}」引用的子图「{2}」不存在，它可能已被删除', 'Node "{1}" of flow "{0}" refers to sub-graph "{2}", which does not exist; it may have been deleted'],
]

/** 把「中文模板」变成能抓出 {0} {1} 的正则 */
function compile(zh: string): { re: RegExp; n: number } {
  let n = 0
  const body = zh
    .split(/(\{\d+\})/)
    .map((part) => {
      if (/^\{\d+\}$/.test(part)) {
        n++
        return '([\\s\\S]*?)'
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  return { re: new RegExp('^' + body + '$'), n }
}

const COMPILED = T.map(([zh, en]) => ({ ...compile(zh), zh, en }))
const EXACT = new Map<string, string>(T.filter(([zh]) => !/\{\d+\}/.test(zh)))
const HAS_CJK = /[\u3400-\u9fff\uff08\uff09\uff1a\uff1b\u300c\u300d\u3001]/

/** 英文里不该出现的中文标点：被填入的部分（如用「、」连接的列表）规整一下 */
function tidy(s: string): string {
  return s.replace(/、/g, ', ').replace(/；/g, '; ').replace(/「/g, '"').replace(/」/g, '"')
}

/** 完整的提示一定带标点或句式（「：」「，」「（」「；」）；单个名字不带 */
function looksLikeSentence(text: string): boolean {
  return /[：，；（）。]/.test(text)
}

function translateOne(text: string, depth: number): string | null {
  const exact = EXACT.get(text)
  if (exact !== undefined) return exact
  if (depth > 3) return null
  for (const c of COMPILED) {
    const m = c.re.exec(text)
    if (!m) continue
    return c.en.replace(/\{(\d+)\}/g, (_, i) => {
      const part = m[Number(i) + 1] ?? ''
      // 只有「本身就是一句完整提示」才递归翻译。单个词（常是用户起的节点名、流程名）
      // 即使碰巧和某条固定提示同名，也必须原样保留
      return looksLikeSentence(part) ? (translateOne(part, depth + 1) ?? part) : part
    })
  }
  return null
}

/**
 * 翻译一条提示。lang 为 zh 或没有登记的原文，原样返回（不会抛错、不会吞字）。
 * 用「；」连起来的多条提示（如子图检查的 problems）会逐条翻译。
 */
export function tr(text: string, lang: MsgLang): string {
  if (lang === 'zh' || !text || !HAS_CJK.test(text)) return text
  const whole = translateOne(text, 0)
  if (whole !== null) return tidy(whole)
  if (text.includes('；')) {
    return tidy(
      text
        .split('；')
        .map((p) => translateOne(p, 0) ?? p)
        .join('；'),
    )
  }
  return tidy(text)
}

/**
 * 翻译 toast 里整条文字。toast 常是「界面词条：业务提示」拼出来的，如 `${t.subCheckTitle}：问题1；问题2`。
 * 前半段是界面词条（已经是当前语言），后半段才是要翻的业务提示，而业务提示自己也可能含「：」「；」。
 * 所以不能直接按标点切：从左到右试每一个「：」，把它右边的整体当作业务提示去匹配登记表，
 * 第一个能匹配上的切法就是对的；一个都匹配不上，就退回「逐段翻译」。
 */
export function trWhole(text: string, lang: MsgLang): string {
  if (lang === 'zh' || !text || !HAS_CJK.test(text)) return text
  // 1) 整句本身就是一条登记过的提示
  const whole = translateOne(text, 0)
  if (whole !== null) return tidy(whole)
  // 2) 「前缀：业务提示」。业务提示自己也可能含「：」，所以从左往右试每个「：」，
  //    取第一个「右边整体能翻成没有中文」的切法
  for (let i = text.indexOf('：'); i >= 0; i = text.indexOf('：', i + 1)) {
    const tail = tr(text.slice(i + 1), lang)
    if (!HAS_CJK.test(tail)) return `${text.slice(0, i)}: ${tail}`
  }
  // 3) 兜底：逐条翻译
  return tr(text, lang)
}

/** 登记过的所有中文模板（给测试用） */
export const REGISTERED_ZH: readonly string[] = T.map(([zh]) => zh)
