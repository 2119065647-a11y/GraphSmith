<div align="center">

# 流程图工坊 · GraphSmith

**在浏览器里画业务流程，一键导出 LangGraph 代码骨架。**

画图、看代码、导入代码还原成图，三者互转。纯前端，没有后端，你的数据只存在自己的浏览器里。

**简体中文** · [English](./README.en.md)

![Node](https://img.shields.io/badge/node-%3E%3D20.19-339933.svg)
![React](https://img.shields.io/badge/React-18-61dafb.svg)
![Mermaid](https://img.shields.io/badge/mermaid-11-ff3670.svg)

<img src="./app/docs/images/hero.zh.png" alt="流程图工坊主界面：左边写业务描述，中间是可编辑的流程图，右边是对应的 Mermaid 源码" width="900">

</div>

---

## 它能做什么

写业务流程时，最费劲的往往是把"想法"变成"结构"，再把结构变成代码骨架。流程图工坊把这几步接在一起：

```mermaid
flowchart LR
  A["业务描述<br/>（一段话 / 文档）"] -->|大模型，可选| B["流程图<br/>（可拖拽编辑）"]
  B <-->|互转| C["LangGraph 代码<br/>（Python）"]
  B --> D["交给 AI 实现每个节点"]
  C --> D
```

- **画：** 手动拖节点、连线，或者用一段话让大模型生成。
- **看：** 点图上的节点，右边代码里对应的行会高亮。
- **导：** 导出能直接 `compile()` 的 LangGraph 代码；也能把别人的 LangGraph 代码导入，还原成图，帮你看懂业务怎么走。

> **先说清楚它不是什么。** 它是**设计工具和代码脚手架**，不是能运行、能调试的工作流平台。导出的节点函数里是 `TODO`，没有业务逻辑，需要你或 AI 去实现。详见下面「导出的代码长什么样」。

## 三种典型用法

| 你想做什么 | 怎么用 |
|---|---|
| **用提示词生成流程，再交给 AI 做业务** | 写一段业务描述 → 生成流程图 → 手动调整 → 导出 LangGraph 代码 → 把图和代码一起交给 AI，让它实现每个节点 |
| **看懂一份现成的 LangGraph 代码** | 点「导入」→ 切到「代码」页签 → 粘贴代码 → 还原成图，一眼看清业务怎么走 |
| **自己设计，再让 AI 改代码** | 拖节点、连线、设条件 → 导出代码 → 交给 AI 修改 |

## 功能一览

### 点图上的节点，对应代码高亮

选中画布里的节点或连线，切到 LangGraph 页签，右侧代码里和它相关的函数、`add_node`、连线会被高亮。导出的代码不再是一堆看不出来历的文本。

<img src="./app/docs/images/codegen.zh.png" alt="选中「情绪识别」节点后，LangGraph 代码里对应的函数被高亮" width="900">

### 条件边：分支条件直接写在线上

选「条件边」，从一个节点拖到另一个节点，松手后弹出输入框，填上"有货""缺货"这样的条件。常用条件（默认是"是 / 否"）可以自己维护，点一下就能套用。

<img src="./app/docs/images/condition.zh.png" alt="库存够吗 节点分出「有货」和「缺货」两条条件边，横向布局" width="900">

### 抽屉和子流程：大流程拆成小流程

- **抽屉：** 左栏「我的流程」里，每个流程行右边有个 `＋`，点它可以在这个流程的抽屉里新建子节点。
- **变成子节点：** 选中图上的任一节点，点它上方小工具条里的「变成子节点」，它会变成抽屉里一张独立的子图，主图源码不变。
- **展开子流程：** 子流程按**引用**保存，改了子图，主图跟着变；点"展开子流程"可以看到合并后的完整图。

<img src="./app/docs/images/subflow.zh.png" alt="「人工介入」被展开成「通知老师 → 当面辅导」两步，左边流程名后有「1 子节点」标记" width="900">

### 导入 LangGraph 代码，还原成图

粘贴含 `add_node` / `add_edge` / `add_conditional_edges` 的代码，自动画出流程图。**代码只被当作文本解析，不会被执行。**

<img src="./app/docs/images/import.zh.png" alt="粘贴的 LangGraph 代码被还原成五个节点的流程图，分支带 in_stock / out_of_stock 标签" width="900">

### 其他图类型

除了流程图，还支持：

| 图类型 | 能转换成什么 |
|---|---|
| 状态图 | LangGraph 代码 |
| 思维导图 | Markdown 大纲 |
| 时序图 | 调用清单 |
| ER 图 | 建表 SQL（SQLite / MySQL / PostgreSQL） |

<img src="./app/docs/images/er.zh.png" alt="ER 图有 STUDENT、QUESTION、ANSWER 三个实体，右边是自动生成的建表 SQL" width="900">

### 更多

- **多流程管理：** 新建、重命名、复制、删除（进回收站，可恢复）、备份导出和导入。
- **导入文档：** `.md`、`.txt`（UTF-8，乱码时回退 GBK）、`.pdf`、`.docx`，有大小、页数、字数上限。
- **导出：** LangGraph 代码、JSON、PNG 图片，一键复制。
- **中文 / 英文界面**，右上角切换。

---

## 5 分钟跑起来

需要 [Node.js](https://nodejs.org) 20.19 或更高（推荐 22）。

```bash
git clone <本仓库地址>
cd graphsmith
corepack enable            # 让 pnpm 按 package.json 里指定的版本自动安装
pnpm install
pnpm dev                   # 打开 http://127.0.0.1:5180
```

没有 `corepack`，或 `corepack enable` 报权限错误：改用 `npm install -g pnpm`，再继续。

打开页面后**不用配置任何东西**：点左栏「试试示例」里的按钮（学生答题、订单处理、用户登录）就能看到图，右边可以切换 Mermaid / LangGraph / JSON。

### 常用命令

在项目根目录执行：

| 命令 | 作用 |
|---|---|
| `pnpm dev` | 开发服务器 |
| `pnpm build` | 构建，产物在 `app/dist/`，是纯静态文件 |
| `pnpm test` | 单元测试 |
| `pnpm typecheck` | 类型检查（应用和 4 个核心包） |

部署成网站见 [DEPLOY.md](./app/DEPLOY.md)。

## 用大模型生成流程图（可选）

**不配置大模型也能用**：手动画图、导入、导出、多流程管理都不依赖它。只有左边那个"生成流程图"按钮需要。

点左栏的「⚙ 模型设置」，填接口地址、模型名、密钥。支持任何 OpenAI 兼容的接口。

<img src="./app/docs/images/model.zh.png" alt="模型设置对话框：预设选择、接口地址、模型名、密钥、文档最大字数" width="900">

| 方案 | 说明 |
|---|---|
| **Ollama（本地，免费）** | 安装后 `ollama pull qwen2.5:7b`。浏览器要能访问它：启动 Ollama 前设置环境变量 `OLLAMA_ORIGINS=http://127.0.0.1:5180`。预设里已有 |
| **LM Studio（本地，免费）** | 预设里已有，开启它的本地服务即可 |
| **云服务（按量付费）** | 阿里云百炼、DeepSeek 等都可以，填它们的 OpenAI 兼容地址和密钥 |

密钥只保存在你自己的浏览器里，请求直接从浏览器发往你填的地址，不经过任何中转。但它是**明文**存放的，公用电脑用完请清除。

## 导出的代码长什么样

以主界面那个"学生答题"流程为例，导出的 LangGraph 代码（节选）：

```python
class State(TypedDict, total=False):
    """各节点之间共享的数据，按需增加字段"""
    input: str
    result: str
    route: str  # 条件分支的选择结果


def 情绪识别(state: State) -> dict:
    """情绪识别"""
    # TODO: 在这里实现该节点的业务逻辑，返回要更新的状态字段
    return {}


def route_after_情绪识别(state: State) -> str:
    """「情绪识别」之后走哪条分支，返回下面分支名之一"""
    # 可选分支: "专注", "困惑"
    return state.get("route", "专注")


def build_graph():
    graph = StateGraph(State)
    graph.add_node("出题", 出题)
    graph.add_node("情绪识别", 情绪识别)
    # ……其余节点
    graph.set_entry_point("出题")
    graph.add_edge("出题", "情绪识别")
    graph.add_conditional_edges("情绪识别", route_after_情绪识别, {"专注": "学生作答", "困惑": "人工介入"})
    # ……其余连线
    return graph.compile()
```

这份代码用真实的 `langgraph` 编译并运行过：`route="专注"` 走"学生作答"，`route="困惑"` 走"人工介入"，和图一致。

**要清楚的几件事：**

- **节点是空壳。** 每个节点函数里只有 `TODO` 和 `return {}`。"情绪识别"不会真的识别情绪，需要你或 AI 把它实现出来。
- **分支读 `state["route"]`。** 默认值是第一个分支。条件路由函数需要改成根据真实数据判断，否则流程会一直走默认分支，带环的流程甚至会死循环。
- **带模板标记的节点不一样。** 节点上标了 `llm / tool / retrieval / human / condition` 模板的，会生成可用的调用代码：地址和密钥从环境变量读取，带超时、有限次重试，不跟随重定向，不把密钥写进日志。
- **子流程导出时是展开的一张图**，不是 LangGraph 原生的嵌套子图。

## 数据存在哪里

全部在浏览器的 localStorage，按「协议 + 域名 + 端口」隔离，**换端口或换域名就看不到旧数据**。

| 键 | 内容 |
|---|---|
| `studio.workspace` | 所有流程、子流程、回收站 |
| `studio.llm` | 模型地址、模型名、密钥 |
| `studio.edgePresets` | 常用条件 |
| `studio.lang` | 界面语言 |
| `studio.maxChars` | 导入文档的字数上限 |

清浏览器数据、换浏览器、换电脑都会丢，无痕窗口关闭时也会丢。请定期用「⋯ 备份」导出 `.json`，需要时导回。localStorage 约 5 MB 上限，写入失败会在页面提示。备份文件里**不包含密钥**。

## 已知限制

- 导出的是骨架，节点里没有业务逻辑，也不能在页面里运行流程。
- 导入 LangGraph 代码用的是规则解析，简单的 `add_node / add_edge / add_conditional_edges` 能还原，循环里批量加节点、封装成函数、动态路由这类写法还原不出来。
- 子流程导出时是展开的一张图，各层共享同一个状态。
- 界面层（`src/ui`）没有单元测试，页面行为靠人工和浏览器脚本验证过。
- 主包约 1.3 MB（gzip 约 380 KB），mermaid 没有按需加载。
- 所有数据在本机浏览器，没有账号、同步和协作。

更完整的清单见 [BACKLOG.md](./app/BACKLOG.md)。

## 开发

```
graphsmith
├─ app/                    应用本体（React + Vite）
│  ├─ src/lib/             纯逻辑，可以直接用 node 测试
│  │   store.ts 多流程存档与备份      llm.ts 模型调用       docs.ts 读 md/txt/pdf/docx
│  │   graph.ts 解析流程图            codegen*.ts 导出 LangGraph    parseLangGraph.ts 代码还原图
│  │   subflow.ts 子流程展开          diagrams.ts 其他图类型转换    msgs.ts 提示的中英文翻译
│  ├─ src/ui/              React 界面
│  ├─ docs/images/         本文档里的截图
│  └─ src/lib/test-support/  测试用的辅助代码（不参与构建）
└─ packages/               图编辑器内核（Mermaid 双向编辑，见文末说明；改过 core 和 dom）
   ├─ core/                解析与编辑
   ├─ dom/                 画布交互
   ├─ react/               React 封装
   └─ codemirror/          源码编辑器绑定
```

**真实 LangGraph 运行测试是可选的。** 有两组测试会用真实的 `langgraph` 编译并运行生成的代码。没装时它们会被跳过（输出里会显示原因），不影响其他测试。想跑它们：

```bash
cd app
python -m venv .venv
.venv/bin/pip install langgraph        # Windows 是 .venv\Scripts\pip
pnpm test                              # 或设置 STUDIO_TEST_PYTHON 指向别的 python
```

**提示文字的中英文翻译：** 业务代码里的提示是中文原文，在显示前经过 `src/lib/msgs.ts` 翻译。加了新的中文提示却没在 `msgs.ts` 登记英文，`msgs.test.ts` 会失败并指出文件和行号。

## 相关文档

- [DEPLOY.md](./app/DEPLOY.md)：部署成网站、反向代理、跨域。
- [BACKLOG.md](./app/BACKLOG.md)：待办和已知问题。
- [SECURITY-REVIEW.md](./app/SECURITY-REVIEW.md)：安全审查记录。
- [FUNCTIONAL-TEST-REPORT.md](./app/FUNCTIONAL-TEST-REPORT.md)：功能测试记录。
- [RELEASE-REVIEW.md](./app/RELEASE-REVIEW.md)：构建、依赖与交付审查。

## 第三方组件说明

`packages/` 下是一套可视化 Mermaid 编辑内核（文本为真值、图形为视图）。本副本按个人自用场景精简过，不含第三方署名信息。

我们对这些包做过的改动：

- `dom`：中英文界面（`setLocale`）、节点工具条里的自定义按钮（`nodeActions`）、连线条件的常用词预设、`connected` 事件、`data-mw-keep`（宿主界面的按钮按下时不清除画布选中）。
- `core`：删除节点时合并相邻的重叠删除（修复"节点单独占一行又有连线时删不掉"），状态图支持中文等非 ASCII 的状态名。
