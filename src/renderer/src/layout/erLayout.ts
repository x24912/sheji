import type { NodeType } from '../types/diagram'
import { themeOf as themeOfNode } from '../theme/theme'

/** 布局密度系数：紧凑 0.75 / 标准 1 / 宽松 1.3 */
export function densityFactor(density: 'compact' | 'standard' | 'loose'): number {
  return density === 'compact' ? 0.75 : density === 'loose' ? 1.3 : 1
}

/**
 * 属性围绕实体排布：左右两列，每列垂直居中于实体。
 * 分 E-R 图用这套（总图另用"扇区环绕"，见 erTotalGenerator）。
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
    if (list.length === 0) return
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
