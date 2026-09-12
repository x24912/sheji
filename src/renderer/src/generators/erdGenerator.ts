import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import type { Relationship } from '../parsers/fkInfer'
import type { Table } from '../parsers/sqlParser'
import { densityFactor } from '../layout/erLayout'
import { estimateTextWidth } from '../utils/text'

export interface ErdInput {
  tables: Table[]
  relationships: Relationship[]
  settings: DiagramSettings
  title?: string
}

interface TableNodeInfo {
  node: Node
  name: string
}

/** 按表名/字段的实际文字宽度估算表宽（中文按 1em，西文按 0.56em） */
function estimateWidth(table: Table, minW: number, showType: boolean, fontSize: number): number {
  let maxW = estimateTextWidth(table.name, fontSize) + 20
  for (const col of table.columns) {
    const nameW = estimateTextWidth(col.name, Math.max(9, fontSize - 1)) + 20
    const typeW = showType ? estimateTextWidth(col.type, Math.max(8, fontSize - 2)) + 12 : 0
    const markW = col.primary || col.foreign ? 36 : 0
    maxW = Math.max(maxW, nameW + typeW + markW)
  }
  return Math.max(minW, Math.min(maxW + 16, 460))
}

/**
 * ERD 表关系图：表格矩形（表头 + 字段行）+ 连线。
 * 布局：按关系 BFS 分层，方向 左→右 / 上→下 可切换。
 */
export function generateErd(input: ErdInput): Diagram {
  const { tables, relationships, settings, title = 'ERD 表关系图' } = input
  const nodes: Node[] = []
  const edges: Edge[] = []

  const tableInfos: TableNodeInfo[] = tables.map((t) => {
    const w = estimateWidth(t, settings.tableMinW, settings.showFieldType, settings.fontSize)
    const h = 28 + t.columns.length * settings.rowH + 8
    return {
      name: t.name,
      node: {
        id: nanoid(8),
        type: 'table',
        label: t.comment ? `${t.name}（${t.comment}）` : t.name,
        x: 0,
        y: 0,
        w,
        h,
        data: {
          fields: t.columns.map((c) => ({
            name: c.name,
            type: c.type,
            pk: c.primary || t.pk.includes(c.name),
            fk: c.foreign
          }))
        },
        sourceKey: `table:${t.name}`
      }
    }
  })
  nodes.push(...tableInfos.map((ti) => ti.node))

  const nodeByName = new Map(tableInfos.map((ti) => [ti.name, ti.node]))

  // 连线（去重）
  const seen = new Set<string>()
  for (const rel of relationships) {
    const key = `${rel.from}->${rel.to}`
    if (seen.has(key)) continue
    seen.add(key)
    const from = nodeByName.get(rel.from)
    const to = nodeByName.get(rel.to)
    if (from && to) {
      edges.push({
        id: nanoid(8),
        from: from.id,
        to: to.id,
        label: rel.cardinality === '1:1' ? '1:1' : rel.cardinality === '1:N' ? '1:N' : 'N:M',
        dashed: rel.source === 'infer',
        sourceKey: `rel:${key}`
      })
    }
  }

  // BFS 分层
  const layers: string[][] = []
  const visited = new Set<string>()
  const adj = new Map<string, string[]>()
  for (const ti of tableInfos) adj.set(ti.name, [])
  for (const rel of relationships) {
    if (nodeByName.has(rel.from) && nodeByName.has(rel.to)) {
      adj.get(rel.from)!.push(rel.to)
      adj.get(rel.to)!.push(rel.from)
    }
  }

  const queue: Array<{ name: string; layer: number }> = []
  for (const ti of tableInfos) {
    if (!visited.has(ti.name)) {
      queue.push({ name: ti.name, layer: layers.length })
      visited.add(ti.name)
      while (queue.length > 0) {
        const cur = queue.shift()!
        while (layers.length <= cur.layer) layers.push([])
        layers[cur.layer].push(cur.name)
        for (const next of adj.get(cur.name) ?? []) {
          if (!visited.has(next)) {
            visited.add(next)
            queue.push({ name: next, layer: cur.layer + 1 })
          }
        }
      }
    }
  }

  const lr = settings.erdDirection === 'lr'
  const df = densityFactor(settings.density)
  const mainGap = (lr ? settings.colGap : settings.rowGap) * df
  const subGap = (lr ? settings.rowGap : settings.colGap) * df

  // ---- 层内排序：交叉削减（Sugiyama 的重心启发式）----
  // 旧实现按建表顺序把表塞进各层，goods→order_items 这类跨层边会横穿
  // 途中无关的表。这里按"相邻层邻居的平均次序"反复重排，把交叉降到很低。
  const layerIndexOf = new Map<string, number>()
  layers.forEach((layer, li) => layer.forEach((name) => layerIndexOf.set(name, li)))

  /** 该节点在参考层里所有邻居的平均次序（没有邻居时返回 NaN，保持原位） */
  const barycenter = (name: string, refLayer: number): number => {
    let sum = 0
    let count = 0
    for (const nb of adj.get(name) ?? []) {
      if (layerIndexOf.get(nb) !== refLayer) continue
      sum += layers[refLayer].indexOf(nb)
      count++
    }
    return count === 0 ? Number.NaN : sum / count
  }

  for (let pass = 0; pass < 4; pass++) {
    const down = pass % 2 === 0
    const seq = down
      ? layers.map((_, i) => i).slice(1)
      : layers
          .map((_, i) => i)
          .slice(0, -1)
          .reverse()
    for (const li of seq) {
      const ref = down ? li - 1 : li + 1
      const prevIndex = new Map(layers[li].map((name, i) => [name, i]))
      const scored = layers[li].map((name, i) => ({
        name,
        i,
        key: barycenter(name, ref)
      }))
      scored.sort((a, b) => {
        const ka = Number.isNaN(a.key) ? a.i : a.key
        const kb = Number.isNaN(b.key) ? b.i : b.key
        return ka !== kb ? ka - kb : prevIndex.get(a.name)! - prevIndex.get(b.name)!
      })
      layers[li] = scored.map((s) => s.name)
    }
  }

  const pos = new Map<string, { x: number; y: number }>()

  let mainCursor = 0
  for (const layer of layers) {
    let subCursor = 0
    let maxSub = 0
    for (const name of layer) {
      const ti = tableInfos.find((x) => x.name === name)!
      if (lr) {
        ti.node.x = mainCursor
        ti.node.y = subCursor
      } else {
        ti.node.x = subCursor
        ti.node.y = mainCursor
      }
      pos.set(name, { x: ti.node.x, y: ti.node.y })
      subCursor += (lr ? ti.node.h : ti.node.w) + subGap
      maxSub = Math.max(maxSub, lr ? ti.node.h : ti.node.w)
    }
    mainCursor += maxSub + mainGap
  }

  // 平移至正坐标
  let minX = Infinity
  let minY = Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
  }
  const ox = Math.max(60 - minX, 0)
  const oy = Math.max(60 - minY, 0)
  for (const n of nodes) {
    n.x += ox
    n.y += oy
  }

  return {
    id: `erd-${Date.now()}`,
    kind: 'erd',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
