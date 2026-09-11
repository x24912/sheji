import type { Table } from './sqlParser'

export interface Relationship {
  /** 源表名 */
  from: string
  /** 目标表名 */
  to: string
  cardinality: '1:1' | '1:N' | 'N:M'
  /** 联系名（如"拥有"/"属于"），可为空 */
  label?: string
  /** 来源：fk / infer / text */
  source: 'fk' | 'infer' | 'text'
}

export interface RelationParseResult {
  relationships: Relationship[]
  errors: string[]
}

/** 表名单复数归一：users → user */
function singular(name: string): string {
  return name.replace(/s$/, '').replace(/S$/, '')
}

/**
 * FK 命名推断（对齐毕设云 ERD 的"自动推断外键"）：
 * user_id / orderId / userId 等字段名 → 引用对应表
 */
export function inferForeignKeys(tables: Table[]): Relationship[] {
  const names = new Set(tables.map((t) => t.name))
  const singulars = new Map<string, string>() // 单数 → 表名
  for (const t of tables) {
    singulars.set(singular(t.name), t.name)
    singulars.set(t.name.toLowerCase(), t.name)
    singulars.set(singular(t.name).toLowerCase(), t.name)
  }

  const result: Relationship[] = []
  for (const table of tables) {
    for (const col of table.columns) {
      // 已有显式外键的不再推断
      if (col.foreign) continue
      const m = col.name.match(/^(.+?)(?:_id|Id|ID)$/)
      if (!m) continue
      const prefix = m[1]
      const target = names.has(prefix)
        ? prefix
        : names.has(singular(prefix))
          ? singular(prefix)
          : singulars.get(prefix) ?? singulars.get(singular(prefix).toLowerCase()) ?? null
      if (!target) continue
      // 跳过自引用
      if (target === table.name) continue
      // 统一方向约定：from 恒为“1”端（被引用表），to 为“N”端（持有外键的表）
      result.push({
        from: target,
        to: table.name,
        cardinality: '1:N',
        label: undefined,
        source: 'infer'
      })
    }
  }
  return result
}

/** 从 SQL 的显式外键提取关系 */
export function fksToRelationships(tables: Table[]): Relationship[] {
  const result: Relationship[] = []
  for (const table of tables) {
    for (const col of table.columns) {
      if (col.foreign && col.refTable) {
        // 跳过自引用
        if (col.refTable === table.name) continue
        // 统一方向约定：from 恒为“1”端（被引用表），to 为“N”端（持有外键的表）
        // 不带 label：FK 关系无语义联系名，联系菱形留空（由文本描述补充联系名）
        result.push({
          from: col.refTable,
          to: table.name,
          cardinality: '1:N',
          label: undefined,
          source: 'fk'
        })
      }
    }
  }
  return result
}
