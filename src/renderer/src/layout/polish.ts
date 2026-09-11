import type { Node } from '../types/diagram'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface ResolveOptions {
  /** 判断某个节点是否允许被移动（默认全部可动）；用于“实体/联系固定，只挪属性” */
  movable?: (node: Node) => boolean
  /** 节点之间额外保留的间距 */
  gap?: number
  /** 最大迭代次数 */
  iterations?: number
  /** 单个节点相对初始位置的最大位移，避免越推越远 */
  maxShift?: number
  /** 只对可移动节点生效的额外避让矩形 */
  obstacles?: Rect[]
  /**
   * 每次位移后把节点约束回允许的区域（返回修正后的坐标）。
   * 用于"属性只能待在自己实体扇区内"这类硬约束：约束之后，
   * 推挤就不会把属性挤到相邻实体的地盘上（实测 role_id 会被推到 204px 外，
   * 比离别的实体还远，观感上就是"属性挂错了表"）。
   */
  constrain?: (node: Node) => { x: number; y: number }
}

/** 两矩形在各自加 pad 后的重叠量（正数表示重叠） */
function overlapOf(a: Rect, b: Rect, gap: number): { x: number; y: number } {
  const ox = Math.min(a.x + a.w + gap, b.x + b.w + gap) - Math.max(a.x - gap, b.x - gap)
  const oy = Math.min(a.y + a.h + gap, b.y + b.h + gap) - Math.max(a.y - gap, b.y - gap)
  return { x: ox, y: oy }
}

/**
 * 消除节点重叠（美观性收尾）。
 *
 * 生成器各自的布局算法只保证“大方向正确”，密集时仍可能出现椭圆/矩形互相压住。
 * 这里做一次轻量的分离迭代：每次沿重叠更小的轴推开一点，收敛即停。
 *
 * 关键约束：**可移动节点只能"离开"固定节点，绝不能被推到固定节点身上**。
 * 旧实现按"谁在左/上谁往负方向让"决定方向，当可移动节点本来就在左边时，
 * 会把它继续往左推——结果是把属性椭圆推进了别的实体里（实测 1722px² 的重叠）。
 * 现在统一改成：可移动方沿"背离固定方"的方向让位。
 */
export function resolveOverlaps(nodes: Node[], options: ResolveOptions = {}): void {
  const gap = options.gap ?? 12
  const iterations = options.iterations ?? 40
  const maxShift = options.maxShift ?? 180
  const movable = options.movable ?? (() => true)
  const obstacles = options.obstacles ?? []
  const constrain = options.constrain
  if (nodes.length < 2 && obstacles.length === 0) return

  const origin = new Map<Node, { x: number; y: number }>()
  for (const n of nodes) origin.set(n, { x: n.x, y: n.y })

  const clampShift = (n: Node): void => {
    if (constrain && movable(n)) {
      const fixed = constrain(n)
      n.x = fixed.x
      n.y = fixed.y
      // 约束后的位置作为新的原点，避免 maxShift 把节点又拉回越界处
      origin.set(n, { x: n.x, y: n.y })
      return
    }
    const o = origin.get(n)
    if (!o) return
    const dx = n.x - o.x
    const dy = n.y - o.y
    if (Math.abs(dx) > maxShift) n.x = o.x + Math.sign(dx) * maxShift
    if (Math.abs(dy) > maxShift) n.y = o.y + Math.sign(dy) * maxShift
  }

  /**
   * 把可移动的 a 推离矩形 b。返回是否发生位移。
   * 方向由两者中心的相对位置决定 —— 永远是"往远处推"。
   */
  const pushAway = (a: Node, b: Rect): boolean => {
    const { x: ox, y: oy } = overlapOf(a, b, gap)
    if (ox <= 0 || oy <= 0) return false
    const horizontal = ox <= oy
    const amount = horizontal ? ox : oy
    const aCx = a.x + a.w / 2
    const aCy = a.y + a.h / 2
    const bCx = b.x + b.w / 2
    const bCy = b.y + b.h / 2
    const dir = horizontal ? (aCx <= bCx ? -1 : 1) : aCy <= bCy ? -1 : 1
    if (horizontal) a.x += dir * amount
    else a.y += dir * amount
    clampShift(a)
    return true
  }

  /** 两节点都可动：对半分，方向同为"互相离开" */
  const splitApart = (a: Node, b: Node): boolean => {
    const { x: ox, y: oy } = overlapOf(
      { x: a.x, y: a.y, w: a.w, h: a.h },
      { x: b.x, y: b.y, w: b.w, h: b.h },
      gap
    )
    if (ox <= 0 || oy <= 0) return false
    const horizontal = ox <= oy
    const amount = horizontal ? ox : oy
    const dir = horizontal
      ? a.x + a.w / 2 <= b.x + b.w / 2
        ? -1
        : 1
      : a.y + a.h / 2 <= b.y + b.h / 2
        ? -1
        : 1
    const half = amount / 2 + 0.5
    if (horizontal) {
      a.x += dir * half
      b.x -= dir * half
    } else {
      a.y += dir * half
      b.y -= dir * half
    }
    clampShift(a)
    clampShift(b)
    return true
  }

  const rectOf = (n: Node): Rect => ({ x: n.x, y: n.y, w: n.w, h: n.h })

  /**
   * 空间网格：只比较落在同一格/相邻格里的节点。
   *
   * 朴素的双重循环在 388 个节点时要比较 7.5 万对 × 40 轮 ≈ 300 万次，
   * 实测把一次生成从 85ms 拖到 450ms（点"生成"能明显感到卡）。
   * 用网格把"可能重叠"的候选限制在常数个邻居后，生成回到 10ms 量级。
   */
  const cellSize = Math.max(48, gap * 4 + 64)
  const gridKey = (x: number, y: number): string => `${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`
  let cells = new Map<string, Node[]>()

  const rebuild = (): void => {
    cells = new Map()
    for (const n of nodes) {
      const k = gridKey(n.x + n.w / 2, n.y + n.h / 2)
      const arr = cells.get(k)
      if (arr) arr.push(n)
      else cells.set(k, [n])
    }
  }

  /** 收集与 a 可能接触的邻居（3×3 格） */
  const neighborsOf = (a: Node): Node[] => {
    const cx = Math.floor((a.x + a.w / 2) / cellSize)
    const cy = Math.floor((a.y + a.h / 2) / cellSize)
    const out: Node[] = []
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = cells.get(`${cx + dx}:${cy + dy}`)
        if (arr) for (const n of arr) if (n !== a) out.push(n)
      }
    }
    return out
  }

  for (let iter = 0; iter < iterations; iter++) {
    rebuild()
    let moved = false
    for (const a of nodes) {
      const aMov = movable(a)
      // 只有发生过位移才需要刷新它的格子；简单起见每轮重建一次网格即可
      for (const b of neighborsOf(a)) {
        const bMov = movable(b)
        if (!aMov && !bMov) continue
        if (aMov && bMov) {
          // 双方都可动时只处理一次（按 id 序保证方向一致）
          if (a.id > b.id) continue
          if (splitApart(a, b)) moved = true
        } else if (aMov) {
          if (pushAway(a, rectOf(b))) moved = true
        } else {
          if (pushAway(b, rectOf(a))) moved = true
        }
      }
      if (aMov) {
        for (const r of obstacles) {
          if (pushAway(a, r)) moved = true
        }
      }
    }
    if (!moved) break
  }

  for (const n of nodes) {
    n.x = Math.round(n.x)
    n.y = Math.round(n.y)
  }
}
