import type { Node } from '../types/diagram'

/**
 * 对齐 / 分布 / 吸附 的纯几何内核（P1 画布）。
 *
 * 这一层刻意不碰 React、不碰 store、不碰 DOM：它只做"给一组节点算新坐标"。
 * 好处是这三件事（对齐按钮、分布按钮、拖拽时的参考线吸附）能共用同一套数学，
 * 也就不会出现"点对齐按钮的结果"和"拖到参考线上"差一个像素这种漂移，
 * 而且全部可以在 vitest 里直接断言，不必起 Electron 窗口。
 */

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Pt {
  x: number
  y: number
}

/** 参考线：一条对齐提示线（已按可见范围裁剪，供画布直接画） */
export interface Guide {
  axis: 'x' | 'y'
  /** axis=x 时是竖线的 x 坐标；axis=y 时是横线的 y 坐标 */
  pos: number
  /** 线的可见起点 / 终点（沿另一轴） */
  from: number
  to: number
  /**
   * 对齐依据。区分开是为了让界面能给出不同提示，
   * 也为将来"只吸附到中线"这类偏好留出余地。
   */
  kind: 'center' | 'edge' | 'spacing' | 'grid'
}

export const bboxOf = (nodes: Box[]): Box => {
  if (nodes.length === 0) return { x: 0, y: 0, w: 0, h: 0 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of nodes) {
    x0 = Math.min(x0, n.x)
    y0 = Math.min(y0, n.y)
    x1 = Math.max(x1, n.x + n.w)
    y1 = Math.max(y1, n.y + n.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** 节点的三条横向基准（左 / 中 / 右）与三条纵向基准（上 / 中 / 下） */
export const xAnchors = (b: Box): number[] => [b.x, b.x + b.w / 2, b.x + b.w]
export const yAnchors = (b: Box): number[] => [b.y, b.y + b.h / 2, b.y + b.h]

export function snapToGridValue(v: number, grid: number): number {
  if (!(grid > 0)) return v
  return Math.round(v / grid) * grid
}

/**
 * 参考线吸附。
 *
 * 输入是"用户拖到哪了"（裸坐标）与"其他节点"，输出是"吸附后的坐标 + 要画的参考线"。
 *
 * 三个刻意的设计决定：
 *  1. **先按轴独立求解**：横轴与纵轴的吸附互不影响，否则斜向拖动时会被拉歪。
 *  2. **等值优先取最近**：多个候选线命中时选距离最小的那个，符合手感；
 *     距离相同时取先出现的（候选顺序由调用方按"由近到远"排好，见 candidateOrder）。
 *  3. **吸附距离用世界坐标**，不经缩放换算 —— 调用方传进来的阈值已经除过 scale，
 *     这样放大画布时吸附的"手感距离"始终是固定的屏幕像素，不会放大后变得黏手。
 */
export interface SnapInput {
  /** 正在移动的整体包围盒（裸坐标，未吸附） */
  moving: Box
  /** 其他节点（静止的），用于提供参考线 */
  others: Box[]
  /** 吸附阈值（世界坐标），通常取 6 / scale */
  threshold: number
}

export interface SnapResult {
  x: number
  y: number
  guides: Guide[]
}

export function snapBox(input: SnapInput): SnapResult {
  const { moving, others, threshold } = input
  const guides: Guide[] = []
  if (others.length === 0 || !(threshold > 0)) return { x: moving.x, y: moving.y, guides }

  // 让"最近的对齐点"先出现，这样同距离时取到的是最近的那个
  const orderKey = (d: number): number => Math.abs(d)
  const best = (
    mine: number[],
    theirs: number[]
  ): { delta: number; pos: number; kind: Guide['kind'] } | null => {
    let bestHit: { delta: number; pos: number; kind: Guide['kind'] } | null = null
    for (const t of theirs) {
      for (const m of mine) {
        const delta = t - m
        if (Math.abs(delta) > threshold) continue
        if (bestHit === null || orderKey(delta) < orderKey(bestHit.delta)) {
          // 三条基准各自的语义：首尾是"边对齐"，中间是"中线对齐"
          const isCenter = Math.abs(m - (moving.x + moving.w / 2)) < 1e-9
          bestHit = { delta, pos: t, kind: isCenter ? 'center' : 'edge' }
        }
      }
    }
    return bestHit
  }

  const myX = xAnchors(moving)
  const myY = yAnchors(moving)
  const theirX: number[] = []
  const theirY: number[] = []
  for (const o of others) {
    theirX.push(...xAnchors(o))
    theirY.push(...yAnchors(o))
  }

  const hx = best(myX, theirX)
  const hy = best(myY, theirY)

  let x = moving.x
  let y = moving.y
  if (hx) {
    x = moving.x + hx.delta
    guides.push({ axis: 'x', pos: hx.pos, from: 0, to: 0, kind: hx.kind })
  }
  if (hy) {
    y = moving.y + hy.delta
    guides.push({ axis: 'y', pos: hy.pos, from: 0, to: 0, kind: hy.kind })
  }
  return { x, y, guides }
}

/**
 * 把参考线裁到"参与对齐的那些节点 + 移动节点"的范围内，并补上两端留白。
 *
 * 不裁剪的话，一条参考线会横穿整个画布，视觉上非常吵；
 * 真实的绘图工具都只画到相关图形附近。
 */
export function clipGuides(guides: Guide[], moving: Box, others: Box[], pad = 16): Guide[] {
  if (guides.length === 0) return guides
  const span = bboxOf([{ x: moving.x - pad, y: moving.y - pad, w: moving.w + pad * 2, h: moving.h + pad * 2 }, ...others])
  return guides.map((g) => {
    if (g.axis === 'x') return { ...g, from: span.y, to: span.y + span.h }
    return { ...g, from: span.x, to: span.x + span.w }
  })
}

/* ------------------------------------------------------------------ *
 * 对齐（6 种：左 / 水平居中 / 右 / 上 / 垂直居中 / 下）
 *
 * 约定：以选区包围盒为基准。最后一个参数 keep 是"锚点节点"的 id ——
 * 当用户是"拖到某条参考线上松手"时，把那条线所在的节点固定住，
 * 其余节点朝它对齐，这样结果与用户看到的参考线一致。
 * ------------------------------------------------------------------ */

export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'

export const ALIGN_LABELS: Record<AlignKind, string> = {
  left: '左对齐',
  hcenter: '水平居中',
  right: '右对齐',
  top: '顶对齐',
  vcenter: '垂直居中',
  bottom: '底对齐'
}

export interface NodePatch {
  id: string
  x: number
  y: number
}

/**
 * 计算对齐后的新坐标。
 *
 * 少于 2 个节点时返回空数组（没有对齐的意义，也避免产生一条空撤销历史）。
 */
export function alignNodes(nodes: Node[], kind: AlignKind, anchorId?: string): NodePatch[] {
  // 隐藏节点不参与对齐：它不在画面上，对齐它等于把可见内容挪到别处
  const live = nodes.filter((n) => !n.hidden)
  if (live.length < 2) return []
  const box = bboxOf(live)

  // 锚点：优先用调用方指定的（参考线吸出来的那个），否则用包围盒
  const anchor = (anchorId && live.find((n) => n.id === anchorId)) || null
  const aBox = anchor ? { x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h } : box

  return live.map((n) => {
    switch (kind) {
      case 'left':
        return { id: n.id, x: aBox.x, y: n.y }
      case 'hcenter':
        return { id: n.id, x: aBox.x + aBox.w / 2 - n.w / 2, y: n.y }
      case 'right':
        return { id: n.id, x: aBox.x + aBox.w - n.w, y: n.y }
      case 'top':
        return { id: n.id, x: n.x, y: aBox.y }
      case 'vcenter':
        return { id: n.id, x: n.x, y: aBox.y + aBox.h / 2 - n.h / 2 }
      case 'bottom':
      default:
        return { id: n.id, x: n.x, y: aBox.y + aBox.h - n.h }
    }
  })
}

/* ------------------------------------------------------------------ *
 * 分布（水平 / 垂直等距）
 *
 * 用的是"两端固定、中间均分空隙"的经典定义（与 PowerPoint / WPS 一致）：
 * 让相邻节点的**间隙**相等，而不是让节点中心等距 —— 后者在尺寸不一时
 * 看起来仍然是歪的。两端节点不动，符合用户"以现有范围为界"的预期。
 * ------------------------------------------------------------------ */

export type DistributeKind = 'horizontal' | 'vertical'

export const DISTRIBUTE_LABELS: Record<DistributeKind, string> = {
  horizontal: '水平等距',
  vertical: '垂直等距'
}

export function distributeNodes(nodes: Node[], kind: DistributeKind): NodePatch[] {
  const live = nodes.filter((n) => !n.hidden)
  // 少于 3 个节点没有"中间的"可排，两端不动就等于什么都没做
  if (live.length < 3) return []

  if (kind === 'horizontal') {
    const sorted = [...live].sort((a, b) => a.x - b.x || a.id.localeCompare(b.id))
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    // 总空隙 = 从第一个左边到最后一个右边的总跨度 - 所有节点宽度
    const span = last.x + last.w - first.x
    const totalW = sorted.reduce((s, n) => s + n.w, 0)
    const gap = (span - totalW) / (sorted.length - 1)
    let cursor = first.x
    return sorted.map((n) => {
      const patch = { id: n.id, x: cursor, y: n.y }
      cursor += n.w + gap
      return patch
    })
  }

  const sorted = [...live].sort((a, b) => a.y - b.y || a.id.localeCompare(b.id))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = last.y + last.h - first.y
  const totalH = sorted.reduce((s, n) => s + n.h, 0)
  const gap = (span - totalH) / (sorted.length - 1)
  let cursor = first.y
  return sorted.map((n) => {
    const patch = { id: n.id, x: n.x, y: cursor }
    cursor += n.h + gap
    return patch
  })
}

/* ------------------------------------------------------------------ *
 * 组合 / 解除组合
 * ------------------------------------------------------------------ */

/**
 * 把一个 id 列表变成"要同组"的节点 id 集合。
 *
 * 规则：组合要求至少 2 个可见节点；已经同组的节点保持原组，
 * 其余节点归入一个新组 —— 这样"先组合 A、再连 B 一起组合"不会把 A 的组打散。
 */
export function groupAssignment(nodes: Node[], ids: string[]): { newGroup: string[]; kept: Map<string, string> } {
  const idSet = new Set(ids)
  const picked = nodes.filter((n) => idSet.has(n.id) && !n.hidden)
  const kept = new Map<string, string>()
  const newGroup: string[] = []
  if (picked.length < 2) return { newGroup, kept }
  for (const n of picked) {
    if (n.groupId) kept.set(n.id, n.groupId)
    else newGroup.push(n.id)
  }
  return { newGroup, kept }
}

/**
 * 扩展选择集：选中某个节点时，把同组节点一并带上。
 * 这是"组合"能一起拖动/一起删除的关键，不必在每个 action 里各写一遍。
 */
export function expandByGroup(nodes: Node[], ids: string[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out = new Set(ids)
  for (const id of ids) {
    const g = byId.get(id)?.groupId
    if (!g) continue
    for (const n of nodes) if (n.groupId === g) out.add(n.id)
  }
  return [...out]
}

/* ------------------------------------------------------------------ *
 * 框选命中
 * ------------------------------------------------------------------ */

/**
 * 框选：哪些节点算"被框住"。
 *
 * 采用"相交即选中"（而非"完全包含"）：与 WPS / Figma 一致，
 * 用户从左往右或从右往左拖的手感都不必区分方向。
 */
export function nodesInMarquee(nodes: Node[], box: Box): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.hidden) continue
    if (n.x < box.x + box.w && n.x + n.w > box.x && n.y < box.y + box.h && n.y + n.h > box.y) {
      out.push(n.id)
    }
  }
  return out
}
