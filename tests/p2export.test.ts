import { describe, expect, it } from 'vitest'
import { createDiagram, type Diagram, type Edge, type Node, type NodeType } from '../src/renderer/src/types/diagram'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { diagramToDrawio } from '../src/renderer/src/export/drawioExport'
import { portAnchor } from '../src/renderer/src/utils/geom'
import { SWIMLANE_HEADER_H, SWIMLANE_HEADER_W, swimlaneParts, type Box } from '../src/renderer/src/theme/shapeRegistry'

/**
 * P2 导出层测试：连线的箭头/线型语义 + 两种新泳道。
 *
 * 这轮的风险有两处，且都只在导出物里才看得见：
 *  1. 箭头缺省规则（旧边只有虚线才带箭头）只写在 geom 里。导出层若自己再判一次 dashed，
 *     旧项目文件一打开就会出现"屏幕上没有箭头、贴进 Word 里冒出一堆箭头"；
 *  2. 泳道几何（标题条 44/38）只写在 shapeRegistry 里。导出层若按比例自己算，
 *     同一张图在画布和导出物里标题条宽度就不一样 —— v0.6 的漂移就是这么来的。
 * 所以这里既钉导出物里出现的元素，也钉"期望值来自共享契约而不是硬编码"。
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

const diagramWith = (nodes: Node[], edges: Edge[] = []): Diagram => ({
  ...createDiagram('flowchart', '测试图'),
  nodes,
  edges
})

const NODES = [node('a', 'process', 0, 0), node('b', 'process', 300, 0)]

/** 一张图只有一条连线时，导出物里 fill="none" 的 path 有且只有它（defs 里的箭头 marker 不是） */
function edgeTag(svg: string): string {
  const tags = [...svg.matchAll(/<path d="[^"]*" fill="none"[^>]*\/>/g)].map((m) => m[0])
  expect(tags).toHaveLength(1)
  return tags[0]
}

const svgOf = (edge: Partial<Edge>): string =>
  diagramToSvg(diagramWith(NODES, [{ id: 'e1', from: 'a', to: 'b', ...edge }]))

const xmlOf = (edge: Partial<Edge>): string =>
  diagramToDrawio(diagramWith(NODES, [{ id: 'e1', from: 'a', to: 'b', ...edge }]))

/** 把导出的 <rect>/<line> 解析成属性表：按几何断言比按字符串断言更抗排版变化 */
function elements(svg: string, tag: 'rect' | 'line'): Array<Record<string, string>> {
  return [...svg.matchAll(new RegExp(`<${tag} ([^>]*?)\\/>`, 'g'))].map((m) =>
    Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))
  )
}

const sameBox = (el: Record<string, string>, b: Box): boolean =>
  Number(el.x) === b.x && Number(el.y) === b.y && Number(el.width) === b.w && Number(el.height) === b.h

describe('P2 箭头：SVG 按 edgeArrowOf 输出 marker', () => {
  it('实线 + arrow: end 有终点箭头（这正是 v0.8 缺的那个箭头）', () => {
    const tag = edgeTag(svgOf({ arrow: 'end' }))
    expect(tag).toContain('marker-end="url(#arrowhead)"')
    expect(tag).not.toContain('marker-start')
  })

  it('arrow: start 只有起点箭头，且起点 marker 本体在 defs 里', () => {
    const svg = svgOf({ arrow: 'start' })
    const tag = edgeTag(svg)
    expect(tag).toContain('marker-start="url(#arrowstart)"')
    expect(tag).not.toContain('marker-end')
    // marker-start 指向不存在的 id 时浏览器会静默不画，所以必须钉住本体
    expect(svg).toContain('<marker id="arrowstart"')
  })

  it('arrow: both 两端各一个箭头（起终点用的是两个不同的 marker）', () => {
    const tag = edgeTag(svgOf({ arrow: 'both' }))
    expect(tag).toContain('marker-start="url(#arrowstart)"')
    expect(tag).toContain('marker-end="url(#arrowhead)"')
  })

  it('arrow: none 一个箭头都不画', () => {
    const tag = edgeTag(svgOf({ arrow: 'none' }))
    expect(tag).not.toContain('marker-start')
    expect(tag).not.toContain('marker-end')
  })
})

describe('P2 箭头缺省规则：旧边的观感不回归', () => {
  it('旧边（只有 dashed: true、没有 arrow 字段）仍然带终点箭头', () => {
    const tag = edgeTag(svgOf({ dashed: true }))
    expect(tag).toContain('stroke-dasharray="6 4"')
    expect(tag).toContain('marker-end="url(#arrowhead)"')
    expect(tag).not.toContain('marker-start')
  })

  it('include / extend 语义的虚线边同样保持带箭头', () => {
    expect(edgeTag(svgOf({ branch: 'include' }))).toContain('marker-end="url(#arrowhead)"')
    expect(edgeTag(svgOf({ branch: 'extend' }))).toContain('marker-end="url(#arrowhead)"')
  })

  it('没写 arrow 的实线旧边不补箭头（旧图不该突然长出一堆箭头）', () => {
    const tag = edgeTag(svgOf({}))
    expect(tag).not.toContain('marker-start')
    expect(tag).not.toContain('marker-end')
  })
})

describe('P2 线型：lineStyle 与旧 dashed 字段', () => {
  it('lineStyle: dashed 画成虚线', () => {
    expect(edgeTag(svgOf({ lineStyle: 'dashed' }))).toContain('stroke-dasharray="6 4"')
  })

  it('lineStyle: solid 优先于旧的 dashed 字段（新字段是唯一事实来源）', () => {
    const tag = edgeTag(svgOf({ dashed: true, lineStyle: 'solid', arrow: 'none' }))
    expect(tag).not.toContain('stroke-dasharray')
  })
})

describe('P2 端口锚点：导出路径的端点落在指定端口上', () => {
  it('ports.from=right / to=left 时起点贴 from 节点右边界中点', () => {
    const a = node('a', 'process', 0, 0, 120, 60)
    const b = node('b', 'process', 300, 0, 120, 60)
    const svg = diagramToSvg(
      diagramWith([a, b], [{ id: 'e1', from: 'a', to: 'b', ports: { from: 'right', to: 'left' } }])
    )
    // 路径点：M/L 是端点，Q 是拐角（同一直线上时 pathD 会退化成纯 M+L）
    const pts = [...edgeTag(svg).matchAll(/([MLQ]) ([\d.\-]+) ([\d.\-]+)/g)].map((m) => ({
      x: Number(m[2]),
      y: Number(m[3])
    }))
    const start = pts[0]
    const end = pts[pts.length - 1]
    const wantStart = portAnchor(a, 'right')
    const wantEnd = portAnchor(b, 'left')
    // 容差 0.5px：导出对坐标做了两位小数取整
    expect(Math.abs(start.x - wantStart.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(start.y - wantStart.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(end.x - wantEnd.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(end.y - wantEnd.y)).toBeLessThanOrEqual(0.5)
  })
})

describe('P2 泳道：SVG 几何与 shapeRegistry 完全一致', () => {
  it('swimlaneH 导出外框 + 标题条 + 竖直分隔线，标题条尺寸取自 swimlaneParts', () => {
    const n = node('lane', 'swimlaneH', 0, 0, 760, 190)
    const svg = diagramToSvg(diagramWith([n]))
    const box = { x: n.x, y: n.y, w: n.w, h: n.h }
    const { header, body } = swimlaneParts(box, 'h')

    // 期望值来自共享契约：44/38 这两个数只允许在 shapeRegistry 里出现一次
    expect(header.w).toBe(SWIMLANE_HEADER_W)
    expect(header.h).toBe(n.h)

    const rects = elements(svg, 'rect')
    expect(rects.some((r) => sameBox(r, box))).toBe(true) // 外框
    const found = rects.filter((r) => sameBox(r, header))
    expect(found).toHaveLength(1) // 标题条：宽高与 swimlaneParts 算出的完全一致
    expect(Number(found[0].width)).toBeCloseTo(header.w, 6)
    expect(Number(found[0].height)).toBeCloseTo(header.h, 6)

    // 分隔线画在标题条与内容区的交界处（水平泳道 → 竖线，贯穿整个高度）
    const divider = elements(svg, 'line').find(
      (l) => Number(l.x1) === body.x && Number(l.x2) === body.x && Number(l.y1) === n.y && Number(l.y2) === n.y + n.h
    )
    expect(divider).toBeDefined()
  })

  it('swimlaneV 的标题条在上方，分隔线是横线且尺寸同样来自 swimlaneParts', () => {
    const n = node('lane', 'swimlaneV', 0, 0, 240, 580)
    const svg = diagramToSvg(diagramWith([n]))
    const box = { x: n.x, y: n.y, w: n.w, h: n.h }
    const { header, body } = swimlaneParts(box, 'v')

    expect(header.h).toBe(SWIMLANE_HEADER_H)
    expect(header.w).toBe(n.w)

    const found = elements(svg, 'rect').filter((r) => sameBox(r, header))
    expect(found).toHaveLength(1)
    expect(Number(found[0].width)).toBeCloseTo(header.w, 6)
    expect(Number(found[0].height)).toBeCloseTo(header.h, 6)

    const divider = elements(svg, 'line').find(
      (l) => Number(l.y1) === body.y && Number(l.y2) === body.y && Number(l.x1) === n.x && Number(l.x2) === n.x + n.w
    )
    expect(divider).toBeDefined()
  })

  it('标题条有可见的浅色底（白底 + 白标题条等于没有标题条）', () => {
    const svg = diagramToSvg(diagramWith([node('lane', 'swimlaneH', 0, 0, 760, 190)]))
    const header = elements(svg, 'rect').find((r) => sameBox(r, swimlaneParts({ x: 0, y: 0, w: 760, h: 190 }, 'h').header))
    expect(header?.fill).toBeTruthy()
    expect(header?.fill).not.toBe('#ffffff')
  })

  it('旧的 swimlane 仍是虚线边界（kind 不变，输出一个字都不许动）', () => {
    const svg = diagramToSvg(diagramWith([node('old', 'swimlane', 0, 0, 600, 200)]))
    expect(svg).toContain('stroke-dasharray="7 5"')
    expect(elements(svg, 'line')).toHaveLength(0) // 旧泳道没有分隔线
  })
})

describe('P2 泳道：draw.io 映射的 startSize 与画布一致', () => {
  // 注意 mxGraph 的 horizontal 指的是"标题条方向"，与我们的泳道命名相反：
  // 标题条在左（竖向）→ horizontal=0；标题条在上（横向）→ horizontal=1。
  it('swimlaneH（标题条在左、44 宽）→ horizontal=0;startSize=44', () => {
    const xml = diagramToDrawio(diagramWith([node('h', 'swimlaneH', 0, 0, 760, 190)]))
    expect(xml).toContain('swimlane;horizontal=0;startSize=44;')
    // 44 就是画布上的标题条宽度，两边必须是同一个数
    expect(xml).toContain(`swimlane;horizontal=0;startSize=${SWIMLANE_HEADER_W};`)
  })

  it('swimlaneV（标题条在上、38 高）→ horizontal=1;startSize=38', () => {
    const xml = diagramToDrawio(diagramWith([node('v', 'swimlaneV', 0, 0, 240, 580)]))
    expect(xml).toContain('swimlane;horizontal=1;startSize=38;')
    expect(xml).toContain(`swimlane;horizontal=1;startSize=${SWIMLANE_HEADER_H};`)
  })

  it('旧的 swimlane 保持原样（不是新泳道样式）', () => {
    const xml = diagramToDrawio(diagramWith([node('old', 'swimlane', 0, 0, 600, 200)]))
    expect(xml).toContain('swimlane;horizontal=1;startSize=26;dashed=1;')
  })
})

describe('P2 箭头与线型的 draw.io 映射', () => {
  it('arrow 四种取值各自映射成 endArrow/startArrow', () => {
    expect(xmlOf({ arrow: 'end' })).toContain('endArrow=classic;startArrow=none;')
    expect(xmlOf({ arrow: 'start' })).toContain('endArrow=none;startArrow=classic;')
    expect(xmlOf({ arrow: 'both' })).toContain('endArrow=classic;startArrow=classic;')
    expect(xmlOf({ arrow: 'none' })).toContain('endArrow=none;startArrow=none;')
  })

  it('没写 arrow 的实线旧边显式不画箭头（draw.io 缺省是 classic，不写就会自己长出来）', () => {
    const xml = xmlOf({})
    expect(xml).toContain('endArrow=none;startArrow=none;')
    expect(xml).not.toContain('endArrow=classic')
  })

  it('只有旧虚线边默认带终点箭头', () => {
    const xml = xmlOf({ dashed: true })
    expect(xml).toContain('dashed=1;')
    expect(xml).toContain('endArrow=classic;startArrow=none;')
  })

  it('lineStyle: dashed 映射成 dashed=1（新字段同样生效）', () => {
    const xml = xmlOf({ lineStyle: 'dashed', arrow: 'end' })
    expect(xml).toContain('dashed=1;')
    expect(xml).toContain('endArrow=classic;startArrow=none;')
  })

  it('三种走线方式仍然各自成样式（箭头样式不挤掉它们）', () => {
    expect(xmlOf({})).toContain('orthogonalLoop=1')
    expect(xmlOf({ routing: 'straight' })).not.toContain('orthogonalLoop=1')
    expect(xmlOf({ routing: 'curved' })).toContain('curved=1')
  })
})
