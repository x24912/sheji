import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import type { Relationship } from '../parsers/fkInfer'
import type { Table } from '../parsers/sqlParser'
import { densityFactor, layoutAttributesAround } from '../layout/erLayout'
import { resolveOverlaps } from '../layout/polish'

export interface ErSingleInput {
  tables: Table[]
  relationships: Relationship[]
  settings: DiagramSettings
  /** 要生成的表名 */
  tableName: string
  title?: string
}

function cardMark(card: '1:1' | '1:N' | 'N:M', side: 'from' | 'to'): string {
  if (card === '1:1') return '1'
  if (card === '1:N') return side === 'from' ? '1' : 'N'
  return side === 'from' ? 'N' : 'M'
}

/**
 * 分 E-R 图：选定实体的全部属性（椭圆外挂）+ 直接关联的联系与相邻实体（仅名称）
 */
export function generateErSingle(input: ErSingleInput): Diagram {
  const { tables, relationships, settings, tableName, title = `分 E-R 图：${tableName}` } = input
  const table = tables.find((t) => t.name === tableName)
  if (!table) {
    return {
      id: `erSingle-${Date.now()}`,
      kind: 'erSingle',
      title,
      nodes: [],
      edges: [],
      settings: { ...settings }
    }
  }

  const nodes: Node[] = []
  const edges: Edge[] = []
  const gap = 24
  const colGap = settings.edgeLen

  // 实体（中心）
  const entity: Node = {
    id: nanoid(8),
    type: 'entity',
    label: table.comment ? `${table.name}\n${table.comment}` : table.name,
    x: 0,
    y: 0,
    w: settings.entityW,
    h: settings.entityH,
    data: { pk: table.pk }
  }
  nodes.push(entity)

  // 属性（左右两列）
  const attrNodes: Node[] = table.columns.map((col) => ({
    id: nanoid(8),
    type: 'attribute',
    label: col.name,
    x: 0,
    y: 0,
    w: settings.attrW,
    h: settings.attrH,
    data: { pk: col.primary || table.pk.includes(col.name), fk: col.foreign }
  }))
  nodes.push(...attrNodes)

  const placed = layoutAttributesAround(
    entity,
    attrNodes.map((a) => ({ id: a.id, w: a.w, h: a.h })),
    gap,
    colGap
  )
  for (const a of attrNodes) {
    const p = placed.get(a.id)
    if (p) {
      a.x = p.x
      a.y = p.y
      edges.push({ id: nanoid(8), from: entity.id, to: a.id })
    }
  }

  // 直接关联：联系 + 相邻实体
  const related = relationships.filter((r) => r.from === tableName || r.to === tableName)
  const relY = entity.y + entity.h + colGap * densityFactor(settings.density)
  const relW = Math.max(settings.entityW * 0.7, 50)
  const relH = Math.max(settings.entityH * 0.7, 40)

  related.forEach((rel, idx) => {
    const otherName = rel.from === tableName ? rel.to : rel.from
    const other = tables.find((t) => t.name === otherName)
    const relX = (idx - (related.length - 1) / 2) * (relW + settings.colGap)

    const relNode: Node = {
      id: nanoid(8),
      type: 'relation',
      label: rel.label ?? '联系',
      x: relX,
      y: relY,
      w: relW,
      h: relH
    }
    nodes.push(relNode)

    // 相邻实体（仅名称）
    const otherNode: Node = {
      id: nanoid(8),
      type: 'entity',
      label: other?.comment ? `${other.name}\n${other.comment}` : otherName,
      x: relX,
      y: relY + relH + colGap,
      w: settings.entityW,
      h: settings.entityH
    }
    nodes.push(otherNode)

    const isFrom = rel.from === tableName
    edges.push({
      id: nanoid(8),
      from: entity.id,
      to: relNode.id,
      cardinality: cardMark(rel.cardinality, isFrom ? 'from' : 'to')
    })
    edges.push({
      id: nanoid(8),
      from: relNode.id,
      to: otherNode.id,
      cardinality: cardMark(rel.cardinality, isFrom ? 'to' : 'from')
    })
  })

  // 属性列与下方联系/相邻实体冲突时，只微调属性位置（实体与联系保持不动）
  resolveOverlaps(nodes, { movable: (nd) => nd.type === 'attribute', gap: 14, maxShift: 160 })

  // 整体平移，保证坐标为正
  let minX = Infinity
  let minY = Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
  }
  const offsetX = Math.max(60 - minX, 0)
  const offsetY = Math.max(60 - minY, 0)
  for (const n of nodes) {
    n.x += offsetX
    n.y += offsetY
  }

  return {
    id: `erSingle-${Date.now()}`,
    kind: 'erSingle',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
