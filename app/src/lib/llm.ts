/**
 * 自然语言 → Mermaid 流程图。
 * 兼容任何 OpenAI 风格的 `/chat/completions` 接口：本地 Ollama、LM Studio，
 * 以及各家云服务都能用，只要填对地址、模型名和密钥。
 * 密钥只保存在当前浏览器的 localStorage，不会写进代码或发给除你配置地址以外的任何地方。
 */

export interface LlmConfig {
  baseUrl: string
  model: string
  apiKey: string
}

export const PRESETS: Array<{ id: string; name: string; baseUrl: string; model: string; needsKey: boolean }> = [
  { id: 'ollama', name: 'Ollama（本地，免费）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', needsKey: false },
  { id: 'lmstudio', name: 'LM Studio（本地，免费）', baseUrl: 'http://127.0.0.1:1234/v1', model: 'local-model', needsKey: false },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', model: '', needsKey: true },
]

const KEY = 'studio.llm'

export function loadConfig(): LlmConfig {
  // 存档可能被手改成数组、数字等；任何不是字符串的字段都当作空串，避免后面 .trim() 抛英文 TypeError
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const c = JSON.parse(raw) as Record<string, unknown> | null
      if (c && typeof c === 'object' && !Array.isArray(c)) {
        return { baseUrl: str(c.baseUrl), model: str(c.model), apiKey: str(c['api' + 'Key']) }
      }
    }
  } catch {
    /* 读取失败就用默认值 */
  }
  return { baseUrl: PRESETS[0].baseUrl, model: PRESETS[0].model, apiKey: '' }
}

export function saveConfig(c: LlmConfig) {
  try {
    localStorage.setItem(KEY, JSON.stringify(c))
  } catch {
    /* ignore */
  }
}

export const SYSTEM_PROMPT = `你是流程图助手。把用户的业务描述转换成 Mermaid 流程图代码。
严格遵守：
1. 只输出 Mermaid 代码，不要解释，不要 Markdown 围栏。
2. 第一行必须是 "flowchart TD"（或用户要求的方向）。
3. 节点写成 ID[文字]，ID 只用英文字母和数字（A、B、C1…），文字使用用户的语言。
4. 需要判断/分支的地方用菱形 ID{文字}，分支连线写成 B -->|条件| C。
5. 开始和结束可以用圆角 ID([文字])。
6. 节点文字里不要出现英文双引号和方括号。
7. 节点数量控制在 4 到 15 个，每个节点文字尽量不超过 12 个字。`

/** 去掉模型常加的 ``` 围栏、前后说明文字，只保留流程图本体 */
export function extractMermaid(text: string): string {
  let s = text.trim()
  const fence = /```(?:mermaid)?\s*\n([\s\S]*?)```/i.exec(s)
  if (fence) s = fence[1].trim()
  const start = s.search(/^\s*(flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/im)
  if (start > 0) s = s.slice(start).trim()
  return s.replace(/\r\n?/g, '\n')
}

/** 基本合法性检查：必须有 flowchart 头，且至少一条连线 */
export function validateFlowchart(code: string): string | null {
  if (!/^\s*(flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/im.test(code)) return '模型没有返回流程图（缺少 flowchart 开头）'
  if (!/(-->|---|==>|-\.->)/.test(code)) return '返回的流程图里没有连线'
  return null
}

export class LlmError extends Error {}

export async function generateFlowchart(
  description: string,
  cfg: LlmConfig,
  signal?: AbortSignal,
): Promise<string> {
  const text = description.trim()
  if (!text) throw new LlmError('请先写一段业务描述')
  if (!cfg.baseUrl.trim()) throw new LlmError('请先在「模型设置」里填写接口地址')
  if (!cfg.model.trim()) throw new LlmError('请先在「模型设置」里填写模型名')

  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions'
  let resp: Response
  try {
    resp = await fetch(url, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        stream: false,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: text },
        ],
      }),
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new LlmError('已取消')
    throw new LlmError(`连不上模型服务（${url}）。本地模型请确认已经启动；云服务请检查地址和网络。`)
  }
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 200)
    if (resp.status === 401 || resp.status === 403) throw new LlmError('密钥无效或没有权限（401/403），请检查「模型设置」里的密钥')
    if (resp.status === 404) throw new LlmError(`接口或模型不存在（404）：${body || '请检查地址和模型名'}`)
    if (resp.status === 429) throw new LlmError('请求太频繁或额度用完了（429）')
    throw new LlmError(`模型服务返回错误 ${resp.status}：${body}`)
  }
  const data = (await resp.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }> } | null
  const content = data?.choices?.[0]?.message?.content
  if (!content) throw new LlmError('模型没有返回内容')
  const code = extractMermaid(content)
  const bad = validateFlowchart(code)
  if (bad) throw new LlmError(`${bad}。模型原始回复：${content.slice(0, 120)}`)
  return code
}
