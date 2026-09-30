import type { Node } from '../types/diagram'

/** 画布缩放范围（与 Canvas 保持一致） */
export const MIN_SCALE = 0.15
export const MAX_SCALE = 4

export interface ViewportState {
  scale: number
  tx: number
  ty: number
}

export interface Bounds {
  x: number
  y: number
  w: number
  h: number
}

/** 初始视口（空画布） */
export const DEFAULT_VIEWPORT: ViewportState = { scale: 1, tx: 60, ty: 60 }

/** 节点包围盒；无节点返回 null */
export function nodesBounds(nodes: Node[]): Bounds | null {
  // 隐藏节点不参与包围盒：否则"适应窗口"会把视口缩到一张看不见的图上。
  // 全被隐藏时退回 null，与"空画布"同一条路径。
  const live = nodes.filter((n) => !n.hidden)
  if (live.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of live) {
    const x = Number.isFinite(n.x) ? n.x : 0
    const y = Number.isFinite(n.y) ? n.y : 0
    const w = Number.isFinite(n.w) ? n.w : 0
    const h = Number.isFinite(n.h) ? n.h : 0
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }
  return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) }
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, value))
}

/**
 * 「适应窗口」视口计算。
 *
 * 关键点：必须传入 SVG 的**实际像素尺寸**（clientWidth/clientHeight），
 * 不能用 `svg.viewBox.baseVal`——该元素没有 viewBox 属性时 baseVal 恒为 0，
 * 会算出负缩放并被钳到 15%，导致每次生成后图形缩成一小团（v0.3.0 的缺陷）。
 */
export function computeFitViewport(
  nodes: Node[],
  viewW: number,
  viewH: number,
  opts: { padding?: number; maxScale?: number } = {}
): ViewportState {
  const padding = opts.padding ?? 80
  const maxScale = opts.maxScale ?? 1.5
  const bounds = nodesBounds(nodes)
  if (!bounds) return { ...DEFAULT_VIEWPORT }
  // 视口尺寸异常（尚未布局完成）时退回初始视口，避免出现 0/负尺寸的除法结果
  if (!Number.isFinite(viewW) || !Number.isFinite(viewH) || viewW <= 0 || viewH <= 0) {
    return { ...DEFAULT_VIEWPORT }
  }

  const availW = Math.max(1, viewW - padding * 2)
  const availH = Math.max(1, viewH - padding * 2)
  const scale = clampScale(
    Math.min(availW / Math.max(bounds.w, 1), availH / Math.max(bounds.h, 1), maxScale)
  )
  // 内容居中：让包围盒中心落在视口中心
  const tx = viewW / 2 - (bounds.x + bounds.w / 2) * scale
  const ty = viewH / 2 - (bounds.y + bounds.h / 2) * scale
  return { scale, tx, ty }
}

/** 以某个屏幕点为锚点缩放（滚轮缩放），保持锚点下的世界坐标不动 */
export function zoomAt(
  view: ViewportState,
  factor: number,
  screenX: number,
  screenY: number
): ViewportState {
  const nextScale = clampScale(view.scale * factor)
  const k = nextScale / view.scale
  return {
    scale: nextScale,
    tx: screenX - (screenX - view.tx) * k,
    ty: screenY - (screenY - view.ty) * k
  }
}
