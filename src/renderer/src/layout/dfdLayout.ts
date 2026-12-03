/**
 * 数据流图（0 层图）的自动排布。
 *
 * 论文里的 DFD 有一套很稳定的读法：外部实体在两侧、加工从左往右按编号排、
 * 数据存储放在加工下方。这里就按这条"三带式"版式排：
 *
 *     [外部实体] → [1 加工] → [2 加工] → [3 加工] → [外部实体]
 *                        ↓          ↓
 *                     [D1 存储]  [D2 存储]
 *
 * 为什么不用通用分层/力导向：数据流图节点少（通常 5~10 个），
 * 版式可预期比"自动算出来的自然聚簇"更重要；而且固定版式让同样的输入
 * 每次生成的位置一致，增量合并（重新生成不丢手工位置）才有意义。
 *
 * 只有"加工→加工"且逆着编号方向的数据流被判定为回边（反馈），
 * 生成器会给它们改用曲线，避免和正向流抢同一条走廊。
 */

export type DfdLayoutKind = 'external' | 'process' | 'store'

export interface DfdLayoutNode {
  id: string
  w: number
  h: number
  kind: DfdLayoutKind
  /** 处理/数据存储的编号（1 / D1），用于按编号排序 */
  code?: string
}

export interface DfdLayoutEdge {
  from: string
  to: string
}

export interface DfdLayoutResult {
  /** 节点 id → 左上角坐标 */
  positions: Map<string, { x: number; y: number }>
  /** 被判定为回边的 `from->to`（生成器会改用曲线） */
  backEdges: Set<string>
}

/** 同一排加工之间的水平间距 */
const PROCESS_GAP = 96
/** 加工行与数据存储行之间的垂直间距 */
const STORE_TOP_GAP = 104
/** 同一行数据存储之间的最小间距 */
const STORE_GAP = 36
/** 外部实体列与加工区的水平间距 */
const COLUMN_GAP = 150
/** 同一列外部实体之间的垂直间距 */
const EXTERNAL_GAP = 36

const codeIndex = (code: string | undefined): number => {
  const n = Number((code ?? '').replace(/^[A-Za-z]+/, ''))
  return Number.isFinite(n) ? n : 0
}

export function layoutDfd(nodes: DfdLayoutNode[], edges: DfdLayoutEdge[]): DfdLayoutResult {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const valid = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to)
  const positions = new Map<string, { x: number; y: number }>()
  const backEdges = new Set<string>()

  const processes = nodes.filter((n) => n.kind === 'process').sort((a, b) => codeIndex(a.code) - codeIndex(b.code))
  const stores = nodes.filter((n) => n.kind === 'store')
  const externals = nodes.filter((n) => n.kind === 'external')

  if (processes.length === 0) {
    // 没有加工时退化成两列（外部实体 | 数据存储），至少不会叠在一起
    let y = 0
    for (const n of [...externals, ...stores]) {
      const x = n.kind === 'external' ? 0 : 220
      positions.set(n.id, { x, y })
      y += n.h + EXTERNAL_GAP
    }
    return { positions, backEdges }
  }

  // ---- 1) 加工行：按编号从左到右 ----
  const processIndex = new Map<string, number>()
  let cursor = 0
  processes.forEach((p, i) => {
    processIndex.set(p.id, i)
    positions.set(p.id, { x: cursor, y: 0 })
    cursor += p.w + PROCESS_GAP
  })
  const processRowW = cursor - PROCESS_GAP
  const processH = Math.max(...processes.map((p) => p.h))

  // ---- 2) 外部实体：按"平均连到第几个加工"分左右列 ----
  // 不能简单地"只发→左 / 只收→右"：用户 → 1.3 广告发布 这种跨到最右加工的流，
  // 放在左列会横穿 1.1 / 1.2 两个盒子。按平均连接位置分列，流才短。
  const left: DfdLayoutNode[] = []
  const right: DfdLayoutNode[] = []
  const none: DfdLayoutNode[] = []
  const mid = (processes.length - 1) / 2
  for (const ext of externals) {
    const idxs: number[] = []
    for (const e of valid) {
      if (e.from === ext.id && processIndex.has(e.to)) idxs.push(processIndex.get(e.to)!)
      if (e.to === ext.id && processIndex.has(e.from)) idxs.push(processIndex.get(e.from)!)
    }
    if (idxs.length === 0) none.push(ext)
    else {
      const avg = idxs.reduce((a, b) => a + b, 0) / idxs.length
      ;(avg <= mid ? left : right).push(ext)
    }
  }
  none.forEach((n, i) => (i % 2 === 0 ? left : right).push(n))
  const extW = Math.max(...externals.map((n) => n.w), 0)
  const leftX = -extW - COLUMN_GAP
  const rightX = processRowW + COLUMN_GAP
  const placeExternalColumn = (list: DfdLayoutNode[], x: number): void => {
    if (list.length === 0) return
    const totalH = list.reduce((sum, n) => sum + n.h, 0) + (list.length - 1) * EXTERNAL_GAP
    // 以加工行的垂直中心为基准居中
    let y = processH / 2 - totalH / 2
    for (const n of list) {
      positions.set(n.id, { x, y: Math.round(y) })
      y += n.h + EXTERNAL_GAP
    }
  }
  placeExternalColumn(left, leftX)
  placeExternalColumn(right, rightX)

  // ---- 3) 数据存储：放在加工行下方，横向对齐到"与它相连的加工"的平均位置 ----
  const storeX = new Map<string, number>()
  for (const s of stores) {
    const idxs: number[] = []
    for (const e of valid) {
      if (e.from === s.id && processIndex.has(e.to)) idxs.push(processIndex.get(e.to)!)
      if (e.to === s.id && processIndex.has(e.from)) idxs.push(processIndex.get(e.from)!)
    }
    const avg = idxs.length ? idxs.reduce((a, b) => a + b, 0) / idxs.length : (processes.length - 1) / 2
    const near = processes[Math.min(processes.length - 1, Math.max(0, Math.round(avg)))]
    const center = (positions.get(near.id)?.x ?? 0) + near.w / 2
    storeX.set(s.id, center - s.w / 2)
  }
  // 同一行从左到右排，撞上了就往右让（保证互不重叠）
  const orderedStores = [...stores].sort((a, b) => (storeX.get(a.id) ?? 0) - (storeX.get(b.id) ?? 0))
  let lastRight = -Infinity
  const storeY = processH + STORE_TOP_GAP
  for (const s of orderedStores) {
    let x = storeX.get(s.id) ?? 0
    if (x < lastRight + STORE_GAP) x = lastRight + STORE_GAP
    positions.set(s.id, { x: Math.round(x), y: storeY })
    lastRight = x + s.w
  }

  // ---- 4) 回边：加工→加工且逆着编号方向（编号大 → 编号小） ----
  for (const e of valid) {
    const from = processIndex.get(e.from)
    const to = processIndex.get(e.to)
    if (from !== undefined && to !== undefined && to <= from) backEdges.add(`${e.from}->${e.to}`)
  }

  return { positions, backEdges }
}
