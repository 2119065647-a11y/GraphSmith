/**
 * 生产可用性审查：注入、保留字、标识符、分支键、多入口，以及 llm/tool 的 HTTP 行为（本机假服务，只监听 127.0.0.1）。
 * 生成的 Python 一律用真实 langgraph 编译并运行。没有 Python 环境时整组跳过。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pythonEnv } from './test-support/pytest-env.ts'
import { generateLangGraphWithMap } from './codegen2.ts'
import { generateLangGraph, toIdentifier } from './codegen.ts'

const PYENV = pythonEnv()
const PY = PYENV.py ?? ''
const skip = PYENV.skip
// 只有真的要跑 Python 时才建临时目录；被跳过时不留任何东西
const LGTEST = PYENV.skip ? '' : PYENV.dir()

interface Case {
  name: string
  src: string
  state?: Record<string, unknown>
  legacy?: boolean
  noInvoke?: boolean
}

const PAYLOAD = `x&quot;&quot;&quot;); open('PWNED_SENTINEL','w').write('1') #\\ \\\\ {} %s \${x} 😀 \u2028 \u0000 \u000c`

const CASES: Case[] = [
  { name: 'evil_node', src: `flowchart TD\n  A["${PAYLOAD}"] --> B["z\\"]\n  B --> C["${PAYLOAD}"]:::tpl_end` },
  {
    name: 'evil_edge',
    src: `flowchart TD\n  A{判断?} -- q&quot;&quot;&quot;\\ ');open('PWNED_SENTINEL','w')# --> B[好]\n  A -- 'x\\ --> C[坏]`,
    state: { route: "'x\\" },
  },
  { name: 'long_label', src: `flowchart TD\n  A["${'很长'.repeat(3000)}"] --> B[b]` },
  {
    name: 'reserved',
    src: [
      'flowchart TD',
      '  A[State] --> B[END] --> C[os] --> D[json] --> E[print] --> F[str] --> G[build_graph]',
      '  G --> H[interrupt] --> I[logger] --> J[__start__] --> K[__end__] --> L[a:b] --> M[a|b] --> N[StateGraph] --> O[TypedDict]',
      '  O --> P[Command] --> Q[InMemorySaver] --> R[urllib] --> S[logging] --> T[dict] --> U[time]',
    ].join('\n'),
  },
  { name: 'non_ident', src: 'flowchart TD\n  A[x²] --> B[①] --> C[Ａ] --> D[A] --> E[ﬁ] --> F[fi] --> G[℃]' },
  { name: 'name_clash', src: 'flowchart TD\n  A[a] --> B[a] --> C[a_2] --> D[a]' },
  { name: 'empty_label', src: 'flowchart TD\n  A[""] --> B[ ]' },
  {
    name: 'dup_branch',
    src: 'flowchart TD\n  A{q?} -->|a| B[甲]\n  A -->|a| C[乙]\n  A --> D[丙]\n  A -->|分支1| E[丁]',
    state: { route: 'a_2' },
  },
  { name: 'multi_root', src: 'flowchart TD\n  A[甲] --> B[乙]\n  C[丙] --> D[丁]\n  E[戊]' },
  { name: 'no_root_cycle', src: 'flowchart TD\n  A[甲] --> B[乙]\n  B --> A', noInvoke: true },
  { name: 'self_loop_branch', src: 'flowchart TD\n  A{再来?} -->|是| A\n  A -->|否| B[完]', state: { route: '否' } },
  { name: 'bad_route', src: 'flowchart TD\n  S([开始]):::tpl_start --> C{通过?}:::tpl_condition\n  C -->|是| Y[通过]\n  C -->|否| N[驳回]', state: { route: 'zzz' } },
  { name: 'retry_cycle', src: 'flowchart TD\n  S[开始] --> A{好?}\n  A -->|是| E[完]\n  A -->|否| B[重试]\n  B --> A', state: { route: '是' } },
  { name: 'keywords_cn', src: 'flowchart TD\n  A[class] --> B[if] --> C[None] --> D[中文 名字] --> E[123]' },
  { name: 'legacy_reserved', legacy: true, src: 'flowchart TD\n  A[State] --> B[END] --> C[a:b]' },
]

const DRIVER = String.raw`
import ast, importlib.util, json, os, py_compile, sys, unicodedata
here = os.path.dirname(os.path.abspath(__file__))
cases = json.load(open(os.path.join(here, "prod_cases.json"), encoding="utf-8"))
out = {}
for c in cases:
    r = {}
    path = os.path.join(here, "prod_%s.py" % c["name"])
    try:
        py_compile.compile(path, doraise=True); r["compile"] = True
    except Exception as e:
        r["compile"] = str(e)[:300]; out[c["name"]] = r; continue
    tree = ast.parse(open(path, encoding="utf-8").read())
    defs = [n.name for n in tree.body if isinstance(n, ast.FunctionDef)]
    r["dup_defs"] = sorted({d for d in defs if defs.count(d) > 1})
    r["bad_ident"] = [d for d in defs if unicodedata.normalize("NFKC", d) != d or not d.isidentifier()]
    r["top_calls"] = [ast.unparse(n)[:60] for n in tree.body if isinstance(n, ast.Expr) and not isinstance(n.value, ast.Constant)]
    try:
        spec = importlib.util.spec_from_file_location("m_" + c["name"], path)
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        app = m.build_graph()
        g = app.get_graph()
        r["start_targets"] = sorted(e.target for e in g.edges if e.source == "__start__")
        r["edges_from"] = {}
        for e in g.edges: r["edges_from"].setdefault(e.source, []).append(e.target)
        if not c.get("noInvoke"):
            r["invoke"] = {k: str(v)[:80] for k, v in app.invoke(c.get("state") or {"input": "x"}).items()}
    except BaseException as e:
        r["error"] = "%s: %s" % (type(e).__name__, str(e)[:300])
    out[c["name"]] = r
r_sentinel = os.path.exists(os.path.join(os.getcwd(), "PWNED_SENTINEL")) or os.path.exists(os.path.join(here, "PWNED_SENTINEL"))
print("RESULT=" + json.dumps({"cases": out, "pwned": r_sentinel}, ensure_ascii=False))
`

function run(file: string) {
  return spawnSync(PY, [`${LGTEST}/${file}`], {
    cwd: LGTEST,
    encoding: 'utf-8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    timeout: 180000,
  })
}
const parse = (stdout: string) => JSON.parse(stdout.split('\n').find((l) => l.startsWith('RESULT='))!.slice(7))

test('注入/保留字/标识符/分支键/多入口：真实 py_compile + langgraph 编译并运行', { skip }, () => {
  for (const c of CASES) {
    writeFileSync(`${LGTEST}/prod_${c.name}.py`, c.legacy ? generateLangGraph(c.src) : generateLangGraphWithMap(c.src).text, 'utf-8')
  }
  writeFileSync(`${LGTEST}/prod_cases.json`, JSON.stringify(CASES), 'utf-8')
  writeFileSync(`${LGTEST}/prod_driver.py`, DRIVER, 'utf-8')
  const r = run('prod_driver.py')
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  const { cases, pwned } = parse(r.stdout)
  assert.equal(pwned, false, '用户文字被当成代码执行了')
  for (const c of CASES) {
    const x = cases[c.name]
    assert.equal(x.compile, true, `${c.name} 编译失败：${x.compile}`)
    if (c.name !== 'bad_route') assert.equal(x.error, undefined, `${c.name} 运行失败：${x.error}`)
    assert.deepEqual(x.dup_defs, [], `${c.name} 函数重名（后者静默覆盖前者）`)
    assert.deepEqual(x.bad_ident, [], `${c.name} 函数名不是规范化的合法标识符`)
    assert.deepEqual(x.top_calls, [], `${c.name} 顶层出现可执行表达式`)
  }
  // 重名节点显示名：a, a, a_2, a 四个节点互不冲突
  const clash = cases.name_clash.edges_from
  assert.deepEqual(Object.keys(clash).sort(), ['__start__', 'a', 'a_2', 'a_2_2', 'a_3'])
  // 同名/空/“分支1”撞名的分支：四条出边都保留
  assert.equal(cases.dup_branch.edges_from['q?'].length, 4)
  assert.equal(cases.dup_branch.invoke.route, 'a_2')
  // 多个入口：三个都要从 START 出发
  assert.equal(cases.multi_root.start_targets.length, 3)
  // 空文字节点用 id 作名字
  assert.deepEqual(cases.empty_label.start_targets, ['A'])
  // 分支路由值不在映射里：带模板的图给出明确的 ValueError
  assert.deepEqual(cases.bad_route.error?.startsWith('ValueError'), true, cases.bad_route.error)
})

test('toIdentifier：Python 会做 NFKC 规范化，规范化后撞名的要区分；保留名加后缀', () => {
  const used = new Set<string>()
  const a = toIdentifier('Ａ', 'x', used)
  const b = toIdentifier('A', 'x', used)
  assert.notEqual(a, b)
  for (const w of ['State', 'END', 'os', 'json', 'print', 'str', 'build_graph', 'interrupt', 'logger']) {
    assert.notEqual(toIdentifier(w, 'x', new Set()), w, w)
  }
  assert.match(toIdentifier('x²', 'x', new Set()), /^[\p{XID_Start}_][\p{XID_Continue}]*$/u)
})

test('无注入：普通图输出保持不变（行号映射仍指向正确的行）', () => {
  const g = generateLangGraphWithMap('flowchart TD\n  A[出题] --> B{好?}\n  B -->|是| C[完]\n  B -->|否| A')
  const ls = g.text.split('\n')
  for (const [id, rs] of Object.entries(g.nodeRanges)) {
    for (const r of rs) assert.ok(r.to <= ls.length && r.from >= 1, id)
  }
  assert.match(ls[g.edgeRanges['B->A#0'][0].from - 1], /add_conditional_edges/)
})

// ---------- llm / tool 的 HTTP 行为 ----------

const HTTP_SRC = `flowchart TD
  S([开始]):::tpl_start --> L[问模型]:::tpl_llm
  L --> T[调接口]:::tpl_tool
  T --> E([结束]):::tpl_end`

const HTTP_DRIVER = String.raw`
import importlib.util, json, os, socket, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
here = os.path.dirname(os.path.abspath(__file__))
KEY = "sk-SECRET-KEY-12345"
hits = {}
other_hits = []

class H(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); self.rfile.read(n)
        kind = self.path.split("/")[1]
        hits[kind] = hits.get(kind, 0) + 1
        if kind == "ok":
            body = json.dumps({"choices": [{"message": {"content": "回复"}}]}).encode(); code = 200
        elif kind == "err500":
            body = b"boom"; code = 500
        elif kind == "err401":
            body = ("Incorrect API key provided: " + KEY).encode(); code = 401
        elif kind == "slow":
            time.sleep(3); body = b"{}"; code = 200
        elif kind == "badjson":
            body = b"<html>not json</html>"; code = 200
        elif kind == "redirect":
            self.send_response(302); self.send_header("Location", "http://127.0.0.1:%d/stolen" % OTHER); self.send_header("Content-Length", "0"); self.end_headers(); return
        else:
            body = b"{}"; code = 200
        self.send_response(code); self.send_header("Content-Length", str(len(body))); self.end_headers()
        try: self.wfile.write(body)
        except Exception: pass
    def log_message(self, *a): pass

class O(BaseHTTPRequestHandler):
    def do_POST(self):
        other_hits.append(dict(self.headers)); self.send_response(200); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"{}")
    do_GET = do_POST
    def log_message(self, *a): pass

srv = ThreadingHTTPServer(("127.0.0.1", 0), H); srv.daemon_threads = True
oth = ThreadingHTTPServer(("127.0.0.1", 0), O); oth.daemon_threads = True
PORT = srv.server_address[1]; OTHER = oth.server_address[1]
for s in (srv, oth): threading.Thread(target=s.serve_forever, daemon=True).start()
s = socket.socket(); s.bind(("127.0.0.1", 0)); DEAD = s.getsockname()[1]; s.close()

os.environ.update({"LLM_MODEL": "m", "LLM_API_KEY": KEY, "LLM_TIMEOUT": "1", "TOOL_TIMEOUT": "1", "HTTP_MAX_RETRIES": "1"})
spec = importlib.util.spec_from_file_location("httpmod", os.path.join(here, "prod_http.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
res = {}
def attempt(name, base, node="llm"):
    os.environ["LLM_BASE_URL"] = base; os.environ["TOOL_BASE_URL"] = base
    before = hits.copy()
    t = time.time()
    try:
        if node == "llm": v = m.问模型({"input": "hi"})
        else: v = m.调接口({"input": "hi"})
        res[name] = {"ok": v}
    except BaseException as e:
        res[name] = {"err": "%s: %s" % (type(e).__name__, e), "tb_has_key": KEY in repr(e.__cause__) or KEY in repr(e.__context__)}
    res[name]["secs"] = round(time.time() - t, 1)
    res[name]["hits"] = {k: v - before.get(k, 0) for k, v in hits.items() if v - before.get(k, 0)}
b = "http://127.0.0.1:%d" % PORT
attempt("ok", b + "/ok")
attempt("err500", b + "/err500")
attempt("err401", b + "/err401")
attempt("slow", b + "/slow")
attempt("badjson", b + "/badjson")
attempt("redirect", b + "/redirect")
attempt("dead", "http://127.0.0.1:%d" % DEAD)
attempt("file_scheme", "file:///C:/Windows/win.ini", "tool")
attempt("tool_ok", b + "/tool", "tool")
for k in ("LLM_BASE_URL", "LLM_API_KEY"):
    saved = os.environ.pop(k)
    try: m.问模型({}); res["missing_" + k] = "no error"
    except BaseException as e: res["missing_" + k] = "%s: %s" % (type(e).__name__, e)
    os.environ[k] = saved
res["other_hits"] = len(other_hits)
res["other_auth"] = [h.get("Authorization") for h in other_hits]
res["import_hits"] = dict(hits)
srv.shutdown(); oth.shutdown(); srv.server_close(); oth.server_close()
print("RESULT=" + json.dumps(res, ensure_ascii=False))
`

test('llm/tool：超时、重试、HTTP 错误、网络错误、重定向、非 http 地址、缺环境变量；密钥不泄露', { skip }, () => {
  const g = generateLangGraphWithMap(HTTP_SRC)
  writeFileSync(`${LGTEST}/prod_http.py`, g.text, 'utf-8')
  writeFileSync(`${LGTEST}/prod_http_driver.py`, HTTP_DRIVER, 'utf-8')

  // 静态检查
  assert.doesNotMatch(g.text.split('if __name__')[0], /^\s*print\(/m, '节点里不要用 print')
  assert.doesNotMatch(g.text, /https?:\/\/\w/, '不写死地址')
  assert.match(g.text, /^import logging$/m)
  assert.match(g.text, /^LLM_TIMEOUT = /m)
  assert.match(g.text, /^HTTP_MAX_RETRIES = /m)
  assert.match(g.text, /langgraph>=/)
  assert.match(g.text, /LLM_BASE_URL/)
  assert.match(g.text, /^if __name__ == "__main__":$/m)

  const r = run('prod_http_driver.py')
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  const res = parse(r.stdout)
  assert.deepEqual(res.ok.ok, { result: '回复' })
  assert.deepEqual(res.ok.hits, { ok: 1 })
  // 5xx 重试 1 次后失败
  assert.match(res.err500.err, /^RuntimeError: .*500/)
  assert.deepEqual(res.err500.hits, { err500: 2 })
  // 4xx 不重试，响应体里回显的密钥被遮蔽
  assert.match(res.err401.err, /^RuntimeError: .*401/)
  assert.deepEqual(res.err401.hits, { err401: 1 })
  // 超时（1 秒）而不是挂 3 秒以上
  assert.match(res.slow.err, /^RuntimeError: /)
  assert.ok(res.slow.secs < 6, `slow ${res.slow.secs}`)
  assert.match(res.badjson.err, /^RuntimeError: /)
  // 重定向不跟随，密钥不会被转发到别处
  assert.match(res.redirect.err, /^RuntimeError: .*302/)
  assert.equal(res.other_hits, 0)
  assert.match(res.dead.err, /^RuntimeError: /)
  assert.match(res.file_scheme.err, /^RuntimeError: /)
  assert.deepEqual(res.tool_ok.ok, { result: '{}' })
  assert.match(res.missing_LLM_BASE_URL, /^RuntimeError: .*LLM_BASE_URL/)
  assert.match(res.missing_LLM_API_KEY, /^RuntimeError: .*LLM_API_KEY/)
  assert.equal(res.import_hits.ok, 1, 'import 时不应发请求')
  for (const k of ['err500', 'err401', 'slow', 'badjson', 'redirect', 'dead', 'file_scheme']) {
    assert.ok(!res[k].err.includes('sk-SECRET-KEY-12345'), `${k} 异常信息泄露了密钥`)
    assert.equal(res[k].tb_has_key, false, `${k} 异常链泄露了密钥`)
  }
})

test('生产模式：行号映射仍指向对应代码（多入口、条件分支、模板节点）', () => {
  const g = generateLangGraphWithMap(
    'flowchart TD\n  S([开始]):::tpl_start --> L[问模型]:::tpl_llm\n  L --> C{行吗?}:::tpl_condition\n  C -->|是| E([结束]):::tpl_end\n  C -->|否| L\n  X[另一入口] --> E',
  )
  const ls = g.text.split('\n')
  const at = (r: { from: number; to: number }) => ls.slice(r.from - 1, r.to).join('\n')
  assert.match(at(g.edgeRanges['C->L#0'][0]), /add_conditional_edges\("行吗\?".*"否": "问模型"/)
  assert.match(at(g.edgeRanges['L->C#0'][0]), /add_edge\("问模型", "行吗\?"\)/)
  assert.match(g.nodeRanges.L.map(at).join('\n'), /def 问模型\(state: State\)[\s\S]*return \{"result": content\}/)
  assert.match(g.nodeRanges.C.map(at).join('\n'), /def route_after_行吗[\s\S]*raise ValueError/)
  assert.match(g.nodeRanges.X.map(at).join('\n'), /add_edge\("__start__", "另一入口"\)/)
  assert.match(at(g.edgeRanges['X->E#0'][0]), /add_edge\("另一入口", "结束"\)/)
})

test('普通图：没有模板标记时不引入 logging/辅助函数（输出保持原样）', () => {
  const t = generateLangGraphWithMap('flowchart TD\n  A[甲] --> B[乙]').text
  assert.doesNotMatch(t, /logging|_post_json|RECURSION_LIMIT/)
})
