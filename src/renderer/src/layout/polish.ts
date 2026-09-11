import type { Node } from '../types/diagram'

export interface ResolveOptions {
  /** 判断某个节点是否允许被移动（默认全部可动）；用于“实体/联系固定，只挪属性” */
  movable?: (node: Node) => boolean
  /** 节点之间额外保留的间距 */
  gap?: number
  /** 最大迭代次数 */
  iterations?: number
  /** 单个节点相对初始位置的最大位移，避免越推越远 */
  maxShift?: number
}

/**
 * 消除节点重叠（美观性收尾）。
 *
 * 生成器各自的布局算法只保证“大方向正确”，密集时仍可能出现椭圆/矩形互相压住。
 * 这里做一次轻量的分离迭代：每次沿重叠更小的轴推开一点，收敛即停。
 * 只移动允许移动的节点（默认全部），并且限制累计位移，避免图形被推散。
 */
export function resolveOverlaps(nodes: Node[], options: ResolveOptions = {}): void {
  const gap = options.gap ?? 12
  const iterations = options.iterations ?? 40
  const maxShift = options.maxShift ?? 180
  const movable = options.movable ?? (() => true)
  if (nodes.length < 2) return

  const origin = new Map<Node, { x: number; y: number }>()
  for (const n of nodes) origin.set(n, { x: n.x, y: n.y })

  const clampShift = (n: Node): void => {
    const o = origin.get(n)
    if (!o) return
    const dx = n.x - o.x
    const dy = n.y - o.y
    if (Math.abs(dx) > maxShift) n.x = o.x + Math.sign(dx) * maxShift
    if (Math.abs(dy) > maxShift) n.y = o.y + Math.sign(dy) * maxShift
  }

  for (let iter = 0; iter < iterations; iter++) {
    let moved = false
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const ox = Math.min(a.x + a.w + gap, b.x + b.w) - Math.max(a.x - gap, b.x)
        const oy = Math.min(a.y + a.h + gap, b.y + b.h) - Math.max(a.y - gap, b.y)
        if (ox <= 0 || oy <= 0) continue

        const aMov = movable(a)
        const bMov = movable(b)
        if (!aMov && !bMov) continue

        // 沿重叠更小的轴分开，位移最小、观感最自然
        const horizontal = ox <= oy
        const amount = horizontal ? ox : oy
        const sign = horizontal
          ? a.x + a.w / 2 <= b.x + b.w / 2
            ? -1
            : 1
          : a.y + a.h / 2 <= b.y + b.h / 2
            ? -1
            : 1

        let ax = 0
        let ay = 0
        let bx = 0
        let by = 0
        if (aMov && bMov) {
          const half = amount / 2 + 0.5
          if (horizontal) {
            ax = sign * half
            bx = -sign * half
          } else {
            ay = sign * half
            by = -sign * half
          }
        } else if (aMov) {
          if (horizontal) ax = sign * amount
          else ay = sign * amount
        } else {
          if (horizontal) bx = -sign * amount
          else by = -sign * amount
        }

        if (ax !== 0 || ay !== 0) {
          a.x += ax
          a.y += ay
          clampShift(a)
          moved = true
        }
        if (bx !== 0 || by !== 0) {
          b.x += bx
          b.y += by
          clampShift(b)
          moved = true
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
