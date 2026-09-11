/** OpenAI 兼容 LLM 客户端（默认 DeepSeek，可配 baseURL/key/model） */

export interface LlmSettings {
  baseUrl: string
  apiKey: string
  model: string
}

const STORAGE_KEY = 'diagram-studio:llm-settings'

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat'
}

export function loadLlmSettings(): LlmSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_LLM_SETTINGS }
    return { ...DEFAULT_LLM_SETTINGS, ...(JSON.parse(raw) as Partial<LlmSettings>) }
  } catch {
    return { ...DEFAULT_LLM_SETTINGS }
  }
}

export function saveLlmSettings(s: LlmSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
}

export function hasLlmKey(): boolean {
  return loadLlmSettings().apiKey.trim().length > 0
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** 调用 chat/completions，返回纯文本内容（带超时，避免网络挂起时界面永远转圈） */
export async function chatComplete(
  settings: LlmSettings,
  messages: ChatMessage[],
  timeoutMs = 60000
): Promise<string> {
  const base = settings.baseUrl.replace(/\/+$/, '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`
      },
      body: JSON.stringify({
        model: settings.model,
        messages,
        temperature: 0.3,
        stream: false
      }),
      signal: controller.signal
    })
  } catch (e) {
    if (controller.signal.aborted) {
      throw new Error(`LLM 请求超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或 Base URL`)
    }
    throw new Error(`LLM 请求失败：无法连接（${(e as Error).message}）`)
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`LLM 请求失败 (${res.status})：${text.slice(0, 300)}`)
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('LLM 返回为空')
  return content
}

/** 从 LLM 输出中提取 JSON（剥离 ```json 围栏与前后杂音） */
export function extractJson(text: string): unknown {
  let t = text.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) {
    t = fence[1].trim()
  } else {
    // 无围栏时：从第一个 { 或 [ 到最后一个 } 或 ] 截取
    const first = (() => {
      const o = t.indexOf('{')
      const a = t.indexOf('[')
      if (o < 0) return a
      if (a < 0) return o
      return Math.min(o, a)
    })()
    const last = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'))
    if (first >= 0 && last > first) t = t.slice(first, last + 1)
  }
  return JSON.parse(t)
}

/** 提取缩进文本（剥离围栏与前后杂音） */
export function extractIndentText(text: string): string {
  let t = text.trim()
  const fence = t.match(/```(?:text|txt)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  // 去掉可能的引导句（第一个非空行若不以常见结构开头则跳过？简单处理：保留全部，由解析器容错）
  return t
}
