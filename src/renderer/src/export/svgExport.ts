import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { FONT_FAMILIES } from '../types/diagram'
import { edgeArrowOf, edgeDashedOf, edgeRouteFor, pathCurve, pathD, pathStraight, placeEdgeLabels } from '../utils/geom'
import {
  SHADOW_FILTER_ID
} from '../theme/theme'
import { resolveStyle, type StyleSkin } from '../theme/presets'
import {
  DFD_HEADER_H,
  TABLE_HEADER_H,
  connectorCircle,
  cylinderPath,
  dataStoreParts,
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
  subprocessBars,
  swimlaneOrientation,
  swimlaneParts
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

/**
 * 泳道标题条填充色。
 *
 * 取自 theme 的共享常量（画布 / SVG / drawio 三处必须同一个值）：
 * 颜色一旦各写各的，就会出现"屏幕上标题条是浅灰、导出后变成白的"这类漂移。
 */

/** 与画布一致的投影（导出后观感才和屏幕上一样）：论文线稿风一律不投影 */
function shadowAttr(node: Node, skin: StyleSkin): string {
  return skin.shadowOf(node.type) ? ` filter="url(#${SHADOW_FILTER_ID})"` : ''
}

function textEl(x: number, y: number, content: string, s: DiagramSettings, opts: { underline?: boolean; anchor?: 'middle' | 'start' | 'end'; size?: number; fill?: string; weight?: number; maxWidth?: number } = {}): string {
  const skin = resolveStyle(s.style)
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
        `<text x="${x}" y="${startY + i * lineH}" text-anchor="${anchor}" font-family="${fontFamily(s)}" font-size="${size}" font-weight="${weight}" fill="${opts.fill ?? skin.text}" ${deco}>${esc(line)}</text>`
    )
    .join('')
}

function shapeOf(node: Node, s: DiagramSettings): string {
  const { x, y, w, h } = node
  const skin = resolveStyle(s.style)
  const theme = skin.nodeTheme(node.type)
  const spec = shapeSpec(node.type)
  /** 圆角 / 投影都先问皮肤（论文线稿=直角、无投影；现代风跟随 registry） */
  const rx = skin.radiusOf(node.type)
  // 样式覆盖（P1）与画布同一条规则：用户设过才覆盖，否则完全跟随主题
  const st = node.style
  const sw = st?.strokeWidth ?? skin.strokeWidth
  const fill = st?.fill ?? theme.fill
  const stroke = st?.stroke ?? theme.stroke
  const sh = shadowAttr(node, skin)
  const g = (body: string): string => `<g${sh}>${body}</g>`
  const dash = st?.dash ? ` stroke-dasharray="${st.dash}"` : ''
  const base = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${dash}${ND}`
  switch (spec.kind) {
    case 'rect':
      return g(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>`)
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
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>` +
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
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${skin.boundaryFill}" stroke="${stroke}" stroke-width="${sw}" stroke-dasharray="7 5"${ND}/>`
    case 'swimlane': {
      // P2 的 swimlaneH（标题条在左，44 宽）/ swimlaneV（标题条在上，38 高）都落到这一支：
      // 两者的 spec.kind 都是 'swimlane'，朝向只能按 node.type 问 shapeRegistry。
      // 标题条与分隔线的位置全部取自 swimlaneParts —— 与画布是同一份几何，
      // 若在这里自己按比例算，导出物里的标题条宽度就会和屏幕上不一样。
      const orientation = swimlaneOrientation(node.type)
      const { header, body } = swimlaneParts(node, orientation)
      const ln = `stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${dash}${ND}`
      // 标题条只填色不描边：外框那笔已经画过外沿，再描一圈会在内侧多出半像素的双线；
      // 内沿由下面这条分隔线负责，三个元素各管一件事。
      const divider =
        orientation === 'v'
          ? `<line x1="${x}" y1="${body.y}" x2="${x + w}" y2="${body.y}" ${ln}/>`
          : `<line x1="${body.x}" y1="${y}" x2="${body.x}" y2="${y + h}" ${ln}/>`
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>` +
          `<rect x="${header.x}" y="${header.y}" width="${header.w}" height="${header.h}" rx="${rx}" fill="${skin.swimlaneHeader}"${ND}/>` +
          divider
      )
    }
    case 'dfdProcess': {
      // 数据流图处理框：外框 + 顶部编号表头；名称由 nodeText 按 labelLayout 画在正文区
      const code = node.data?.code
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>` +
          (code
            ? `<line x1="${x}" y1="${y + DFD_HEADER_H}" x2="${x + w}" y2="${y + DFD_HEADER_H}" stroke="${stroke}" stroke-width="1"${ND}/>` +
              `<text x="${x + 8}" y="${y + DFD_HEADER_H / 2 + 4}" font-family="${fontFamily(s)}" font-size="${Math.max(9, s.fontSize - 1)}" font-weight="700" fill="${skin.text}"${ND}>${esc(code)}</text>`
            : '')
      )
    }
    case 'dataStore': {
      // 数据流图数据存储：左侧 D1 编号格 + 右侧名称区
      const code = node.data?.code
      const parts = dataStoreParts(node)
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>` +
          `<line x1="${parts.code.x + parts.code.w}" y1="${y}" x2="${parts.code.x + parts.code.w}" y2="${y + h}" stroke="${stroke}" stroke-width="1"${ND}/>` +
          (code
            ? `<text x="${parts.code.x + parts.code.w / 2}" y="${y + h / 2 + s.fontSize * 0.35}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${Math.max(9, s.fontSize - 1)}" font-weight="700" fill="${skin.text}"${ND}>${esc(code)}</text>`
            : '')
      )
    }
    case 'none':
      return ''
    case 'table': {
      const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
      const headerH = TABLE_HEADER_H
      const showType = s.showFieldType
      const showMark = s.showIndexMark
      const chipW = 26
      const chipH = Math.max(14, Math.min(18, s.rowH - 6))
      const tbl = skin.table
      const zebra = tbl.zebra
        ? fields
            .map((_, i) =>
              i % 2 === 1
                ? `<rect x="${x + 1}" y="${y + headerH + i * s.rowH}" width="${w - 2}" height="${s.rowH}" fill="${tbl.zebra}"${ND}/>`
                : ''
            )
            .join('')
        : ''
      const gid = `head-${node.id}`
      /** 表头只圆上面两个角（下面两个角要贴住表身，圆了会露白缺口） */
      const headerPath =
        rx > 0
          ? `M ${x} ${y + rx} Q ${x} ${y} ${x + rx} ${y} L ${x + w - rx} ${y} Q ${x + w} ${y} ${x + w} ${y + rx} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z`
          : `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z`
      let out =
        (tbl.headerFill === null
          ? `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="0">` +
            `<stop offset="0%" stop-color="${theme.accent}"/><stop offset="100%" stop-color="${theme.accentTo}"/>` +
            `</linearGradient></defs>`
          : '') +
        `<g${sh}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="#ffffff" stroke="${stroke}" stroke-width="${sw}"${ND}/></g>` +
        zebra +
        `<path d="${headerPath}" fill="${tbl.headerFill ?? `url(#${gid})`}"${ND}/>` +
        (tbl.headerLine
          ? `<line x1="${x}" y1="${y + headerH}" x2="${x + w}" y2="${y + headerH}" stroke="${tbl.headerLine}" stroke-width="1"${ND}/>`
          : '') +
        `<text x="${x + 10}" y="${y + 19}" font-family="${fontFamily(s)}" font-size="${s.fontSize}" font-weight="600" fill="${tbl.headerText}"${ND}>${esc(node.label)}</text>`
      fields.forEach((f, i) => {
        const fy = y + headerH + i * s.rowH
        const fcy = fy + s.rowH / 2
        const mark = f.pk ? tbl.pk : tbl.fk
        out += `<line x1="${x}" y1="${fy}" x2="${x + w}" y2="${fy}" stroke="${tbl.divider}" stroke-width="0.8"${ND}/>`
        out += `<text x="${x + 10}" y="${fcy + s.fontSize * 0.35}" font-family="${fontFamily(s)}" font-size="${s.fontSize - 1}" fill="${skin.text}"${s.pkUnderline && f.pk ? ' text-decoration="underline"' : ''}${ND}>${esc(f.name)}</text>`
        if (showType) {
          out += `<text x="${x + w - 10 - (showMark && (f.pk || f.fk) ? chipW + 8 : 0)}" y="${fcy + (s.fontSize - 2) * 0.35}" text-anchor="end" font-family="${fontFamily(s)}" font-size="${s.fontSize - 2}" fill="${skin.muted}"${ND}>${esc(f.type)}</text>`
        }
        if (showMark && (f.pk || f.fk) && tbl.mark !== 'none') {
          out +=
            (tbl.mark === 'chip'
              ? `<rect x="${x + w - 10 - chipW}" y="${fcy - chipH / 2}" width="${chipW}" height="${chipH}" rx="${chipH / 2}" fill="${mark.fill}"${ND}/>`
              : '') +
            `<text x="${x + w - 10 - chipW / 2}" y="${fcy + 3}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${s.fontSize - 3}" font-weight="700" fill="${mark.text}"${ND}>${f.pk ? 'PK' : 'FK'}</text>`
        }
      })
      return out
    }
    default:
      return g(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${base}/>`)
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
  const skin = resolveStyle(s.style)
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
    const dashed = edgeDashedOf(e)
    const arrow = edgeArrowOf(e)
    const label = e.cardinality ?? e.label ?? e.branch
    // 箭头一律问 edgeArrowOf：它替我们把"没写 arrow 字段的旧边只有虚线才带箭头"这条
    // v0.8 兼容规则判好了，这里再自己写一份 dashed 判断迟早会和画布走岔。
    // 实线连线过去根本没有 marker-end，手绘流程图的箭头就是这么丢的。
    const markerStart = arrow === 'start' || arrow === 'both' ? ' marker-start="url(#arrowstart)"' : ''
    const markerEnd = arrow === 'end' || arrow === 'both' ? ' marker-end="url(#arrowhead)"' : ''
    edgeParts.push(
      `<path d="${d}" fill="none" stroke="${skin.edge}" stroke-width="${skin.edgeWidth}" stroke-linecap="round" stroke-linejoin="round"${dashed ? ' stroke-dasharray="6 4"' : ''}${markerStart}${markerEnd}/>`
    )
    if (label) labelItems.push({ id: e.id, label, pts, from, to })
  }
  // 标签落点与画布共用同一套碰撞消解，避免导出后"1"/"N"压在节点上
  const labelBoxes = placeEdgeLabels(labelItems, diagram.nodes, s)
  for (const it of labelItems) {
    const box = labelBoxes.get(it.id)
    if (!box) continue
    edgeParts.push(
      `<rect x="${box.x - box.w / 2}" y="${box.y - box.h / 2}" width="${box.w}" height="${box.h}" rx="${skin.label.radius === 'half' ? box.h / 2 : skin.label.radius}" fill="${skin.label.bg}" fill-opacity="0.96"${skin.label.border ? ` stroke="${skin.label.border}" stroke-width="0.8"` : ' stroke="none"'}/>` +
        `<text x="${box.x}" y="${box.y + 3.5}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${Math.max(9, s.fontSize - 1)}" fill="${skin.label.text}">${esc(it.label)}</text>`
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
    `<marker id="arrowhead" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto"><path d="M0,0.7 L7.5,3 L0,5.3 Z" fill="${skin.edge}"/></marker>` +
    // 起点箭头：orient="auto" 会把 marker 的 +x 旋到线的行进方向，而出发箭头要"朝后"，
    // 所以路径相对 arrowhead 左右镜像（尖端落在 x=0），refX 取 7.5-7.2=0.3，
    // 让尖端正好贴在线的起点上 —— 与终点箭头贴住终点的距离一致。
    `<marker id="arrowstart" markerWidth="7.5" markerHeight="6" refX="0.3" refY="3" orient="auto"><path d="M7.5,0.7 L0,3 L7.5,5.3 Z" fill="${skin.edge}"/></marker>` +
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
