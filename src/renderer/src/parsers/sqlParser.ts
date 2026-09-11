// 只引入 MySQL 方言：`node-sql-parser` 的默认入口会把 14 种方言全部打进包里
// （打包产物因此达到 4.6MB，冷启动明显变慢），而本工具只处理 MySQL 建表语句。
import { Parser } from 'node-sql-parser/build/mysql'

export interface Column {
  name: string
  type: string
  primary: boolean
  foreign: boolean
  notNull: boolean
  unique: boolean
  autoIncrement: boolean
  default?: string
  comment?: string
  refTable?: string
  refColumn?: string
}

export interface Table {
  name: string
  comment?: string
  columns: Column[]
  pk: string[]
}

export interface SqlParseError {
  line: number
  message: string
}

export interface SqlParseResult {
  tables: Table[]
  errors: SqlParseError[]
}

// ---------------------------------------------------------------
// 降级解析器：不依赖 node-sql-parser，基于括号平衡 + 逐列扫描
// ---------------------------------------------------------------

interface RawTable {
  name: string
  body: string
  line: number
  tableComment?: string
}

/** 按 CREATE TABLE 切分 SQL（忽略注释与字符串内的分号） */
function splitCreateTables(sql: string): { raw: string[]; errors: SqlParseError[] } {
  const blocks: string[] = []
  const errors: SqlParseError[] = []
  const lines = sql.split('\n')
  let current = ''
  let depth = 0
  let inString: string | null = null
  let inLineComment = false

  const push = (): void => {
    if (current.trim()) blocks.push(current.trim())
    current = ''
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    let i = 0
    inLineComment = false
    while (i < line.length) {
      const ch = line[i]
      const next = line[i + 1]
      if (inLineComment) {
        i++
        continue
      }
      if (inString) {
        if (ch === inString && (inString !== "'" || next !== "'")) {
          inString = null
        } else if (inString === "'" && ch === "'" && next === "'") {
          i++ // 转义引号
        }
        current += ch
        i++
        continue
      }
      if (ch === '-' && next === '-') {
        inLineComment = true
        i += 2
        continue
      }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        inLineComment = true
        i++
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inString = ch
        current += ch
        i++
        continue
      }
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ';' && depth === 0) {
        push()
        current = ''
        i++
        continue
      }
      current += ch
      i++
    }
    current += '\n'
  }
  if (current.trim()) {
    blocks.push(current.trim())
  }
  return { raw: blocks, errors }
}

/** 从 CREATE TABLE 块中提取表名与表体 */
function extractTable(raw: string): RawTable | null {
  const m = raw.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_][\w]*)/i)
  if (!m) return null
  const name = m[1].replace(/[`"[\]]/g, '')
  const open = raw.indexOf('(')
  if (open < 0) return null
  // 找到与 open 匹配的闭合括号（处理嵌套 DEFAULT 等）
  let depth = 0
  let close = -1
  let inStr: string | null = null
  for (let i = open; i < raw.length; i++) {
    const ch = raw[i]
    if (inStr) {
      if (ch === inStr) inStr = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) {
        close = i
        break
      }
    }
  }
  if (close < 0) return null
  const body = raw.slice(open + 1, close)
  // 表注释
  const tableComment = raw.slice(close + 1).match(/COMMENT\s*=\s*'([^']*)'/i)?.[1]
  return { name, body, line: 1, tableComment }
}

/** 按逗号分割列定义（括号内不分割） */
function splitDefinitions(body: string): string[] {
  const defs: string[] = []
  let depth = 0
  let inStr: string | null = null
  let cur = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (inStr) {
      cur += ch
      if (ch === inStr) inStr = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch
      cur += ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      defs.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) defs.push(cur)
  return defs
}

function parseColumnDef(def: string): Column | null {
  const trimmed = def.trim()
  if (!trimmed) return null
  // 表级约束行：PRIMARY KEY (...) / UNIQUE ... / FOREIGN KEY ... / KEY/INDEX
  if (/^(PRIMARY\s+KEY|UNIQUE(\s+KEY|\s+INDEX)?|FOREIGN\s+KEY|KEY|INDEX|CONSTRAINT|CHECK)\b/i.test(trimmed)) {
    return null
  }
  const nameMatch = trimmed.match(/^(`[^`]+`|"[^"]+"|[A-Za-z_][\w]*)/)
  if (!nameMatch) return null
  const name = nameMatch[1].replace(/[`"]/g, '')
  const rest = trimmed.slice(nameMatch[0].length)
  const typeMatch = rest.match(/^\s*([A-Za-z_]+(?:\([^)]*\))?(?:[A-Za-z_\s]*)?)/)
  const type = (typeMatch?.[1] ?? 'varchar').trim()

  const column: Column = {
    name,
    type,
    primary: /PRIMARY\s+KEY/i.test(rest),
    foreign: /FOREIGN\s+KEY/i.test(rest),
    notNull: /NOT\s+NULL/i.test(rest),
    unique: /\bUNIQUE\b/i.test(rest),
    autoIncrement: /AUTO_INCREMENT/i.test(rest),
    default: rest.match(/DEFAULT\s+('(?:[^']|'')*'|`[^`]+`|"[^"]*"|[^,\s]+)/i)?.[1]?.replace(/^'|'$/g, ''),
    comment: rest.match(/COMMENT\s+'(?:[^']|'')*'/i)?.[0]?.replace(/COMMENT\s+'/, '').replace(/'$/, ''),
    refTable: rest.match(/REFERENCES\s+(?:`?[^`\s(]+`?)/i)?.[0]?.replace(/REFERENCES\s+/i, '').replace(/`/g, ''),
    refColumn: rest.match(/REFERENCES\s+[^(\s]+\s*\(([^)]+)\)/i)?.[1]?.replace(/`/g, '')
  }
  return column
}

/** 提取表级主键约束 PRIMARY KEY (a, b) */
function extractTablePk(defs: string[]): string[] {
  for (const d of defs) {
    const m = d.trim().match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i)
    if (m) {
      return m[1]
        .split(',')
        .map((s) => s.trim().replace(/`/g, ''))
        .filter(Boolean)
    }
  }
  return []
}

function blockLine(sql: string, block: string): number {
  const idx = sql.indexOf(block)
  if (idx < 0) return 1
  return sql.slice(0, idx).split('\n').length
}

/** 降级解析：返回 null 表示完全无法解析（调用方记录错误） */
export function parseSqlFallback(sql: string): SqlParseResult {
  const tables: Table[] = []
  const errors: SqlParseError[] = []
  const { raw } = splitCreateTables(sql)

  for (const block of raw) {
    if (!/CREATE\s+TABLE/i.test(block)) continue
    const ext = extractTable(block)
    if (!ext) {
      errors.push({ line: blockLine(sql, block), message: '无法识别的 CREATE TABLE 语句' })
      continue
    }
    const defs = splitDefinitions(ext.body)
    const columns: Column[] = []
    const fkLines: Column[] = []
    for (const def of defs) {
      const col = parseColumnDef(def)
      if (col) {
        columns.push(col)
        if (col.foreign) fkLines.push(col)
      }
    }
    // FOREIGN KEY (x) REFERENCES y(id) 表级约束
    for (const def of defs) {
      const m = def.trim().match(/^FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([^\s(]+)\s*\(([^)]+)\)/i)
      if (m) {
        const colName = m[1].replace(/`/g, '').trim()
        const refTable = m[2].replace(/`/g, '')
        const refColumn = m[3].replace(/`/g, '').trim()
        const col = columns.find((c) => c.name === colName)
        if (col) {
          col.foreign = true
          col.refTable = refTable
          col.refColumn = refColumn
        } else {
          columns.push({
            name: colName,
            type: 'int',
            foreign: true,
            primary: false,
            notNull: false,
            unique: false,
            autoIncrement: false,
            refTable,
            refColumn
          })
        }
      }
    }
    void fkLines
    const pk = columns.filter((c) => c.primary).map((c) => c.name)
    const tablePk = extractTablePk(defs)
    tables.push({
      name: ext.name,
      comment: ext.tableComment,
      columns,
      pk: pk.length > 0 ? pk : tablePk
    })
  }

  if (tables.length === 0 && /CREATE\s+TABLE/i.test(sql)) {
    errors.push({ line: 1, message: '未能解析出任何数据表，请检查 SQL 语法' })
  }
  return { tables, errors }
}

// ---------------------------------------------------------------
// 主解析器：node-sql-parser
// ---------------------------------------------------------------

interface NspColumnDef {
  resource: 'column'
  /** 列引用：{ type: 'column_ref', column: 'id' } */
  column?: { column?: string }
  definition?: {
    dataType?: string | { dataType?: string }
    length?: number | Array<number | string> | { value?: number | string }
    scale?: number | null
    parentheses?: boolean
  }
  /** null | { type: 'not null' } */
  nullable?: { type?: string; value?: string } | null
  /** 默认值：{ type: 'default', value: { type, value } } */
  default_val?: { value?: { value?: unknown } }
  /** 兼容旧版本字段名 */
  default?: { value?: unknown } | null
  /** 注释：{ type: 'comment', value: { type, value } } */
  comment?: { value?: { value?: string } | string }
  /** 自增：'auto_increment' 字符串或 true */
  auto_increment?: unknown
  /** 列级引用（内联 FK） */
  reference_definition?: { table?: Array<{ table?: string }>; definition?: Array<{ column?: string }> }
  /** 列级 unique/primary：'primary key' | 'unique' 等 */
  unique_or_primary?: { type?: string } | null
  constraint?: string
}

interface NspConstraint {
  resource: 'constraint'
  constraint?: unknown
  /** 约束类型：'primary key' | 'unique key' | 'FOREIGN KEY' */
  constraint_type?: string
  definition?: Array<{ column?: string }>
  reference_definition?: {
    table?: Array<{ table?: string }>
    definition?: Array<{ column?: string }>
  }
}

function parseWithNodeSqlParser(sql: string): SqlParseResult {
  const tables: Table[] = []
  const errors: SqlParseError[] = []
  const parser = new Parser()

  const { raw } = splitCreateTables(sql)
  for (const block of raw) {
    let ast: unknown
    try {
      ast = parser.astify(block, { database: 'MySQL' })
    } catch (e) {
      errors.push({ line: blockLine(sql, block), message: `SQL 解析失败：${(e as Error).message}` })
      continue
    }
    const stmts = Array.isArray(ast) ? ast : [ast]
    for (const stmt of stmts as Array<Record<string, unknown>>) {
      if (stmt.type !== 'create' || stmt.keyword !== 'table') continue
      const tableObj = stmt.table as Array<{ table?: string }> | undefined
      const name = tableObj?.[0]?.table ?? 'unknown'
      const defs = (stmt.create_definitions ?? []) as Array<NspColumnDef | NspConstraint>
      const columns: Column[] = []
      const pkFromTable: string[] = []

      for (const def of defs) {
        if (def.resource === 'column' && def.column?.column && def.definition) {
          const d = def.definition
          const rawDt = d.dataType
          const dtName = typeof rawDt === 'string' ? rawDt : rawDt?.dataType ?? 'varchar'
          const len = d.length
          let lenStr = ''
          if (Array.isArray(len)) {
            lenStr = `(${len.join(',')})`
          } else if (len !== undefined && len !== null) {
            if (typeof len === 'object') lenStr = `(${len.value ?? ''})`
            else lenStr = d.parentheses === false ? '' : `(${len})`
          }
          const type = dtName + lenStr
          const nullableType = def.nullable?.type
          const isNotNull = nullableType === 'not null'
          const isPk = def.unique_or_primary?.type === 'primary key'
          const isUnique = def.unique_or_primary?.type === 'unique' || /UNIQUE/i.test(def.constraint ?? '')
          const ref = def.reference_definition
          const commentVal = def.comment?.value
          const comment =
            typeof commentVal === 'string' ? commentVal : (commentVal as { value?: string } | undefined)?.value
          const defaultVal = def.default_val?.value?.value ?? def.default?.value
          const col: Column = {
            name: def.column.column,
            type,
            primary: isPk,
            foreign: !!ref,
            notNull: isNotNull,
            unique: isUnique,
            autoIncrement: !!def.auto_increment,
            default: defaultVal !== undefined && defaultVal !== null ? String(defaultVal) : undefined,
            comment,
            refTable: ref?.table?.[0]?.table,
            refColumn: ref?.definition?.[0]?.column
          }
          columns.push(col)
        } else if (def.resource === 'constraint') {
          const c = def as NspConstraint
          const type = (c.constraint_type ?? '').toLowerCase()
          if (type.includes('primary')) {
            for (const item of c.definition ?? []) if (item.column) pkFromTable.push(item.column)
          } else if (type.includes('unique')) {
            for (const item of c.definition ?? []) {
              const col = columns.find((x) => x.name === item.column)
              if (col) col.unique = true
            }
          } else if (type.includes('foreign')) {
            const colName = c.definition?.[0]?.column
            const refTable = c.reference_definition?.table?.[0]?.table
            const refColumn = c.reference_definition?.definition?.[0]?.column
            const col = columns.find((x) => x.name === colName)
            if (col) {
              col.foreign = true
              col.refTable = refTable
              col.refColumn = refColumn
            }
          }
        }
      }
      const pk = [...columns.filter((c) => c.primary).map((c) => c.name), ...pkFromTable]
      // 表级约束回填：主键字段 primary 标记
      for (const pkName of [...new Set(pk)]) {
        const col = columns.find((x) => x.name === pkName)
        if (col) col.primary = true
      }
      // 表注释位于 table_options：{ keyword: 'comment', value: "'用户表'" }
      const tableOptions = (stmt.table_options ?? []) as Array<{ keyword?: string; value?: string }>
      const commentOpt = tableOptions.find((o) => o.keyword?.toLowerCase() === 'comment')
      const tableComment = commentOpt?.value?.replace(/^'|'$/g, '')
      tables.push({
        name,
        comment: tableComment,
        columns,
        pk: [...new Set(pk)]
      })
    }
  }
  if (tables.length === 0 && /CREATE\s+TABLE/i.test(sql)) {
    errors.push({ line: 1, message: '未能解析出任何数据表，请检查 SQL 语法' })
  }
  return { tables, errors }
}

/** 主入口：优先 node-sql-parser，失败则整体降级为自研解析器 */
export function parseSql(sql: string): SqlParseResult {
  const trimmed = sql.trim()
  if (!trimmed) return { tables: [], errors: [] }
  const result = parseWithNodeSqlParser(trimmed)
  if (result.tables.length > 0) return result
  return parseSqlFallback(trimmed)
}
