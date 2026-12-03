import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pythonEnv } from './test-support/pytest-env.ts'
import { generateLangGraphWithMap } from './codegen2.ts'
import { generateLangGraph } from './codegen.ts'
import type { GeneratedCode, LineRange } from './types.ts'

const PYENV = pythonEnv()
const PY = PYENV.py ?? ''

const CHAIN = 'flowchart TD\n  A[出题] --> B[作答] --> C[评估]'
const BRANCH = `flowchart TD
  A[出题] --> B{情绪识别?}
  B -->|专注| C[学生作答]
  B -->|困惑| D[人工回复]
  C --> E([评估答案])
  D --> E`
const DUP = 'flowchart TD\n  A[检查] --> B[检查]\n  B --> C[完成]'
const LLM = `flowchart TD
  S([开始]):::tpl_start --> L[问模型]:::tpl_llm
  L --> T[调接口]:::tpl_tool
  T --> R[查资料]:::tpl_retrieval
  R --> E([结束]):::tpl_end`
const HUMAN = `flowchart TD
  S([开始]):::tpl_start --> H[人工审核]:::tpl_human
  H --> E([结束]):::tpl_end`
const COND = `flowchart TD
  S([开始]):::tpl_start --> C{通过?}:::tpl_condition
  C -->|是| Y[通过处理]
  C -->|否| N[驳回处理]`

const lines = (g: GeneratedCode) => g.text.split('\n')
const slice = (g: GeneratedCode, r: LineRange) => lines(g).slice(r.from - 1, r.to).join('\n')
const nodeText = (g: GeneratedCode, id: string) => g.nodeRanges[id].map((r) => slice(g, r)).join('\n')

test('普通图：除文件头注释外与 generateLangGraph 逐行相同', () => {
  for (const c of [CHAIN, BRANCH, DUP]) {
    const body = (s: string) => s.slice(s.indexOf('from typing'))
    assert.equal(body(generateLangGraphWithMap(c).text), body(generateLangGraph(c)))
  }
})

test('空图：给出提示，映射为空', () => {
  const g = generateLangGraphWithMap('flowchart TD')
  assert.match(g.text, /还没有节点/)
  assert.deepEqual(g.nodeRanges, {})
  assert.deepEqual(g.edgeRanges, {})
})

test('行号：区间合法，指向对应节点的函数、add_node 与连线', () => {
  const g = generateLangGraphWithMap(BRANCH)
  const total = lines(g).length
  for (const rs of [...Object.values(g.nodeRanges), ...Object.values(g.edgeRanges)]) {
    for (const r of rs) assert.ok(r.from >= 1 && r.to >= r.from && r.to <= total, JSON.stringify(r))
  }
  const a = nodeText(g, 'A')
  assert.match(a, /def 出题\(state: State\)/)
  assert.match(a, /graph\.add_node\("出题", 出题\)/)
  assert.match(a, /graph\.add_edge\("出题", "情绪识别\?"\)/)
  assert.match(a, /set_entry_point\("出题"\)/)
  // 判断节点：包含路由函数整段与条件边
  const b = nodeText(g, 'B')
  assert.match(b, /def route_after_情绪识别\(state: State\) -> str:/)
  assert.match(b, /return state\.get\("route"/)
  assert.match(b, /add_conditional_edges\("情绪识别\?"/)
  assert.match(b, /add_edge\("出题", "情绪识别\?"\)/)
  // 终点节点：入边也算
  const c = nodeText(g, 'C')
  assert.match(c, /add_conditional_edges/)
  assert.match(nodeText(g, 'E'), /add_edge\("评估答案", END\)/)
  // 函数整段：区间内必须包含 return
  const fnRange = g.nodeRanges.C[0]
  assert.match(slice(g, fnRange), /def 学生作答[\s\S]*return \{\}/)
})

test('连线键：from->to#序号，指向 add_edge / 条件边那一行', () => {
  const g = generateLangGraphWithMap(BRANCH)
  assert.deepEqual(Object.keys(g.edgeRanges).sort(), ['A->B#0', 'B->C#0', 'B->D#0', 'C->E#0', 'D->E#0'])
  assert.match(slice(g, g.edgeRanges['A->B#0'][0]), /^\s+graph\.add_edge\("出题", "情绪识别\?"\)$/)
  assert.match(slice(g, g.edgeRanges['B->D#0'][0]), /add_conditional_edges.*"困惑": "人工回复"/)
  assert.match(slice(g, g.edgeRanges['D->E#0'][0]), /add_edge\("人工回复", "评估答案"\)/)
  // 同一对节点多条连线：序号递增
  const m = generateLangGraphWithMap('flowchart TD\n  A[甲] --> B[乙]\n  A --> B')
  assert.deepEqual(Object.keys(m.edgeRanges).sort(), ['A->B#0', 'A->B#1'])
})

test('同名节点：加序号，映射各自独立', () => {
  const g = generateLangGraphWithMap(DUP)
  assert.match(g.text, /graph\.add_node\("检查_2", 检查_2\)/)
  assert.match(nodeText(g, 'B'), /def 检查_2\(state: State\)/)
  assert.doesNotMatch(nodeText(g, 'A'), /def 检查_2/)
  assert.match(slice(g, g.edgeRanges['A->B#0'][0]), /add_edge\("检查", "检查_2"\)/)
})

test('模板节点：不再是 TODO，且不写死地址或密钥', () => {
  const g = generateLangGraphWithMap(LLM)
  assert.match(g.text, /_require_env\("LLM_BASE_URL"\)/)
  assert.match(g.text, /_require_env\("LLM_MODEL"\)/)
  assert.match(g.text, /_require_env\("LLM_API_KEY"\)/)
  assert.match(g.text, /_require_env\("TOOL_BASE_URL"\)/)
  assert.match(g.text, /^LLM_TIMEOUT = .*60/m)
  assert.match(g.text, /^TOOL_TIMEOUT = .*30/m)
  assert.match(g.text, /timeout=timeout/)
  assert.doesNotMatch(g.text, /https?:\/\//)
  assert.doesNotMatch(g.text, /sk-/)
  assert.match(nodeText(g, 'L'), /SYSTEM_PROMPT/)
  assert.match(nodeText(g, 'L'), /def 问模型/)
  assert.match(nodeText(g, 'R'), /state\["documents"\]|"documents"/)
  assert.equal(g.text.split('TODO: 在这里实现该节点').length, 1, '模板节点没有空 TODO 函数')
  assert.equal(generateLangGraphWithMap(HUMAN).text.includes('interrupt('), true)
  assert.match(generateLangGraphWithMap(HUMAN).text, /checkpointer=InMemorySaver\(\)/)
})

// ---------- 用真实 langgraph 运行 ----------

const DRIVER = String.raw`
import importlib.util, json, os, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer

def load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(os.path.dirname(__file__), name + ".py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

res = {}
seen = []

class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8")
        seen.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": json.loads(body)})
        if self.path.endswith("/chat/completions"):
            out = {"choices": [{"message": {"content": "模型回复"}}]}
        else:
            out = {"tool": "ok"}
        data = json.dumps(out, ensure_ascii=False).encode("utf-8")
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def log_message(self, *a): pass

srv = HTTPServer(("127.0.0.1", 0), H)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
try:
    res["chain"] = load("t_chain").build_graph().invoke({"input": "x"})
    for route in ("专注", "困惑"):
        res["branch_" + route] = load("t_branch").build_graph().invoke({"input": "x", "route": route})
    res["dup"] = load("t_dup").build_graph().invoke({"input": "x"})
    res["cond_no"] = load("t_cond").build_graph().invoke({"input": "x", "route": "否"})

    os.environ["LLM_BASE_URL"] = "http://127.0.0.1:%d/v1" % port
    os.environ["LLM_MODEL"] = "fake-model"
    os.environ["LLM_API_KEY"] = "key-from-env-123"
    os.environ["TOOL_BASE_URL"] = "http://127.0.0.1:%d/tool" % port
    res["llm"] = load("t_llm").build_graph().invoke({"input": "你好"})
    res["seen"] = seen

    from langgraph.types import Command
    app = load("t_human").build_graph()
    cfg = {"configurable": {"thread_id": "t1"}}
    first = app.invoke({"input": "待审"}, cfg)
    res["human_first_interrupt"] = [i.value for i in first.get("__interrupt__", [])]
    res["human_state_next"] = list(app.get_state(cfg).next)
    res["human_final"] = app.invoke(Command(resume="同意"), cfg)
finally:
    srv.shutdown(); srv.server_close()
print("RESULT=" + json.dumps(res, ensure_ascii=False, default=str))
`

test('真实 langgraph 运行生成的代码：链、分支、同名、llm、tool、human 中断与恢复', { skip: PYENV.skip }, () => {
  const LGTEST = PYENV.dir()
  const cases: Record<string, string> = { t_chain: CHAIN, t_branch: BRANCH, t_dup: DUP, t_llm: LLM, t_human: HUMAN, t_cond: COND }
  for (const [name, c] of Object.entries(cases)) writeFileSync(`${LGTEST}/${name}.py`, generateLangGraphWithMap(c).text, 'utf-8')
  writeFileSync(`${LGTEST}/driver_codegen2.py`, DRIVER, 'utf-8')

  const r = spawnSync(PY, [`${LGTEST}/driver_codegen2.py`], {
    encoding: 'utf-8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    timeout: 120000,
  })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  const line = r.stdout.split('\n').find((l: string) => l.startsWith('RESULT='))!
  const res = JSON.parse(line.slice('RESULT='.length))

  assert.equal(res.chain.input, 'x')
  assert.equal(res.branch_专注.input, 'x')
  assert.equal(res.branch_困惑.input, 'x')
  assert.equal(res.dup.input, 'x')
  assert.equal(res.cond_no.route, '否')

  // llm：请求确实发出，Authorization 来自环境变量，结果写入 state["result"]
  const llmReq = res.seen.find((s: { path: string }) => s.path === '/v1/chat/completions')
  assert.ok(llmReq, '应收到 llm 请求')
  assert.equal(llmReq.auth, 'Bearer key-from-env-123')
  assert.equal(llmReq.body.model, 'fake-model')
  assert.equal(llmReq.body.messages.at(-1).content, '你好')
  assert.equal(llmReq.body.messages[0].role, 'system')
  assert.ok(res.seen.some((s: { path: string }) => s.path === '/tool'), '应收到 tool 请求')
  assert.equal(res.llm.documents.length, 1)

  // human：先中断，恢复后继续跑完
  assert.equal(res.human_first_interrupt.length, 1)
  assert.equal(res.human_first_interrupt[0].question, '人工审核')
  assert.deepEqual(res.human_state_next, ['人工审核'])
  assert.equal(res.human_final.human_reply, '同意')
})
