import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { FONT_FAMILIES } from '../types/diagram'
import { edgeRouteFor, pathCurve, pathD, pathStraight, placeEdgeLabels } from '../utils/geom'
import {
  EDGE_COLOR,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  SHADOW_FILTER_ID,
  STROKE_WIDTH,
  TABLE_ZEBRA,
  nodeTheme
} from '../theme/theme'
import {
  TABLE_HEADER_H,
  connectorCircle,
  cylinderPath,
  diamondPoints,
  documentPath,
  hexagonPoints,
  labelLayout,
  manualInputPoints,
  parallelogramPoints,
  pentagonPoints,
  pointsToString,
  shapeSpec,
  stickmanParts,
  subprocessBars
} from '../theme/shapeRegistry'
import { wrapTextByWidth } from '../utils/text'

/** SVG 转义 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fontFamily(s: DiagramSettings): string {
  return FONT_FAMILIES[s.fontFamily]
}

/** 导出物不应可拖拽/可选中（WPS、Illustrator、浏览器打开时都不会拖出虚影） */
const ND = ' draggable="false"'

/** 与画布一致的投影（导出后观感才和屏幕上一样） */
function shadowAttr(node: Node): string {
  return shapeSpec(node.type).shadow ? ` filter="url(#${SHADOW_FILTER_ID})"` : ''
}

function textEl(x: number, y: number, content: string, s: DiagramSettings, opts: { underline?: boolean; anchor?: 'middle' | 'start' | 'end'; size?: number; fill?: string; weight?: number; maxWidth?: number } = {}): string {
  const size = opts.size ?? s.fontSize
  const lines = opts.maxWidth ? wrapTextByWidth(content, opts.maxWidth, size) : content.split('\n')
  const lineH = size * 1.3
  const anchor = opts.anchor ?? 'middle'
  // 与画布一致：居中的多行文本按 0.35em 做基线补偿；左对齐文本（系统名/文本节点）不需要补偿，
  // 否则导出会比画布上低 0.35em，文字看起来"没贴住"左上角
  const baseShift = anchor === 'middle' ? size * 0.35 : 0
  const startY = y - ((lines.length - 1) * lineH) / 2 + baseShift
  const deco = opts.underline ? 'text-decoration="underline"' : ''
  const weight = opts.weight ?? (s.bold === 'bolder' ? 700 : s.bold === 'bold' ? 600 : 400)
  return lines
    .map(
      (line, i) =>
        `<text x="${x}" y="${startY + i * lineH}" text-anchor="${anchor}" font-family="${fontFamily(s)}" font-size="${size}" font-weight="${weight}" fill="${opts.fill ?? NODE_TEXT_COLOR}" ${deco}>${esc(line)}</text>`
    )
    .join('')
}

function shapeOf(node: Node, s: DiagramSettings): string {
  const { x, y, w, h } = node
  const theme = nodeTheme(node.type)
  const spec = shapeSpec(node.type)
  // 样式覆盖（P1）与画布同一条规则：用户设过才覆盖，否则完全跟随主题
  const st = node.style
  const sw = st?.strokeWidth ?? STROKE_WIDTH
  const fill = st?.fill ?? theme.fill
  const stroke = st?.stroke ?? theme.stroke
  const sh = shadowAttr(node)
  const g = (body: string): string => `<g${sh}>${body}</g>`
  const dash = st?.dash ? ` stroke-dasharray="${st.dash}"` : ''
  const base = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${dash}${ND}`
  switch (spec.kind) {
    case 'rect':
      return g(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${spec.radius}" ${base}/>`)
    case 'stadium':
      return g(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) / 2}" ${base}/>`)
    case 'ellipse':
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${base}/>`
    case 'diamond':
      return g(`<polygon points="${pointsToString(diamondPoints(node))}" ${base}/>`)
    case 'parallelogram':
      return g(`<polygon points="${pointsToString(parallelogramPoints(node))}" ${base}/>`)
    case 'pentagon':
      return g(`<polygon points="${pointsToString(pentagonPoints(node))}" ${base}/>`)
    // ---- P1 新增图形（准备 / 数据库 / 文档 / 手动输入 / 子流程 / 连接点）----
    // 顶点与路径全部取自 shapeRegistry：画布、SVG/PNG、drawio 四处共用同一份几何，
    // 否则同一张图在屏幕和导出物里会"长得不一样"。投影照 diamond/pentagon 的惯例包一层 g，
    // 让投影只作用于整个图形一次（分散到子元素上会叠出双层阴影，比画布重）。
    case 'hexagon':
      return g(`<polygon points="${pointsToString(hexagonPoints(node))}" ${base}/>`)
    case 'cylinder':
      // cylinderPath 的 d 里已经含两段子路径（外轮廓 + 顶盖下半弧）：
      // 一个 path + 一份 base 即可，拆成两个元素或给顶盖单独描边都会和画布不一致
      return g(`<path d="${cylinderPath(node)}" ${base}/>`)
    case 'document':
      return g(`<path d="${documentPath(node)}" ${base}/>`)
    case 'manualInput':
      return g(`<polygon points="${pointsToString(manualInputPoints(node))}" ${base}/>`)
    case 'subprocess': {
      // 左右两条竖线用 1px（比外框细）：视觉上是"双线"而不是三层框；
      // 与 rect 同处一个 g，使投影只落一次，和画布上 group 的渲染方式对齐
      const bars = subprocessBars(node)
      const ln = `stroke="${stroke}" stroke-width="1"${ND}`
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${spec.radius}" ${base}/>` +
          `<line x1="${bars.leftX}" y1="${y}" x2="${bars.leftX}" y2="${y + h}" ${ln}/>` +
          `<line x1="${bars.rightX}" y1="${y}" x2="${bars.rightX}" y2="${y + h}" ${ln}/>`
      )
    }
    case 'connector': {
      // connector 与 ellipse 一样 shadow:false，故照 ellipse 的写法不包 g，
      // 保持两条分支在导出结构上完全一致
      const c = connectorCircle(node)
      return `<circle cx="${c.cx}" cy="${c.cy}" r="${c.r}" ${base}/>`
    }
    case 'stickman': {
      const p = stickmanParts(node)
      const ln = `stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"${ND}`
      return (
        `<circle cx="${p.headCx}" cy="${p.headCy}" r="${p.headR}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${ND}/>` +
        `<line x1="${p.headCx}" y1="${p.bodyTop}" x2="${p.headCx}" y2="${p.bodyBottom}" ${ln}/>` +
        `<line x1="${x + w * 0.2}" y1="${p.armY}" x2="${x + w * 0.8}" y2="${p.armY}" ${ln}/>` +
        `<line x1="${p.headCx}" y1="${p.bodyBottom}" x2="${p.legLeftX}" y2="${p.bottomY}" ${ln}/>` +
        `<line x1="${p.headCx}" y1="${p.bodyBottom}" x2="${p.legRightX}" y2="${p.bottomY}" ${ln}/>`
      )
    }
    case 'boundary':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${spec.radius}" fill="#f8fafc" fill-opacity="0.65" stroke="${stroke}" stroke-width="${sw}" stroke-dasharray="7 5"${ND}/>`
    case 'none':
      return ''
    case 'table': {
      const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
      const headerH = TABLE_HEADER_H
      const showType = s.showFieldType
      const showMark = s.showIndexMark
      const chipW = 26
      const chipH = Math.max(14, Math.min(18, s.rowH - 6))
      const zebra = fields
        .map((_, i) =>
          i % 2 === 1
            ? `<rect x="${x + 1}" y="${y + headerH + i * s.rowH}" width="${w - 2}" height="${s.rowH}" fill="${TABLE_ZEBRA}"${ND}/>`
            : ''
        )
        .join('')
      const gid = `head-${node.id}`
      let out =
        `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="0">` +
        `<stop offset="0%" stop-color="${theme.accent}"/><stop offset="100%" stop-color="${theme.accentTo}"/>` +
        `</linearGradient></defs>` +
        `<g${sh}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${spec.radius}" fill="#ffffff" stroke="${stroke}" stroke-width="${sw}"${ND}/></g>` +
        zebra +
        `<path d="M ${x} ${y + 8} Q ${x} ${y} ${x + 8} ${y} L ${x + w - 8} ${y} Q ${x + w} ${y} ${x + w} ${y + 8} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z" fill="url(#${gid})"${ND}/>` +
        `<text x="${x + 10}" y="${y + 19}" font-family="${fontFamily(s)}" font-size="${s.fontSize}" font-weight="600" fill="#ffffff"${ND}>${esc(node.label)}</text>`
      fields.forEach((f, i) => {
        const fy = y + headerH + i * s.rowH
        const fcy = fy + s.rowH / 2
        out += `<line x1="${x}" y1="${fy}" x2="${x + w}" y2="${fy}" stroke="#eef1f6" stroke-width="0.8"${ND}/>`
        out += `<text x="${x + 10}" y="${fcy + s.fontSize * 0.35}" font-family="${fontFamily(s)}" font-size="${s.fontSize - 1}" fill="${NODE_TEXT_COLOR}"${s.pkUnderline && f.pk ? ' text-decoration="underline"' : ''}${ND}>${esc(f.name)}</text>`
        if (showType) {
          out += `<text x="${x + w - 10 - (showMark && (f.pk || f.fk) ? chipW + 8 : 0)}" y="${fcy + (s.fontSize - 2) * 0.35}" text-anchor="end" font-family="${fontFamily(s)}" font-size="${s.fontSize - 2}" fill="${MUTED_TEXT_COLOR}"${ND}>${esc(f.type)}</text>`
        }
        if (showMark && (f.pk || f.fk)) {
          const c = f.pk ? { f: '#fee2e2', t: '#b91c1c' } : { f: '#dbeafe', t: '#1d4ed8' }
          out +=
            `<rect x="${x + w - 10 - chipW}" y="${fcy - chipH / 2}" width="${chipW}" height="${chipH}" rx="${chipH / 2}" fill="${c.f}"${ND}/>` +
            `<text x="${x + w - 10 - chipW / 2}" y="${fcy + 3}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${s.fontSize - 3}" font-weight="700" fill="${c.t}"${ND}>${f.pk ? 'PK' : 'FK'}</text>`
        }
      })
      return out
    }
    default:
      return g(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${spec.radius}" ${base}/>`)
  }
}

function nodeText(node: Node, s: DiagramSettings): string {
  const spec = shapeSpec(node.type)
  const lay = labelLayout(node.type, node, s.fontSize)
  if (spec.kind === 'table') return '' // 表格文字在 shape 内渲染
  if (spec.kind === 'stickman') return textEl(lay.cx, lay.cy, node.label, s)
  if (spec.kind === 'boundary') {
    return textEl(lay.startX, lay.startY, node.label, s, { anchor: 'start', size: s.fontSize + 2, weight: 600 })
  }
  if (spec.kind === 'none') {
    return textEl(lay.startX, lay.startY, node.label, s, { anchor: 'start' })
  }
  // 属性（字段名）字号小一号；换行宽度统一由 labelLayout 给出
  const size = s.fontSize + (node.type === 'attribute' ? -1 : 0)
  return textEl(lay.cx, lay.cy, node.label, s, {
    underline: s.pkUnderline && node.data?.pk === true,
    maxWidth: labelLayout(node.type, node, size).maxWidth,
    size
  })
}

/** 计算所有节点的包围盒（含边） */
export function diagramBounds(diagram: Diagram): { x: number; y: number; w: number; h: number } {
  const pts: Array<{ x: number; y: number }> = []
  for (const n of diagram.nodes) {
    pts.push({ x: n.x, y: n.y }, { x: n.x + n.w, y: n.y + n.h })
  }
  const nodeMap = new Map(diagram.nodes.map((n) => [n.id, n]))
  for (const e of diagram.edges) {
    const from = nodeMap.get(e.from)
    const to = nodeMap.get(e.to)
    if (!from || !to) continue
    for (const p of edgeRouteFor(e, from, to, diagram.nodes)) pts.push(p)
  }
  if (pts.length === 0) return { x: 0, y: 0, w: 100, h: 100 }
  const minX = Math.min(...pts.map((p) => p.x))
  const minY = Math.min(...pts.map((p) => p.y))
  const maxX = Math.max(...pts.map((p) => p.x))
  const maxY = Math.max(...pts.map((p) => p.y))
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/** Diagram → 独立 SVG 字符串（白色背景 + 内容裁剪，可直接保存/插入 Word） */
export function diagramToSvg(diagram: Diagram, padding = 30): string {
  const s = diagram.settings
  const b = diagramBounds(diagram)
  const x = b.x - padding
  const y = b.y - padding
  const w = b.w + padding * 2
  const h = b.h + padding * 2
  const nodeMap = new Map(diagram.nodes.map((n) => [n.id, n]))

  const edgeParts: string[] = []
  const labelItems: Array<{ id: string; label: string; pts: ReturnType<typeof edgeRouteFor>; from: Node; to: Node }> = []
  // E-R 图的属性椭圆围着实体铺开，实体→属性的短连线必然路过同扇区的兄弟属性，
  // 那是 Chen 氏画法本身的形态；避障只看实体/联系，否则会为了躲属性把线绕乱。
  const obstacles =
    diagram.kind === 'erTotal' || diagram.kind === 'erSingle'
      ? diagram.nodes.filter((n) => n.type !== 'attribute')
      : diagram.nodes
  for (const e of diagram.edges) {
    const from = nodeMap.get(e.from)
    const to = nodeMap.get(e.to)
    if (!from || !to) continue
    const pts = edgeRouteFor(e, from, to, obstacles)
    const routing = e.routing ?? 'orthogonal'
    const d = routing === 'straight' ? pathStraight(pts) : routing === 'curved' ? pathCurve(pts) : pathD(pts, 10)
    const dashed = e.dashed || e.branch === 'include' || e.branch === 'extend'
    const label = e.cardinality ?? e.label ?? e.branch
    // 虚线边补箭头，与画布上的渲染保持一致（否则导出的 include/extend 关系会丢箭头）
    edgeParts.push(
      `<path d="${d}" fill="none" stroke="${EDGE_COLOR}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"${dashed ? ' stroke-dasharray="6 4" marker-end="url(#arrowhead)"' : ''}/>`
    )
    if (label) labelItems.push({ id: e.id, label, pts, from, to })
  }
  // 标签落点与画布共用同一套碰撞消解，避免导出后"1"/"N"压在节点上
  const labelBoxes = placeEdgeLabels(labelItems, diagram.nodes, s)
  for (const it of labelItems) {
    const box = labelBoxes.get(it.id)
    if (!box) continue
    edgeParts.push(
      `<rect x="${box.x - box.w / 2}" y="${box.y - box.h / 2}" width="${box.w}" height="${box.h}" rx="${box.h / 2}" fill="#ffffff" fill-opacity="0.96" stroke="#e2e8f0" stroke-width="0.8"/>` +
        `<text x="${box.x}" y="${box.y + 3.5}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${Math.max(9, s.fontSize - 1)}" fill="#475569">${esc(it.label)}</text>`
    )
  }

  const nodeParts = diagram.nodes.map((n) => {
    // 文本节点只有文字
    if (n.type === 'text') return nodeText(n, s)
    return shapeOf(n, s) + nodeText(n, s)
  })

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${x} ${y} ${w} ${h}">\n` +
    `<defs>` +
    `<marker id="arrowhead" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto"><path d="M0,0.7 L7.5,3 L0,5.3 Z" fill="${EDGE_COLOR}"/></marker>` +
    // 与画布同款投影：导出后插进 Word 也保留屏幕上的层次感
    `<filter id="${SHADOW_FILTER_ID}" x="-25%" y="-25%" width="150%" height="150%">` +
    `<feDropShadow dx="0" dy="1.5" stdDeviation="2" flood-color="#0f172a" flood-opacity="0.16"/>` +
    `</filter>` +
    `</defs>\n` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>\n` +
    `<g>\n${edgeParts.join('\n')}\n${nodeParts.join('\n')}\n</g>\n` +
    `</svg>`
  )
}

/** 导出用：边类型定义（供 drawio 等复用） */
export type { Edge, Node }
