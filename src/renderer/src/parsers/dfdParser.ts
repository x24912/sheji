/**
 * 标准数据流图（DFD）输入解析。
 *
 * 采用"分节 + 数据流行"的纯文本格式，尽量宽容：
 *
 *   系统：基于 Spark 的广告点击实时分析系统     （顶层图用，可省略）
 *   父加工：1 广告投放                          （1 层图用：要展开哪个加工）
 *   外部实体：管理员，用户
 *   处理：1 广告投放；2 查看广告
 *   子加工：1.1 广告创建；1.2 广告审核
 *   数据存储：D1 点击信息；D2 用户信息
 *   数据流：
 *     管理员 -> 1 广告投放：广告管理
 *     1 广告投放 -> D1 点击信息：广告信息
 *
 * 约定：
 *  - 分节关键字支持中英文冒号，条目分隔符支持 `; ； , ， 、`；
 *  - 处理的编号可写 `1 广告投放` / `1、广告投放` / `1. 广告投放`，不写则自动编号；
 *  - 数据存储编号写 `D1 点击信息`，不写则自动 D1、D2…；
 *  - 数据流箭头支持 `->`、`-->`、`→`，标签写在冒号后（可省略）；
 *  - `#` / `//` 开头是注释。
 *
 * 解析只负责"结构 + 去重 + 编号补全"，端点是否存在由生成器判定并回报
 * （这样一处文字写错不会让整张图生成失败）。
 */

export interface DfdItem {
  /** 处理编号（1/2…）或数据存储编号（D1/D2…）；外部实体没有编号 */
  code?: string
  name: string
}

export interface DfdFlowSpec {
  from: string
  to: string
  label: string
  /** 输入行号，便于报"第几行写错了" */
  line: number
}

export interface DfdSpec {
  system: string
  /** 1 层图要展开的父加工（0 层图里的某一个加工）；没有写就从子加工编号推断 */
  parent?: DfdItem
  externals: DfdItem[]
  processes: DfdItem[]
  stores: DfdItem[]
  flows: DfdFlowSpec[]
  errors: string[]
}

const SECTION_RE: Array<{ key: 'system' | 'parent' | 'external' | 'process' | 'store' | 'flow'; re: RegExp }> = [
  { key: 'system', re: /^(?:系统|顶层系统|系统名称)\s*[:：]\s*(.*)$/ },
  { key: 'parent', re: /^(?:父加工|父处理|父过程)\s*[:：]\s*(.*)$/ },
  { key: 'external', re: /^(?:外部实体|外部对象|外部项|实体)\s*[:：]\s*(.*)$/ },
  // `子加工` 必须排在 `处理` 前面，否则会被当成普通加工列表
  { key: 'process', re: /^(?:子加工|子处理|处理|加工|过程)\s*[:：]\s*(.*)$/ },
  { key: 'store', re: /^(?:数据存储|数据存储表|存储|数据表|数据文件)\s*[:：]\s*(.*)$/ },
  { key: 'flow', re: /^(?:数据流|数据流表|流)\s*[:：]\s*(.*)$/ }
]

function splitItems(raw: string): string[] {
  return raw
    .split(/[;；,，、]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function stripComment(line: string): string {
  const t = line.trim()
  if (t.startsWith('#') || t.startsWith('//')) return ''
  return t
}

/** 处理条目：`1 广告投放` / `1、广告投放` / `1.1 广告创建` / `广告投放` */
function parseProcessItem(raw: string, used: Set<string>): DfdItem | null {
  const item = raw.trim()
  if (!item) return null
  // 编号允许带小数点：1 层图用 1.1 / 1.2 这样的子加工编号
  const m = /^([0-9]+(?:\.[0-9]+)?)\s*(?:[.、:：\-]\s*)?(.+)$/.exec(item)
  if (m) {
    const name = m[2].trim()
    if (!name) return null
    used.add(m[1])
    return { code: m[1], name }
  }
  let n = 1
  while (used.has(String(n))) n++
  used.add(String(n))
  return { code: String(n), name: item }
}

/** 数据存储条目：`D1 点击信息` / `D1、点击信息` / `点击信息` */
function parseStoreItem(raw: string, used: Set<string>): DfdItem | null {
  const item = raw.trim()
  if (!item) return null
  const m = /^([Dd][0-9]+)\s*(?:[.、:：\-]\s*)?(.+)$/.exec(item)
  if (m) {
    const code = m[1].toUpperCase()
    used.add(code)
    return { code, name: m[2].trim() }
  }
  let n = 1
  while (used.has(`D${n}`)) n++
  used.add(`D${n}`)
  return { code: `D${n}`, name: item }
}

/** 数据流：`A -> B：标签`（标签可省略，冒号支持中英文） */
function parseFlowLine(line: string, lineNo: number): DfdFlowSpec | null {
  const parts = line.split(/\s*(?:-->|->|→|⇒)\s*/)
  if (parts.length < 2) return null
  const from = parts[0].trim()
  let rest = parts.slice(1).join('->').trim()
  let label = ''
  const lm = /^(.*?)\s*[:：]\s*(.*)$/.exec(rest)
  if (lm) {
    rest = lm[1].trim()
    label = lm[2].trim()
  }
  const to = rest.trim()
  if (!from || !to) return null
  return { from, to, label, line: lineNo }
}

export function parseDfd(input: string): DfdSpec {
  const spec: DfdSpec = {
    system: '',
    externals: [],
    processes: [],
    stores: [],
    flows: [],
    errors: []
  }
  const processCodes = new Set<string>()
  const storeCodes = new Set<string>()
  const externalNames = new Set<string>()

  let section: 'none' | 'system' | 'parent' | 'external' | 'process' | 'store' | 'flow' = 'none'

  const addProcess = (raw: string): void => {
    const item = parseProcessItem(raw, processCodes)
    if (!item) return
    if (spec.processes.some((p) => p.name === item.name && p.code === item.code)) return
    spec.processes.push(item)
  }
  const addStore = (raw: string): void => {
    const item = parseStoreItem(raw, storeCodes)
    if (!item) return
    if (spec.stores.some((s) => s.code === item.code)) return
    spec.stores.push(item)
  }
  const addExternal = (raw: string): void => {
    const name = raw.trim()
    if (!name || externalNames.has(name)) return
    externalNames.add(name)
    spec.externals.push({ name })
  }
  const addFlows = (raw: string, lineNo: number): void => {
    // 一行里可以写多条数据流，用分号分隔；分号后没有箭头时视为上一条的延续（极少见）
    for (const chunk of raw.split(/[;；]/)) {
      const f = parseFlowLine(chunk, lineNo)
      if (f) spec.flows.push(f)
    }
  }

  const lines = input.split(/\r?\n/)
  lines.forEach((rawLine, idx) => {
    const line = stripComment(rawLine)
    if (!line) return
    const lineNo = idx + 1

    for (const s of SECTION_RE) {
      const m = s.re.exec(line)
      if (!m) continue
      section = s.key
      const rest = (m[1] ?? '').trim()
      if (s.key === 'system') {
        if (rest) spec.system = rest
      } else if (s.key === 'parent') {
        // 父加工只可能有一个；写多个时保留第一个
        if (rest && !spec.parent) {
          const used = new Set<string>()
          spec.parent = parseProcessItem(rest, used) ?? { name: rest }
        }
      } else if (s.key === 'external') {
        splitItems(rest).forEach(addExternal)
      } else if (s.key === 'process') {
        splitItems(rest).forEach(addProcess)
      } else if (s.key === 'store') {
        splitItems(rest).forEach(addStore)
      } else if (s.key === 'flow' && rest) {
        addFlows(rest, lineNo)
      }
      return
    }

    // 没写"数据流："分节时，含箭头的行也直接当数据流（宽容写法）
    if (/-->|->|→|⇒/.test(line)) {
      addFlows(line, lineNo)
      return
    }

    if (section === 'external') splitItems(line).forEach(addExternal)
    else if (section === 'process') splitItems(line).forEach(addProcess)
    else if (section === 'store') splitItems(line).forEach(addStore)
  })

  if (spec.processes.length === 0 && spec.stores.length === 0 && spec.flows.length === 0) {
    spec.errors.push('没有解析到内容：请按"外部实体 / 处理 / 数据存储 / 数据流"分节填写')
  } else if (spec.flows.length === 0) {
    spec.errors.push('没有解析到数据流：请用 "A -> B：标签" 写数据流')
  }
  return spec
}

/** 端点标识：处理/存储用编号（大小写不敏感），外部实体用名字 */
export function dfdKeyOf(item: DfdItem, kind: 'external' | 'process' | 'store'): string {
  if (kind === 'external') return `external:${item.name}`
  const code = (item.code ?? '').toUpperCase()
  return `${kind}:${code || item.name}`
}
