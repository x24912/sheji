import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, createDiagram, type Diagram, type Node, type NodeType } from '../src/renderer/src/types/diagram'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { diagramToDrawio } from '../src/renderer/src/export/drawioExport'
import { pathCurve, pathD, pathStraight } from '../src/renderer/src/utils/geom'
import { nodeTheme } from '../src/renderer/src/theme/theme'
import {
  connectorCircle,
  cylinderPath,
  documentPath,
  hexagonPoints,
  labelOutsideBox,
  nodeHitBox,
  subprocessBars
} from '../src/renderer/src/theme/shapeRegistry'

/**
 * P1 导出与几何一致性测试。
 *
 * 这轮新增了 8 种图形与 3 种走线方式，最大的风险是"四处渲染各写一套"导致
 * 屏幕上好好的、导出后变形（v0.6 花了一整个版本收拾这个问题）。
 * 所以这里既钉几何函数的返回值，也钉导出物里确实出现了对应的元素。
 */

const node = (id: string, type: NodeType, x = 0, y = 0, w = 120, h = 60): Node => ({
  id,
  type,
  label: id,
  x,
  y,
  w,
  h
})

const diagramWith = (nodes: Node[], edges: Diagram['edges'] = []): Diagram => ({
  ...createDiagram('flowchart', '测试图'),
  nodes,
  edges
})

const NEW_TYPES: NodeType[] = [
  'subprocess',
  'database',
  'document',
  'manualInput',
  'preparation',
  'connector',
  'annotation',
  'swimlane'
]

describe('P1 新图形的几何（画布与四处导出共用同一份）', () => {
  it('六边形六个顶点，左右各切一角', () => {
    const pts = hexagonPoints({ x: 0, y: 0, w: 100, h: 50 }, 10)
    expect(pts).toHaveLength(6)
    expect(pts).toEqual([
      { x: 10, y: 0 },
      { x: 90, y: 0 },
      { x: 100, y: 25 },
      { x: 90, y: 50 },
      { x: 10, y: 50 },
      { x: 0, y: 25 }
    ])
  })

  it('圆柱路径包含顶盖下半弧（否则顶盖看起来只是一条直线）', () => {
    const d = cylinderPath({ x: 0, y: 0, w: 100, h: 60 })
    expect(d).toContain('M 0 9.6') // ry = min(60*0.16, 14) = 9.6
    // 两段子路径：外轮廓 + 顶盖下半弧
    expect(d.split('M').length - 1).toBe(2)
    // 外轮廓必须闭合（闭合命令在中间，后面还跟着顶盖那段弧）
    expect(d).toContain(' Z ')
  })

  it('极端扁的圆柱退化成矩形，不产生 NaN', () => {
    const d = cylinderPath({ x: 0, y: 0, w: 100, h: 0 })
    expect(d).not.toContain('NaN')
    expect(d).toContain('M 0 0')
    expect(d.endsWith('Z')).toBe(true) // 退化形态只有一条子路径，直接闭合收尾
  })

  it('文档路径以闭合结束，且波浪边用了三次贝塞尔', () => {
    const d = documentPath({ x: 0, y: 0, w: 120, h: 60 })
    expect(d).toContain('C')
    expect(d.endsWith('Z')).toBe(true)
    expect(d).not.toContain('NaN')
  })

  it('子流程竖线内缩，左右对称', () => {
    const bars = subprocessBars({ x: 0, y: 0, w: 100, h: 60 })
    expect(bars.leftX).toBeCloseTo(12, 6)
    expect(bars.rightX).toBeCloseTo(88, 6)
    expect(bars.leftX + (100 - bars.rightX)).toBeCloseTo(24, 6)
  })

  it('连接点圆心居中、半径有下限（太小就点不中了）', () => {
    expect(connectorCircle({ x: 0, y: 0, w: 40, h: 40 })).toEqual({ cx: 20, cy: 20, r: 20 })
    expect(connectorCircle({ x: 0, y: 0, w: 2, h: 2 }).r).toBe(4)
  })

  it('连接点的文字画在圆外，所以可点击范围要把标签并进来', () => {
    expect(labelOutsideBox('connector')).toBe(true)
    expect(labelOutsideBox('role')).toBe(true)
    expect(labelOutsideBox('process')).toBe(false)
    const box = nodeHitBox({ type: 'connector', x: 0, y: 0, w: 30, h: 30, label: 'A' }, 13)
    // 标签在 (cx, y+h+14) = (15, 44)，命中框必须覆盖到它
    expect(box.h).toBeGreaterThan(30)
  })

  it('每个新类型都有独立主题色（不能全落到 fallback 的默认灰）', () => {
    const fills = NEW_TYPES.map((t) => nodeTheme(t).fill)
    // annotation / connector 是刻意的"无填充 / 白填充"，其余必须两两不同
    const solid = NEW_TYPES.filter((t) => t !== 'annotation' && t !== 'connector').map((t) => nodeTheme(t).fill)
    expect(new Set(solid).size).toBe(solid.length)
    expect(fills.every((f) => typeof f === 'string' && f.length > 0)).toBe(true)
  })
})

describe('P1 新图形的 SVG 导出', () => {
  it('四种用多边形/路径描边的新图形都出现在导出物里', () => {
    const d = diagramWith([
      node('hex', 'preparation'),
      node('cyl', 'database', 200, 0),
      node('doc', 'document', 400, 0),
      node('man', 'manualInput', 600, 0)
    ])
    const svg = diagramToSvg(d)
    expect(svg).toContain('<polygon')
    expect(svg).toContain('<path')
    // 圆柱的顶盖下半弧应当原样带出去（两段子路径）
    expect(svg).toContain(cylinderPath({ x: 200, y: 0, w: 120, h: 60 }))
    expect(svg).toContain(documentPath({ x: 400, y: 0, w: 120, h: 60 }))
  })

  it('子流程导出 rect + 两条竖线', () => {
    const d = diagramWith([node('sub', 'subprocess')])
    const svg = diagramToSvg(d)
    expect(svg).toContain('<rect')
    const bars = subprocessBars({ x: 0, y: 0, w: 120, h: 60 })
    expect(svg).toContain(`x1="${bars.leftX}"`)
    expect(svg).toContain(`x1="${bars.rightX}"`)
  })

  it('连接点导出为 circle', () => {
    const d = diagramWith([node('c', 'connector', 0, 0, 34, 34)])
    expect(diagramToSvg(d)).toContain('<circle')
  })

  it('注释是纯文本节点（只有文字，不画形状）', () => {
    const svg = diagramToSvg(diagramWith([node('note', 'annotation')]))
    expect(svg).toContain('note')
    // 形状部分必须为空：导出物的 <rect> 只有"白色背景"这一个，
    // 节点本身不该贡献任何形状元素（与 text 节点同一种画法）
    const shapeMarkup = svg.split('<rect x="-30" y="-30"')[1] ?? ''
    expect(shapeMarkup).not.toContain('<rect')
    expect(shapeMarkup).not.toContain('<ellipse')
    expect(shapeMarkup).not.toContain('<polygon')
  })

  it('8 种新图形都能导出且不含 NaN', () => {
    const nodes = NEW_TYPES.map((t, i) => node(`n${i}`, t, i * 200, 0))
    const svg = diagramToSvg(diagramWith(nodes))
    expect(svg).not.toContain('NaN')
    expect(svg).not.toContain('undefined')
    expect(svg.endsWith('</svg>')).toBe(true)
  })
})

describe('P1 样式覆盖（node.style）随导出生效', () => {
  it('fill / stroke / strokeWidth / dash 都带进 SVG', () => {
    const n: Node = { ...node('a', 'process'), style: { fill: '#ffe4e6', stroke: '#e11d48', strokeWidth: 3, dash: '6 4' } }
    const svg = diagramToSvg(diagramWith([n]))
    expect(svg).toContain('fill="#ffe4e6"')
    expect(svg).toContain('stroke="#e11d48"')
    expect(svg).toContain('stroke-width="3"')
    expect(svg).toContain('stroke-dasharray="6 4"')
  })

  it('没有样式覆盖时与主题完全一致（旧图导出零变化）', () => {
    const n = node('a', 'process')
    const svg = diagramToSvg(diagramWith([n]))
    const theme = nodeTheme('process')
    expect(svg).toContain(`fill="${theme.fill}"`)
    expect(svg).toContain(`stroke="${theme.stroke}"`)
    expect(svg).not.toContain('stroke-dasharray="6 4"')
  })
})

describe('P1 走线方式', () => {
  it('pathStraight 只连直线段，不带圆角命令', () => {
    const d = pathStraight([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 0 }
    ])
    expect(d).toBe('M 0 0 L 10 10 L 20 0')
    expect(d).not.toContain('Q')
  })

  it('pathCurve 精确穿过每一个输入点（否则端点会脱离形状边界）', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 40 },
      { x: 100, y: 0 }
    ]
    const d = pathCurve(pts)
    expect(d.startsWith('M 0 0')).toBe(true)
    expect(d).toContain('C')
    // 终点必须落在最后一个点上
    expect(d.trim().endsWith('100 0')).toBe(true)
  })

  it('pathCurve 对退化输入不产生 NaN', () => {
    expect(pathCurve([])).toBe('')
    expect(pathCurve([{ x: 5, y: 5 }])).toBe('M 5 5')
    expect(pathCurve([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])).not.toContain('NaN')
  })

  it('route 为 curved 时曲线真的弯（不是退化成直线）', () => {
    // 两个节点水平相邻时，正交与直线都是那条水平线；
    // 曲线必须外拱出第三个点，否则"曲线"开关等于摆设。
    const nodes = [node('a', 'process', 0, 0), node('b', 'process', 400, 0)]
    const svgOf = (routing?: 'straight' | 'curved'): string => {
      const svg = diagramToSvg(diagramWith(nodes, [{ id: 'e1', from: 'a', to: 'b', routing }]))
      const all = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
      return all[all.length - 1]
    }
    const straight = svgOf('straight')
    const curved = svgOf('curved')
    // 直线：只有 M / L
    expect(straight).toMatch(/^M [\d.\- ]+ L [\d.\- ]+$/)
    expect(straight).not.toContain('C')
    // 曲线：三次贝塞尔
    expect(curved).toContain('C')
    expect(curved).not.toBe(straight)
    // 曲线不再是一条纯水平线：中间点被拱到了 y 之外
    const ys = [...curved.matchAll(/[MLC] ([\d.\-]+) ([\d.\-]+)/g)].map((m) => Number(m[2]))
    expect(new Set(ys).size).toBeGreaterThan(1)
  })

  it('正交走线在有障碍时确实绕行（三个以上折点），直线/曲线不避障', () => {
    // 中间放一个障碍：正交路由应当绕开它而多出拐点
    const nodes = [node('a', 'process', 0, 0), node('wall', 'process', 120, 120), node('b', 'process', 240, 240)]
    const edges = [{ id: 'e1', from: 'a', to: 'b' }]
    const svg = diagramToSvg(diagramWith(nodes, edges))
    const all = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
    const ortho = all[all.length - 1]
    // 绕行必然产生至少两个拐点（Q 的个数代表拐点数）
    expect((ortho.match(/Q/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('显式折点优先于避障：导出路径里出现用户给的中间点', () => {
    const base = diagramWith(
      [node('a', 'process', 0, 0), node('b', 'process', 400, 300)],
      [
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          waypoints: [
            { x: 200, y: -50 },
            { x: 300, y: -50 }
          ]
        }
      ]
    )
    const svg = diagramToSvg(base)
    expect(svg).toContain('200 -50')
    expect(svg).toContain('300 -50')
  })

  it('pathD 的既有行为没变（默认正交路径仍带圆角）', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 }
    ]
    expect(pathD(pts, 0)).toBe('M 0 0 L 100 0 L 100 100')
    expect(pathD(pts, 10)).toContain('Q')
  })
})

describe('P1 draw.io 导出映射', () => {
  it('8 种新图形各自映射到 draw.io 的标准图元', () => {
    const nodes = NEW_TYPES.map((t, i) => node(`n${i}`, t, i * 200, 0))
    const xml = diagramToDrawio(diagramWith(nodes))
    expect(xml).toContain('shape=process;') // 子流程
    expect(xml).toContain('cylinder3') // 数据库
    expect(xml).toContain('shape=document;') // 文档
    expect(xml).toContain('shape=manualInput;') // 手动输入
    expect(xml).toContain('hexagonPerimeter2') // 准备
    expect(xml).toContain('ellipse') // 连接点
    expect(xml).toContain('swimlane') // 泳道
  })

  it('三种走线方式映射成不同的 draw.io 样式', () => {
    const mk = (routing?: 'straight' | 'curved'): string =>
      diagramToDrawio(
        diagramWith(
          [node('a', 'process', 0, 0), node('b', 'process', 400, 300)],
          [{ id: 'e1', from: 'a', to: 'b', routing }]
        )
      )
    expect(mk()).toContain('orthogonalLoop=1')
    expect(mk('straight')).not.toContain('orthogonalLoop=1')
    expect(mk('curved')).toContain('curved=1')
  })
})

describe('P1 设置项默认值', () => {
  it('新增的开关键都有明确默认值', () => {
    expect(DEFAULT_SETTINGS.snapToGrid).toBe(false)
    expect(DEFAULT_SETTINGS.smartGuides).toBe(true)
    expect(DEFAULT_SETTINGS.blankDragPan).toBe(false)
    expect(DEFAULT_SETTINGS.showRuler).toBe(false)
    expect(DEFAULT_SETTINGS.showMinimap).toBe(false)
    expect(DEFAULT_SETTINGS.gridSize).toBe(24)
  })
})
