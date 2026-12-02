import type { Diagram, Edge, Node } from '../types/diagram'
import { autoDirection, edgeArrowOf, edgeDashedOf, edgePath } from '../utils/geom'
import { resolveStyle, type StyleSkin } from '../theme/presets'

/** XML 转义 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 节点类型 → draw.io style（现代风保持 v0.9 原样，不加任何显式颜色） */
function baseNodeStyle(node: Node): string {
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
    // ---- P2 泳道 ----
    // startSize 必须等于画布上标题条的厚度（水平泳道 44 / 垂直泳道 38）：
    // draw.io 只认固定像素，这里若写成别的数，导出后标题条就比屏幕上宽或窄。
    //
    // 注意 horizontal 的含义与我们的命名【相反】：
    // mxGraph 的 horizontal 描述的是"标题条本身的方向"，不是泳道里流程的流向。
    //   horizontal=0 → 标题条竖向、贴在左边，startSize = 标题条【宽】
    //   horizontal=1 → 标题条横向、贴在上边，startSize = 标题条【高】
    // 我们的 swimlaneH 是"流程横向走、标题条在左（44 宽）"，对应 horizontal=0；
    // swimlaneV 是"流程纵向走、标题条在上（38 高）"，对应 horizontal=1。
    // 这里写反的话，厚度 44 会被用到竖向，导出后标题条明显变形。
    case 'swimlaneH':
      return base + 'swimlane;horizontal=0;startSize=44;'
    case 'swimlaneV':
      return base + 'swimlane;horizontal=1;startSize=38;'
    // 数据流图：draw.io 没有"编号表头"的一等图元，用直角矩形 + 标题文字近似；
    // 编号由 diagramToDrawio 拼进 value（打开后仍然读得出 1 / D1）。
    case 'external':
    case 'dfdProcess':
    case 'dataStore':
      return base + 'rounded=0;'
    case 'text':
      return 'text;html=1;align=left;verticalAlign=middle;'
    default:
      return base
  }
}

/**
 * 论文线稿风在 draw.io 里的显式覆盖。
 *
 * draw.io 自己有一套默认配色（白底黑线也算接近），但字体、表头底色、泳道底色
 * 都跟屏幕不一样；不写死就会出现"导出后表头变蓝、泳道标题条变白"的漂移。
 * 现代风不加这些字段，保持 v0.9 的导出结果一个字节都不变。
 */
function paperOverrides(node: Node, skin: StyleSkin): string {
  if (node.type === 'text' || node.type === 'annotation') {
    return 'strokeColor=none;fillColor=none;fontColor=#000000;'
  }
  let out = 'strokeColor=#000000;fillColor=#ffffff;fontColor=#000000;'
  if (node.type === 'table') out += 'swimlaneFillColor=#ffffff;'
  if (node.type === 'swimlaneH' || node.type === 'swimlaneV') out += 'swimlaneFillColor=#f2f2f2;'
  out += `fontFamily=SimSun;fontSize=${skin.font.size};`
  return out
}

function nodeStyle(node: Node, skin: StyleSkin): string {
  const base = baseNodeStyle(node)
  return skin.monochrome ? base + paperOverrides(node, skin) : base
}

/**
 * Diagram → draw.io（.drawio）mxGraph XML。
 * 导出后可用 draw.io 桌面版/网页版打开继续精修排版。
 */
export function diagramToDrawio(diagram: Diagram): string {
  const nodeMap = new Map(diagram.nodes.map((n) => [n.id, n]))
  const skin = resolveStyle(diagram.settings.style)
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
    // DFD 的编号（处理 1 / 数据存储 D1）draw.io 没有独立字段，拼进标题里带着走
    const code = typeof n.data?.code === 'string' ? n.data.code : ''
    const label = esc((code ? `${code} ` : '') + n.label.replace(/\n/g, '<br>'))
    cells.push(
      `<mxCell id="${id}" value="${label}" style="${nodeStyle(n, skin)}" vertex="1" parent="1"><mxGeometry x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" as="geometry"/></mxCell>`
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
    // 线型与箭头都问 geom 的判定函数，缺省规则（旧边只有虚线才带箭头）只在这一处定义，
    // 导出层自己再写一份 dashed 判断，迟早会和画布/其它导出走岔。
    const dashed = edgeDashedOf(e) ? 'dashed=1;' : ''
    const arrow = edgeArrowOf(e)
    // draw.io 的 mxGraph 默认是 endArrow=classic，所以"没有箭头"必须显式写 none，
    // 否则实线连线在 draw.io 里会自己长出箭头，和画布上看到的不是一张图。
    const arrowStyle =
      arrow === 'end'
        ? 'endArrow=classic;startArrow=none;'
        : arrow === 'start'
          ? 'endArrow=none;startArrow=classic;'
          : arrow === 'both'
            ? 'endArrow=classic;startArrow=classic;'
            : 'endArrow=none;startArrow=none;'
    const label = e.cardinality ?? e.label ?? e.branch ?? ''
    // 走线方式：draw.io 的曲线就是 orthogonalLoop=0 + curved=1，直线则完全不要 edgeStyle。
    // 折点照旧按显式路径点带过去 —— P2 会真正写 waypoints，现在先把通路铺好。
    const routing = e.routing ?? 'orthogonal'
    const edgeStyle =
      (routing === 'straight'
        ? `${dashed}rounded=0;${arrowStyle}`
        : routing === 'curved'
          ? `edgeStyle=orthogonalEdgeStyle;rounded=0;curved=1;jettySize=auto;${dashed}${arrowStyle}`
          : `edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;${dashed}${arrowStyle}`) +
      // 线稿风：draw.io 的连线默认是深蓝灰，不写死就会和屏幕上的纯黑不一致
      (skin.monochrome ? `strokeColor=${skin.edge};fontColor=${skin.edge};fontFamily=SimSun;fontSize=${skin.font.size};` : '')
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
