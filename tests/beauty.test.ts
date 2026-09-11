import { describe, expect, it } from 'vitest'
import type { Node } from '../src/renderer/src/types/diagram'
import { DEFAULT_SETTINGS, createDiagram } from '../src/renderer/src/types/diagram'
import { estimateTextWidth, textWidthFactor, wrapTextByWidth } from '../src/renderer/src/utils/text'
import { pathD } from '../src/renderer/src/utils/geom'
import { resolveOverlaps } from '../src/renderer/src/layout/polish'
import { nodeTheme, themeOf as themeFromLayout, cornerRadius, useShadow } from '../src/renderer/src/theme/theme'
import { themeOf } from '../src/renderer/src/layout/erLayout'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'

const mkNode = (id: string, patch: Partial<Node> = {}): Node => ({
  id,
  type: 'entity',
  label: id,
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  ...patch
})

describe('文本度量与折行（中文不再按半宽计算）', () => {
  it('中文宽度大于等长西文', () => {
    expect(textWidthFactor('用户管理')).toBeGreaterThan(textWidthFactor('abcde'))
    expect(estimateTextWidth('用户', 12)).toBeCloseTo(24, 5)
  })

  it('按像素宽度折行，且不会产生空行丢失', () => {
    const lines = wrapTextByWidth('用户管理模块的功能说明文字', 60, 12)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe('用户管理模块的功能说明文字')
    for (const line of lines) expect(estimateTextWidth(line, 12)).toBeLessThanOrEqual(60)
  })

  it('保留显式换行，并处理超窄容器', () => {
    expect(wrapTextByWidth('a\nb', 200, 12)).toEqual(['a', 'b'])
    expect(wrapTextByWidth('中文', 6, 12).length).toBe(2)
    expect(wrapTextByWidth('', 100, 12)).toEqual([''])
  })
})

describe('连线路径圆角', () => {
  it('两点直线不加圆角', () => {
    const d = pathD([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10)
    expect(d).toBe('M 0 0 L 100 0')
    expect(d).not.toContain('Q')
  })

  it('多拐点折线用二次贝塞尔磨圆', () => {
    const d = pathD([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }], 12)
    expect(d).toContain('Q')
    expect(d.startsWith('M 0 0')).toBe(true)
    expect(d.endsWith('L 100 100')).toBe(true)
  })
})

describe('重叠消解（美观性收尾）', () => {
  it('只移动允许移动的节点', () => {
    const a = mkNode('a')
    const b = mkNode('b', { type: 'attribute', x: 10, y: 10, w: 80, h: 40 })
    resolveOverlaps([a, b], { movable: (n) => n.type === 'attribute', gap: 10 })
    expect(a.x).toBe(0)
    expect(a.y).toBe(0)
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
    const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
    expect(overlapX <= 0 || overlapY <= 0).toBe(true)
  })

  it('都允许移动时分离两个重叠节点', () => {
    const p = mkNode('p')
    const q = mkNode('q', { x: 5, y: 5 })
    resolveOverlaps([p, q], { gap: 8 })
    const overlapX = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x)
    const overlapY = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)
    expect(overlapX <= 0 || overlapY <= 0).toBe(true)
  })

  it('位移受 maxShift 限制，不会把图推散', () => {
    const fixed = mkNode('fixed', { w: 400, h: 300 })
    const mover = mkNode('mover', { x: 10, y: 10 })
    resolveOverlaps([fixed, mover], { movable: (n) => n.id === 'mover', maxShift: 24, gap: 10 })
    expect(Math.abs(mover.x - 10)).toBeLessThanOrEqual(24)
    expect(Math.abs(mover.y - 10)).toBeLessThanOrEqual(24)
  })
})

describe('统一配色主题', () => {
  it('不同类型有不同配色，且与画布主题一致', () => {
    expect(nodeTheme('entity').fill).not.toBe(nodeTheme('attribute').fill)
    expect(themeFromLayout('entity')).toEqual({ fill: nodeTheme('entity').fill, stroke: nodeTheme('entity').stroke })
    expect(themeOf('relation')).toEqual({ fill: nodeTheme('relation').fill, stroke: nodeTheme('relation').stroke })
  })

  it('圆角与投影策略稳定', () => {
    expect(cornerRadius('entity')).toBeGreaterThan(0)
    expect(cornerRadius('system')).toBeGreaterThan(cornerRadius('entity'))
    expect(useShadow('attribute')).toBe(false)
    expect(useShadow('entity')).toBe(true)
  })
})

describe('导出 SVG 的观感与画布保持一致', () => {
  it('使用统一文字色、圆角与新的表头配色', () => {
    const d = {
      ...createDiagram('erd', 't'),
      nodes: [
        mkNode('t1', {
          type: 'table',
          label: '用户表',
          w: 200,
          h: 80,
          data: { fields: [{ name: 'id', type: 'int', pk: true, fk: false }] }
        })
      ]
    }
    const svg = diagramToSvg(d)
    expect(svg).toContain('#1f2937') // 统一文字色
    expect(svg).toContain('rx="8"') // 圆角卡片
    expect(svg).toContain('#5b7cfa') // 表头渐变起始色
    expect(svg).toContain('用户表')
  })

  it('长文本按节点宽度折行，不再溢出节点', () => {
    const d = {
      ...createDiagram('flowchart', 't'),
      nodes: [mkNode('n1', { type: 'process', label: '这是一段很长的流程节点名称用来测试折行', w: 120, h: 60 })]
    }
    const svg = diagramToSvg(d)
    const texts = svg.match(/<text[^>]*>[^<]*<\/text>/g) ?? []
    expect(texts.length).toBeGreaterThan(1)
    // 每行都不会超过节点宽度（120 - 16 = 104）
    for (const t of texts) {
      const content = t.replace(/<[^>]+>/g, '')
      expect(estimateTextWidth(content, DEFAULT_SETTINGS.fontSize)).toBeLessThanOrEqual(104)
    }
  })
})
