import type { Node, PortId } from '../types/diagram'
import { nodeCenter, portAnchor, type Pt } from './geom'

/**
 * 连线的几何编辑（P2）。
 *
 * 为什么单独抽一个纯函数模块：P2 新加的"拖折点 / 拖端点重连 / 双击连线加折点"
 * 全都是**几何计算**，而画布那边是 React + 指针事件 + rAF 合并刷新，
 * 混在一起写就没法单测 —— 实测这类交互的 bug（折点跳到别处、重连到错误的端点）
 * 都是纯计算错，放在这里能用 vitest 直接钉死。
 */

/** 节点四侧的连接点（P2 只做四个主方向；四角在小尺寸节点上会挤在一起） */
export const PORTS: PortId[] = ['top', 'right', 'bottom', 'left']

/**
 * 命中节点四侧的连接点。
 *
 * `radius` 是**世界坐标**下的容差：画布调用方要按当前缩放换算成固定的屏幕像素，
 * 否则放大画布后连接点会变得很难点中（和吸附阈值同一套考虑）。
 */
export function nearestPort(node: Node, at: Pt, radius: number): PortId | null {
  let best: PortId | null = null
  let bestDist = radius
  for (const p of PORTS) {
    const a = portAnchor(node, p)
    const d = Math.hypot(a.x - at.x, a.y - at.y)
    if (d <= bestDist) {
      bestDist = d
      best = p
    }
  }
  return best
}

/** 点到线段的距离 */
function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** 折线总长度（用于比较"点在路径上的位置"） */
export function polylineLength(pts: Pt[]): number {
  let sum = 0
  for (let i = 1; i < pts.length; i++) sum += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  return sum
}

/**
 * 找到离 `at` 最近的那一段（返回段的起始下标）。
 * 用于"双击连线在点击处插入折点"——必须插在被点中的那一段上，否则折点会跑到线的另一头。
 */
export function nearestSegmentIndex(route: Pt[], at: Pt): number {
  if (route.length < 2) return 0
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < route.length - 1; i++) {
    const d = distToSegment(at, route[i], route[i + 1])
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

/**
 * 在一条**已算好的路由折线**上插入一个折点，返回新的折点数组。
 *
 * 关键点：返回的是"整条路由的中间点 + 新点"，而不是"只有这一个新点"。
 * 用户双击看到的走线不该因为插入折点而跳变 —— 把原有中间点一并固化下来，
 * 视觉上完全连续，之后每个折点都可以单独拖。
 */
export function insertWaypointOnRoute(route: Pt[], at: Pt): Pt[] {
  if (route.length < 2) return [{ x: Math.round(at.x), y: Math.round(at.y) }]
  const seg = nearestSegmentIndex(route, at)
  const inner = route.slice(1, -1).map((p) => ({ x: p.x, y: p.y }))
  // 段下标 i 对应"第 i 段"，其后方要插入的位置是 i（inner 里的下标要减去首点）
  const insertAt = Math.max(0, Math.min(inner.length, seg))
  inner.splice(insertAt, 0, { x: Math.round(at.x), y: Math.round(at.y) })
  return inner
}

/** 命中折点手柄：返回下标，没命中返回 -1（取最近的，避免两个手柄重叠时选错） */
export function hitWaypoint(waypoints: Pt[], at: Pt, radius: number): number {
  let best = -1
  let bestDist = radius
  for (let i = 0; i < waypoints.length; i++) {
    const d = Math.hypot(waypoints[i].x - at.x, waypoints[i].y - at.y)
    if (d <= bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

/** 命中端点手柄（'from' = 路径起点那一端） */
export function hitEndpoint(route: Pt[], at: Pt, radius: number): 'from' | 'to' | null {
  if (route.length < 2) return null
  const dFrom = Math.hypot(route[0].x - at.x, route[0].y - at.y)
  const dTo = Math.hypot(route[route.length - 1].x - at.x, route[route.length - 1].y - at.y)
  if (dFrom <= radius && dFrom <= dTo) return 'from'
  if (dTo <= radius) return 'to'
  return null
}

/** 移动折点（返回新数组，不改原数组） */
export function moveWaypoint(waypoints: Pt[], index: number, to: Pt): Pt[] {
  if (index < 0 || index >= waypoints.length) return waypoints
  const out = waypoints.map((p) => ({ x: p.x, y: p.y }))
  out[index] = { x: to.x, y: to.y }
  return out
}

/** 删除折点 */
export function removeWaypoint(waypoints: Pt[], index: number): Pt[] {
  return waypoints.filter((_, i) => i !== index)
}

/**
 * 折点长度是否值得保存。
 *
 * P2 把门槛从 2 降到 1：只留一个折点就是"一个拐弯"，是完全正当的手绘意图。
 * 早先要求 ≥2 才生效，结果是用户拖出一个拐点、松手就消失。
 */
export function hasUsableWaypoints(waypoints: Pt[] | undefined): boolean {
  return !!waypoints && waypoints.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).length >= 1
}

/**
 * 拖拽连线时"落到哪里"的判定：优先连接点，其次节点本身。
 *
 * 落在节点上但没落在连接点上时，目标端口给 'auto'（朝来源方向自然求边界交点）——
 * 这就是"拖到图形上就接上"的手感，不必非要对准小圆点。
 */
export function resolveDropTarget(
  nodes: Node[],
  at: Pt,
  portRadius: number,
  hitPad = 0
): { nodeId: string; port: PortId } | null {
  // 先找连接点：可能落在别的节点覆盖区域里，连接点的优先级更高
  for (const n of nodes) {
    const p = nearestPort(n, at, portRadius)
    if (p) return { nodeId: n.id, port: p }
  }
  // 再找节点矩形：从后往前（后画的在上面）
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (
      at.x >= n.x - hitPad &&
      at.x <= n.x + n.w + hitPad &&
      at.y >= n.y - hitPad &&
      at.y <= n.y + n.h + hitPad
    ) {
      return { nodeId: n.id, port: 'auto' }
    }
  }
  return null
}

/** 折线的中点（连线标签默认落点，也用于折点手柄的初始位置参考） */
export function routeMidpoint(route: Pt[]): Pt {
  if (route.length === 0) return { x: 0, y: 0 }
  if (route.length === 1) return { x: route[0].x, y: route[0].y }
  const half = polylineLength(route) / 2
  let acc = 0
  for (let i = 1; i < route.length; i++) {
    const seg = Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y)
    if (acc + seg >= half) {
      const t = seg < 1e-9 ? 0 : (half - acc) / seg
      return {
        x: route[i - 1].x + (route[i].x - route[i - 1].x) * t,
        y: route[i - 1].y + (route[i].y - route[i - 1].y) * t
      }
    }
    acc += seg
  }
  return { x: route[route.length - 1].x, y: route[route.length - 1].y }
}

/** 两点连线的方向（拖拽连线预览用；返回单位向量） */
export function unitVector(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return { x: 1, y: 0 }
  return { x: dx / len, y: dy / len }
}

/** 节点中心（转发 nodeCenter，便于本模块自洽使用） */
export function centerOf(n: Node): Pt {
  return nodeCenter(n)
}
