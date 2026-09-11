import type { Table } from './sqlParser'
import type { Relationship, RelationParseResult } from './fkInfer'
import { fksToRelationships, inferForeignKeys } from './fkInfer'

/** 实体候选：表名 + 中文注释别名 */
interface EntityCandidate {
  tableName: string
  aliases: string[]
}

function buildCandidates(tables: Table[]): EntityCandidate[] {
  return tables.map((t) => {
    const aliases = [t.name, t.name.toLowerCase()]
    if (t.comment) {
      // "用户表" → "用户"、"用户表"
      aliases.push(t.comment)
      const noSuffix = t.comment.replace(/表$/, '')
      if (noSuffix !== t.comment) aliases.push(noSuffix)
      aliases.push(t.comment.toLowerCase())
    }
    return { tableName: t.name, aliases }
  })
}

/** 在描述中查找命中的实体（最左匹配优先；同位置取最长别名） */
function matchEntity(
  sentence: string,
  candidates: EntityCandidate[]
): { name: string; index: number; end: number } | null {
  let best: { name: string; index: number; end: number } | null = null
  for (const cand of candidates) {
    for (const alias of cand.aliases) {
      if (alias.length < 2 && !/^[a-zA-Z_]+$/.test(alias)) continue
      const idx = sentence.indexOf(alias)
      if (idx >= 0) {
        const end = idx + alias.length
        // 最左优先（避免“社团”被“社团活动”等长别名吞掉）；同位置取最长
        if (!best || idx < best.index || (idx === best.index && alias.length > best.end - best.index)) {
          best = { name: cand.tableName, index: idx, end }
        }
      }
    }
  }
  return best
}

const REL_VERBS = ['拥有', '包含', '对应', '管理', '关联', '包括', '属于', '产生', '创建', '属于', '负责', '处理']
const QUANT_ONE = ['一个', '一名', '一位', '单个', '1个', '个', '每个']
const QUANT_MANY = ['多个', '若干', '任意个', '许多', '一些', '大量', '数个']

function cardinalityOf(sentence: string, between: string): '1:1' | '1:N' | 'N:M' | null {
  const s = sentence.replace(/\s+/g, '')
  if (/多对多/.test(s) || /N\s*:\s*M|M\s*:\s*N|N\s*对\s*M/.test(s)) return 'N:M'
  if (/一对一/.test(s) || /1\s*:\s*1|1\s*对\s*1/.test(s)) return '1:1'
  if (/一对多/.test(s) || /1\s*:\s*N|1\s*:\s*\*/.test(s)) return '1:N'
  if (/多对一/.test(s) || /N\s*:\s*1/.test(s)) return '1:N' // 多对一归一为反向 1:N
  // 动词句式：一个X 拥有 多个Y → 1:N
  if (between) {
    const verb = REL_VERBS.find((v) => between.includes(v))
    if (verb) {
      const before = s.slice(0, s.indexOf(verb))
      const after = s.slice(s.indexOf(verb) + verb.length)
      const beforeOne = QUANT_ONE.some((q) => before.includes(q))
      const afterMany = QUANT_MANY.some((q) => after.includes(q))
      if (afterMany) return '1:N'
      if (beforeOne) return '1:1'
      return '1:N'
    }
  }
  return null
}

/**
 * 解析自然语言关系描述。
 * 支持句式：
 *  - 用户(1:N)订单 / 用户(1:1)角色 / 用户(N:M)商品
 *  - 用户与订单是一对多关系 / 用户和商品之间是多对多
 *  - 一个用户拥有多个订单 / 每个用户对应一个角色
 *  - 一个用户管理多个商品
 */
export function parseRelations(desc: string, tables: Table[]): RelationParseResult {
  const candidates = buildCandidates(tables)
  const relationships: Relationship[] = []
  const errors: string[] = []

  if (!desc.trim()) return { relationships, errors }

  // 按句号/分号/换行分割为句子
  const sentences = desc
    .split(/[。；;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)

  for (const sentence of sentences) {
    // 符号格式：X(1:N)Y
    const symMatch = sentence.match(/^(.+?)\s*\((\s*1\s*:\s*1|\s*1\s*:\s*N|\s*1\s*:\s*\*|\s*N\s*:\s*M|\s*M\s*:\s*N|\s*N\s*:\s*1)\s*\)\s*(.+)$/i)
    if (symMatch) {
      const a = matchEntity(symMatch[1], candidates)
      const b = matchEntity(symMatch[3], candidates)
      const cardRaw = symMatch[2].replace(/\s+/g, '').toUpperCase()
      const card: '1:1' | '1:N' | 'N:M' =
        cardRaw === '1:1' ? '1:1' : cardRaw === 'N:M' || cardRaw === 'M:N' ? 'N:M' : '1:N'
      if (a && b) {
        relationships.push({
          from: a.name,
          to: b.name,
          cardinality: card,
          label: sentence.replace(/[()\d:N*M]/g, '').trim() || undefined,
          source: 'text'
        })
      } else {
        errors.push(`无法识别实体：${sentence}`)
      }
      continue
    }

    // 通用：找两个实体
    const first = matchEntity(sentence, candidates)
    if (!first) {
      errors.push(`描述中未找到任何已定义的表：${sentence}`)
      continue
    }
    const restAfter = sentence.slice(first.end)
    const second = matchEntity(restAfter, candidates)
    if (!second) {
      errors.push(`只找到一个表「${first.name}」，缺少第二个实体：${sentence}`)
      continue
    }
    const between = restAfter.slice(0, second.index)
    const card = cardinalityOf(sentence, between)
    if (!card) {
      errors.push(`无法判断基数（请使用 一对一/一对多/多对多 或 一个X拥有多个Y 句式）：${sentence}`)
      continue
    }
    // 多对一 → 反向（X 多对一 Y ⇔ Y 1:N X）
    const normalized = sentence.replace(/\s+/g, '')
    const isManyToOne = /多对一/.test(normalized) || /N\s*:\s*1/.test(normalized)
    // 联系名：优先取关系动词（拥有/包含/管理…），其次取间隔文本
    const verb = REL_VERBS.find((v) => between.includes(v))
    const label = verb ?? (between.replace(/[，,和与及、\s]/g, '').slice(0, 12) || undefined)
    relationships.push({
      from: isManyToOne ? second.name : first.name,
      to: isManyToOne ? first.name : second.name,
      cardinality: card,
      label,
      source: 'text'
    })
  }

  return { relationships, errors }
}

/**
 * 去重键：按实体对（排序后）归一化。
 * 一对实体只保留一条关系（文本 > 外键 > 推断），避免同一联系重复/方向冲突/基数冲突。
 */
function normalizeKey(r: Relationship): string {
  const [a, b] = [r.from, r.to].sort()
  return `${a}->${b}`
}

/** 合并 FK + 推断 + 文本描述关系，方向归一化去重，文本描述优先 */
export function mergeRelationships(
  tables: Table[],
  desc: string,
  options: { autoInfer: boolean }
): RelationParseResult {
  const list: Relationship[] = [...fksToRelationships(tables)]
  if (options.autoInfer) list.push(...inferForeignKeys(tables))
  const textResult = parseRelations(desc, tables)
  list.push(...textResult.relationships)

  // 去重：归一化方向后同键保留 文本 > 外键 > 推断
  const seen = new Map<string, Relationship>()
  for (const r of list) {
    const key = normalizeKey(r)
    const prev = seen.get(key)
    const prio = (x: Relationship): number => (x.source === 'text' ? 3 : x.source === 'fk' ? 2 : 1)
    if (!prev || prio(r) >= prio(prev)) {
      seen.set(key, r)
    }
  }
  return { relationships: [...seen.values()], errors: textResult.errors }
}
