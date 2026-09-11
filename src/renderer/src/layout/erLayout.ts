import type { NodeType } from '../types/diagram'
import { themeOf as themeOfNode } from '../theme/theme'

/** 布局密度系数：紧凑 0.75 / 标准 1 / 宽松 1.3 */
export function densityFactor(density: 'compact' | 'standard' | 'loose'): number {
  return density === 'compact' ? 0.75 : density === 'loose' ? 1.3 : 1
}

export interface LayoutItem {
  id: string
  w: number
  h: number
}

export interface LayoutLink {
  a: string
  b: string
}

/**
 * 力导向布局（优化版）：
 * - 网格初始分布 + 螺旋扰动避免对称死锁
 * - 线性斥力 + 弹簧拉力
 * - 迭代中周期性碰撞推挤，保证节点不重叠
 * - 收敛后网格对齐
 */
export function forceLayout(
  items: LayoutItem[],
  links: LayoutLink[],
  opts: { iterations?: number; gap?: number; seed?: 'circle' | 'grid' } = {}
): Map<string, { x: number; y: number }> {
  const { iterations = 420, gap = 140 } = opts
  const pos = new Map<string, { x: number; y: number }>()
  const vel = new Map<string, { x: number; y: number }>()
  const n = items.length
  if (n === 0) return pos

  // 1. 初始位置：网格（圆环仅为兜底）
  const cols = Math.ceil(Math.sqrt(n))
  const cellW = gap + Math.max(...items.map((i) => i.w))
  const cellH = gap + Math.max(...items.map((i) => i.h))
  items.forEach((it, i) => {
    const cx = (i % cols) * cellW
    const cy = Math.floor(i / cols) * cellH
    // 轻微正弦扰动破坏对称
    pos.set(it.id, { x: cx + Math.sin(i * 12.9898) * 6, y: cy + Math.cos(i * 78.233) * 6 })
    vel.set(it.id, { x: 0, y: 0 })
  })

  const itemById = new Map(items.map((i) => [i.id, i]))

  const repulsion = 900
  const spring = 0.012
  const springLen = gap * 1.8
  const collisionK = 0.6

  for (let iter = 0; iter < iterations; iter++) {
    // 斥力（线性衰减，距离过近时防抖）
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = pos.get(items[i].id)!
        const b = pos.get(items[j].id)!
        let dx = a.x - b.x
        let dy = a.y - b.y
        let dist = Math.hypot(dx, dy)
        const minD = 10
        if (dist < minD) {
          dx = (Math.random() - 0.5) * 2
          dy = (Math.random() - 0.5) * 2
          dist = minD
        }
        const force = repulsion / Math.max(dist, 1)
        const fx = (dx / dist) * force
        const fy = (dy / dist) * force
        vel.get(items[i].id)!.x += fx
        vel.get(items[i].id)!.y += fy
        vel.get(items[j].id)!.x -= fx
        vel.get(items[j].id)!.y -= fy
      }
    }
    // 弹簧（有边连接的拉近）
    for (const l of links) {
      const a = pos.get(l.a)
      const b = pos.get(l.b)
      if (!a || !b) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dist = Math.hypot(dx, dy) || 1
      const force = (dist - springLen) * spring
      const fx = (dx / dist) * force
      const fy = (dy / dist) * force
      vel.get(l.a)!.x += fx
      vel.get(l.a)!.y += fy
      vel.get(l.b)!.x -= fx
      vel.get(l.b)!.y -= fy
    }
    // 积分 + 阻尼
    for (const it of items) {
      const p = pos.get(it.id)!
      const v = vel.get(it.id)!
      v.x *= 0.82
      v.y *= 0.82
      p.x += v.x
      p.y += v.y
      const speed = Math.hypot(v.x, v.y)
      if (speed > 25) {
        v.x *= 25 / speed
        v.y *= 25 / speed
      }
    }
    // 周期性碰撞推挤（防重叠）
    if (iter % 25 === 0) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = items[i]
          const b = items[j]
          const pa = pos.get(a.id)!
          const pb = pos.get(b.id)!
          const overlapX = (a.w + b.w) / 2 - Math.abs(pa.x - pb.x)
          const overlapY = (a.h + b.h) / 2 - Math.abs(pa.y - pb.y)
          if (overlapX > 0 && overlapY > 0) {
            const pushX = (Math.abs(pa.x - pb.x) < 0.01 ? 1 : Math.sign(pa.x - pb.x)) * overlapX * collisionK
            const pushY = (Math.abs(pa.y - pb.y) < 0.01 ? 1 : Math.sign(pa.y - pb.y)) * overlapY * collisionK
            pa.x += pushX
            pa.y += pushY
            pb.x -= pushX
            pb.y -= pushY
          }
        }
      }
    }
  }
  void itemById

  // 归一化 + 网格对齐
  let minX = Infinity
  let minY = Infinity
  for (const it of items) {
    const p = pos.get(it.id)!
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
  }
  for (const it of items) {
    const p = pos.get(it.id)!
    p.x = Math.round((p.x - minX + gap) / 16) * 16
    p.y = Math.round((p.y - minY + gap) / 16) * 16
  }
  return pos
}

/**
 * 属性围绕实体排布（优化版）：
 * 左右两列，每列属性垂直居中于实体，排列整齐不交错
 */
export function layoutAttributesAround(
  entity: { x: number; y: number; w: number; h: number },
  attrs: Array<{ id: string; w: number; h: number }>,
  gap: number,
  edgeLen: number
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>()
  const count = attrs.length
  if (count === 0) return result

  // 左列放前半，右列放后半（保持视觉平衡）
  const half = Math.ceil(count / 2)
  const left = attrs.slice(0, half)
  const right = attrs.slice(half)

  const placeColumn = (list: Array<{ id: string; w: number; h: number }>, side: 'left' | 'right'): void => {
    const totalH = list.length * (list[0].h + gap) - gap
    let y = entity.y + entity.h / 2 - totalH / 2
    for (const a of list) {
      const x = side === 'left' ? entity.x - edgeLen - a.w : entity.x + entity.w + edgeLen
      result.set(a.id, { x, y })
      y += a.h + gap
    }
  }

  placeColumn(left, 'left')
  placeColumn(right, 'right')
  return result
}

/** 节点类型的主题配色（画布与导出保持一致；具体色值统一在 theme/theme.ts 里维护） */
export function themeOf(type: NodeType): { fill: string; stroke: string } {
  return themeOfNode(type)
}
