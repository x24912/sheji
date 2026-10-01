import type { DiagramSettings, Edge, EdgeArrow, EdgeDirection, Node, PortId } from '../types/diagram'
import { estimateTextWidth } from './text'

export interface Pt {
  x: number
  y: number
}

/**
 * 连线是否虚线。
 *
 * 三条来源的优先级：新字段 `lineStyle` > 旧字段 `dashed` > 语义推导
 * （include/extend 关系一直画成虚线）。旧项目文件里只有 `dashed`，
 * 所以这里必须保留旧判据，否则打开老图会发现虚线变实线。
 */
export function edgeDashedOf(edge: Edge): boolean {
  if (edge.lineStyle) return edge.lineStyle === 'dashed'
  return edge.dashed === true || edge.branch === 'include' || edge.branch === 'extend'
}

/**
 * 连线的箭头方向。
 *
 * 缺省规则刻意与 v0.8 保持一致：**没写 arrow 字段的边，只有原本画虚线的那些才带箭头**
 * （include/extend、以及手工标为虚线的边）。这样：
 *  · 打开旧项目文件 → 观感与 v0.8 完全一样，不会突然冒出一堆箭头；
 *  · v0.9 手绘/生成的流程图连线会显式写 arrow: 'end'，从而真正带上箭头
 *    （在这之前实线连线根本没有箭头，手绘流程图缺它就不成立）。
 */
export function edgeArrowOf(edge: Edge): EdgeArrow {
  if (edge.arrow) return edge.arrow
  return edgeDashedOf(edge) ? 'end' : 'none'
}

/** 端口 id 与连线方向同名（top/right/bottom/left），auto 表示"朝对面求边界交点" */
function portDirection(port: PortId | undefined): EdgeDirection {
  return port && port !== 'auto' ? port : 'auto'
}

/**
 * 连线一端的锚点：指定了端口就落在该侧中点，否则朝 `toward` 求形状边界交点。
 * `toward` 由调用方按走线方式给出（折点走线朝第一个折点、直线朝对面节点），
 * 保证与 v0.8 的既有数学完全一致。
 */
function edgeEnd(node: Node, port: PortId | undefined, toward: Pt): Pt {
  if (port && port !== 'auto') return anchorPoint(node, port)
  return boundaryPoint(node, toward)
}

/** 端口锚点（画布上画连接点小圆、拖拽连线时都用它） */
export function portAnchor(node: Node, port: PortId): Pt {
  return anchorPoint(node, portDirection(port))
}

/** 节点中心 */
export function nodeCenter(n: Node): { x: number; y: number } {
  return { x: n.x + n.w / 2, y: n.y + n.h / 2 }
}

/** 椭圆型节点（属性 / 用例） */
function isEllipse(n: Node): boolean {
  return n.type === 'attribute' || n.type === 'usecase'
}

/** 菱形节点（联系 / 判断） */
function isDiamond(n: Node): boolean {
  return n.type === 'relation' || n.type === 'decision'
}

/**
 * 求中心到边界、方向朝向 `to` 的交点。
 *
 * 旧实现只返回边框的中点（上=顶部中央、右=右侧中央），
 * 于是斜向连线会从"边框中点"出发绕一大圈，甚至横穿中间的其他节点
 * （用例图里角色→用例的线穿过前几个用例就是这么来的）。
 * 这里改为按真实形状求交点：连线从最近的一侧自然射出。
 */
export function boundaryPoint(n: Node, to: Pt): Pt {
  const c = nodeCenter(n)
  const dx = to.x - c.x
  const dy = to.y - c.y
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return c
  const hw = Math.max(0.5, n.w / 2)
  const hh = Math.max(0.5, n.h / 2)

  if (isEllipse(n)) {
    // 椭圆参数方程：按角度缩放，保证交点在椭圆上
    const t = 1 / Math.hypot(dx / hw, dy / hh)
    return { x: c.x + dx * t, y: c.y + dy * t }
  }
  if (isDiamond(n)) {
    // 菱形 |x|/hw + |y|/hh = 1
    const t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
    return { x: c.x + dx * t, y: c.y + dy * t }
  }
  // 矩形
  const tx = dx === 0 ? Infinity : hw / Math.abs(dx)
  const ty = dy === 0 ? Infinity : hh / Math.abs(dy)
  const t = Math.min(tx, ty)
  return { x: c.x + dx * t, y: c.y + dy * t }
}

/** 线段与矩形是否相交（Liang–Barsky 裁剪），用于避障判定 */
export function segIntersectsRect(a: Pt, b: Pt, r: Rect, pad = 0): boolean {
  return clipSegToRect(a, b, r, pad) !== null
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 线段与矩形的裁剪结果（进入/离开参数 t），无交返回 null */
export function clipSegToRect(a: Pt, b: Pt, r: Rect, pad = 0): { t0: number; t1: number } | null {
  const x0 = r.x - pad
  const y0 = r.y - pad
  const x1 = r.x + r.w + pad
  const y1 = r.y + r.h + pad
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
    return true
  }
  if (!clip(-dx, a.x - x0)) return null
  if (!clip(dx, x1 - a.x)) return null
  if (!clip(-dy, a.y - y0)) return null
  if (!clip(dy, y1 - a.y)) return null
  return { t0, t1 }
}

/** 节点是否应当被连线避让（文本/系统边界只作背景，不参与避障） */
function isObstacle(n: Node): boolean {
  return n.type !== 'text' && n.type !== 'system'
}

/** 多段折线与矩形相交的累计长度 */
function pathCrossLen(pts: Pt[], r: Rect): number {
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const segLen = Math.hypot(b.x - a.x, b.y - a.y)
    if (segLen < 1e-9) continue
    const c = clipSegToRect(a, b, r, -2)
    if (c) total += Math.max(0, c.t1 - c.t0) * segLen
  }
  return total
}

/**
 * 连线路径：从 from 形状边界到 to 形状边界。
 *
 * 在直连会穿过其他节点时，尝试几种正交绕行（中点折、四分之一折、外部绕行），
 * 选"穿过的障碍总长度最小"的那条；都不如直连时就保持直连，
 * 避免为了避障把图绕得比穿过去还乱。
 *
 * 性能：先用包围盒把障碍过滤到"这条线可能经过的区域"，再逐个精确判定。
 * 大图（几百个属性椭圆）里这一步把每帧开销从 O(E×N) 降到接近 O(E×k)。
 */
export function routeEdge(
  from: Node,
  to: Node,
  fromDir: EdgeDirection = 'auto',
  toDir: EdgeDirection = 'auto',
  obstacles: Node[] = []
): Pt[] {
  // 手动指定了方向（连线工具的"上/右/下/左"）时沿用旧的正交折线行为
  const manual = fromDir !== 'auto' || toDir !== 'auto'
  if (manual) {
    const pts = orthoPath(from, to, fromDir, toDir)
    return clipPolylineEnds(pts, from, to)
  }

  const a = boundaryPoint(from, to)
  const b = boundaryPoint(to, from)
  const direct = [a, b]
  if (obstacles.length === 0) return direct

  // 包围盒预筛：连线和候选绕行最远不会超出两端点外扩 NEED 的区域
  const NEED = 80
  const minX = Math.min(a.x, b.x) - NEED
  const maxX = Math.max(a.x, b.x) + NEED
  const minY = Math.min(a.y, b.y) - NEED
  const maxY = Math.max(a.y, b.y) + NEED
  const blockers: Node[] = []
  for (const n of obstacles) {
    if (n.id === from.id || n.id === to.id || !isObstacle(n)) continue
    if (n.x > maxX || n.x + n.w < minX || n.y > maxY || n.y + n.h < minY) continue
    blockers.push(n)
  }
  if (blockers.length === 0) return direct

  const directCost = blockers.reduce((s, n) => s + pathCrossLen(direct, { x: n.x, y: n.y, w: n.w, h: n.h }), 0)
  if (directCost <= 0.5) return direct

  // 候选绕行：沿主轴在中点附近折 1~2 次
  const candidates: Pt[][] = []
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  candidates.push([a, { x: mx, y: a.y }, { x: mx, y: b.y }, b])
  candidates.push([a, { x: a.x, y: my }, { x: b.x, y: my }, b])
  const q1x = (a.x * 3 + b.x) / 4
  const q3x = (a.x + b.x * 3) / 4
  candidates.push([a, { x: q1x, y: a.y }, { x: q1x, y: b.y }, b])
  candidates.push([a, { x: q3x, y: a.y }, { x: q3x, y: b.y }, b])
  const q1y = (a.y * 3 + b.y) / 4
  const q3y = (a.y + b.y * 3) / 4
  candidates.push([a, { x: a.x, y: q1y }, { x: b.x, y: q1y }, b])
  candidates.push([a, { x: a.x, y: q3y }, { x: b.x, y: q3y }, b])

  let best = direct
  let bestCost = directCost
  for (const cand of candidates) {
    const cost = blockers.reduce((s, n) => s + pathCrossLen(cand, { x: n.x, y: n.y, w: n.w, h: n.h }), 0)
    if (cost < bestCost - 0.5) {
      bestCost = cost
      best = cand
    }
  }
  return best
}

/** 旧版正交折线（手动指定方向时使用），端点先按中心方向取边框中点 */
function orthoPath(from: Node, to: Node, fromDir: EdgeDirection, toDir: EdgeDirection): Pt[] {
  const a = anchorPoint(from, fromDir)
  const b = anchorPoint(to, toDir)
  const horizontal = fromDir === 'left' || fromDir === 'right'
  const vertical = fromDir === 'top' || fromDir === 'bottom'
  if (horizontal && (toDir === 'left' || toDir === 'right')) {
    const my = (a.y + b.y) / 2
    return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
  }
  if (vertical && (toDir === 'top' || toDir === 'bottom')) {
    const mx = (a.x + b.x) / 2
    return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
  }
  if (horizontal && (toDir === 'top' || toDir === 'bottom')) {
    const mx = (a.x + b.x) / 2
    return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
  }
  if (vertical && (toDir === 'left' || toDir === 'right')) {
    const my = (a.y + b.y) / 2
    return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
  }
  return [a, b]
}

/** 把折线首尾端点吸附到两个节点的形状边界上（手动折线用） */
function clipPolylineEnds(pts: Pt[], from: Node, to: Node): Pt[] {
  if (pts.length < 2) return pts
  const out = pts.map((p) => ({ ...p }))
  const nextFrom = out[1]
  const prevTo = out[out.length - 2]
  out[0] = boundaryPoint(from, nextFrom)
  out[out.length - 1] = boundaryPoint(to, prevTo)
  return out
}

/** 折线可见段的中点（用于放标签，保证不落在端点节点的形状里） */
export function visibleSegmentMid(pts: Pt[]): Pt {
  if (pts.length === 0) return { x: 0, y: 0 }
  if (pts.length === 1) return pts[0]
  // 取最长的一段，标签更不容易压住节点
  let bestI = 0
  let bestLen = -1
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
    if (len > bestLen) {
      bestLen = len
      bestI = i
    }
  }
  const a = pts[bestI]
  const b = pts[bestI + 1]
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** 连线标签的尺寸（胶囊底衬），画布与导出共用同一套计算 */
export function edgeLabelSize(label: string, settings: DiagramSettings): { w: number; h: number; size: number } {
  const size = Math.max(9, settings.fontSize - 1)
  return { w: Math.max(22, estimateTextWidth(label, size) + 14), h: size + 9, size }
}

/**
 * 计算所有连线标签的落点。
 *
 * 旧实现直接把标签放在路径中点，于是"1"/"N"这类基数标签常常压在实体或联系上。
 * 这里按"沿路径滑动 + 垂直偏移"寻找第一个不与节点/其他标签相撞的位置。
 */
export function placeEdgeLabels(
  items: Array<{ id: string; label: string; pts: Pt[]; from: Node; to: Node }>,
  nodes: Node[],
  settings: DiagramSettings
): Map<string, { x: number; y: number; w: number; h: number }> {
  const result = new Map<string, { x: number; y: number; w: number; h: number }>()
  const obstacles: Rect[] = nodes
    .filter(isObstacle)
    .map((n) =>
      isEllipse(n)
        ? {
            x: n.x + n.w / 2 - (n.w / 2) * Math.SQRT1_2,
            y: n.y + n.h / 2 - (n.h / 2) * Math.SQRT1_2,
            w: n.w * Math.SQRT1_2,
            h: n.h * Math.SQRT1_2
          }
        : { x: n.x, y: n.y, w: n.w, h: n.h }
    )
  const placed: Rect[] = []
  const hit = (r: Rect): boolean =>
    obstacles.some((o) => r.x < o.x + o.w + 2 && r.x + r.w + 2 > o.x && r.y < o.y + o.h + 2 && r.y + r.h + 2 > o.y) ||
    placed.some((o) => r.x < o.x + o.w + 3 && r.x + r.w + 3 > o.x && r.y < o.y + o.h + 3 && r.y + r.h + 3 > o.y)

  // 先放长的（»include« 这类）标签，短标签更容易找到空位
  const ordered = [...items].sort((a, b) => b.label.length - a.label.length)
  for (const it of ordered) {
    const { w, h } = edgeLabelSize(it.label, settings)
    const pts = it.pts
    if (pts.length < 2) {
      result.set(it.id, { x: pts[0]?.x ?? 0, y: pts[0]?.y ?? 0, w, h })
      continue
    }
    // 沿整条路径按 t 采样，垂直方向再试几个偏移。
    // 候选数量刻意压得很小（9 个采样点 × 7 个偏移上下界提前退出）：
    // 这里每帧都要跑，候选一多，几百条边的大图立刻掉到 10fps 以下。
    const OFF = [0, h * 0.8, -h * 0.8, h * 1.7, -h * 1.7]
    let best: { x: number; y: number } | null = null
    let bestScore = Infinity
    const samples = [0.5, 0.4, 0.6, 0.32, 0.68]
    // 路径总长与各段前缀和只算一次
    const segLens: number[] = []
    let total = 0
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
      segLens.push(len)
      total += len
    }
    if (total < 1e-6) {
      result.set(it.id, { x: pts[0].x, y: pts[0].y, w, h })
      placed.push({ x: pts[0].x - w / 2, y: pts[0].y - h / 2, w, h })
      continue
    }
    outer: for (const t of samples) {
      const goal = t * total
      let acc = 0
      let segIdx = 0
      for (let i = 0; i < segLens.length; i++) {
        if (acc + segLens[i] >= goal) {
          segIdx = i
          break
        }
        acc += segLens[i]
        segIdx = i
      }
      const a = pts[segIdx]
      const b = pts[segIdx + 1] ?? pts[segIdx]
      const segLen = segLens[segIdx] || 1
      const local = Math.min(1, Math.max(0, (goal - acc) / segLen))
      const px = a.x + (b.x - a.x) * local
      const py = a.y + (b.y - a.y) * local
      const nx = -(b.y - a.y) / segLen
      const ny = (b.x - a.x) / segLen
      for (const off of OFF) {
        const cx = px + nx * off
        const cy = py + ny * off
        const r: Rect = { x: cx - w / 2, y: cy - h / 2, w, h }
        const score = (hit(r) ? 1000 : 0) + Math.abs(off) + Math.abs(t - 0.5) * 40
        if (score < bestScore) {
          bestScore = score
          best = { x: cx, y: cy }
        }
        if (score < 1) break outer
      }
    }
    const center = best ?? visibleSegmentMid(pts)
    result.set(it.id, { x: center.x, y: center.y, w, h })
    placed.push({ x: center.x - w / 2, y: center.y - h / 2, w, h })
  }
  return result
}

/**
 * 从 Edge 构建路由所需的输入；生成器已给出显式折点时优先采用。
 *
 * 优先级是刻意排成这样的：
 *  1. `points`（生成器算好的整条走线，如用例图的"走廊"绕行）——最可信，原样使用；
 *  2. `waypoints`（用户摆出来的折点）——端点仍求形状边界交点，中间段照用户的意思走。
 *     用户明确摆好的走线绝不能被避障逻辑改写，否则"拖了折点又被弹回去"；
 *  3. `routing` 为直线/曲线——只取两个边界交点，弯曲交给 pathStraight / pathCurve；
 *  4. 其余（含缺省、含旧项目文件里没有 routing 的边）——原有正交避障路由。
 */
export function edgeRouteFor(edge: Edge, from: Node, to: Node, obstacles: Node[]): Pt[] {
  if (edge.points && edge.points.length >= 2) return edge.points.map((p) => ({ x: p.x, y: p.y }))
  // 折点可能被手工改坏（NaN/Infinity 会让整条 path 的 d 变成非法值，连线直接消失），
  // 先过滤；活下来的不足 1 个就当作没设过折点，继续走后面的走线方式判断。
  const wps: Pt[] = (edge.waypoints ?? []).filter(
    (p): p is Pt => !!p && Number.isFinite(p.x) && Number.isFinite(p.y)
  )
  // 门槛从 2 降到 1（P2）：只留一个折点就是"一个拐弯"，是完全正当的手绘意图。
  // 早先要求 ≥2 才生效，结果是"双击连线加一个折点、松手就没了"。
  if (wps.length >= 1) {
    // 端点朝向不另算一次「按下方向」：boundaryPoint 直接朝第一个折点求边界交点，
    // 与自动路由同一套数学，也省得 direction 与折点打架时出现两种结果。
    // 指定了端口时改用端口锚点 —— 用户从某个连接点拉出来的线，就该钉在那个连接点上。
    const a = edgeEnd(from, edge.ports?.from, { x: wps[0].x, y: wps[0].y })
    const b = edgeEnd(to, edge.ports?.to, { x: wps[wps.length - 1].x, y: wps[wps.length - 1].y })
    // 折点本身也可能被摆到节点里，那时端点交点会退化成节点中心，
    // 与自动路由里 clipPolylineEnds 的处理完全一致，不必特殊对待。
    if (allFinitePt(a) && allFinitePt(b)) return [a, ...wps.map((p) => ({ x: p.x, y: p.y })), b]
  }
  // 直线与曲线都只要两个边界交点（pathStraight / pathCurve 负责渲染），
  // 因此这里刻意不做避障：用户选了直线/曲线，就该看到一条直的/顺的线。
  if (edge.routing === 'straight') {
    return [edgeEnd(from, edge.ports?.from, to), edgeEnd(to, edge.ports?.to, from)]
  }
  if (edge.routing === 'curved') {
    /**
     * 曲线必须在两端之间**补一个中间点**。
     *
     * 只给两个点的话，Catmull-Rom 会退化成一条直线段 ——
     * 用户点了"曲线"却得到一条直线，这个开关等于摆设。
     * 中间点沿垂直于连线的方向外拱，弧度取弦长的 15%（上限 60），
     * 这样近距离的小箭头不会被甩出夸张的大弧，长连线又能明显看出是弯的。
     */
    const a = edgeEnd(from, edge.ports?.from, to)
    const b = edgeEnd(to, edge.ports?.to, from)
    return [a, curvedMidpoint(a, b), b]
  }
  const fd: EdgeDirection =
    edge.direction?.from && edge.direction.from !== 'auto' ? edge.direction.from : portDirection(edge.ports?.from)
  const td: EdgeDirection =
    edge.direction?.to && edge.direction.to !== 'auto' ? edge.direction.to : portDirection(edge.ports?.to)
  return routeEdge(from, to, fd, td, obstacles)
}

/**
 * 曲线走线的中间控制点：取弦中点再沿法线外拱。
 *
 * 取固定的 15% 弦长（上限 60px）而不是固定像素：短连线的弧度不至于夸张，
 * 长连线的弯曲又能一眼看出来。方向取 (dy, -dx)，保证结果确定、可断言。
 */
function curvedMidpoint(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return { x: a.x, y: a.y }
  const bow = Math.min(len * 0.15, 60)
  return {
    x: (a.x + b.x) / 2 + (dy / len) * bow,
    y: (a.y + b.y) / 2 - (dx / len) * bow
  }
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
 *
 * auto 方向下端点吸附在形状边界（不再固定用边框中点），必要时绕开障碍节点；
 * 手动指定了上/下/左/右时沿用正交折线。
 * `obstacles` 是可选的避障候选（通常传整张图的节点）。
 */
export function edgePath(
  from: Node,
  to: Node,
  fromDir: EdgeDirection,
  toDir: EdgeDirection,
  obstacles: Node[] = []
): Pt[] {
  return routeEdge(from, to, fromDir, toDir, obstacles)
}

const fix = (n: number): number => Math.round(n * 100) / 100

/** 坐标点是否有效（NaN/Infinity 会让整条 path 的 d 变成非法值，连线直接消失） */
function allFinitePt(p: Pt | undefined | null): p is Pt {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y)
}

/**
 * 折线（直线段相连，无圆角）。用于「直线」走线。
 *
 * 与 pathD(points, 0) 的区别只在语义：pathD 是为正交折线准备的，
 * 这里明确表达"就是一条直线段序列"，调用点读起来不必猜 cornerRadius 该给几。
 */
export function pathStraight(points: Pt[]): string {
  const valid = points.filter(allFinitePt)
  if (valid.length === 0) return ''
  let d = `M ${fix(valid[0].x)} ${fix(valid[0].y)}`
  for (let i = 1; i < valid.length; i++) d += ` L ${fix(valid[i].x)} ${fix(valid[i].y)}`
  return d
}

/**
 * 平滑曲线路径（Catmull-Rom 转三次贝塞尔）。
 *
 * 用途是「曲线」走线。要求：曲线必须**精确穿过每一个输入点** ——
 * 端点吸附在形状边界上，如果曲线只是"大致靠近"端点，视觉上就会脱开。
 * Catmull-Rom 正好满足这个性质，转成贝塞尔后由渲染器统一画 cubic。
 *
 * 控制点偏移量按 1/6 段长夹取（tension），这样两个几乎重合的点
 * 不会算出巨大的控制点、把曲线甩出一个大圈。
 */
export function pathCurve(points: Pt[]): string {
  const p = points.filter(allFinitePt)
  if (p.length === 0) return ''
  if (p.length === 1) return `M ${fix(p[0].x)} ${fix(p[0].y)}`
  if (p.length === 2) return `M ${fix(p[0].x)} ${fix(p[0].y)} L ${fix(p[1].x)} ${fix(p[1].y)}`

  const TENSION = 1 / 6
  let d = `M ${fix(p[0].x)} ${fix(p[0].y)}`
  for (let i = 0; i < p.length - 1; i++) {
    // 端点处把首尾虚化一份，使曲线在两端同样平滑（标准做法）
    const p0 = p[i - 1] ?? p[i]
    const p1 = p[i]
    const p2 = p[i + 1]
    const p3 = p[i + 2] ?? p[i + 1]
    // 控制点 = 当前点 + 切线方向 * 段长 * tension，并按段长夹取防止过冲
    const seg = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const lim = seg * TENSION * 2
    const clamp = (vx: number, vy: number): Pt => {
      const len = Math.hypot(vx, vy)
      if (len < 1e-9) return { x: 0, y: 0 }
      const k = Math.min(len, lim) / len
      return { x: vx * k, y: vy * k }
    }
    const c1 = clamp((p2.x - p0.x) * TENSION, (p2.y - p0.y) * TENSION)
    const c2 = clamp((p3.x - p1.x) * TENSION, (p3.y - p1.y) * TENSION)
    d +=
      ` C ${fix(p1.x + c1.x)} ${fix(p1.y + c1.y)}` +
      ` ${fix(p2.x - c2.x)} ${fix(p2.y - c2.y)}` +
      ` ${fix(p2.x)} ${fix(p2.y)}`
  }
  return d
}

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
