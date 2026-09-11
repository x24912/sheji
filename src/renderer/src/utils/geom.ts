import type { EdgeDirection, Node } from '../types/diagram'

/** 节点中心 */
export function nodeCenter(n: Node): { x: number; y: number } {
  return { x: n.x + n.w / 2, y: n.y + n.h / 2 }
}

/** 判断两个节点相对方向（用于"自动"连线方向） */
export function autoDirection(from: Node, to: Node): EdgeDirection {
  const fc = nodeCenter(from)
  const tc = nodeCenter(to)
  const dx = tc.x - fc.x
  const dy = tc.y - fc.y
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left'
  return dy > 0 ? 'bottom' : 'top'
}

/**
 * 计算从节点某方向边界出发（或到达）的锚点坐标。
 * 矩形/椭圆/菱形均按中心到边界的交点近似处理（方向取中心点）。
 */
export function anchorPoint(n: Node, dir: EdgeDirection): { x: number; y: number } {
  const c = nodeCenter(n)
  switch (dir) {
    case 'top':
      return { x: c.x, y: n.y }
    case 'bottom':
      return { x: c.x, y: n.y + n.h }
    case 'left':
      return { x: n.x, y: c.y }
    case 'right':
      return { x: n.x + n.w, y: c.y }
    default:
      return c
  }
}

/**
 * 计算边的路径点集（折线）。
 * 简化为：按起点/终点方向生成正交折线；任意方向退化为直线。
 */
export function edgePath(
  from: Node,
  to: Node,
  fromDir: EdgeDirection,
  toDir: EdgeDirection
): Array<{ x: number; y: number }> {
  const a = anchorPoint(from, fromDir)
  const b = anchorPoint(to, toDir)
  const horizontal = fromDir === 'left' || fromDir === 'right'
  const vertical = fromDir === 'top' || fromDir === 'bottom'

  if (fromDir === 'auto' || toDir === 'auto') return [a, b]

  // 正交折线：起点沿 fromDir 出，折一次，进入 toDir
  if (horizontal && (toDir === 'top' || toDir === 'bottom')) {
    const mx = (a.x + b.x) / 2
    return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
  }
  if (vertical && (toDir === 'left' || toDir === 'right')) {
    const my = (a.y + b.y) / 2
    return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
  }
  if (horizontal && (toDir === 'left' || toDir === 'right')) {
    // 同向水平：可能需要绕行，简化为直线+中点偏移
    const my = (a.y + b.y) / 2
    return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
  }
  if (vertical && (toDir === 'top' || toDir === 'bottom')) {
    const mx = (a.x + b.x) / 2
    return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
  }
  return [a, b]
}

const fix = (n: number): number => Math.round(n * 100) / 100

/**
 * 折线路径 d 属性。
 * 传入 cornerRadius 时拐点会被磨圆（树形图/ERD 的正交连线看起来更柔和）。
 */
export function pathD(points: Array<{ x: number; y: number }>, cornerRadius = 0): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${fix(points[0].x)} ${fix(points[0].y)}`
  if (cornerRadius <= 0 || points.length === 2) {
    let d = `M ${fix(points[0].x)} ${fix(points[0].y)}`
    for (let i = 1; i < points.length; i++) d += ` L ${fix(points[i].x)} ${fix(points[i].y)}`
    return d
  }
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
    Math.hypot(b.x - a.x, b.y - a.y)
  const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, t: number): { x: number; y: number } => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t
  })
  let d = `M ${fix(points[0].x)} ${fix(points[0].y)}`
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]
    const cur = points[i]
    const next = points[i + 1]
    const dIn = dist(prev, cur)
    const dOut = dist(cur, next)
    if (dIn < 1e-6 || dOut < 1e-6) continue
    const r = Math.min(cornerRadius, dIn / 2, dOut / 2)
    const enter = lerp(prev, cur, 1 - r / dIn)
    const leave = lerp(cur, next, r / dOut)
    d += ` L ${fix(enter.x)} ${fix(enter.y)} Q ${fix(cur.x)} ${fix(cur.y)} ${fix(leave.x)} ${fix(leave.y)}`
  }
  const last = points[points.length - 1]
  d += ` L ${fix(last.x)} ${fix(last.y)}`
  return d
}

/** 判断点是否在节点内（含一点内边距） */
export function hitTest(n: Node, x: number, y: number, pad = 0): boolean {
  return x >= n.x - pad && x <= n.x + n.w + pad && y >= n.y - pad && y <= n.y + n.h + pad
}
