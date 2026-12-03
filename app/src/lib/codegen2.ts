/**
 * 增强版 LangGraph 代码生成：
 * - 结构与 codegen.ts 的 generateLangGraph 基本一致（同名节点加序号、关键字加后缀、中文函数名都复用同一套规则）；
 * - 同时返回 nodeRanges / edgeRanges，用于点击节点或连线时高亮对应代码行；
 * - 带 :::tpl_xxx 标记的节点生成可用的函数体（llm / tool / retrieval / human）。
 *
 * 生成代码的运行依赖：langgraph；llm、tool 只用标准库 urllib，不需要 openai 包。
 * 含 llm / tool / retrieval / human / condition 模板的图按「生产模式」输出：logging、超时与重试常量（可用环境变量调整）、
 * HTTP 错误与网络错误统一抛 RuntimeError、密钥从不写进日志或异常。其余普通图的输出与 codegen.ts 逐行一致。
 * human 节点使用 langgraph.types.interrupt，编译时需要 checkpointer（用 InMemorySaver），
 * 调用时必须传 config={"configurable": {"thread_id": ...}}，恢复用 Command(resume=值)。
 */
import { branchKeys, docText, pyStr, toIdentifier, uniqueNodeNames } from './codegen.ts'
import { parseFlowchart, type GEdge } from './graph.ts'
import { detectTemplate, stripTemplateMarks } from './templates.ts'
import type { GeneratedCode, LineRange, TemplateKind } from './types.ts'

export function generateLangGraphWithMap(code: string): GeneratedCode {
  const g = parseFlowchart(stripTemplateMarks(code))
  if (g.nodes.length === 0) return { text: '# 还没有节点：请先画一张流程图\n', nodeRanges: {}, edgeRanges: {} }

  const kindOf = new Map<string, TemplateKind | null>()
  for (const n of g.nodes) kindOf.set(n.id, detectTemplate(code, n.id))
  const has = (k: TemplateKind) => g.nodes.some((n) => kindOf.get(n.id) === k)

  const used = new Set<string>()
  const fn = new Map<string, string>()
  for (const n of g.nodes) fn.set(n.id, toIdentifier(n.label, n.id, used))

  // LangGraph 要求节点名唯一：同名节点追加序号
  const nodeName = uniqueNodeNames(g.nodes)

  const out = new Map<string, GEdge[]>()
  const incoming = new Set<string>()
  for (const e of g.edges) {
    if (!out.has(e.from)) out.set(e.from, [])
    out.get(e.from)!.push(e)
    incoming.add(e.to)
  }
  // 入口：优先用 start 模板节点，否则第一个没有入边的节点
  const roots = g.nodes.filter((n) => !incoming.has(n.id))
  const entry = g.nodes.find((n) => kindOf.get(n.id) === 'start') ?? roots[0] ?? g.nodes[0]

  const L: string[] = []
  /** 追加一行，返回它的行号（从 1 开始） */
  const push = (line: string) => L.push(line)
  const cur = () => L.length

  const nodeRanges: Record<string, LineRange[]> = {}
  const edgeRanges: Record<string, LineRange[]> = {}
  const addNodeRange = (id: string, from: number, to = from) => {
    ;(nodeRanges[id] ??= []).push({ from, to })
  }

  const needHttp = has('llm') || has('tool')
  const needHuman = has('human')
  /** 生产模式：图里有会联网、中断、检索或条件判断的模板节点时，才加 logging、常量与辅助函数 */
  const prod = needHttp || needHuman || has('retrieval') || has('condition')

  push('# 由「流程图工坊」根据流程图自动生成的 LangGraph 代码，请按业务补全或调整节点逻辑')
  if (prod) {
    push('# 依赖：langgraph>=0.2（已用 langgraph 1.2.25 验证）；安装：pip install -U langgraph')
    if (needHttp) push('# HTTP 调用只用标准库 urllib，无需 openai 包')
    if (has('llm')) push('# llm 节点读环境变量：LLM_BASE_URL、LLM_MODEL、LLM_API_KEY（OpenAI 兼容接口）；可选 LLM_TIMEOUT（秒）')
    if (has('tool')) push('# tool 节点读环境变量：TOOL_BASE_URL；可选 TOOL_TIMEOUT（秒）')
    if (needHttp) push('# 可选：HTTP_MAX_RETRIES（重试次数）、HTTP_RETRY_BACKOFF（重试间隔秒）、HTTP_MAX_BYTES（响应大小上限）')
    push('# 可选：RECURSION_LIMIT（运行入口的最大步数，防止循环图死转）；运行：python 本文件.py')
  } else {
    push('# 依赖：langgraph')
  }
  if (prod) {
    push('import json')
    push('import logging')
    push('import os')
    if (needHttp) {
      push('import time')
      push('import urllib.error')
      push('import urllib.parse')
      push('import urllib.request')
    }
  }
  push('from typing import TypedDict')
  push('')
  push('from langgraph.graph import StateGraph, END')
  if (needHuman) {
    push('from langgraph.checkpoint.memory import InMemorySaver')
    push('from langgraph.types import Command, interrupt')
  }
  if (prod) {
    push('')
    push('logger = logging.getLogger(__name__)')
    push('')
    push('')
    push('def _env_num(name: str, default, cast):')
    push('    """读数值型环境变量；没设置用默认值，设置了但不是数字时给出明确错误"""')
    push('    raw = os.environ.get(name)')
    push('    if raw is None or raw == "":')
    push('        return default')
    push('    try:')
    push('        return cast(raw)')
    push('    except ValueError:')
    push('        raise RuntimeError(f"环境变量 {name} 不是有效的数字") from None')
    push('')
    push('')
    push('RECURSION_LIMIT = _env_num("RECURSION_LIMIT", 25, int)  # 运行入口的最大步数')
    if (needHttp) {
      push('HTTP_MAX_RETRIES = _env_num("HTTP_MAX_RETRIES", 2, int)  # 网络错误、5xx、429 的重试次数')
      push('HTTP_RETRY_BACKOFF = _env_num("HTTP_RETRY_BACKOFF", 0.5, float)  # 第 n 次重试前等待 backoff * 2**n 秒')
      push('HTTP_MAX_BYTES = _env_num("HTTP_MAX_BYTES", 10 * 1024 * 1024, int)  # 响应体大小上限')
      if (has('llm')) push('LLM_TIMEOUT = _env_num("LLM_TIMEOUT", 60.0, float)  # 单次请求超时（秒）')
      if (has('tool')) push('TOOL_TIMEOUT = _env_num("TOOL_TIMEOUT", 30.0, float)  # 单次请求超时（秒）')
    }
    push('')
    push('')
    push('def _require_env(name: str) -> str:')
    push('    """必需的环境变量；缺失时抛出明确错误（不回显任何值）"""')
    push('    value = os.environ.get(name)')
    push('    if not value:')
    push('        raise RuntimeError(f"缺少环境变量 {name}")')
    push('    return value')
    if (needHttp) {
      push('')
      push('')
      push('class _NoRedirect(urllib.request.HTTPRedirectHandler):')
      push('    """不跟随重定向：避免把 Authorization 头转发给其他地址"""')
      push('')
      push('    def redirect_request(self, req, fp, code, msg, headers, newurl):')
      push('        return None')
      push('')
      push('')
      push('_OPENER = urllib.request.build_opener(_NoRedirect)')
      push('')
      push('')
      push('def _redact(text: str, secrets) -> str:')
      push('    """把密钥从文本里抹掉，避免进入日志或异常信息"""')
      push('    for secret in secrets:')
      push('        if secret:')
      push('            text = text.replace(secret, "***")')
      push('    return text')
      push('')
      push('')
      push('def _safe_url(url: str) -> str:')
      push('    """去掉用户名密码与查询串后的地址，用于日志与异常"""')
      push('    parts = urllib.parse.urlsplit(url)')
      push('    host = parts.hostname or ""')
      push('    port = f":{parts.port}" if parts.port else ""')
      push('    return f"{parts.scheme}://{host}{port}{parts.path}"')
      push('')
      push('')
      push('def _post_json(url: str, payload: dict, headers: dict, timeout: float, secrets=()) -> str:')
      push('    """POST JSON 并返回响应文本。只允许 http/https，带超时；')
      push('    网络错误、5xx、429 按 HTTP_MAX_RETRIES 重试，其余 4xx 不重试；失败统一抛 RuntimeError。"""')
      push('    if urllib.parse.urlsplit(url).scheme not in ("http", "https"):')
      push('        raise RuntimeError("请求地址只支持 http 或 https")')
      push('    where = _safe_url(url)')
      push('    data = json.dumps(payload).encode("utf-8")')
      push('    last = "未知错误"')
      push('    for attempt in range(HTTP_MAX_RETRIES + 1):')
      push('        req = urllib.request.Request(')
      push('            url, data=data, headers={"Content-Type": "application/json", **headers}, method="POST"')
      push('        )')
      push('        try:')
      push('            with _OPENER.open(req, timeout=timeout) as resp:')
      push('                body = resp.read(HTTP_MAX_BYTES + 1)')
      push('            if len(body) > HTTP_MAX_BYTES:')
      push('                raise RuntimeError(f"响应超过 HTTP_MAX_BYTES（{HTTP_MAX_BYTES} 字节）：{where}")')
      push('            return body.decode("utf-8", errors="replace")')
      push('        except urllib.error.HTTPError as e:')
      push('            try:')
      push('                detail = e.read(200).decode("utf-8", errors="replace")')
      push('            except Exception:')
      push('                detail = ""')
      push('            last = f"HTTP {e.code}：{_redact(detail, secrets)}"')
      push('            if e.code < 500 and e.code != 429:')
      push('                raise RuntimeError(f"请求失败（不重试）{where}：{last}") from None')
      push('        except (urllib.error.URLError, OSError) as e:  # 含超时、连接被拒')
      push('            last = f"{type(e).__name__}：{_redact(str(e), secrets)}"')
      push('        logger.warning("请求失败（第 %d 次）%s：%s", attempt + 1, where, last)')
      push('        if attempt < HTTP_MAX_RETRIES:')
      push('            time.sleep(HTTP_RETRY_BACKOFF * 2**attempt)')
      push('    raise RuntimeError(f"请求失败（已重试 {HTTP_MAX_RETRIES} 次）{where}：{last}") from None')
    }
  }
  push('')
  push('')
  push('class State(TypedDict, total=False):')
  push('    """各节点之间共享的数据，按需增加字段"""')
  push('    input: str')
  push('    result: str')
  push('    route: str  # 条件分支的选择结果')
  if (has('retrieval')) push('    documents: list  # 检索到的资料')
  if (needHuman) push('    human_reply: str  # 人工介入时给出的回复')
  push('')

  for (const n of g.nodes) {
    push('')
    const kind = kindOf.get(n.id)
    const f = fn.get(n.id)!
    const start = cur() + 1
    const doc = docText(n.label)
    const sig = `def ${f}(state: State) -> dict:`
    if (kind === 'llm') {
      const c = `${f}_SYSTEM_PROMPT`
      push(`${c} = "你是一个乐于助人的助手。"  # 系统提示词，按需修改`)
      push('')
      push('')
      push(sig)
      push(`    """${doc}：调用 OpenAI 兼容接口，输入取 state["input"]，结果写入 state["result"]"""`)
      push('    logger.info("llm 节点开始：%s", __name__)')
      push('    base_url = _require_env("LLM_BASE_URL").rstrip("/")')
      push('    api_key = _require_env("LLM_API_KEY")')
      push('    payload = {')
      push('        "model": _require_env("LLM_MODEL"),')
      push('        "messages": [')
      push(`            {"role": "system", "content": ${c}},`)
      push('            {"role": "user", "content": state.get("input", "")},')
      push('        ],')
      push('    }')
      push('    text = _post_json(')
      push('        base_url + "/chat/completions", payload, {"Authorization": f"Bearer {api_key}"}, LLM_TIMEOUT, (api_key,)')
      push('    )')
      push('    try:')
      push('        content = json.loads(text)["choices"][0]["message"]["content"]')
      push('    except (ValueError, KeyError, IndexError, TypeError):')
      push('        raise RuntimeError("llm 响应格式不是 OpenAI 兼容的 chat/completions 结果") from None')
      push('    return {"result": content}')
    } else if (kind === 'tool') {
      push(sig)
      push(`    """${doc}：向 TOOL_BASE_URL 发 HTTP POST，响应文本写入 state["result"]"""`)
      push('    url = _require_env("TOOL_BASE_URL")')
      push('    text = _post_json(url, {"input": state.get("input", "")}, {}, TOOL_TIMEOUT)')
      push('    return {"result": text}')
    } else if (kind === 'retrieval') {
      push(sig)
      push(`    """${doc}：用 state["input"] 检索，结果写入 state["documents"]"""`)
      push('    query = state.get("input", "")')
      push('    # TODO: 占位实现，请替换为真实检索（向量库、搜索引擎等）')
      push('    documents = [f"（占位）与「{query}」相关的资料"]')
      push('    return {"documents": documents}')
    } else if (kind === 'human') {
      push(sig)
      push(`    """${doc}：暂停等待人工回复；恢复时用 Command(resume=回复内容)"""`)
      push('    reply = interrupt({"question": ' + pyStr(n.label) + ', "input": state.get("input", ""), "result": state.get("result", "")})')
      push('    return {"human_reply": str(reply)}')
    } else if (kind === 'start' || kind === 'end') {
      push(sig)
      push(`    """${doc}"""`)
      push('    return {}  # 透传，不改状态')
    } else {
      push(sig)
      push(`    """${doc}"""`)
      push('    # TODO: 在这里实现该节点的业务逻辑，返回要更新的状态字段')
      push('    return {}')
    }
    addNodeRange(n.id, start, cur())
  }

  // 条件分支的路由函数
  const decisions = g.nodes.filter(
    (n) => (out.get(n.id)?.length ?? 0) > 1 || n.isDecision || kindOf.get(n.id) === 'condition',
  )
  const routeFn = new Map<string, string>()
  for (const n of decisions) {
    if ((out.get(n.id)?.length ?? 0) === 0) continue
    const name = toIdentifier(`route_after_${fn.get(n.id)}`, 'route', used)
    routeFn.set(n.id, name)
    const branches = out.get(n.id)!
    push('')
    push('')
    const start = cur() + 1
    push(`def ${name}(state: State) -> str:`)
    const keys = branchKeys(branches)
    push(`    """「${docText(n.label)}」之后走哪条分支，返回下面分支名之一"""`)
    push(`    # 可选分支: ${keys.map((k) => pyStr(k)).join(', ')}`)
    if (prod) {
      push(`    choices = (${keys.map((k) => pyStr(k)).join(', ')},)`)
      push(`    route = state.get("route", choices[0])`)
      push('    if route not in choices:')
      push('        raise ValueError(f"state[\'route\'] 的值 {route!r} 不在可选分支 {choices} 中")')
      push('    return route')
    } else {
      push(`    return state.get("route", ${pyStr(keys[0])})`)
    }
    addNodeRange(n.id, start, cur())
  }

  push('')
  push('')
  push('def build_graph():')
  push('    graph = StateGraph(State)')
  for (const n of g.nodes) {
    push(`    graph.add_node(${pyStr(nodeName.get(n.id)!)}, ${fn.get(n.id)})`)
    addNodeRange(n.id, cur())
  }
  push('')
  push(`    graph.set_entry_point(${pyStr(nodeName.get(entry.id)!)})`)
  addNodeRange(entry.id, cur())
  // 多个入口：其余没有入边的节点也要从起点出发，否则永远不会执行
  for (const r of roots) {
    if (r.id === entry.id) continue
    push(`    graph.add_edge("__start__", ${pyStr(nodeName.get(r.id)!)})  # 额外入口`)
    addNodeRange(r.id, cur())
  }

  const label = (id: string) => nodeName.get(id)!
  const pairCount = new Map<string, number>()
  const edgeKey = (e: GEdge) => {
    const base = `${e.from}->${e.to}`
    const k = pairCount.get(base) ?? 0
    pairCount.set(base, k + 1)
    return `${base}#${k}`
  }
  for (const n of g.nodes) {
    const edges = out.get(n.id) ?? []
    const me = nodeName.get(n.id)!
    if (edges.length === 0) {
      push(`    graph.add_edge(${pyStr(me)}, END)`)
      addNodeRange(n.id, cur())
    } else if (routeFn.has(n.id)) {
      const keys = branchKeys(edges)
      const mapping = edges.map((e, i) => `${pyStr(keys[i])}: ${pyStr(label(e.to))}`).join(', ')
      push(`    graph.add_conditional_edges(${pyStr(me)}, ${routeFn.get(n.id)}, {${mapping}})`)
      addNodeRange(n.id, cur())
      for (const e of edges) {
        edgeRanges[edgeKey(e)] = [{ from: cur(), to: cur() }]
        addNodeRange(e.to, cur())
      }
    } else {
      for (const e of edges) {
        push(`    graph.add_edge(${pyStr(me)}, ${pyStr(label(e.to))})`)
        edgeRanges[edgeKey(e)] = [{ from: cur(), to: cur() }]
        addNodeRange(n.id, cur())
        addNodeRange(e.to, cur())
      }
    }
  }
  push('')
  push(needHuman ? '    # 含人工介入节点：interrupt 需要 checkpointer' : '')
  if (!needHuman) L.pop()
  push(needHuman ? '    return graph.compile(checkpointer=InMemorySaver())' : '    return graph.compile()')
  push('')
  push('')
  push('if __name__ == "__main__":')
  if (prod) {
    push('    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")')
    push('    app = build_graph()')
    if (needHuman) {
      push('    config = {"configurable": {"thread_id": "demo"}, "recursion_limit": RECURSION_LIMIT}')
      push('    out = app.invoke({"input": "你好"}, config)')
      push('    logger.info("第一次运行结果：%s", out)')
      push('    if "__interrupt__" in out:  # 被人工节点暂停，用 Command(resume=...) 恢复')
      push('        out = app.invoke(Command(resume="同意"), config)')
      push('    print(out)')
    } else {
      push('    print(app.invoke({"input": "你好"}, {"recursion_limit": RECURSION_LIMIT}))')
    }
  } else {
    push('    app = build_graph()')
    push('    print(app.invoke({"input": "你好"}))')
  }
  push('')

  for (const id of Object.keys(nodeRanges)) nodeRanges[id] = mergeRanges(nodeRanges[id])
  return { text: L.join('\n'), nodeRanges, edgeRanges }
}

/** 排序并合并重叠或相邻的行区间 */
function mergeRanges(rs: LineRange[]): LineRange[] {
  const sorted = [...rs].sort((a, b) => a.from - b.from || a.to - b.to)
  const res: LineRange[] = []
  for (const r of sorted) {
    const last = res[res.length - 1]
    if (last && r.from <= last.to + 1) last.to = Math.max(last.to, r.to)
    else res.push({ ...r })
  }
  return res
}
