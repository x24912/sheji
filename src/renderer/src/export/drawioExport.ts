import type { Diagram, Edge, Node } from '../types/diagram'
import { autoDirection, edgePath } from '../utils/geom'

/** XML 转义 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 节点类型 → draw.io style */
function nodeStyle(node: Node): string {
  const base = 'whiteSpace=wrap;html=1;'
  switch (node.type) {
    case 'entity':
    case 'process':
      return base + 'rounded=0;'
    case 'start':
    case 'end':
      return base + 'rounded=1;arcSize=50;'
    case 'attribute':
    case 'usecase':
      return base + 'ellipse;'
    case 'relation':
    case 'decision':
      return base + 'rhombus;'
    case 'io':
      return base + 'shape=parallelogram;perimeter=parallelogramPerimeter;'
    case 'exception':
      return base + 'shape=mxgraph.basic.5_point_star;direction=north;'
    case 'role':
      return base + 'shape=actor;'
    case 'system':
      return base + 'dashed=1;html=1;whiteSpace=wrap;'
    case 'table':
      return base + 'swimlane;childLayout=stackLayout;horizontal=1;startSize=26;'
    // ---- P1 图形库新增：映射到 draw.io 的标准图元，打开后还能继续精修 ----
    case 'subprocess':
      return base + 'shape=process;whiteSpace=wrap;'
    case 'database':
      return base + 'shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=15;'
    case 'document':
      return base + 'shape=document;boundedLbl=1;size=0.22;'
    case 'manualInput':
      return base + 'shape=manualInput;size=15;'
    case 'preparation':
      return base + 'shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;size=15;'
    case 'connector':
      return base + 'ellipse;aspect=fixed;'
    case 'annotation':
      return 'text;html=1;align=left;verticalAlign=middle;strokeColor=none;fillColor=none;'
    case 'swimlane':
      return base + 'swimlane;horizontal=1;startSize=26;dashed=1;'
    case 'text':
      return 'text;html=1;align=left;verticalAlign=middle;'
    default:
      return base
  }
}

/**
 * Diagram → draw.io（.drawio）mxGraph XML。
 * 导出后可用 draw.io 桌面版/网页版打开继续精修排版。
 */
export function diagramToDrawio(diagram: Diagram): string {
  const nodeMap = new Map(diagram.nodes.map((n) => [n.id, n]))
  const cells: string[] = []

  // 根 cell
  cells.push(
    '<mxCell id="0"/>',
    '<mxCell id="1" parent="0"/>'
  )

  let cellId = 2
  const nodeCell = new Map<string, number>()

  for (const n of diagram.nodes) {
    const id = String(cellId++)
    nodeCell.set(n.id, cellId - 1)
    const label = esc(n.label.replace(/\n/g, '<br>'))
    cells.push(
      `<mxCell id="${id}" value="${label}" style="${nodeStyle(n)}" vertex="1" parent="1"><mxGeometry x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" as="geometry"/></mxCell>`
    )
  }

  for (const e of diagram.edges) {
    const from = nodeMap.get(e.from)
    const to = nodeMap.get(e.to)
    if (!from || !to) continue
    const id = String(cellId++)
    const fromDir = e.direction?.from === 'auto' || !e.direction ? autoDirection(from, to) : e.direction.from
    const toDir = e.direction?.to === 'auto' || !e.direction ? autoDirection(to, from) : e.direction.to
    const pts = edgePath(from, to, fromDir, toDir)
    // 折线路径点：draw.io 要求一个 <Array as="points"> 内放多个 <mxPoint>（下方按需包裹）
    const innerPoints = pts
      .slice(1, -1)
      .map((p) => `<mxPoint x="${p.x}" y="${p.y}"/>`)
      .join('')
    const dashed = e.dashed || e.branch === 'include' || e.branch === 'extend' ? 'dashed=1;' : ''
    const label = e.cardinality ?? e.label ?? e.branch ?? ''
    // 走线方式：draw.io 的曲线就是 orthogonalLoop=0 + curved=1，直线则完全不要 edgeStyle。
    // 折点照旧按显式路径点带过去 —— P2 会真正写 waypoints，现在先把通路铺好。
    const routing = e.routing ?? 'orthogonal'
    const edgeStyle =
      routing === 'straight'
        ? `${dashed}rounded=0;`
        : routing === 'curved'
          ? `edgeStyle=orthogonalEdgeStyle;rounded=0;curved=1;jettySize=auto;${dashed}`
          : `edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;${dashed}`
    cells.push(
      `<mxCell id="${id}" value="${esc(label)}" style="${edgeStyle}" edge="1" parent="1" source="${nodeCell.get(e.from)}" target="${nodeCell.get(e.to)}"><mxGeometry relative="1" as="geometry">${innerPoints ? `<Array as="points">${innerPoints}</Array>` : ''}</mxGeometry></mxCell>`
    )
  }

  return (
    `<mxfile host="Diagram Studio" modified="${new Date().toISOString()}" agent="diagram-studio" version="21.0.0" type="device">` +
    `<diagram id="${diagram.id}" name="${esc(diagram.title)}">` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827" math="0" shadow="0">` +
    `<root>${cells.join('')}</root>` +
    `</mxGraphModel></diagram></mxfile>`
  )
}

export type { Edge, Node }
