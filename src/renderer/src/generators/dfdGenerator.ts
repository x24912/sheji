import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { createDiagram } from '../types/diagram'
import type { DfdFlowSpec, DfdItem, DfdSpec } from '../parsers/dfdParser'
import { layoutDfd } from '../layout/dfdLayout'

/**
 * 标准数据流图（DFD）生成器。
 *
 * 两种图共用一个解析结果：
 *  - `dfdTop`：顶层图 —— 一个系统加工 + 四周的外部实体，数据流只连系统与外部实体；
 *  - `dfd0`：0 层图 —— 编号加工 + 数据存储 + 外部实体，按分层自动排布。
 *
 * 节点尺寸是论文插图的经验值：处理 132×58（留出编号表头）、数据存储 170×48、
 * 外部实体 116×48。不跟 settings 里的流程图形尺寸联动，避免"改了流程图，
 * 数据流图跟着变形"——两类图的标准比例本来就不一样。
 */

const PROCESS_W = 132
const PROCESS_H = 58
const STORE_W = 170
const STORE_H = 48
const EXTERNAL_W = 116
const EXTERNAL_H = 48
const SYSTEM_W = 210
const SYSTEM_H = 76
/** 顶层图里系统与外部实体之间的水平留白 */
const TOP_GAP = 110
const TOP_ROW_GAP = 36

export interface DfdGenInput {
  spec: DfdSpec
  settings: DiagramSettings
  title?: string
}

export interface DfdGenResult {
  diagram: Diagram
  /** 无法解析的端点 / 被跳过的数据流，交给界面提示 */
  warnings: string[]
}

type NodeKind = 'system' | 'external' | 'process' | 'store'

interface Placed {
  node: Node
  kind: NodeKind
  /** 稳定业务标识（端点解析用，如 external:管理员 / process:1） */
  key: string
}

/** 去掉空白、统一大小写：`D1 点击信息` / `d1点击信息` 都能认出来 */
function norm(s: string): string {
  return s.replace(/\s+/g, '').toLowerCase()
}

function itemKey(kind: NodeKind, item: DfdItem): string {
  if (kind === 'external') return `external:${item.name}`
  return `${kind}:${(item.code ?? '').toUpperCase()}`
}

/**
 * 把数据流端点（用户可能写编号、名字或"编号 名字"）解析成节点。
 */
function resolveEndpoint(raw: string, nodes: Placed[], systemName: string): Placed | null {
  const t = norm(raw)
  if (!t) return null
  // 顶层图的系统可以被写成"系统"或系统全名
  const system = nodes.find((n) => n.kind === 'system')
  if (system && (t === '系统' || t === norm(systemName) || t === norm(system.node.label))) return system

  for (const n of nodes) {
    if (n.kind === 'system') continue
    const code = typeof n.node.data?.code === 'string' ? n.node.data.code : ''
    if (code && norm(code) === t) return n
    if (norm(n.node.label) === t) return n
    if (code && (norm(`${code}${n.node.label}`) === t || norm(`${code} ${n.node.label}`) === t)) return n
  }
  return null
}

function makeProcess(item: DfdItem): Placed {
  const code = item.code ?? ''
  return {
    kind: 'process',
    key: itemKey('process', item),
    node: {
      id: nanoid(8),
      type: 'dfdProcess',
      label: item.name,
      x: 0,
      y: 0,
      w: PROCESS_W,
      h: PROCESS_H,
      data: { code },
      sourceKey: `dfd:process:${code}`
    }
  }
}

function makeStore(item: DfdItem): Placed {
  const code = item.code ?? ''
  return {
    kind: 'store',
    key: itemKey('store', item),
    node: {
      id: nanoid(8),
      type: 'dataStore',
      label: item.name,
      x: 0,
      y: 0,
      w: STORE_W,
      h: STORE_H,
      data: { code },
      sourceKey: `dfd:store:${code}`
    }
  }
}

function makeExternal(item: DfdItem): Placed {
  return {
    kind: 'external',
    key: itemKey('external', item),
    node: {
      id: nanoid(8),
      type: 'external',
      label: item.name,
      x: 0,
      y: 0,
      w: EXTERNAL_W,
      h: EXTERNAL_H,
      sourceKey: `dfd:external:${item.name}`
    }
  }
}

/** 补全编号：允许调用方不写 code（测试/外部调用），按顺序补 1.. / D1..；1 层图按父加工补 1.1 前缀 */
function normalizeSpec(spec: DfdSpec, level: 'dfd0' | 'dfd1'): { processes: DfdItem[]; stores: DfdItem[] } {
  const parentCode = spec.parent?.code
  const processes = spec.processes.map((p, i) => {
    let code = p.code || String(i + 1)
    // 1 层图里子加工编号必须是 1.1 / 1.2：用户若只写了 1 / 2，按父加工补齐前缀
    if (level === 'dfd1' && parentCode && !code.includes('.')) code = `${parentCode}.${code}`
    return { ...p, code }
  })
  const stores = spec.stores.map((s, i) => ({ ...s, code: s.code || `D${i + 1}` }))
  return { processes, stores }
}

function buildEdges(
  flows: DfdFlowSpec[],
  nodes: Placed[],
  systemName: string,
  opts: { allowSystem: boolean; routingOf?: (from: Placed, to: Placed) => 'orthogonal' | 'straight' | 'curved' }
): { edges: Edge[]; warnings: string[] } {
  const edges: Edge[] = []
  const warnings: string[] = []
  const seen = new Set<string>()

  for (const f of flows) {
    const from = resolveEndpoint(f.from, nodes, systemName)
    const to = resolveEndpoint(f.to, nodes, systemName)
    if (!from || !to) {
      const missing = !from ? f.from : f.to
      warnings.push(`第 ${f.line} 行：找不到「${missing}」对应的外部实体 / 处理 / 数据存储`)
      continue
    }
    if (!opts.allowSystem && (from.kind === 'system' || to.kind === 'system')) {
      warnings.push(`第 ${f.line} 行：0 层图里不应直接连到"系统"，应连到具体加工`)
      continue
    }
    if (from.key === to.key) continue
    const dedupe = `${from.key}->${to.key}:${f.label}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    edges.push({
      id: nanoid(8),
      from: from.node.id,
      to: to.node.id,
      label: f.label || undefined,
      arrow: 'end',
      routing: opts.routingOf ? opts.routingOf(from, to) : 'orthogonal',
      sourceKey: `dfd:flow:${from.key}->${to.key}:${f.label}`
    })
  }
  return { edges, warnings }
}

/** 顶层图：系统居中，外部实体按"发往系统 / 接收系统数据"分左右两列 */
export function generateDfdTop(input: DfdGenInput): DfdGenResult {
  const { spec, settings } = input
  const systemName = spec.system || '系统'
  const system: Placed = {
    kind: 'system',
    key: 'system',
    node: {
      id: nanoid(8),
      type: 'process',
      label: systemName,
      x: 0,
      y: 0,
      w: SYSTEM_W,
      h: SYSTEM_H,
      sourceKey: 'dfd:system'
    }
  }
  const externals = spec.externals.map(makeExternal)
  const nodes = [system, ...externals]

  // 先按数据流方向分列：只发不收 → 左；只收不发 → 右；双向 → 左（用曲线画两条）
  const outToSystem = new Set<string>()
  const inFromSystem = new Set<string>()
  for (const f of spec.flows) {
    const from = resolveEndpoint(f.from, nodes, systemName)
    const to = resolveEndpoint(f.to, nodes, systemName)
    if (from?.kind === 'external' && to?.kind === 'system') outToSystem.add(from.key)
    if (from?.kind === 'system' && to?.kind === 'external') inFromSystem.add(to.key)
  }
  const left: Placed[] = []
  const right: Placed[] = []
  const both: Placed[] = []
  const none: Placed[] = []
  for (const ext of externals) {
    const out = outToSystem.has(ext.key)
    const inc = inFromSystem.has(ext.key)
    if (out && inc) both.push(ext)
    else if (out) left.push(ext)
    else if (inc) right.push(ext)
    else none.push(ext)
  }
  // 双向的外部实体左右交替摆，避免全挤在一边；没有任何流的外部实体同样交替
  both.forEach((p, i) => (i % 2 === 0 ? left : right).push(p))
  none.forEach((p, i) => ((left.length <= right.length ? i % 2 === 0 : i % 2 === 1) ? left : right).push(p))

  const sysCx = 0
  const sysCy = 0
  system.node.x = sysCx - SYSTEM_W / 2
  system.node.y = sysCy - SYSTEM_H / 2

  const placeColumn = (list: Placed[], side: 'left' | 'right'): void => {
    if (list.length === 0) return
    const totalH = list.reduce((sum, p) => sum + p.node.h, 0) + (list.length - 1) * TOP_ROW_GAP
    let y = sysCy - totalH / 2
    for (const p of list) {
      p.node.y = Math.round(y)
      p.node.x =
        side === 'left'
          ? Math.round(system.node.x - TOP_GAP - p.node.w)
          : Math.round(system.node.x + SYSTEM_W + TOP_GAP)
      y += p.node.h + TOP_ROW_GAP
    }
  }
  placeColumn(left, 'left')
  placeColumn(right, 'right')

  // 一对反向数据流用曲线，避免两条直线完全重合
  const { edges, warnings } = buildEdges(spec.flows, nodes, systemName, {
    allowSystem: true,
    routingOf: (from, to) => {
      const hasReverse = spec.flows.some((f) => {
        const a = resolveEndpoint(f.from, nodes, systemName)
        const b = resolveEndpoint(f.to, nodes, systemName)
        return a?.key === to.key && b?.key === from.key
      })
      return hasReverse ? 'curved' : 'straight'
    }
  })
  // 顶层图的标签沿直线落点，不需要避障网格
  const diagram = createDiagram('dfdTop', input.title ?? '顶层数据流图')
  diagram.settings = { ...settings }
  diagram.nodes = nodes.map((p) => p.node)
  diagram.edges = edges
  return { diagram, warnings }
}

/** 加工层图（0 层 / 1 层共用）：编号加工 + 数据存储 + 外部实体，分带自动排布 */
function generateProcessLevel(kind: 'dfd0' | 'dfd1', input: DfdGenInput, title: string): DfdGenResult {
  const { spec, settings } = input
  const { processes, stores } = normalizeSpec(spec, kind)
  const nodes: Placed[] = [
    ...spec.externals.map(makeExternal),
    ...processes.map(makeProcess),
    ...stores.map(makeStore)
  ]
  const { edges, warnings } = buildEdges(spec.flows, nodes, spec.system || '系统', {
    allowSystem: false,
    routingOf: () => 'orthogonal'
  })

  const { positions, backEdges } = layoutDfd(
    nodes.map((p) => ({
      id: p.node.id,
      w: p.node.w,
      h: p.node.h,
      kind: p.kind === 'system' ? 'process' : p.kind,
      code: typeof p.node.data?.code === 'string' ? p.node.data.code : undefined
    })),
    edges.map((e) => ({ from: e.from, to: e.to }))
  )
  for (const p of nodes) {
    const at = positions.get(p.node.id)
    if (at) {
      p.node.x = at.x
      p.node.y = at.y
    }
  }
  // 回边（反馈流）改曲线：分层图里让它绕开主体，不跟正向数据流抢同一条走廊
  for (const e of edges) {
    if (backEdges.has(`${e.from}->${e.to}`)) e.routing = 'curved'
  }
  /**
   * 加工 ↔ 数据存储的连线强制走"下/上"方向。
   *
   * 不指定方向时 `routeEdge` 在无遮挡的情况下直接连两个边界交点 —— 那是一条斜线；
   * 数据流图里"加工 → 存储"的视觉语义是垂直落到存储上，斜着穿过去会显得很乱。
   * 存储行本身是空的，垂直走线不会撞到别的节点。
   */
  const byNodeId = new Map(nodes.map((p) => [p.node.id, p]))
  for (const e of edges) {
    const from = byNodeId.get(e.from)
    const to = byNodeId.get(e.to)
    if (!from || !to) continue
    if (from.kind === 'process' && to.kind === 'store') e.direction = { from: 'bottom', to: 'top' }
    else if (from.kind === 'store' && to.kind === 'process') e.direction = { from: 'top', to: 'bottom' }
  }

  const diagram = createDiagram(kind, title)
  diagram.settings = { ...settings }
  diagram.nodes = nodes.map((p) => p.node)
  diagram.edges = edges
  return { diagram, warnings }
}

/** 0 层图：把系统拆成 1、2、3… 号加工 */
export function generateDfd0(input: DfdGenInput): DfdGenResult {
  return generateProcessLevel('dfd0', input, input.title ?? '0 层数据流图')
}

/**
 * 1 层图：把 0 层图里的某一个加工（如「1 广告投放」）展开成 1.1 / 1.2 / 1.3…
 *
 * 论文里通常一张 1 层图对应一个父加工；要画多个，就改「父加工」重新生成/导出。
 * 标题带上父加工编号，导出的文件名与图注能直接对上。
 */
export function generateDfd1(input: DfdGenInput): DfdGenResult {
  const parent = input.spec.parent
  const parentName = parent ? `${parent.code ? `${parent.code} ` : ''}${parent.name}`.trim() : ''
  const title = input.title ?? (parentName ? `1 层数据流图：${parentName}` : '1 层数据流图')
  return generateProcessLevel('dfd1', input, title)
}
