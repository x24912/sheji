import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import type { Relationship } from '../parsers/fkInfer'
import type { Table } from '../parsers/sqlParser'
import { resolveOverlaps } from '../layout/polish'

export interface ErGenInput {
  tables: Table[]
  relationships: Relationship[]
  settings: DiagramSettings
  title?: string
}

/** 基数 → 实体侧标注 */
function cardMark(card: '1:1' | '1:N' | 'N:M', side: 'from' | 'to'): string {
  if (card === '1:1') return '1'
  if (card === '1:N') return side === 'from' ? '1' : 'N'
  return side === 'from' ? 'N' : 'M'
}

/**
 * 联系没有联系名时的兜底文字。
 * 外键/命名推断出来的关系本来就没有语义联系名，但 Chen 氏图里菱形内必须写字
 * （空菱形既读不出语义也不好看），所以优先用子表的外键字段名，最后退到"关联"。
 */
function relColumnHint(rel: Relationship, tables: Table[]): string | undefined {
  const child = tables.find((t) => t.name === rel.to)
  const parent = tables.find((t) => t.name === rel.from)
  if (!child || !parent) return undefined
  const col = child.columns.find((c) => c.foreign && c.refTable === parent.name)
  return col?.name
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/**
 * E-R 总图生成（Chen 氏）：实体=矩形、属性=椭圆、联系=菱形，连线标注 1:1 / 1:N / N:M
 *
 * 布局步骤：
 * 1. 实体环形均匀排布，半径由"每个实体的属性扇形要多宽"反推（而不是拍脑袋的弦长公式）
 * 2. 联系放在两端实体连线的中点，与实体/其他联系冲突时沿垂直方向推开
 * 3. 属性按"每个实体独享一个扇区"朝外铺开，扇区里放不下就往外再加一层
 * 4. 收尾只挪属性消除残余重叠，并把属性约束回自己的扇区
 */
export function generateErTotal(input: ErGenInput): Diagram {
  const { tables, relationships, settings, title = 'E-R 总图' } = input
  const nodes: Node[] = []
  const edges: Edge[] = []

  const entityNodes: Node[] = []
  const relationNodes: Node[] = []
  const attrNodes: Node[] = []

  const tableByName = new Map(tables.map((t) => [t.name, t]))
  /** 表名 → 实体节点 id（关系边与布局必须用节点 id 而非表名） */
  const entityIdByName = new Map<string, string>()

  // 1. 实体节点
  for (const t of tables) {
    const node: Node = {
      id: nanoid(8),
      type: 'entity',
      label: t.comment ? `${t.name}\n${t.comment}` : t.name,
      x: 0,
      y: 0,
      w: settings.entityW,
      h: settings.entityH,
      data: { pk: t.pk },
      sourceKey: `table:${t.name}`
    }
    entityNodes.push(node)
    entityIdByName.set(t.name, node.id)
    nodes.push(node)
  }

  // 2. 联系（菱形）节点
  const relConnections: Array<{ rel: Node; fromTable: string; toTable: string; card: Relationship['cardinality'] }> = []
  for (const rel of relationships) {
    const fromTable = tableByName.get(rel.from)
    const toTable = tableByName.get(rel.to)
    if (!fromTable || !toTable) continue
    const relNode: Node = {
      id: nanoid(8),
      type: 'relation',
      label: rel.label ?? relColumnHint(rel, tables) ?? '关联',
      x: 0,
      y: 0,
      w: Math.max(settings.entityW * 0.7, 50),
      h: Math.max(settings.entityH * 0.7, 40),
      sourceKey: `relation:${rel.from}-${rel.to}`
    }
    relationNodes.push(relNode)
    nodes.push(relNode)
    relConnections.push({ rel: relNode, fromTable: rel.from, toTable: rel.to, card: rel.cardinality })
  }

  // 3. 属性（椭圆）节点
  const attrsByTable = new Map<string, Node[]>()
  /** 属性 id → 归属实体 id（收尾的扇区约束要用） */
  const attrOwner = new Map<string, string>()
  if (settings.showAttributes) {
    for (const t of tables) {
      const list: Node[] = []
      const ownerId = entityIdByName.get(t.name)
      for (const col of t.columns) {
        const node: Node = {
          id: nanoid(8),
          type: 'attribute',
          label: col.name,
          x: 0,
          y: 0,
          w: settings.attrW,
          h: settings.attrH,
          data: { pk: col.primary || t.pk.includes(col.name), fk: col.foreign },
          sourceKey: `field:${t.name}.${col.name}`
        }
        list.push(node)
        attrNodes.push(node)
        nodes.push(node)
        if (ownerId) attrOwner.set(node.id, ownerId)
      }
      attrsByTable.set(t.name, list)
    }
  }

  // ---- 4. 布局 ----
  const n = entityNodes.length
  const maxW = entityNodes.length > 0 ? Math.max(...entityNodes.map((e) => e.w)) : settings.entityW
  const maxH = entityNodes.length > 0 ? Math.max(...entityNodes.map((e) => e.h)) : settings.entityH
  const showAttr = settings.showAttributes

  /** 实体 id → 环上"朝外"基准角（属性摆放与扇区约束共用同一份，避免两处算法打架） */
  const baseAngleById = new Map<string, number>()
  /** 属性扇形的基准半径：以最宽实体为准，贴着实体放 */
  const attrFanR = showAttr ? maxW / 2 + 30 : 0
  /**
   * 相邻两层的径向间距，必须 ≥ 属性椭圆的高。
   * 否则"同一角度、不同层"的两个属性会径向重叠（实测 2024px² 的压字）。
   */
  const layerStep = settings.attrH + 8
  /** 扇区内可用角度占整扇区的比例（边界留余量） */
  const SECTOR_FILL = 0.86
  /** 同一层里两个属性之间要留的横向间距 */
  const ATTR_INLINE_GAP = 10

  /** 每个实体分到的角度 */
  const sectorOf = (count: number): number => (count <= 1 ? Math.PI * 2 : (Math.PI * 2) / count)

  /** 在半径 r 的层上能排下几个属性（弧长除以所需横向间距） */
  const perLayerAt = (r: number, usable: number): number =>
    Math.max(1, Math.floor((usable * r) / (settings.attrW + ATTR_INLINE_GAP)))

  /**
   * 把实体的属性铺进自己的扇区。
   *
   * 两个必须避开的坑：
   *  ① 层与层不能靠"旋转角度"错开 —— 旧实现用 `2π·layer/layers` 转，
   *     3 层时第三层直接转到 120° 外，跑到隔壁实体地盘上（实测偏离扇区 120°）。
   *     层次之间靠径向错开就够了。
   *  ② 每层能放几个要按【该层自己的半径】算弧长 —— 用基准半径估算会偏乐观，
   *     外层实际间距比预算小，相邻实体的属性就会互相压住。
   */
  const layoutFan = (count: number, usable: number, baseAngle: number): Array<{ dx: number; dy: number }> => {
    const out: Array<{ dx: number; dy: number }> = []
    let placed = 0
    let layer = 0
    while (placed < count && layer < 12) {
      const r = attrFanR + layer * layerStep
      const perLayer = perLayerAt(r, usable)
      const items = Math.min(perLayer, count - placed)
      // 只在"实际用到的那段角度"里均分，避免每层都铺满整个扇区而显得稀
      const span = items <= 1 ? 0 : Math.min(usable, ((items - 1) * (settings.attrW + ATTR_INLINE_GAP)) / r)
      for (let i = 0; i < items; i++) {
        const t = items === 1 ? 0 : i / (items - 1) - 0.5
        const a = baseAngle + t * span
        out.push({ dx: Math.cos(a) * r, dy: Math.sin(a) * r })
      }
      placed += items
      layer++
    }
    return out
  }

  let ringCenter: { x: number; y: number } | null = null

  if (n > 0) {
    const sector = sectorOf(n)
    const usable = sector * SECTOR_FILL

    /** 扇形实际能铺多远（模拟逐层排布，得到真正的扇形外沿半径） */
    const fanReach = (attrCount: number): number => {
      if (!showAttr || attrCount <= 0) return 0
      let placed = 0
      let layer = 0
      let reach = attrFanR
      while (placed < attrCount && layer < 12) {
        const r = attrFanR + layer * layerStep
        placed += perLayerAt(r, usable)
        reach = r
        layer++
      }
      return reach
    }

    const maxAttrCount = showAttr ? Math.max(1, ...tables.map((t) => t.columns.length)) : 0
    const fanOuter = fanReach(maxAttrCount)
    // 扇形在最外层的切向宽度；环上相邻实体中心距 2R·sin(π/n) 要容得下两家扇形
    const fanWidth = showAttr ? usable * fanOuter + settings.attrW : maxW
    /**
     * 环半径。
     *
     * 单表（n === 1）必须单独处理：`Math.sin(Math.PI / 1)` 在浮点下不是 0 而是
     * 约 1.2e-16，直接拿它做除数会把半径放大到 1e18 量级，实体坐标随之变成天文数字
     * —— 图形被推到屏幕外、双击也点不到（实测 nodeX0 = 2.5e18）。
     * 只有一个实体时本来就不需要"环"，半径取 0、实体居中即可。
     */
    const ringR =
      n <= 1
        ? 0
        : Math.round(Math.max((fanWidth + 40) / (2 * Math.sin(Math.PI / n)), maxH / 2 + 30, 130))
    // 单实体时 ringR=0，留出足够边距让扇形（属性）完整落在画布内
    const cx = Math.max(ringR, fanOuter) + fanOuter / 2 + 60
    const cy = Math.max(ringR, fanOuter) + fanOuter / 2 + 60
    ringCenter = { x: cx, y: cy }
    entityNodes.forEach((e, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
      e.x = Math.round(cx + ringR * Math.cos(angle) - e.w / 2)
      e.y = Math.round(cy + ringR * Math.sin(angle) - e.h / 2)
      baseAngleById.set(e.id, angle)
    })

    // 4.2 联系放在两实体连线中点（与实体/其他联系重叠时沿垂直方向推开）
    const placedRels: Rect[] = []
    for (const rc of relConnections) {
      const f = entityNodes.find((x) => x.id === entityIdByName.get(rc.fromTable))
      const t = entityNodes.find((x) => x.id === entityIdByName.get(rc.toTable))
      if (!f || !t) continue
      const fc = { x: f.x + f.w / 2, y: f.y + f.h / 2 }
      const tc = { x: t.x + t.w / 2, y: t.y + t.h / 2 }
      let mx = (fc.x + tc.x) / 2
      let my = (fc.y + tc.y) / 2
      // 垂直方向单位向量（推开时垂直于连线）
      const dx = tc.x - fc.x
      const dy = tc.y - fc.y
      const len = Math.hypot(dx, dy) || 1
      const nx = -dy / len
      const ny = dx / len
      const blockers = (): Rect[] => [
        ...entityNodes.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })),
        ...placedRels
      ]
      const relRect: Rect = { x: mx - rc.rel.w / 2, y: my - rc.rel.h / 2, w: rc.rel.w, h: rc.rel.h }
      if (blockers().some((r) => overlap(r, relRect))) {
        let off = 14
        let direction = 1
        while (off < 320) {
          const rx: Rect = {
            x: mx + nx * off * direction - rc.rel.w / 2,
            y: my + ny * off * direction - rc.rel.h / 2,
            w: rc.rel.w,
            h: rc.rel.h
          }
          if (!blockers().some((r) => overlap(r, rx))) {
            mx += nx * off * direction
            my += ny * off * direction
            break
          }
          off += 14
          direction = direction === 1 ? -1 : 1
        }
      }
      rc.rel.x = Math.round(mx - rc.rel.w / 2)
      rc.rel.y = Math.round(my - rc.rel.h / 2)
      placedRels.push({ x: rc.rel.x, y: rc.rel.y, w: rc.rel.w, h: rc.rel.h })
    }

    // 4.4 属性：每个实体在自己的扇区里朝外铺开
    if (showAttr) {
      for (const entity of entityNodes) {
        const table = tableByName.get(entity.label.split('\n')[0])
        if (!table) continue
        const attrs = attrsByTable.get(table.name) ?? []
        if (attrs.length === 0) continue
        const ec = { x: entity.x + entity.w / 2, y: entity.y + entity.h / 2 }
        const baseAngle = baseAngleById.get(entity.id) ?? -Math.PI / 2
        const offsets = layoutFan(attrs.length, usable, baseAngle)
        attrs.forEach((a, i) => {
          const off = offsets[i]
          if (!off) return
          a.x = Math.round(ec.x + off.dx - a.w / 2)
          a.y = Math.round(ec.y + off.dy - a.h / 2)
        })
      }
    }
  }

  // ---- 4.5 收尾：只挪动属性节点消除残余重叠（实体/联系位置保持不变）----
  //
  // 关键约束：属性必须待在自己实体的扇区内，否则推挤会把它沿切向挤到隔壁扇区，
  // 观感上就是"属性挂错了表"。
  const halfSector = (sectorOf(n) * SECTOR_FILL) / 2
  const entityCenterById = new Map(entityNodes.map((e) => [e.id, { x: e.x + e.w / 2, y: e.y + e.h / 2 }]))
  resolveOverlaps(nodes, {
    movable: (nd) => nd.type === 'attribute',
    gap: 14,
    maxShift: 260,
    constrain:
      attrOwner.size === 0 || !ringCenter
        ? undefined
        : (nd: Node) => {
            const ownerId = attrOwner.get(nd.id)
            const oc = ownerId ? entityCenterById.get(ownerId) : null
            if (!oc) return { x: nd.x, y: nd.y }
            const baseAngle = (ownerId ? baseAngleById.get(ownerId) : undefined) ?? -Math.PI / 2
            const c = { x: nd.x + nd.w / 2, y: nd.y + nd.h / 2 }
            const dx = c.x - oc.x
            const dy = c.y - oc.y
            const raw = Math.atan2(dy, dx)
            const diff = Math.atan2(Math.sin(raw - baseAngle), Math.cos(raw - baseAngle))
            const r = Math.max(
              attrFanR,
              Math.min(attrFanR + layerStep * 6, Math.hypot(dx, dy) || attrFanR)
            )
            const ang = baseAngle + Math.max(-halfSector, Math.min(halfSector, diff))
            return {
              x: Math.round(oc.x + Math.cos(ang) * r - nd.w / 2),
              y: Math.round(oc.y + Math.sin(ang) * r - nd.h / 2)
            }
          }
  })

  // ---- 5. 边 ----
  // 实体-联系-实体（基数标注）
  for (const rc of relConnections) {
    const fromId = entityIdByName.get(rc.fromTable)
    const toId = entityIdByName.get(rc.toTable)
    if (!fromId || !toId) continue
    edges.push({
      id: nanoid(8),
      from: fromId,
      to: rc.rel.id,
      cardinality: cardMark(rc.card, 'from'),
      sourceKey: `edge:${rc.fromTable}-${rc.toTable}#from`
    })
    edges.push({
      id: nanoid(8),
      from: rc.rel.id,
      to: toId,
      cardinality: cardMark(rc.card, 'to'),
      sourceKey: `edge:${rc.fromTable}-${rc.toTable}#to`
    })
  }
  // 实体 → 属性
  for (const entity of entityNodes) {
    const table = tableByName.get(entity.label.split('\n')[0])
    if (!table) continue
    for (const a of attrsByTable.get(table.name) ?? []) {
      edges.push({ id: nanoid(8), from: entity.id, to: a.id, sourceKey: `edge:${table.name}.${a.label}` })
    }
  }

  // 平移到正坐标
  let minX = Infinity
  let minY = Infinity
  for (const nd of nodes) {
    minX = Math.min(minX, nd.x)
    minY = Math.min(minY, nd.y)
  }
  if (Number.isFinite(minX)) {
    const ox = Math.max(80 - minX, 0)
    const oy = Math.max(80 - minY, 0)
    for (const nd of nodes) {
      nd.x += ox
      nd.y += oy
    }
  }

  return {
    id: `erTotal-${Date.now()}`,
    kind: 'erTotal',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
