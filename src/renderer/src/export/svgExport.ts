import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { FONT_FAMILIES } from '../types/diagram'
import { edgeRouteFor, placeEdgeLabels, pathD } from '../utils/geom'
import {
  EDGE_COLOR,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  SHADOW_FILTER_ID,
  TABLE_ZEBRA,
  cornerRadius,
  nodeTheme,
  useShadow
} from '../theme/theme'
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

/** 与画布一致的投影（导出后观感才和屏幕上一样） */
function shadowAttr(node: Node): string {
  return useShadow(node.type) ? ` filter="url(#${SHADOW_FILTER_ID})"` : ''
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
  // 线宽与画布一致（画布 1.3），缩小后仍与屏幕上看到的一致
  const sw = 1.3
  const fill = theme.fill
  const stroke = theme.stroke
  const sh = shadowAttr(node)
  const g = (body: string): string => `<g${sh}>${body}</g>`
  switch (node.type) {
    case 'entity':
    case 'process':
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cornerRadius(node.type)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      )
    case 'start':
    case 'end':
      return g(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      )
    case 'attribute':
    case 'usecase':
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
    case 'relation':
    case 'decision':
      return g(
        `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      )
    case 'io':
      return g(
        `<polygon points="${x + Math.min(w * 0.2, 16)},${y} ${x + w},${y} ${x + w - Math.min(w * 0.2, 16)},${y + h} ${x},${y + h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      )
    case 'exception':
      return g(
        `<polygon points="${x + Math.min(w * 0.15, 12)},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h} ${x},${y + Math.min(h * 0.3, 18)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      )
    case 'role': {
      const cx = x + w / 2
      const headR = Math.min(w, h) * 0.16
      const headCy = y + headR + 2
      const bodyTop = headCy + headR + 2
      const bodyBottom = y + h * 0.62
      const armY = y + h * 0.42
      return (
        `<circle cx="${cx}" cy="${headCy}" r="${headR}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>` +
        `<line x1="${cx}" y1="${bodyTop}" x2="${cx}" y2="${bodyBottom}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
        `<line x1="${x + w * 0.2}" y1="${armY}" x2="${x + w * 0.8}" y2="${armY}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
        `<line x1="${cx}" y1="${bodyBottom}" x2="${x + w * 0.24}" y2="${y + h}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
        `<line x1="${cx}" y1="${bodyBottom}" x2="${x + w * 0.76}" y2="${y + h}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`
      )
    }
    case 'system':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cornerRadius('system')}" fill="#f8fafc" fill-opacity="0.65" stroke="${stroke}" stroke-width="${sw}" stroke-dasharray="7 5"/>`
    case 'table': {
      const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
      const headerH = 28
      const showType = s.showFieldType
      const showMark = s.showIndexMark
      const chipW = 26
      const chipH = Math.max(14, Math.min(18, s.rowH - 6))
      const zebra = fields
        .map((_, i) =>
          i % 2 === 1
            ? `<rect x="${x + 1}" y="${y + headerH + i * s.rowH}" width="${w - 2}" height="${s.rowH}" fill="${TABLE_ZEBRA}"/>`
            : ''
        )
        .join('')
      // 表头渐变：画布用的是 linearGradient，导出同样使用以保持一致观感
      const gid = `head-${node.id}`
      let out =
        `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="0">` +
        `<stop offset="0%" stop-color="${theme.accent}"/><stop offset="100%" stop-color="${theme.accentTo}"/>` +
        `</linearGradient></defs>` +
        `<g${sh}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="#ffffff" stroke="${stroke}" stroke-width="${sw}"/></g>` +
        zebra +
        `<path d="M ${x} ${y + 8} Q ${x} ${y} ${x + 8} ${y} L ${x + w - 8} ${y} Q ${x + w} ${y} ${x + w} ${y + 8} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z" fill="url(#${gid})"/>` +
        `<text x="${x + 10}" y="${y + 19}" font-family="${fontFamily(s)}" font-size="${s.fontSize}" font-weight="600" fill="#ffffff">${esc(node.label)}</text>`
      fields.forEach((f, i) => {
        const fy = y + headerH + i * s.rowH
        const cy = fy + s.rowH / 2
        out += `<line x1="${x}" y1="${fy}" x2="${x + w}" y2="${fy}" stroke="#eef1f6" stroke-width="0.8"/>`
        out += `<text x="${x + 10}" y="${cy + s.fontSize * 0.35}" font-family="${fontFamily(s)}" font-size="${s.fontSize - 1}" fill="${NODE_TEXT_COLOR}"${s.pkUnderline && f.pk ? ' text-decoration="underline"' : ''}>${esc(f.name)}</text>`
        if (showType) {
          out += `<text x="${x + w - 10 - (showMark && (f.pk || f.fk) ? chipW + 8 : 0)}" y="${cy + (s.fontSize - 2) * 0.35}" text-anchor="end" font-family="${fontFamily(s)}" font-size="${s.fontSize - 2}" fill="${MUTED_TEXT_COLOR}">${esc(f.type)}</text>`
        }
        if (showMark && (f.pk || f.fk)) {
          const c = f.pk ? { f: '#fee2e2', t: '#b91c1c' } : { f: '#dbeafe', t: '#1d4ed8' }
          out +=
            `<rect x="${x + w - 10 - chipW}" y="${cy - chipH / 2}" width="${chipW}" height="${chipH}" rx="${chipH / 2}" fill="${c.f}"/>` +
            `<text x="${x + w - 10 - chipW / 2}" y="${cy + 3}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${s.fontSize - 3}" font-weight="700" fill="${c.t}">${f.pk ? 'PK' : 'FK'}</text>`
        }
      })
      return out
    }
    default:
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cornerRadius(node.type)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
  }
}

function nodeText(node: Node, s: DiagramSettings): string {
  const { x, y, w, h } = node
  const cx = x + w / 2
  const cy = y + h / 2
  switch (node.type) {
    case 'role':
      return textEl(cx, y + h + 14, node.label, s)
    case 'system':
      return textEl(x + 12, y + 18, node.label, s, { anchor: 'start', size: s.fontSize + 2, weight: 600 })
    case 'text':
      return textEl(x, y + 14, node.label, s, { anchor: 'start' })
    case 'attribute':
      return textEl(cx, cy, node.label, s, {
        underline: s.pkUnderline && node.data?.pk === true,
          maxWidth: w - 12,
        size: s.fontSize - 1
      })
    default:
      return textEl(cx, cy, node.label, s, { maxWidth: w - 16 })
  }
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
    const d = pathD(pts, 10)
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
