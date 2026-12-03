# app 安全与健壮性审查

> **状态说明（历史快照）**：这是 2026-12-02 的审查记录。文中标为「高」和大部分「中」的问题已修复：
> docx 压缩炸弹（加了解压大小和条目数上限）、`erToSql` / `parseLangGraph` / 备份合并的平方级耗时、模型配置被改坏时的英文报错，
> 以及 `loose` 级别下外部图片追踪（`index.html` 加了内容安全策略）。
> 密钥明文存放在 localStorage 这一项仍然存在，见 README「已知限制」。

审查方式：读代码 + 真实页面（ego 浏览器，访问我另起的 vite 实例 127.0.0.1:5191，原 5180 在审查时连不上，没动它）+ `src/lib/security.test.ts`。
标记：【实测】已在页面或测试里复现；【读码】只读代码推断；【未验证】没做。
我没有修改任何源码。

## security.test.ts 结果

`node --experimental-strip-types --test src/lib/security.test.ts`：**103 个测试，98 通过，5 失败，约 24 秒**。
5 个失败都对应下面的真实问题（不是测试写错）：

| 失败测试 | 对应问题 |
|---|---|
| 导入：5 万个流程 merge 耗时（6.6s，上限 5s） | M3 |
| parseLangGraph：大量 `add_edge(` 不闭合（5000 次） | M2 |
| diagrams.erToSql：1.6 万行 | M2 |
| llm.loadConfig：字段类型被改坏 | L1 |
| docx zip 炸弹（内存增长 965MB） | H1 |

注：修复 M2/M3 后，可酌情调整测试里的规模参数。

---

## 高

### H1 docx 无解压大小上限，zip 炸弹可吃掉近 1GB 内存【实测（node 层）】
- 输入：压缩后约 1MB、声明解压 1GB 的 `word/document.xml`，扩展名 .docx，远小于 10MB 上限。
- 现象：`readDocx` 约 9 秒返回，RSS 增长 965MB。浏览器标签页同样可能崩溃或卡死（页面里未单独实测）。
- 根因：`src/lib/docs.ts` `readDocx`（约 205–222 行）只检查输入文件 10MB，不限制解压后大小，mammoth 内部没有上限。
- 建议：先自己读 zip 中央目录（或用 JSZip 的 `_data.uncompressedSize`），任一条目声明的未压缩大小之和超过 50MB 就拒绝，提示「文档解压后过大，可能是损坏或恶意文件」；并在 `file.size` 层面提前拒绝（不要先 `arrayBuffer()` 再判断，见 L3）。

---

## 中

### M1 `securityLevel: 'loose'` 下节点文字里的 HTML 仍会进入 DOM（未执行脚本，但可外发请求）【实测】
- 在画布和「展开子流程」视图里测了 10 个载荷：`<img onerror>`、`<script>`、`<iframe srcdoc>`、`<svg onload>`、`click A call fn()`、`click A "javascript:…"`、`click A href "javascript:…"`、连线条件里放 `<img onerror>`、样式注入、`<a href=javascript:>`。
- **没有任何脚本执行**：`window.__log.pwned` 始终为空，alert 记录为空，没有 `<iframe>`、没有 `<a>` 链接生成，`click` 回调没有绑定（`.expanded-svg a` 为空）。原因是 Mermaid 内置 DOMPurify 剥掉了 `on*` 属性、`<script>`、`<iframe>`，click 行被忽略。
- **但 `<img src="…">` 被保留**：`A["<img src='http://127.0.0.1:59999/leak.png'>"]` 导入后，页面实际向该地址发出了请求（`performance.getEntriesByType('resource')` 里有记录，sec-3）。后果：导入别人给的流程图/备份/文档时，对方可以用图片请求做「打开即上报」（泄露 IP、打开时间），也可以做追踪像素。
- 另一点：`<style>` 标签的内容也被保留在展开视图的 SVG 里（只有 Mermaid 自己的 style 被确认存在，用户 `<style>` 标签是否生效没做样式层面的确认，【未验证】）。
- 根因：`src/theme.ts` 第 28 行 `securityLevel: 'loose'`；使用处 `src/ui/Studio.tsx` 683 行（ExpandedView）以及 `@graphsmith/dom` 画布。
- 建议：改为 `securityLevel: 'strict'`（会禁用节点里的 HTML 标签和 click），或 `'sandbox'`；若产品确实需要 `<br>` 换行，用 `htmlLabels` + 自行过滤，只保留 `<br>`。改完后重跑 sec-3 脚本，确认 perf 里不再出现外部地址。注意 `@graphsmith/dom` 的画布渲染是否同样使用 loose，需要在包里一起看（`packages/dom/src/view.ts` 894 行 `svgHost.innerHTML = svg`，【读码】）。

### M2 解析器存在二次复杂度，恶意长输入可卡住页面【实测（node 层）】
- `erToSql`：每行 `A --> B : msg` 垃圾输入，8000 行 0.9s，16000 行 2.9s；每行 `A ||--o{ B : has`，8000 行 2.0s，16000 行 13.6s（约 O(n²)）。位置：`src/lib/diagrams.ts` 约 570 行起的 ER 解析。
- `parseLangGraph`：`g.add_edge(` 重复且不闭合，2000 次 0.48s，4000 次 1.8s，8000 次预计 >7s（O(n²)，`matchClose`/`findCalls` 每个起点向后扫到末尾，`src/lib/parseLangGraph.ts` 约 105–135 行）。
- 其余解析器全部在 2 秒内：parseFlowchart、checkSubflow、parseJsonGraph、state/mindmap/sequence 转换，覆盖 10 万字符单行、5 万层括号、未闭合引号、10 万行、大量 `&`/`|`/`-.` 等（见测试 `解析耗时…`）。**没有发现正则灾难性回溯**。
- 输入是用户自己粘贴或导入，所以影响是「导入恶意文件后标签页卡几秒到几十秒」，不是远程利用。
- 建议：解析入口统一限长（例如 20 万字符、2 万行，超出返回中文错误）；`matchClose` 在未找到配对时记录「此后无闭合」避免重复扫描；ER 解析里检查是否对每行做了全量 `find/includes`，改用 Map。

### M3 备份 merge 导入 5 万流程耗时 6.6 秒【实测（node 层）】
- 5 万个流程、每个带 1 条链接，`importBackup(…, 'merge')` 耗时 6.6s（阈值设 5s）。
- 根因：`src/lib/store.ts` `importBackup` merge 分支 `uniqueName(f.name, taken)`（`taken` 是数组，每次 `includes` 线性扫描，整体 O(n²)）。
- 建议：用 `Set` 维护 `taken`；同时限制备份文件大小（见 L3）和流程条数（例如 2000）。

---

## 低

### L1 模型配置被改坏时抛英文 TypeError，而不是中文提示【实测（node 层）；页面不崩溃【实测】】
- 输入：`localStorage['studio.llm'] = {"baseUrl":5,"model":{},"apiKey":[1]}`。
- 现象：页面可正常加载（实测 llm_bad、llm_null 都正常渲染，无错误）。点「生成流程图」时 `generateFlowchart` 里 `cfg.baseUrl.trim is not a function`，抛出 TypeError，用户看到的是 `String(e)` 的英文技术错误（`Studio.tsx` 215 行 catch 对非 LlmError 直接 `String(e)`）。
- 根因：`src/lib/llm.ts` 24–30 行 `loadConfig` 只用 `??` 兜底，不校验类型。
- 建议：`typeof c.baseUrl === 'string' ? c.baseUrl : ''`，三个字段都这样处理。

### L2 LLM 服务端回显会进入错误提示【实测（node 层）】
- `llm.ts` 的 `body.slice(0,200)` 和 `模型原始回复：${content.slice(0,120)}` 会原样显示服务端内容。若服务端把请求头回显（如密钥），会出现在 toast 里。只显示在用户自己屏幕上，风险低。React 默认转义，不是 XSS。

### L3 文件大小先读入内存再判断【读码】
- `ImportDialog.tsx` 39 行 `await file.arrayBuffer()` 之后才在 `readDocument` 里判 10MB；备份导入 `Studio.tsx` 413 行 `file.text()` 对大小完全没限制。选一个 2GB 文件会先把它读进内存。
- 建议：先看 `file.size`，PDF/docx/文本 >10MB、备份 >20MB 就直接拒绝。

### L4 依赖审计【实测：`npx pnpm@12.8.1 audit` 能联网，全仓库共 53 条（11 低/26 中/12 高/4 严重），其中 apps/studio 相关如下】
- `pdfjs-dist 6.5.438`、`mammoth 1.13.0`：**未出现在审计结果里**（没有已知漏洞记录）。
- `mermaid 11.16.1` → `dompurify`（<=3.4.16）：1 条中危 + 4 条低危（IN_PLACE 钩子、SMIL href 等绕过），修复版本 ≥3.4.17。`katex` 1 条低危（原型污染绕过 trust）。这直接关系 M1：Mermaid 的 HTML 过滤靠 DOMPurify，建议升级 mermaid 以带入新版 dompurify，或在 `package.json` 用 overrides 固定 `dompurify >=3.4.17`。
- 其余都是开发工具链：`vite <=6.4.3`（含 launch-editor、server.fs.allow 绕过，只影响开发服务器；开发服务绑定 127.0.0.1，风险低）、`postcss`、`nanoid`、`browserslist`、`source-map-js`。不进入生产包。
- 4 条严重级不在 app 路径上（来自别的 app/package，我没逐条核对）。

### L5 密钥保存在 localStorage【读码 + 实测】
- 现状：`studio.llm` 里明文保存 `apiKey`。任何同源脚本（含将来引入的第三方脚本、被 XSS 利用时）都能读取。目前 M1 的测试没有任何脚本执行，所以眼下没有已知的读取路径。
- **备份不含密钥【读码】**：`exportBackup` 只序列化 `Workspace`（flows/activeId/trash），不读取 `studio.llm`；测试 `备份：导出文件不含任何密钥字段` 通过，并确认导入时未知字段（如塞进去的 `apiKey`）会被 `sanitizeWorkspace` 清洗掉。
- **请求只发往用户配置地址【实测（node，桩 fetch）】**：只有 `llm.ts` 一处 `fetch`，URL 为 `baseUrl + /chat/completions`。全仓库源码（不含测试）没有其它 `fetch/XMLHttpRequest/sendBeacon/WebSocket/window.open`。
- 日志：源码里没有 `console.*` 输出密钥的位置（grep 未见；【读码】）。
- 建议：① 设置页保持 `type=password`（已是）；② 明确提示「密钥保存在本机浏览器，公用电脑请用后清除」，并提供「清除密钥」按钮；③ 默认不持久化，只保存在内存，勾选「记住」才写 localStorage；④ 部署时加 CSP（`default-src 'self'; connect-src 'self' <用户配置地址>`，`img-src 'self' data: blob:`），这同时堵住 M1 的图片外发；⑤ 建议用代理转发密钥，而不是把云服务密钥放前端。

### L6 PNG 导出用 strict【读码；未在页面里实际触发导出载荷】
- `exportImage.ts` 12 行使用 `securityLevel: 'strict'` 且 `htmlLabels:false`，渲染结果是纯 SVG `<text>`，再用 `<img>` 加载 blob（SVG 作为图片加载时脚本不执行）。比 loose 路径安全。注意 `mermaid.initialize` 是全局的：导出后画布再渲染前会被 ExpandedView 重新 initialize 成 loose（`Studio.tsx` 683 行每次渲染都会重设，所以目前没有互相污染，但依赖这个顺序）。
- 我在页面里点了一次「导出图片」（正常流程，无异常、无网络请求）；恶意载荷下的导出没测。

---

## 实测通过（无问题）

- **localStorage 被改坏**【实测，页面】：`studio.workspace` 写入非 JSON、3000 节点大图、含 `__proto__` 的 JSON；`studio.llm` 写入 null/类型错乱；`studio.edgePresets` 写入对象或 10 万条数组；`studio.maxChars` 写入 `abc`。8 种情况页面都正常渲染（35 个按钮，无 error/unhandledrejection），`Object.prototype` 未被污染。
- **存档/导入**【实测，node】：非 JSON、数组、null、缺 format、错误版本都返回 `ok:false`，不抛；`__proto__`/`constructor`/`prototype` 作为 subflows 键或流程 id 不污染原型，`subflows` 的原型仍是 `Object.prototype`；10 万层嵌套 JSON 被 try/catch 接住；`getItem`/`setItem` 抛异常也不崩。
- **parentId 成环/自指/指向不存在**：读档修成顶层或单层（a↔b 环断开为 a 顶层、b 挂在 a 下，这是预期的修复结果）。
- **expandFlow 死循环**：自引用、互相引用、三角环、指向不存在、1000 层深链，全部返回 `ok:false` 且很快返回；`setSubflow`/`deleteFlow` 在带环存档上不死循环。
- **expandFlow 指数膨胀**：3 层、每层 30 个节点引用同一子图，耗时在 2 秒内（`MAX_SUBFLOW_DEPTH=3` 起了作用）。
- **解析器不执行输入**：LangGraph 载荷里的 `import os`、`os.system`、`exec`、`__import__` 只被当文本；没有 `eval`/`new Function`（grep 无）。
- **文档导入**【实测，node】：空文件、截断 PDF、垃圾字节、伪装扩展名（.docx 实为 PDF、.pdf 实为文本、.docx 实为文本）都返回中文错误，不抛；加密 PDF 头返回中文错误且不挂起；XXE 外部实体不会读到本地文件；2 万层嵌套 XML 在 10 秒内返回；10MB+1 字节的 pdf/docx/txt/md 全部被拒，恰好 10MB 的文本通过；250 页 PDF 只读前 200 页并提示（读到 page200，没有 page201）。对照组：构造的最小 docx 能正常读出「你好」。
- **隐私/外发请求**【实测，页面】：正常一轮（载入、点示例、新建、导出图片）后，`fetch`/`XMLHttpRequest`/`sendBeacon` 记录为空，`performance` 里没有非同源资源。没有遥测。（M1 的 `<img>` 外发除外。）
- **流程名 XSS**【实测】：流程名 `<img src=x onerror=…>` 在列表里以文字显示（React 转义），未执行。
- **ExpandedView 的 innerHTML**：SVG 来自 `mermaid.render` 的输出，用户代码可影响其内容，但 Mermaid 已用 DOMPurify 过滤，实测没有脚本执行；安全性取决于 DOMPurify（见 L4 的版本）和 securityLevel（见 M1）。

## 没验证

- 浏览器里真实选择畸形 PDF/docx 文件走 ImportDialog 的界面提示（只在 node 层测了 `readDocument`；pdfjs 的 worker 路径在浏览器里的行为没测）。
- 浏览器里 zip 炸弹导致标签页崩溃的实际表现。
- `packages/dom` 画布渲染使用的 securityLevel 与 innerHTML 来源。
- PNG 导出在恶意载荷下的行为。
- 全仓库 4 条严重级依赖漏洞的具体归属。

## 产物

- 测试：`app/src/lib/security.test.ts`
- 浏览器脚本和截图：当时是一次性脚本，没有收进仓库；各项的复现输入已写在上文。
- 临时 vite 实例 5191 已关闭；5180 没动。
