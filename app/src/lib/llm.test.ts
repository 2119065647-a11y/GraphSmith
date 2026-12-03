import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractMermaid, validateFlowchart, generateFlowchart, LlmError } from './llm.ts'

test('提取：去掉 mermaid 围栏', () => {
  assert.equal(extractMermaid('```mermaid\nflowchart TD\n  A --> B\n```'), 'flowchart TD\n  A --> B')
})

test('提取：去掉前后的说明文字', () => {
  const t = '好的，这是流程图：\nflowchart LR\n  A[甲] --> B[乙]\n希望对你有帮助'
  assert.match(extractMermaid(t), /^flowchart LR\n {2}A\[甲\] --> B\[乙\]/)
})

test('提取：纯代码原样返回', () => {
  assert.equal(extractMermaid('flowchart TD\n  A --> B'), 'flowchart TD\n  A --> B')
})

test('校验：缺开头 / 没连线 / 正常', () => {
  assert.match(validateFlowchart('我不知道')!, /缺少 flowchart/)
  assert.match(validateFlowchart('flowchart TD\n  A[孤立]')!, /没有连线/)
  assert.equal(validateFlowchart('flowchart TD\n  A --> B'), null)
})

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = (async (url: string, init: RequestInit) => handler(url, init)) as typeof fetch
}
const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
const cfg = { baseUrl: 'http://x.test/v1/', model: 'm', apiKey: 'k' }

test('调用：成功时带上密钥与模型，并去掉围栏', async () => {
  let seen: { url: string; auth: string | null; body: any } | null = null
  mockFetch((url, init) => {
    seen = {
      url,
      auth: new Headers(init.headers).get('authorization'),
      body: JSON.parse(String(init.body)),
    }
    return ok('```mermaid\nflowchart TD\n  A[出题] --> B[作答]\n```')
  })
  const code = await generateFlowchart('出题然后作答', cfg)
  assert.equal(code, 'flowchart TD\n  A[出题] --> B[作答]')
  assert.equal(seen!.url, 'http://x.test/v1/chat/completions')
  assert.equal(seen!.auth, 'Bearer k')
  assert.equal(seen!.body.model, 'm')
  assert.equal(seen!.body.messages[1].content, '出题然后作答')
})

test('调用：没填密钥时不发 Authorization（本地模型）', async () => {
  let auth: string | null = 'unset'
  mockFetch((_u, init) => {
    auth = new Headers(init.headers).get('authorization')
    return ok('flowchart TD\n  A --> B')
  })
  await generateFlowchart('x', { ...cfg, apiKey: '' })
  assert.equal(auth, null)
})

test('调用：各类错误给出可读的中文提示', async () => {
  const cases: Array<[number, RegExp]> = [
    [401, /密钥无效/],
    [404, /不存在/],
    [429, /额度|频繁/],
    [500, /返回错误 500/],
  ]
  for (const [status, re] of cases) {
    mockFetch(() => new Response('bad', { status }))
    await assert.rejects(generateFlowchart('x', cfg), (e: Error) => e instanceof LlmError && re.test(e.message))
  }
})

test('调用：网络不通、空描述、未配置、模型乱答', async () => {
  mockFetch(() => {
    throw new TypeError('fetch failed')
  })
  await assert.rejects(generateFlowchart('x', cfg), /连不上模型服务/)
  await assert.rejects(generateFlowchart('   ', cfg), /业务描述/)
  await assert.rejects(generateFlowchart('x', { ...cfg, baseUrl: '' }), /接口地址/)
  await assert.rejects(generateFlowchart('x', { ...cfg, model: '' }), /模型名/)
  mockFetch(() => ok('抱歉我无法完成'))
  await assert.rejects(generateFlowchart('x', cfg), /缺少 flowchart/)
  mockFetch(() => new Response(JSON.stringify({ choices: [] }), { status: 200 }))
  await assert.rejects(generateFlowchart('x', cfg), /没有返回内容/)
})
