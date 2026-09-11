import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import type { Relationship } from '../parsers/fkInfer'
import type { Table } from '../parsers/sqlParser'
import { densityFactor } from '../layout/erLayout'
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

function overlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/**
 * E-R 总图生成（Chen 氏）：
 * 实体=矩形、属性=椭圆、联系=菱形，连线标注基数 1:1 / 1:N / N:M
 *
 * 布局逻辑（教科书式）：
 * 1. 实体按环形规则排布（间距均匀，视觉有序）
 * 2. 联系放在两端实体连线的中点（关系清晰、线条不交叉）
 * 3. 属性左右两列环绕实体，与实体/联系冲突时沿径向外推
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
      data: { pk: t.pk }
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
      label: rel.label ?? '',
      x: 0,
      y: 0,
      w: Math.max(settings.entityW * 0.7, 50),
      h: Math.max(settings.entityH * 0.7, 40)
    }
    relationNodes.push(relNode)
    nodes.push(relNode)
    relConnections.push({ rel: relNode, fromTable: rel.from, toTable: rel.to, card: rel.cardinality })
  }

  // 3. 属性（椭圆）节点
  const attrsByTable = new Map<string, Node[]>()
  if (settings.showAttributes) {
    for (const t of tables) {
      const list: Node[] = []
      for (const col of t.columns) {
        const node: Node = {
          id: nanoid(8),
          type: 'attribute',
          label: col.name,
          x: 0,
          y: 0,
          w: settings.attrW,
          h: settings.attrH,
          data: { pk: col.primary || t.pk.includes(col.name), fk: col.foreign }
        }
        list.push(node)
        attrNodes.push(node)
        nodes.push(node)
      }
      attrsByTable.set(t.name, list)
    }
  }

  // ---- 4. 布局 ----
  const df = densityFactor(settings.density)
  const n = entityNodes.length

  if (n > 0) {
    // 4.1 实体环形排布：弦长需容纳实体宽 + 两侧属性空间 + 属性列纵向高度
    const maxW = Math.max(...entityNodes.map((e) => e.w))
    const maxH = Math.max(...entityNodes.map((e) => e.h))
    const attrGap = 12
    const showAttr = settings.showAttributes
    // 单列属性高度（左右两列，取所有表中较大者）
    const maxAttrColH = showAttr
      ? Math.max(1, ...tables.map((t) => Math.ceil(Math.max(t.columns.length, 1) / 2) * (settings.attrH + attrGap)))
      : 0
    const attrExt = showAttr ? settings.attrW + settings.edgeLen * df : 0
    // 弦长：实体宽 + 两侧属性横向空间 + 相邻实体属性列纵向交错余量
    const chord = Math.max(
      maxW + 2 * attrExt + maxAttrColH * 0.8 + 70 * df,
      maxW + 2 * attrExt + 60
    )
    const R = n <= 1 ? 0 : Math.max(chord / (2 * Math.sin(Math.PI / n)), maxH / 2 + settings.edgeLen * df + settings.attrH)
    const cx = R + 160
    const cy = R + 160
    entityNodes.forEach((e, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
      e.x = Math.round(cx + R * Math.cos(angle) - e.w / 2)
      e.y = Math.round(cy + R * Math.sin(angle) - e.h / 2)
    })

    // 4.2 联系放在两实体连线中点（与实体/其他联系重叠时沿垂直方向推开）
    const placedRels: Array<{ x: number; y: number; w: number; h: number }> = []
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
      const blockers = () => [
        ...entityNodes.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })),
        ...placedRels
      ]
      const relRect = { x: mx - rc.rel.w / 2, y: my - rc.rel.h / 2, w: rc.rel.w, h: rc.rel.h }
      if (blockers().some((r) => overlap(r, relRect))) {
        let off = 14
        let direction = 1
        while (off < 300) {
          const rx = {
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
          // 两个方向都试
          off += 14
          direction = direction === 1 ? -1 : 1
        }
      }
      rc.rel.x = Math.round(mx - rc.rel.w / 2)
      rc.rel.y = Math.round(my - rc.rel.h / 2)
      placedRels.push({ x: rc.rel.x, y: rc.rel.y, w: rc.rel.w, h: rc.rel.h })
    }

    // 4.3 属性：左右两列环绕实体（左半左列、右半右列，垂直居中）
    const gap = 12
    const placedAttrs: Array<{ x: number; y: number; w: number; h: number }> = []
    const blockers = (): Array<{ x: number; y: number; w: number; h: number }> => [
      ...entityNodes.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })),
      ...relationNodes.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h })),
      ...placedAttrs
    ]
    for (const entity of entityNodes) {
      const table = tableByName.get(entity.label.split('\n')[0])
      if (!table) continue
      const attrs = attrsByTable.get(table.name) ?? []
      if (attrs.length === 0) continue
      const half = Math.ceil(attrs.length / 2)
      const left = attrs.slice(0, half)
      const right = attrs.slice(half)
      const placeCol = (list: Node[], side: 'left' | 'right'): void => {
        const totalH = list.length * (settings.attrH + gap) - gap
        let y = entity.y + entity.h / 2 - totalH / 2
        for (const a of list) {
          const x = side === 'left' ? entity.x - settings.edgeLen - a.w : entity.x + entity.w + settings.edgeLen
          // 冲突推挤：与实体/联系/其他属性重叠时沿实体中心方向外推
          const ec = { x: entity.x + entity.w / 2, y: entity.y + entity.h / 2 }
          let px = x
          let py = y
          const ddx = px + a.w / 2 - ec.x
          const ddy = py + a.h / 2 - ec.y
          const dl = Math.hypot(ddx, ddy) || 1
          let push = 0
          const rectA = { x: px, y: py, w: a.w, h: a.h }
          while (blockers().some((r) => r !== rectA && overlap(r, rectA)) && push < 400) {
            push += 14
            px = x + (ddx / dl) * push
            py = y + (ddy / dl) * push
            rectA.x = px
            rectA.y = py
          }
          a.x = Math.round(px)
          a.y = Math.round(py)
          placedAttrs.push({ x: a.x, y: a.y, w: a.w, h: a.h })
          edges.push({ id: nanoid(8), from: entity.id, to: a.id })
          y += settings.attrH + gap
        }
      }
      placeCol(left, 'left')
      placeCol(right, 'right')
    }
  }

  // ---- 4.4 属性重排：沿实体「朝外」方向呈扇形环绕 ----
  // 教科书式 E-R 图里属性是围绕实体铺开的，比左右两列更均匀，也更容易避开邻近实体。
  if (settings.showAttributes && entityNodes.length > 0) {
    const ringX = entityNodes.reduce((sum, e) => sum + e.x + e.w / 2, 0) / entityNodes.length
    const ringY = entityNodes.reduce((sum, e) => sum + e.y + e.h / 2, 0) / entityNodes.length
    const placedAttrRects: Array<{ x: number; y: number; w: number; h: number }> = []
    const staticRects = [
      ...entityNodes.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })),
      ...relationNodes.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }))
    ]
    for (const entity of entityNodes) {
      const table = tableByName.get(entity.label.split('\n')[0])
      if (!table) continue
      const attrs = attrsByTable.get(table.name) ?? []
      if (attrs.length === 0) continue
      const ec = { x: entity.x + entity.w / 2, y: entity.y + entity.h / 2 }
      const baseAngle = entityNodes.length > 1 ? Math.atan2(ec.y - ringY, ec.x - ringX) : -Math.PI / 2
      const baseR = Math.max(entity.w, entity.h) / 2 + settings.edgeLen * df + settings.attrH / 2 + 6
      const spread = Math.min((Math.PI * 4) / 5, Math.max(0.55, attrs.length * 0.32))
      attrs.forEach((a, i) => {
        const t = attrs.length === 1 ? 0 : i / (attrs.length - 1) - 0.5
        const angle = baseAngle + t * spread
        const dirX = Math.cos(angle)
        const dirY = Math.sin(angle)
        let extra = 0
        let rect = { x: 0, y: 0, w: a.w, h: a.h }
        for (;;) {
          const r = baseR + extra
          rect = {
            x: Math.round(ec.x + dirX * r - a.w / 2),
            y: Math.round(ec.y + dirY * r - a.h / 2),
            w: a.w,
            h: a.h
          }
          const blocked =
            staticRects.some((s) => overlap(s, rect)) || placedAttrRects.some((s) => overlap(s, rect))
          if (!blocked || extra >= 300) break
          extra += 16
        }
        a.x = rect.x
        a.y = rect.y
        placedAttrRects.push({ x: a.x, y: a.y, w: a.w, h: a.h })
      })
    }
  }

  // ---- 4.5 收尾：只挪动属性节点，消除残余重叠（实体/联系位置保持不变）----
  resolveOverlaps(nodes, { movable: (nd) => nd.type === 'attribute', gap: 14, maxShift: 220 })

  // ---- 5. 边：实体-联系-实体（基数标注）----
  for (const rc of relConnections) {
    const fromId = entityIdByName.get(rc.fromTable)
    const toId = entityIdByName.get(rc.toTable)
    if (!fromId || !toId) continue
    edges.push({
      id: nanoid(8),
      from: fromId,
      to: rc.rel.id,
      cardinality: cardMark(rc.card, 'from')
    })
    edges.push({
      id: nanoid(8),
      from: rc.rel.id,
      to: toId,
      cardinality: cardMark(rc.card, 'to')
    })
  }

  // 平移到正坐标
  let minX = Infinity
  let minY = Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
  }
  const ox = Math.max(80 - minX, 0)
  const oy = Math.max(80 - minY, 0)
  for (const n of nodes) {
    n.x += ox
    n.y += oy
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
