# 交付审查报告（app）

> **状态说明（历史快照）**：这是 2026-12-02 的审查记录。其中的部分结论已经过时：
> `security.test.ts` 超时、docx 解压炸弹、解析器的平方级耗时、外部图片追踪等问题已修复，现在全部单元测试在十几秒内跑完；
> `README.md` 的安装步骤也已改为通用写法，并在全新克隆里实测过 `pnpm install`、构建、类型检查和测试。
> 保留本文是为了记录当时发现了什么、为什么这样改。

审查日期 2026-12-02。只实测了下面标「实测」的内容；未验证的在末尾列出。

## 结论

可以作为静态站交付，有 3 个需要处理的问题：
1. `src/lib/security.test.ts` 在本机跑 150 秒仍未结束，`npm test` 实际不可用（见 2）。
2. 主包 1.35 MB（gzip 384 KB），mermaid 全量进主包（见 1）。
3. 浏览器端 UI（`src/ui`、`App.tsx`）零单元测试。

## 1. 构建（实测）

- `node node_modules/vite/bin/vite.js build`：成功，23 秒，`dist` 7.3 MB，68 个文件，仅有「chunk > 500 kB」警告。
- 最大文件（原始 / gzip -9）：

| 文件 | 大小 | gzip |
|---|---|---|
| pdf.worker-*.mjs（按需） | 2,436 KB | 519 KB |
| index-*.js（主包，首屏） | 1,352 KB | 384 KB |
| cynefin-*.js（mermaid 的图类型块，按需） | 691 KB | 155 KB |
| pdf-*.js（pdfjs，按需） | 558 KB | 169 KB |
| cytoscape.esm-*.js（按需） | 444 KB | 142 KB |
| index-sIXwAvDA.js（mammoth+jszip，按需） | 311 KB | 99 KB |
| katex-*.js | 261 KB | 77 KB |
| CSS | 13 KB | - |

- pdfjs、pdf.worker、mammoth 已被拆成独立 chunk，不在首屏（`docs.ts` 里是动态 import，产物里也确认是独立文件）。`index.html` 只引用主包和 CSS。
- mermaid：`Studio.tsx` 和 `exportImage.ts` 静态 `import mermaid from 'mermaid'`，所以 mermaid 核心（含 flowchart 等常用图）在主包里；其余图类型 mermaid 自己已拆成按需块。主包 1.35 MB 里 mermaid 核心加 `@graphsmith/*`、codemirror、react 都有，未做体积拆分分析（没装 visualizer，不新增依赖）。
- 建议（只写建议，未改源码，收益为估计，未实测）：
  1. `Studio.tsx`/`exportImage.ts` 改为在首次渲染时 `await import('mermaid')`，这样 mermaid 核心离开主包，首屏 JS 估计降到 400–500 KB（gzip 约 130–160 KB），但首张图要等一次额外加载，且依赖 `mermaid` 的同步调用点要改成异步。
  2. 不改逻辑的低成本办法：`build.rollupOptions.output.manualChunks` 把 react/react-dom、codemirror、mermaid 分成独立文件。总下载量不变，但利于缓存（应用代码改了，mermaid 块不失效）。
  3. 在本地/内网使用时收益有限；公网部署建议做 1 或 2。
- 预览（实测）：`vite preview --host 127.0.0.1 --port 5190` 后台启动；curl：`/`、主包、CSS、`pdf-*.js`、`pdf.worker-*.mjs` 均 200，大小与磁盘一致。`python -m http.server` 托管 `dist` 也返回 200，`.mjs` 为 `text/javascript`。已关闭（复查 5180/5190/5191 无监听）。
- 页面加载验证：ego 浏览器启动失败（"Chromium exited with code 3"，本机和云端均如此），改用本机 Edge 无头 `--dump-dom`：页面渲染出标题「流程图工坊」、按钮、2 个 SVG，说明应用挂载成功。日志里的 CONSOLE 条目只有 Edge 扩展自己的，没有页面报错。`dist/index.html` 与主包里搜不到 `5180`，源码里除模型预设（11434、1234）外没有写死 127.0.0.1/localhost。因此生产包自包含。**局限**：没有用交互式控制台逐条检查，也没点开 PDF 导入等按需 chunk 的实际加载。

## 2. 类型与测试（实测）

| 项 | 结果 |
|---|---|
| `tsc -p tsconfig.json`（app） | 退出码 0，无输出 |
| `node --experimental-strip-types --test src/lib/*.test.ts` | 整体命令 180 秒超时，**未得到总数** |
| 逐文件跑（60 秒/个） | 15 个文件全过：codegen 6、codegen2 7、diagrams 42、docs 16、drawer 16、graph 11、jsonmap 6、llm 8、parseLangGraph 22、placement 7、presets 12、promote 12、store 24、subflow 19、templates 5，共 213 通过 0 失败 |
| `security.test.ts` | 60 秒和 150 秒两次都超时，未跑完（文件 29 KB，首个用例是 2 万条流程的压力测试，`LIMIT_MS=2000`）。原因未定位，可能是某个压力用例在本机不收敛，**需要排查**（该文件在审查期间由其他 agent 新增/修改，时间戳 18:16） |
| packages/dom（vitest） | 10 文件 69 通过 |
| packages/core | 7 文件 84 通过 |
| packages/codemirror | 1 文件 6 通过 |

- BACKLOG 写的「24 个测试」已过时（现为 213+）。
- 有测试的 lib 模块：codegen、codegen2、diagrams、docs、drawer（测 store/subflow 的抽屉行为）、graph、jsonmap、llm、parseLangGraph、placement、presets、promote、store、subflow、templates，另有 security。
- 无对应 `.test.ts` 的 lib：`exportImage.ts`（依赖浏览器 canvas）、`types.ts`（只有类型）。
- **UI 缺口**：`src/ui/*.tsx`（Studio 337 行、FlowList、ImportDialog、SettingsDialog、PresetsDialog、highlight、useWorkspace）和 `App.tsx` 没有任何单元/组件测试。风险最高的是 `Studio.tsx` 里状态图的 `stateNodeId`/`stateEdgeKey`（BACKLOG 已记为未验证）与 `useWorkspace` 的多标签页冲突处理。建议（需改配置/加依赖，不在本次范围）：加 vitest + jsdom + @testing-library/react，先覆盖 useWorkspace、ImportDialog、SettingsDialog；或至少加一条用无头浏览器跑的冒烟测试（加载页面、新建流程、导出）。

## 3. 依赖

`pnpm list --filter studio --depth 0`（实测）：

| 依赖 | 版本 | 必要性 |
|---|---|---|
| @graphsmith/codemirror/core/dom/react | workspace:* | 必需，核心编辑器 |
| @codemirror/state 6.7.1、view 6.43.6 | 精确固定 | `highlight.tsx` 直接 import。固定的目的是与 `packages/codemirror` 的解析版本相同，避免两份 `@codemirror/state` 造成 `Extension` 类型不兼容。已核对：仓库 `node_modules/.pnpm` 里确实同时存在 state 6.7.1/6.7.6 与 view 6.43.6/6.44.2 两套；studio 用 6.7.1/6.43.6。**未核对**包 codemirror 实际解析到哪一套，tsc 通过说明类型目前不冲突 |
| mermaid ^11.16.1 | 实装 11.16.1 | 必需 |
| pdfjs-dist ^6.5.438 | 实装 6.5.438 | 必需（PDF 导入），按需 |
| mammoth ^1.13.0 | 实装 1.13.0 | 必需（docx 导入），按需 |
| react / react-dom ^18.3.1 | 18.3.1 | 必需。仓库里另有 react 19.2.7（来自 playground 等），两个主版本并存，但属于不同应用，不影响 studio |
| 开发依赖 vite、plugin-react、typescript、@types/* | 实装 vite 6.4.3、typescript 5.9.3 | 必需 |

- 未使用的依赖：没有。源码 import 的包与 package.json 逐一对上（`node:sqlite`、`node:child_process`、`node:fs`、`node:zlib` 是测试文件用的）。
- 版本范围：除两个 codemirror 包外都是 `^`，由 `pnpm-lock.yaml` 锁定，可复现构建。可接受。
- 许可证（扫描 `node_modules/.pnpm` 全部 1,300 余个包的 package.json，含开发依赖，实测）：MIT 999、ISC 150、Apache-2.0 51、BSD 系 41、其余少量。需要关注的：
  - `jszip@3.10.2`：`(MIT OR GPL-3.0-or-later)`，是 mammoth 的依赖。双许可，可选 MIT，不冲突。
  - `khroma@2.1.0`：字段缺失，但包内 `license` 文件是 MIT。
  - `(MPL-2.0 OR Apache-2.0)` 6 个（可选 Apache）、`CC-BY-4.0` 2 个（多为数据/类型包）、`Python-2.0` 2 个（argparse，宽松）、`SEE LICENSE IN LICENSE` 3 个（含 changesets 的 spawndamnit，开发工具，未逐个核对内容）。
  - 没有单独的 GPL/AGPL 依赖。`pnpm licenses list` 在本机输出为空，故用脚本读 package.json。
- 重复版本：仅上述 codemirror 两套、react 两个主版本、argparse 1.x/2.x。mermaid 的传递依赖（katex、cytoscape 等）单版本。

## 4. 配置与运行

- `vite.config.ts`：`server.host=127.0.0.1`、`port=5180`、`strictPort=true`，已确认，开发服务器实测 200。注意这些只对 dev 生效；`preview` 要自己传 `--host/--port`（未传时默认端口 4173）。
- 子路径部署：默认 `base:'/'`。`--base ./` 实测可构建，但没实测运行。DEPLOY.md 推荐写明确的 `--base /xxx/`。
- 浏览器 API（读源码得出，未逐浏览器实测）：

| API | 位置 | 最低版本 / 备注 |
|---|---|---|
| `crypto.randomUUID` | `store.ts` | Chrome 92、Firefox 95、Safari 15.4；仅安全上下文。有回退到时间戳+随机数 |
| `TextDecoder('gbk')` | `docs.ts` | 主流浏览器均支持（Encoding 标准）；若浏览器不支持会抛错，建议确认有 try/catch |
| `fetch` + `AbortSignal` | `llm.ts` | Chrome 66 / Firefox 57 / Safari 12.1 |
| `navigator.clipboard` | `Studio.tsx` | 仅安全上下文（HTTPS/localhost），HTTP 内网部署复制按钮会失效 |
| CSS `color-mix()` | `app.css` | Chrome/Edge 111、Firefox 113、Safari 16.2 |
| `structuredClone`、`replaceAll`、`.at()` | studio/packages 源码里 grep 没找到使用 | - |
| ES2022 构建目标 | vite 默认 `baseline-widely-available` | 实际最低约 Chrome 107 / Firefox 104 / Safari 16 |

  综合最低版本：Chrome/Edge 111、Firefox 113、Safari 16.4。没有 IE/旧浏览器支持。

## 5. 文档

已写 `README.md`、`DEPLOY.md`。README 里的命令实际执行情况：`npx --yes pnpm@12.8.1 --version`（12.8.1）、`vite build`、`vite preview`、`vite`（dev，200）、tsc、`--test`（逐文件）、vitest（dom/core/codemirror）。**没有实际执行** `pnpm install`（避免改动锁文件）。`security.test.ts` 导致整体测试命令超时，README 已注明。

## 6. 核心包（packages/dom）变更说明

`git diff --stat -- packages`（已跟踪文件）：

```
packages/dom/src/icons.ts |   3 +
packages/dom/src/index.ts |   3 +-
packages/dom/src/view.ts  | 309 ++++++++++++++++++++++++++-------
3 files changed, 212 insertions(+), 103 deletions(-)
```

新增未跟踪：`packages/dom/src/i18n.ts`（159 行）与 5 个测试：`connected-event`、`edge-presets`、`i18n`、`locale-persist`、`node-action`（`.test.ts`，位于 `packages/dom/test/`）。其余包（core、react、codemirror）无改动。另有 `pnpm-lock.yaml` +329 行（新增 studio 工作区依赖，非核心包改动）。

| 改动 | 内容 | 向后兼容？ | 与上游升级冲突风险 |
|---|---|---|---|
| `i18n.ts`、`setLocale/getLocale/tr` | 英文为默认，不调用 `setLocale` 时 `tr(key)` 原样返回 key；语言存在 `globalThis.__graphsmithLocale`（抗热更新）。已从 `index.ts` 导出 | 是，默认行为不变 | 低（新文件）。注意全局变量是进程/页面内共享，同页面多个编辑器实例共用一种语言 |
| `view.ts` 里把约 50+ 处字面量包成 `tr('…')` | 提示文字可翻译 | 是（英文时返回原文） | **高**：触及 view.ts 上百处行，上游改同一批字符串/行会产生大量合并冲突 |
| `edgeLabelPresets` 选项 + `setEdgeLabelPresets` | 选中边时多一个「条件」按钮；不配置或为空则没有 | 是 | 中（插入工具条构造处） |
| `nodeActions` 选项 + `NodeAction` 类型 + `setNodeActions` | 节点工具条加宿主按钮 | 是 | 中 |
| `connected` 事件 | 拖线连好后触发，载荷 `{edgeId, source, target}`；`this.editor.dispatch` 改为取返回值 `res` | 是（新增事件；若上游 `dispatch` 返回类型不同需核对） | 中 |
| `data-mw-keep` | 宿主元素带此属性时，在其上按下不取消选中 | 是（只在宿主打了属性时生效） | 低 |
| `icons.ts` 新增 `tag` 图标 | 条件按钮用 | 是 | 低 |
| `index.ts` 导出 `NodeAction`、`setLocale`、`getLocale`、`Locale` | 追加导出 | 是 | 低 |

建议：把这批改动整理成一个独立 patch/PR 回馈上游（尤其 i18n），或在 fork 里长期用 `git merge` 并预期 `view.ts` 冲突；升级前先重跑 `packages/dom` 的 69 个测试。当前 5 个新增测试通过。

## 需要改源码的问题清单

1. 排查 `src/lib/security.test.ts` 为何 150 秒不结束（可能某压力用例死循环/指数复杂度；若是被测代码问题则是生产风险，如 2 万条流程读取）。给整个 `test` 脚本加超时或把压力测试拆出。
2. mermaid 动态加载或 `manualChunks`（见 1）。
3. `TextDecoder('gbk')` 与剪贴板 API 在不支持/非安全上下文下的降级提示（需确认现有代码是否已处理）。
4. `src/ui` 缺测试。
5. BACKLOG 里的已知问题：状态图点节点不高亮、`stateNodeId`/`stateEdgeKey` 未验证、右栏被截断的真实窗口复查。
6. `app.css` 用了 `color-mix()`，若要支持更老浏览器需加回退色。

## 未验证

- 交互式浏览器检查（ego 浏览器无法启动）：没有点击任何按钮，没有核对控制台逐条日志，没有实测 PDF/docx 导入的按需加载、PNG 导出。
- 真实模型、Ollama 跨域流程（`OLLAMA_ORIGINS`）、从 HTTPS 页面访问 localhost 模型的行为（DEPLOY.md 里是依据浏览器规则写的，非实测）。
- `--base` 子路径部署后的运行。
- `pnpm install` 全新安装、`pnpm licenses list`（命令输出空）。
- packages/codemirror 实际解析的 @codemirror 版本。
