import { createContext, useContext } from 'react'

export type Lang = 'zh' | 'en'
const STORAGE_KEY = 'studio.lang'

export function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'zh' || saved === 'en') return saved
  } catch {
    /* ignore */
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    /* ignore */
  }
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  document.title = lang === 'zh' ? '流程图工坊' : 'GraphSmith'
}

const ZH = {
  appName: '流程图工坊',
  tagline: '业务描述 · 流程图 · 代码，三者互转',
  language: '语言',
  descTitle: '业务描述',
  descPlaceholder: '用一段话描述你的业务流程，例如：\n先根据知识点出题，识别学生情绪；专注就让学生作答，困惑就转人工介入；最后评估答案。',
  generate: '生成流程图',
  generating: '生成中…',
  cancel: '取消',
  examples: '试试示例',
  exStudent: '学生答题',
  exOrder: '订单处理',
  exLogin: '用户登录',
  modelSettings: '模型设置',
  preset: '预设',
  baseUrl: '接口地址',
  modelName: '模型名',
  apiKey: '密钥（可留空）',
  apiKeyHint: '密钥只保存在你这台浏览器里，不会上传到别处。使用本地模型无需密钥。',
  save: '保存',
  saved: '已保存',
  close: '关闭',
  canvasTitle: '流程图',
  tbSelect: '选择',
  tbConnect: '连线',
  tbNode: '+ 节点…',
  tbNodeTitle: '添加节点',
  tbDelete: '删除',
  tbUndo: '撤销',
  tbRedo: '重做',
  tbDirection: '布局方向',
  tbFit: '适应窗口',
  shape_rect: '矩形',
  shape_round: '圆角矩形',
  shape_stadium: '胶囊形',
  shape_diamond: '菱形（判断）',
  shape_hexagon: '六边形',
  shape_circle: '圆形',
  shape_cylinder: '圆柱（数据库）',
  shape_subroutine: '子程序框',
  codeTitle: '代码',
  tabMermaid: 'Mermaid',
  tabLangGraph: 'LangGraph',
  tabJson: 'JSON',
  copy: '复制',
  copied: '已复制',
  downloadCode: '下载代码',
  exportImage: '导出图片',
  importCode: '导入 Mermaid',
  importHint: '粘贴 Mermaid 流程图代码，替换当前图',
  importDo: '导入',
  parseOk: 'Mermaid 解析正常',
  nodesEdges: (n: number, e: number) => `${n} 个节点 · ${e} 条连线`,
  newSession: '清空',
  confirmReplace: '当前图有改动，生成新图会覆盖它。继续吗？',
  needConfig: '请先填写模型设置',
  genOk: '已生成，可以直接在图上修改',
  imgFail: '导出图片失败',
  imgOk: '图片已保存',
  emptyGraph: '还没有流程图。在左边写一段业务描述并点「生成流程图」，或直接导入 Mermaid 代码。',
  newState: '新节点',
  // 多流程
  flowsTitle: '我的流程',
  flowNew: '新建',
  flowRename: '重命名',
  flowDuplicate: '复制',
  flowDelete: '删除',
  flowDeleteConfirm: (name: string) => `确定删除「${name}」吗？删除后可在「最近删除」里找回。`,
  flowTrash: '最近删除',
  flowRestore: '恢复',
  flowTrashEmpty: '没有最近删除的流程',
  flowBackup: '备份',
  flowBackupExport: '导出全部备份',
  flowBackupImport: '导入备份',
  flowExportOne: '导出当前 .mmd',
  flowSubTag: '子流程',
  flowUsedBy: (n: number) => `被 ${n} 处引用`,
  saveFailed: (m: string) => `保存失败：${m}`,
  saveFailedHint: '改动只保留在当前页面里，请先导出备份，避免丢失。',
  // 子图
  subEnter: '进入子流程',
  subLink: '设置子流程…',
  subUnlink: '解除子流程',
  subBack: '返回上一层',
  subMissing: '子流程丢失',
  subExpand: '展开子流程',
  subExpandOn: '已展开（只读）',
  subExpandOff: '退出展开',
  subPick: '选择要挂在这个节点上的流程',
  subNoCandidate: '还没有其他流程可以挂接，请先新建一张。',
  subSelectNodeFirst: '请先在画布上选中一个节点',
  subOk: '已设置子流程',
  subCleared: '已解除子流程',
  subCheckTitle: '这张图不能作为子流程',
  // 导入
  importTitle: '导入',
  importDoc: '文档',
  importCodeKind: '代码',
  importMmd: 'Mermaid',
  importPickFile: '选择文件',
  importDrop: '把文件拖到这里，或点击选择',
  importFormats: '支持 .md  .txt  .pdf  .docx，最大 10 MB',
  importCodeHint: '粘贴 LangGraph（Python）代码或本工具导出的 JSON，自动还原成流程图。代码只会被当作文字读取，不会被执行。',
  importDocLoaded: (name: string, chars: number) => `已读入「${name}」，${chars} 字，已放进左侧业务描述，可以先修改再生成`,
  importLong: (chars: number, max: number) => `文档较长（${chars} 字），超过 ${max} 字会被截断。请勾选要用的章节：`,
  importSelectAll: '全选',
  importUseSelected: '用选中的章节',
  importTruncated: (a: number, b: number) => `内容太长，已截断：${b} 字 → ${a} 字（费用和速度的考虑）`,
  importRules: '规则解析（可靠）',
  importCodePlaceholder: 'graph.add_node(\"出题\", 出题)\ngraph.add_edge(\"出题\", \"作答\")',
  importMmdPlaceholder: 'flowchart TD\n  A[开始] --> B[结束]',
  importWarnings: '提示',
  importReplaceOrNew: '替换当前流程，还是导入为一个新流程？',
  importAsNew: '导入为新流程',
  importReplace: '替换当前流程',
  importFail: '导入失败',
  importMmdOnly: '请粘贴 Mermaid 代码（flowchart / graph）',
  // 图类型
  kindFlowchart: '流程图',
  kindState: '状态图',
  kindMindmap: '思维导图',
  kindSequence: '时序图',
  kindEr: 'ER 图',
  kindNew: '新建图类型',
  kindOtherCode: '这种图只能查看源码，暂不支持生成代码',
  tabOutline: '大纲',
  tabCalls: '调用清单',
  tabSql: '建表 SQL',
  sqlDialect: 'SQL 方言',
  convertedFromState: '状态图已转换为流程图用于生成代码',
  // 模板节点
  tplTitle: '+ 模板节点…',
  tplTitleTip: '添加带固定含义的节点，导出代码时会生成对应的调用代码',
  tplLlm: 'LLM 处理',
  tplCondition: '条件判断',
  tplTool: '工具/接口调用',
  tplRetrieval: '检索（RAG）',
  tplHuman: '人工介入',
  tplStart: '开始',
  tplEnd: '结束',
  // 高亮
  hlHint: '已高亮选中节点相关的代码',
  // 变成子节点
  promoteBtn: '变成子节点',
  promoteOk: (n: string) => `已把「${n}」变成子节点，现在可以直接在里面画`,
  // 连线常用条件
  presetBtn: '常用条件',
  presetTitle: '连线的常用条件',
  presetHint: '在画布上选中一条线，点它上方小工具条里的「条件」图标，就能一键把线上的文字设成这里的词（比如「是」「否」）。',
  presetNone: '还没有常用条件，在下面添加。',
  presetPlaceholder: '添加条件，如：是、否、通过（可一次输入多个）',
  presetAdd: '添加',
  presetEmpty: '请先输入条件文字',
  presetUp: '上移',
  presetDown: '下移',
  presetReset: '恢复为「是 / 否」',
  // 条件边
  tbEdge: '连线',
  tbCondEdge: '条件边',
  condPromptTitle: '这条线的条件',
  condPromptHint: '例如：专注、困惑、通过、失败。留空就是普通连线',
  condOk: '确定',
  condSkip: '不要条件',
  condPlaceholder: '条件文字',
  // 抽屉
  drawerAdd: '＋ 子节点',
  drawerNewTitle: '在这个主节点的抽屉里新建子节点',
  drawerNamePlaceholder: '子节点名字，如「人工介入」',
  drawerEmpty: '抽屉是空的',
  drawerExpand: '展开抽屉',
  drawerCollapse: '收起抽屉',
  drawerAddToMain: '放到主图',
  drawerGroup: '从抽屉添加',
  drawerPlaced: (n: string) => `已把「${n}」放到图上，它会指向这个子节点`,
  drawerNoParent: '当前图没有抽屉，请先在左侧主节点下新建子节点',
  drawerOnlyOneLevel: '抽屉只有一层',
  drawerKeepOpen: '子节点',
  newBlankNote: '已新建一张空白图，可以从上方工具栏添加节点',
  // 工具栏：各图类型
  addState: '+ 状态',
  addEntity: '+ 实体',
  addItem: '+ 条目',
  addParticipant: '+ 参与者…',
  autonumber: '# 自动编号',
  stateNew: '新状态',
  maxCharsLabel: '文档最大字数（超出会让你选章节）',
  foreignMsg: '另一个标签页修改了存档。',
  foreignReload: '载入最新',
  foreignKeep: '保留当前',
  expandedNote: '当前是展开视图（只读），代码按展开后的完整图生成',
  layered: '分层子图代码导出暂未做，目前导出的是展开成一份的完整代码',
  dirtyConfirm: '当前图有改动，继续会覆盖它。继续吗？',
  newFlowTitle: '选择要新建的图类型',
  dupName: (n: string) => `${n} 副本`,
}

export type Dict = typeof ZH

const EN: Dict = {
  appName: 'GraphSmith',
  tagline: 'Business description · Diagram · Code, convertible both ways',
  language: 'Language',
  descTitle: 'Description',
  descPlaceholder: 'Describe your process in a few sentences, e.g.:\nGenerate a question, detect the student\'s emotion; if focused let them answer, if confused hand over to a human; finally grade the answer.',
  generate: 'Generate diagram',
  generating: 'Generating…',
  cancel: 'Cancel',
  examples: 'Try an example',
  exStudent: 'Student quiz',
  exOrder: 'Order handling',
  exLogin: 'User login',
  modelSettings: 'Model settings',
  preset: 'Preset',
  baseUrl: 'Base URL',
  modelName: 'Model',
  apiKey: 'API key (optional)',
  apiKeyHint: 'The key is kept in this browser only and is never uploaded anywhere else. Local models need no key.',
  save: 'Save',
  saved: 'Saved',
  close: 'Close',
  canvasTitle: 'Diagram',
  tbSelect: 'Select',
  tbConnect: 'Connect',
  tbNode: '+ Node…',
  tbNodeTitle: 'Add a node',
  tbDelete: 'Delete',
  tbUndo: 'Undo',
  tbRedo: 'Redo',
  tbDirection: 'Layout direction',
  tbFit: 'Fit to window',
  shape_rect: 'Rectangle',
  shape_round: 'Rounded',
  shape_stadium: 'Stadium',
  shape_diamond: 'Diamond (decision)',
  shape_hexagon: 'Hexagon',
  shape_circle: 'Circle',
  shape_cylinder: 'Cylinder (database)',
  shape_subroutine: 'Subroutine',
  codeTitle: 'Code',
  tabMermaid: 'Mermaid',
  tabLangGraph: 'LangGraph',
  tabJson: 'JSON',
  copy: 'Copy',
  copied: 'Copied',
  downloadCode: 'Download code',
  exportImage: 'Export image',
  importCode: 'Import Mermaid',
  importHint: 'Paste Mermaid flowchart code to replace the current diagram',
  importDo: 'Import',
  parseOk: 'Mermaid parsed OK',
  nodesEdges: (n: number, e: number) => `${n} nodes · ${e} edges`,
  newSession: 'Clear',
  confirmReplace: 'The diagram has unsaved edits and will be replaced. Continue?',
  needConfig: 'Please fill in the model settings first',
  genOk: 'Generated. You can edit it right on the canvas',
  imgFail: 'Image export failed',
  imgOk: 'Image saved',
  emptyGraph: 'No diagram yet. Describe your process on the left and click "Generate diagram", or import Mermaid code.',
  newState: 'New node',
  // flows
  flowsTitle: 'My flows',
  flowNew: 'New',
  flowRename: 'Rename',
  flowDuplicate: 'Duplicate',
  flowDelete: 'Delete',
  flowDeleteConfirm: (name: string) => `Delete "${name}"? You can restore it from Recently deleted.`,
  flowTrash: 'Recently deleted',
  flowRestore: 'Restore',
  flowTrashEmpty: 'Nothing deleted recently',
  flowBackup: 'Backup',
  flowBackupExport: 'Export all (backup)',
  flowBackupImport: 'Import backup',
  flowExportOne: 'Export current .mmd',
  flowSubTag: 'sub-flow',
  flowUsedBy: (n: number) => `used by ${n}`,
  saveFailed: (m: string) => `Save failed: ${m}`,
  saveFailedHint: 'Changes are only kept in this page. Export a backup first so nothing is lost.',
  // sub-flows
  subEnter: 'Open sub-flow',
  subLink: 'Set sub-flow…',
  subUnlink: 'Remove sub-flow',
  subBack: 'Back',
  subMissing: 'sub-flow missing',
  subExpand: 'Expand sub-flows',
  subExpandOn: 'Expanded (read-only)',
  subExpandOff: 'Exit expanded view',
  subPick: 'Pick the flow to attach to this node',
  subNoCandidate: 'No other flow to attach yet. Create one first.',
  subSelectNodeFirst: 'Select a node on the canvas first',
  subOk: 'Sub-flow set',
  subCleared: 'Sub-flow removed',
  subCheckTitle: 'This diagram cannot be used as a sub-flow',
  // import
  importTitle: 'Import',
  importDoc: 'Document',
  importCodeKind: 'Code',
  importMmd: 'Mermaid',
  importPickFile: 'Choose file',
  importDrop: 'Drop a file here, or click to choose',
  importFormats: 'Supports .md  .txt  .pdf  .docx, up to 10 MB',
  importCodeHint: 'Paste LangGraph (Python) code or JSON exported by this tool to rebuild the diagram. Code is only read as text and is never executed.',
  importDocLoaded: (name: string, chars: number) => `Loaded "${name}" (${chars} chars) into the description on the left. Edit it before generating if you like`,
  importLong: (chars: number, max: number) => `Long document (${chars} chars). Anything over ${max} chars is truncated. Pick the sections to use:`,
  importSelectAll: 'Select all',
  importUseSelected: 'Use selected sections',
  importTruncated: (a: number, b: number) => `Too long, truncated: ${b} → ${a} chars (to save cost and time)`,
  importRules: 'Rule-based (reliable)',
  importCodePlaceholder: 'graph.add_node(\"ask\", ask)\ngraph.add_edge(\"ask\", \"answer\")',
  importMmdPlaceholder: 'flowchart TD\n  A[Start] --> B[End]',
  importWarnings: 'Notes',
  importReplaceOrNew: 'Replace the current flow, or import as a new one?',
  importAsNew: 'Import as new flow',
  importReplace: 'Replace current flow',
  importFail: 'Import failed',
  importMmdOnly: 'Please paste Mermaid code (flowchart / graph)',
  // diagram kinds
  kindFlowchart: 'Flowchart',
  kindState: 'State diagram',
  kindMindmap: 'Mind map',
  kindSequence: 'Sequence',
  kindEr: 'ER diagram',
  kindNew: 'New diagram type',
  kindOtherCode: 'This diagram type is view-only; code generation is not supported yet',
  tabOutline: 'Outline',
  tabCalls: 'Call list',
  tabSql: 'SQL',
  sqlDialect: 'SQL dialect',
  convertedFromState: 'State diagram was converted to a flowchart to generate code',
  // templates
  tplTitle: '+ Template node…',
  tplTitleTip: 'Add a node with fixed meaning; matching call code is generated on export',
  tplLlm: 'LLM step',
  tplCondition: 'Condition',
  tplTool: 'Tool / API call',
  tplRetrieval: 'Retrieval (RAG)',
  tplHuman: 'Human in the loop',
  tplStart: 'Start',
  tplEnd: 'End',
  // highlight
  hlHint: 'Code related to the selected node is highlighted',
  // make child
  promoteBtn: 'Make child node',
  promoteOk: (n: string) => `"${n}" is now a child node. You can draw inside it right away`,
  // edge condition presets
  presetBtn: 'Edge conditions',
  presetTitle: 'Common edge conditions',
  presetHint: 'Select an edge on the canvas and click the "Condition" icon in the small toolbar above it to set its text to one of these words (e.g. Yes / No).',
  presetNone: 'No conditions yet. Add some below.',
  presetPlaceholder: 'Add a condition, e.g. yes, no, pass (several at once is fine)',
  presetAdd: 'Add',
  presetEmpty: 'Type a condition first',
  presetUp: 'Move up',
  presetDown: 'Move down',
  presetReset: 'Reset to Yes / No',
  // conditional edge
  tbEdge: 'Connect',
  tbCondEdge: 'Conditional edge',
  condPromptTitle: 'Condition for this edge',
  condPromptHint: 'e.g. focused, confused, pass, fail. Leave empty for a plain edge',
  condOk: 'OK',
  condSkip: 'No condition',
  condPlaceholder: 'Condition',
  // drawer
  drawerAdd: '＋ Child',
  drawerNewTitle: 'Create a child in the drawer of this main node',
  drawerNamePlaceholder: 'Child name, e.g. "Human review"',
  drawerEmpty: 'The drawer is empty',
  drawerExpand: 'Open drawer',
  drawerCollapse: 'Close drawer',
  drawerAddToMain: 'Place on diagram',
  drawerGroup: 'From drawer',
  drawerPlaced: (n: string) => `Placed "${n}" on the diagram; it links to that child`,
  drawerNoParent: 'This diagram has no drawer. Create a child under the main node on the left first',
  drawerOnlyOneLevel: 'Drawers are one level deep',
  drawerKeepOpen: 'child',
  newBlankNote: 'Blank diagram created. Add nodes from the toolbar above',
  addState: '+ State',
  addEntity: '+ Entity',
  addItem: '+ Item',
  addParticipant: '+ Participant…',
  autonumber: '# Autonumber',
  stateNew: 'New state',
  maxCharsLabel: 'Max document chars (longer ones ask you to pick sections)',
  foreignMsg: 'Another tab changed the saved data.',
  foreignReload: 'Load latest',
  foreignKeep: 'Keep mine',
  expandedNote: 'Expanded view (read-only). Code is generated from the fully expanded diagram',
  layered: 'Layered sub-graph code export is not available yet; the export is a single expanded graph',
  dirtyConfirm: 'The diagram has edits that will be overwritten. Continue?',
  newFlowTitle: 'Choose a diagram type',
  dupName: (n: string) => `${n} copy`,
}

export const DICTS: Record<Lang, Dict> = { zh: ZH, en: EN }
export const LangContext = createContext<{ lang: Lang; t: Dict }>({ lang: 'zh', t: ZH })
export const useI18n = () => useContext(LangContext)

/** 示例业务描述与对应的流程图（生成功能不可用时也能一键体验） */
export const EXAMPLES: Record<Lang, Array<{ key: 'exStudent' | 'exOrder' | 'exLogin'; text: string; code: string }>> = {
  zh: [
    {
      key: 'exStudent',
      text: '先根据学习目标出题，识别学生的情绪。专注就让学生作答，困惑就转人工介入。最后评估答案并给出反馈。',
      code: `flowchart TD
  A([出题]) --> B{情绪识别}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工介入]
  C --> E[评估答案]
  D --> E
  E --> F([反馈与学习建议])`,
    },
    {
      key: 'exOrder',
      text: '客户下单后检查库存。有货就锁定商品，没货就缺货补货。然后确认付款，最后发货。',
      code: `flowchart TD
  A([客户下单]) --> B{有库存吗}
  B -->|有| C[锁定商品]
  B -->|没有| D[缺货补货]
  C --> E[确认付款]
  D --> E
  E --> F([发货])`,
    },
    {
      key: 'exLogin',
      text: '用户输入账号密码，校验通过就进入首页；失败超过三次就锁定账号，否则提示重试。',
      code: `flowchart TD
  A([输入账号密码]) --> B{校验通过吗}
  B -->|通过| C([进入首页])
  B -->|失败| D{失败超过三次吗}
  D -->|是| E[锁定账号]
  D -->|否| F[提示重试]
  F --> A`,
    },
  ],
  en: [
    {
      key: 'exStudent',
      text: 'Generate a question from the learning goal and detect the student\'s emotion. If focused, let them answer; if confused, hand over to a human. Finally grade the answer and give feedback.',
      code: `flowchart TD
  A([Generate question]) --> B{Detect emotion}
  B -->|Focused| C[Student answers]
  B -->|Confused| D[Human steps in]
  C --> E[Grade answer]
  D --> E
  E --> F([Feedback and advice])`,
    },
    {
      key: 'exOrder',
      text: 'A customer places an order and we check stock. If in stock, reserve the items, otherwise backorder. Then take payment and ship.',
      code: `flowchart TD
  A([Customer order]) --> B{In stock?}
  B -->|yes| C[Reserve items]
  B -->|no| D[Backorder]
  C --> E[Charge payment]
  D --> E
  E --> F([Ship])`,
    },
    {
      key: 'exLogin',
      text: 'The user enters credentials. If valid, go to the home page; after three failures lock the account, otherwise ask to retry.',
      code: `flowchart TD
  A([Enter credentials]) --> B{Valid?}
  B -->|valid| C([Home page])
  B -->|invalid| D{Failed 3 times?}
  D -->|yes| E[Lock account]
  D -->|no| F[Ask to retry]
  F --> A`,
    },
  ],
}
