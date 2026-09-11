import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { FONT_FAMILIES } from '../types/diagram'
import { autoDirection, edgePath, pathD } from '../utils/geom'
import { themeOf } from '../layout/erLayout'
import {
  EDGE_COLOR,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  TABLE_ZEBRA,
  cornerRadius,
  nodeTheme
} from '../theme/theme'
import { estimateTextWidth, wrapTextByWidth } from '../utils/text'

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

function textEl(x: number, y: number, content: string, s: DiagramSettings, opts: { underline?: boolean; anchor?: 'middle' | 'start' | 'end'; size?: number; fill?: string; weight?: number; maxWidth?: number } = {}): string {
  const size = opts.size ?? s.fontSize
  const lines = opts.maxWidth ? wrapTextByWidth(content, opts.maxWidth, size) : content.split('\n')
  const lineH = size * 1.3
  const startY = y - ((lines.length - 1) * lineH) / 2 + size * 0.35
  const deco = opts.underline ? 'text-decoration="underline"' : ''
  const weight = opts.weight ?? (s.bold === 'bolder' ? 700 : s.bold === 'bold' ? 600 : 400)
  const anchor = opts.anchor ?? 'middle'
  return lines
    .map(
      (line, i) =>
        `<text x="${x}" y="${startY + i * lineH}" text-anchor="${anchor}" font-family="${fontFamily(s)}" font-size="${size}" font-weight="${weight}" fill="${opts.fill ?? NODE_TEXT_COLOR}" ${deco}>${esc(line)}</text>`
    )
    .join('')
}

function shapeOf(node: Node, s: DiagramSettings): string {
  const { x, y, w, h } = node
  const theme = themeOf(node.type)
  const stroke = theme.stroke
  const sw = 1.2
  const fill = theme.fill
  switch (node.type) {
    case 'entity':
    case 'process':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cornerRadius(node.type)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'start':
    case 'end':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'attribute':
    case 'usecase':
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'relation':
    case 'decision':
      return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'io':
      return `<polygon points="${x + Math.min(w * 0.2, 16)},${y} ${x + w},${y} ${x + w - Math.min(w * 0.2, 16)},${y + h} ${x},${y + h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'exception':
      return `<polygon points="${x + Math.min(w * 0.15, 12)},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h} ${x},${y + Math.min(h * 0.3, 18)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
    case 'role': {
      const headR = Math.min(w, h) * 0.16
      const headCy = y + headR + 2
      const bodyTop = headCy + headR + 2
        const bodyBottom = y + h * 0.62
        const armY = y + h * 0.42
      return (
        `<circle cx="${x + w / 2}" cy="${headCy}" r="${headR}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>` +
        `<line x1="${x + w / 2}" y1="${bodyTop}" x2="${x + w / 2}" y2="${bodyBottom}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
          `<line x1="${x + w * 0.2}" y1="${armY}" x2="${x + w * 0.8}" y2="${armY}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
          `<line x1="${x + w / 2}" y1="${bodyBottom}" x2="${x + w * 0.24}" y2="${y + h}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>` +
          `<line x1="${x + w / 2}" y1="${bodyBottom}" x2="${x + w * 0.76}" y2="${y + h}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`
      )
    }
    case 'system':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#f8fafc" fill-opacity="0.7" stroke="${stroke}" stroke-width="${sw}" stroke-dasharray="7 5"/>`
    case 'table': {
      const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
      const headerH = 28
      const showType = s.showFieldType
      const showMark = s.showIndexMark
      const markW = showMark ? 34 : 0
      let out = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="${stroke}" stroke-width="${sw}" rx="8"/>`
      fields.forEach((_, i) => { if (i % 2 === 1) out += `<rect x="${x + 1}" y="${y + headerH + i * s.rowH}" width="${w - 2}" height="${s.rowH}" fill="${TABLE_ZEBRA}"/>` })
        out += `<path d="M ${x} ${y + 4} Q ${x} ${y} ${x + 8} ${y} L ${x + w - 8} ${y} Q ${x + w} ${y} ${x + w} ${y + 8} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z" fill="${nodeTheme('table').accent}"/>`
      out += `<text x="${x + 10}" y="${y + 19}" font-family="${fontFamily(s)}" font-size="${s.fontSize}" font-weight="600" fill="#ffffff">${esc(node.label)}</text>`
      fields.forEach((f, i) => {
        const fy = y + headerH + i * s.rowH
        out += `<line x1="${x}" y1="${fy}" x2="${x + w}" y2="${fy}" stroke="#eef1f6" stroke-width="0.8"/>`
        out += `<text x="${x + 10}" y="${fy + s.rowH - 6}" font-family="${fontFamily(s)}" font-size="${s.fontSize - 1}" fill="${NODE_TEXT_COLOR}"${s.pkUnderline && f.pk ? ' text-decoration="underline"' : ''}>${esc(f.name)}</text>`
        if (showType) {
          out += `<text x="${x + w - 10 - markW}" y="${fy + s.rowH - 6}" text-anchor="end" font-family="${fontFamily(s)}" font-size="${s.fontSize - 2}" fill="${MUTED_TEXT_COLOR}">${esc(f.type)}</text>`
        }
        if (showMark && (f.pk || f.fk)) {
          out += `<text x="${x + w - 10}" y="${fy + s.rowH - 6}" text-anchor="end" font-family="${fontFamily(s)}" font-size="${s.fontSize - 2}" font-weight="600" fill="${f.pk ? '#b91c1c' : '#1d4ed8'}">${f.pk ? 'PK' : 'FK'}</text>`
        }
      })
      return out
    }
    default:
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`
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
    const fromDir = e.direction?.from === 'auto' || !e.direction ? autoDirection(from, to) : e.direction.from
    const toDir = e.direction?.to === 'auto' || !e.direction ? autoDirection(to, from) : e.direction.to
    for (const p of edgePath(from, to, fromDir, toDir)) pts.push(p)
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
  for (const e of diagram.edges) {
    const from = nodeMap.get(e.from)
    const to = nodeMap.get(e.to)
    if (!from || !to) continue
    const fromDir = e.direction?.from === 'auto' || !e.direction ? autoDirection(from, to) : e.direction.from
    const toDir = e.direction?.to === 'auto' || !e.direction ? autoDirection(to, from) : e.direction.to
    const pts = edgePath(from, to, fromDir, toDir)
    const d = pathD(pts, 10)
    const dashed = e.dashed || e.branch === 'include' || e.branch === 'extend'
    const label = e.cardinality ?? e.label ?? e.branch
    // 虚线边补箭头，与画布上的渲染保持一致（否则导出的 include/extend 关系会丢箭头）
    edgeParts.push(
      `<path d="${d}" fill="none" stroke="${EDGE_COLOR}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"${dashed ? ' stroke-dasharray="6 4" marker-end="url(#arrowhead)"' : ''}/>`
    )
    if (label) {
      const mid = pts[Math.floor(pts.length / 2)]
      edgeParts.push(
        `<g><rect x="${mid.x - Math.max(12, estimateTextWidth(label, s.fontSize - 1) / 2 + 7)}" y="${mid.y - (s.fontSize + 8) / 2}" width="${Math.max(24, estimateTextWidth(label, s.fontSize - 1) + 14)}" height="${s.fontSize + 8}" rx="${(s.fontSize + 8) / 2}" fill="#ffffff" fill-opacity="0.96" stroke="#e2e8f0" stroke-width="0.8"/><text x="${mid.x}" y="${mid.y + 3.5}" text-anchor="middle" font-family="${fontFamily(s)}" font-size="${s.fontSize - 1}">${esc(label)}</text></g>`
      )
    }
  }

  const nodeParts = diagram.nodes.map((n) => {
    // 文本节点只有文字
    if (n.type === 'text') return nodeText(n, s)
    return shapeOf(n, s) + nodeText(n, s)
  })

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${x} ${y} ${w} ${h}">\n` +
    `<defs><marker id="arrowhead" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto"><path d="M0,0.7 L7.5,3 L0,5.3 Z" fill="${EDGE_COLOR}"/></marker></defs>\n` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>\n` +
    `<g transform="translate(${0},${0})">\n${edgeParts.join('\n')}\n${nodeParts.join('\n')}\n</g>\n` +
    `</svg>`
  )
}

/** 导出用：边类型定义（供 drawio 等复用） */
export type { Edge, Node }
