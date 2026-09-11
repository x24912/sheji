/**
 * LLM 返回的关系 JSON → 关系描述文本。
 *
 * 输出使用 parseRelations 已支持的符号句式：`表A(1:N)表B`，
 * 这样 AI 结果可以直接并入左侧「表间关系描述」文本框再生成 E-R 图。
 */

interface RawRelation {
  from?: unknown
  to?: unknown
  cardinality?: unknown
  label?: unknown
}

const CARD_SET = new Set(['1:1', '1:N', 'N:M', 'N:1', 'M:N'])

/** 归一化基数字符串；无法识别时返回默认值 1:N */
function normalizeCardinality(value: unknown): string {
  if (typeof value !== 'string') return '1:N'
  const v = value.replace(/\s+/g, '').toUpperCase().replace('：', ':')
  if (CARD_SET.has(v)) {
    if (v === 'M:N') return 'N:M'
    if (v === 'N:1') return '1:N'
    return v
  }
  if (v.includes('多对多') || v === 'N:M') return 'N:M'
  if (v.includes('一对一')) return '1:1'
  return '1:N'
}

function asName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/[()（）\s]/g, '') : ''
}

/**
 * 把 LLM 输出的 JSON（数组或 {relationships:[...]}）转成关系描述行。
 * 非法项直接跳过；同一个实体对去重（保留首次出现）。
 */
export function relationJsonToText(value: unknown): string[] {
  const rawList: unknown[] = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { relationships?: unknown }).relationships)
      ? ((value as { relationships: unknown[] }).relationships)
      : []

  const lines: string[] = []
  const seen = new Set<string>()
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const r = item as RawRelation
    const from = asName(r.from)
    const to = asName(r.to)
    if (!from || !to || from === to) continue
    const card = normalizeCardinality(r.cardinality)
    const key = `${from}->${to}`
    const reverseKey = `${to}->${from}`
    if (seen.has(key) || seen.has(reverseKey)) continue
    seen.add(key)
    lines.push(`${from}(${card})${to}`)
    if (lines.length >= 60) break
  }
  return lines
}
